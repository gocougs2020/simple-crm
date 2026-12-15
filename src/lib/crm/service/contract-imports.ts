import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { aiFeatures } from "@/lib/agent/config";
import { contractImportPatch, type ContractImportPatch } from "@/lib/crm/schemas";
import { actorUserId, assertCan, type Actor } from "@/lib/crm/actor";
import { recordsFor } from "@/lib/crm/files";
import { addClientContract } from "@/lib/crm/service/contracts";
import { createFolder, deleteFile, setFileRecords } from "@/lib/crm/service/files";
import { readImportSoon } from "@/lib/contract-import";
import { CONTRACTS_FOLDER, isReading, MAX_IMPORT_FILES, missingForAdd, nameFromFile, type ContractImportStatus } from "@/lib/contract-import-rules";
import { ActionError, ForbiddenError, NotFoundError } from "@/lib/errors";

export type { ContractImportPatch };

/**
 * Contracts uploaded in bulk, waiting for a teammate to add each to its
 * client. Uploading queues a read (contract-import.ts) that fills in a
 * suggestion; the teammate corrects it and adds it, which attaches the file
 * to the client and makes an ordinary contract through `addClientContract`,
 * so history and permissions are the same as adding one by hand.
 */

const { contractImports, files, fileFolders, clients } = schema;
const id = z.uuid();

/** The top-level "Contracts" folder on the Files page, made the first time it's needed. */
export async function contractsFolder(a: Actor): Promise<string> {
  assertCan(a, "records:write");
  const db = await getDb();
  const find = async () =>
    (await db.select({ id: fileFolders.id }).from(fileFolders).where(and(isNull(fileFolders.parentId), sql`lower(${fileFolders.name}) = lower(${CONTRACTS_FOLDER})`)).limit(1))[0]?.id;
  const found = await find();
  if (found) return found;
  // Two uploads can both miss it: the second's create fails on the name, and it finds the first's.
  try {
    return (await createFolder(a, { name: CONTRACTS_FOLDER })).id;
  } catch (err) {
    const made = await find();
    if (made) return made;
    throw err;
  }
}

/** Queues uploaded files to be read as contracts. A file already queued is left as it is. */
export async function queueContractImports(a: Actor, fileIds: string[]) {
  assertCan(a, "records:write");
  const ids = z.array(id).min(1).max(MAX_IMPORT_FILES, `Import ${MAX_IMPORT_FILES} contracts at a time at most.`).parse(fileIds);
  const db = await getDb();
  // Only files this teammate uploaded: an import can't pick up someone else's file and attach it to a client.
  const found = await db.select({ id: files.id, name: files.name, uploadedBy: files.uploadedBy }).from(files).where(and(inArray(files.id, ids), isNull(files.deletedAt))).then((rows) => rows.filter((f) => f.uploadedBy === actorUserId(a)));
  if (!found.length) throw new NotFoundError("Those files weren't found. Upload them again.");
  // Without a model there's nothing to read: each waits as a blank suggestion to fill in by hand.
  const reading = aiFeatures().files;
  const rows = await db
    .insert(contractImports)
    .values(found.map((f) => ({ fileId: f.id, createdBy: actorUserId(a), status: (reading ? "queued" : "ready") as ContractImportStatus, name: reading ? null : nameFromFile(f.name) })))
    .onConflictDoNothing({ target: contractImports.fileId })
    .returning({ id: contractImports.id });
  if (reading) for (const r of rows) readImportSoon(r.id);
  return { queued: rows.length };
}

async function load(importId: string) {
  const db = await getDb();
  const [row] = await db.select().from(contractImports).where(eq(contractImports.id, id.parse(importId)));
  if (!row) throw new NotFoundError("That import was removed. Reload to see what's there now.");
  return row;
}

/** Corrects a suggestion before it's added. Only what was sent changes. */
export async function updateContractImport(a: Actor, importId: string, patch: ContractImportPatch) {
  assertCan(a, "records:write");
  const data = contractImportPatch.parse(patch);
  const row = await load(importId);
  if (row.status === "added") throw new ActionError("This contract was already added. Change it on the client.");
  if (isReading(row.status)) throw new ActionError("This contract is still being read. Try again in a moment.");
  const set: Partial<typeof contractImports.$inferInsert> = {};
  for (const key of Object.keys(contractImportPatch.shape) as (keyof typeof data)[]) if (key in patch) Object.assign(set, { [key]: data[key] ?? null });
  if ("active" in set && set.active == null) delete set.active;
  if (set.clientId) {
    const db = await getDb();
    const [c] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, set.clientId));
    if (!c) throw new NotFoundError("That client was deleted. Pick another one.");
  }
  const after = { ...row, ...set };
  if (after.startsOn && after.endsOn && after.endsOn < after.startsOn) throw new ActionError("The end date is before the start date.");
  if (!Object.keys(set).length) return;
  const db = await getDb();
  await db
    .update(contractImports)
    // A teammate's pick is certain.
    .set({ ...set, ...("clientId" in set && set.clientId !== row.clientId ? { confidence: set.clientId ? "high" : null, reason: set.clientId ? "Picked by a teammate." : null } : {}), updatedAt: new Date() })
    .where(eq(contractImports.id, row.id));
}

