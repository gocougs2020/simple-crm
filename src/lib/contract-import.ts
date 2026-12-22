import "server-only";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { generateText, Output, type UserContent } from "ai";
import { z } from "zod";
import { appConfig } from "@/app.config";
import { getDb, schema } from "@/db";
import { listServices } from "@/lib/api/queries";
import { aiFeatures } from "@/lib/agent/config";
import { aiGatewayJson } from "@/lib/agent/gateway";
import { cleanReading, MAX_ROSTER, productGuide, readInstructions, rosterText, type RosterClient } from "@/lib/contract-import-rules";
import { readStoredBytes } from "@/lib/file-bytes";
import { DESCRIBE_BYTES_MAX, describeKind, fileTextBlock } from "@/lib/file-describe-rules";
import { fileText } from "@/lib/file-text";
import { imageForModel } from "@/lib/image-for-model";
import { productFamilies } from "@/lib/product-rules";

/**
 * Reads an imported contract once and stores a suggestion: the client, the
 * product line, a name, when it was signed and its terms. The model sees the
 * document and a list of the CRM's clients, has no tools, and answers in a
 * fixed shape; the client it picks is kept only when it's one from the list.
 * A teammate checks every suggestion before it's added (contract-imports.ts).
 */

const { contractImports, files, clients, people, organizations } = schema;
const CLAIM_MS = 5 * 60_000;
/** The longest one read may take. The cron starts a read only when this much of its time is left. */
export const READ_TIMEOUT_MS = 120_000;

const answer = z.object({
  clientRef: z.string().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
  reason: z.string(),
  productLine: z.enum(productFamilies).nullable(),
  name: z.string(),
  signedOn: z.string().nullable(),
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  notes: z.string(),
});

/** Every client not archived, most recently active first, with who and what the model can match a contract on. */
async function roster(): Promise<RosterClient[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: clients.id,
      name: clients.name,
      category: clients.category,
      lines: clients.productLines,
      firstName: people.firstName,
      lastName: people.lastName,
      email: people.email,
      otherEmails: people.otherEmails,
      organization: organizations.name,
      domain: organizations.domain,
    })
    .from(clients)
    .leftJoin(people, eq(people.id, clients.personId))
    .leftJoin(organizations, eq(organizations.id, clients.organizationId))
    .where(isNull(clients.archivedAt))
    .orderBy(sql`${clients.lastActivityAt} desc nulls last`, asc(clients.name))
    .limit(MAX_ROSTER);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    person: r.firstName ? [r.firstName, r.lastName].filter(Boolean).join(" ") : null,
    emails: [r.email, ...(r.otherEmails ?? [])].filter((e): e is string => !!e).slice(0, 3),
    organization: r.organization,
    domain: r.domain,
    lines: r.lines ?? [],
  }));
}

const today = () => new Date().toISOString().slice(0, 10);

/** Reads one imported contract now. Quietly does nothing when it's off, already read, or being read elsewhere. */
export async function readContractImport(importId: string) {
  if (!aiFeatures().files) return;
  const db = await getDb();
  const now = new Date();
  const [row] = await db
    .update(contractImports)
    // If reading takes the worker down, the row stays "reading" and the cron marks it failed after a while: it isn't retried in a loop. Read again queues it once more.
    .set({ readStartedAt: now, status: "reading", error: null, updatedAt: now })
    .where(and(eq(contractImports.id, importId), eq(contractImports.status, "queued")))
    .returning();
  if (!row) return;
  const fail = (error: string) =>
    db
      .update(contractImports)
      .set({ status: "failed", error, readStartedAt: null, updatedAt: new Date() })
      .where(and(eq(contractImports.id, row.id), eq(contractImports.status, "reading")));

  const [f] = await db.select().from(files).where(eq(files.id, row.fileId));
  if (!f || f.deletedAt) return void (await fail("The file was deleted. Upload it again."));
  const kind = describeKind(f.name, f.contentType);
  if (!kind || kind === "xlsx") return void (await fail("This kind of file can't be read for its terms. Upload a PDF or Word file."));
  if ((kind === "pdf" || kind === "image") && f.size > DESCRIBE_BYTES_MAX) return void (await fail("The file is too large to read. Fill in the details by hand."));
  try {
    const [bytes, list, services] = await Promise.all([readStoredBytes(f), roster(), listServices().catch(() => [])]);
    const { text: rosterBlock, refs } = rosterText(list);
    const content: UserContent = [{ type: "text", text: `The contract's file name is "${f.name.replace(/"/g, "'")}".` }];
    if (kind === "pdf") content.push({ type: "file", mediaType: "application/pdf", data: bytes, filename: f.name });
    else if (kind === "image") content.push({ type: "file", ...(await imageForModel(bytes)) });
    else {
      const text = await fileText(bytes, kind);
      if (!text?.trim()) return void (await fail("No text could be read from this file. Fill in the details by hand."));
      content.push({ type: "text", text: fileTextBlock(f.name, text) });
    }
    content.push({ type: "text", text: `The clients to choose from, one per line:\n<clients>\n${rosterBlock || "(none)"}\n</clients>` });
    const { output } = await generateText({
      model: aiGatewayJson(appConfig.agent.fileModel),
      reasoning: appConfig.agent.fileReasoning,
      system: readInstructions(productGuide(services.filter((s) => !s.archived).map((s) => s.name))),
      messages: [{ role: "user", content }],
      output: Output.object({ schema: answer }),
      // Reasoning counts toward this, so it leaves room for thinking; the answer itself is short.
      maxOutputTokens: 16_000,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!output) return void (await fail("The model didn't answer. Try again."));
    const s = cleanReading(output, refs, f.name, today());
    await db
      .update(contractImports)
      .set({ ...s, status: "ready", error: null, readStartedAt: null, updatedAt: new Date() })
      .where(and(eq(contractImports.id, row.id), eq(contractImports.status, "reading")));
  } catch (err) {
    console.error("[contract-import] read", row.id, err);
    await fail("This file couldn't be read. Try again, or fill in the details by hand.");
  }
}

/** Reads an imported contract after the response is sent, so uploading never waits on the model. */
export function readImportSoon(importId: string) {
  const work = () => readContractImport(importId).catch((err) => console.error("[contract-import] read", err));
  try {
    after(work);
  } catch {
    void work();
  }
}

/**
 * The cron's sweep: a read cut off partway (the worker went down) is marked
 * failed, and imports whose read never started are read, oldest first, a few
 * at a time. A read starts only while a whole one still fits in `budgetMs`,
 * so the cron never runs past its limit and cuts one off; the rest wait for
 * the next quarter hour.
 */
export async function readImportBacklog({ limit = 5, budgetMs }: { limit?: number; budgetMs: number }) {
  const started = Date.now();
  if (!aiFeatures().files) return { read: 0 };
  const db = await getDb();
  await db
    .update(contractImports)
    .set({ status: "failed", error: "Reading this file was cut off. Try again.", readStartedAt: null, updatedAt: new Date() })
    .where(and(eq(contractImports.status, "reading"), lt(contractImports.readStartedAt, new Date(Date.now() - CLAIM_MS))));
  const rows = await db
    .select({ id: contractImports.id })
    .from(contractImports)
    .where(eq(contractImports.status, "queued"))
    .orderBy(asc(contractImports.createdAt))
    .limit(limit);
  let read = 0;
  for (const r of rows) {
    if (Date.now() - started + READ_TIMEOUT_MS > budgetMs) break;
    await readContractImport(r.id).catch((err) => console.error("[contract-import] read", r.id, err));
    read++;
  }
  return { read, left: rows.length - read };
}