/**
 * Adds one imported contract to its client: the file goes on the client
 * (it stays in the Contracts folder too) and a contract is made from the
 * suggestion as it stands. Claimed first, so a double click adds it once.
 */
export async function addContractImport(a: Actor, importId: string) {
  assertCan(a, "records:write");
  const row = await load(importId);
  if (row.status === "added") throw new ActionError("This contract was already added.");
  if (isReading(row.status)) throw new ActionError("This contract is still being read. Try again in a moment.");
  const missing = missingForAdd(row);
  if (missing) throw new ActionError(missing);
  const db = await getDb();
  const [claimed] = await db
    .update(contractImports)
    .set({ status: "added", updatedAt: new Date() })
    .where(and(eq(contractImports.id, row.id), eq(contractImports.status, row.status)))
    .returning({ id: contractImports.id });
  if (!claimed) throw new ActionError("This contract changed while you were looking. Reload and try again.");
  try {
    const clientId = row.clientId!;
    const on = (await recordsFor([row.fileId])).get(row.fileId) ?? [];
    if (!on.some((r) => r.entity === "client" && r.id === clientId)) await setFileRecords(a, row.fileId, [...on.map((r) => ({ entity: r.entity, id: r.id })), { entity: "client", id: clientId }]);
    const contract = await addClientContract(a, clientId, {
      productLine: row.productLine!,
      name: row.name!.trim(),
      fileId: row.fileId,
      active: row.active,
      signedOn: row.signedOn,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      notes: row.notes,
    });
    await db.update(contractImports).set({ contractId: contract.id, error: null, updatedAt: new Date() }).where(eq(contractImports.id, row.id));
    return { contractId: contract.id, clientId };
  } catch (err) {
    await db.update(contractImports).set({ status: row.status, updatedAt: new Date() }).where(eq(contractImports.id, row.id));
    throw err;
  }
}

/** Adds several, each on its own: one that can't be added doesn't stop the rest. */
export async function addContractImports(a: Actor, importIds: string[]) {
  assertCan(a, "records:write");
  const ids = z.array(id).max(MAX_IMPORT_FILES).parse(importIds);
  let added = 0;
  const failed: { id: string; error: string }[] = [];
  for (const i of ids) {
    try {
      await addContractImport(a, i);
      added++;
    } catch (err) {
      failed.push({ id: i, error: err instanceof Error ? err.message : "Couldn't add it." });
    }
  }
  return { added, failed };
}

/** Reads a contract again: after a failed read, or to replace a suggestion that's off. */
export async function retryContractImport(a: Actor, importId: string) {
  assertCan(a, "records:write");
  const row = await load(importId);
  if (row.status === "added") throw new ActionError("This contract was already added.");
  if (row.status === "reading") throw new ActionError("This contract is being read now. Wait for it to finish.");
  if (!aiFeatures().files) throw new ActionError("Reading contracts needs AI, which isn't set up on this deployment. Fill in the details by hand.");
  const db = await getDb();
  await db.update(contractImports).set({ status: "queued", error: null, readStartedAt: null, updatedAt: new Date() }).where(eq(contractImports.id, row.id));
  readImportSoon(row.id);
}

/**
 * Takes an import off the list. One not added yet also deletes its file,
 * unless it's on a record or the teammate can't delete it (someone else
 * uploaded it), in which case it stays in the Contracts folder.
 */
export async function removeContractImport(a: Actor, importId: string) {
  assertCan(a, "records:write");
  const row = await load(importId);
  const db = await getDb();
  await db.delete(contractImports).where(eq(contractImports.id, row.id));
  if (row.status === "added") return { fileDeleted: false };
  const on = (await recordsFor([row.fileId])).get(row.fileId) ?? [];
  if (on.length) return { fileDeleted: false };
  try {
    await deleteFile(a, row.fileId);
    return { fileDeleted: true };
  } catch (err) {
    if (err instanceof ForbiddenError) return { fileDeleted: false };
    throw err;
  }
}

export type ContractImportRow = Awaited<ReturnType<typeof listContractImports>>[number];

/** Every import, newest first, with its file and the client it's matched to. */
export async function listContractImports() {
  const db = await getDb();
  return db
    .select({
      id: contractImports.id,
      status: contractImports.status,
      error: contractImports.error,
      clientId: contractImports.clientId,
      clientName: clients.name,
      productLine: contractImports.productLine,
      name: contractImports.name,
      signedOn: contractImports.signedOn,
      startsOn: contractImports.startsOn,
      endsOn: contractImports.endsOn,
      active: contractImports.active,
      notes: contractImports.notes,
      confidence: contractImports.confidence,
      reason: contractImports.reason,
      contractId: contractImports.contractId,
      createdAt: contractImports.createdAt,
      file: { id: files.id, name: files.name, size: files.size },
    })
    .from(contractImports)
    .innerJoin(files, eq(files.id, contractImports.fileId))
    .leftJoin(clients, eq(clients.id, contractImports.clientId))
    .where(isNull(files.deletedAt))
    .orderBy(desc(contractImports.createdAt), files.name)
    .limit(2000);
}
