import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { actorUserId, assertCan, stamp, type Actor } from "@/lib/crm/actor";
import { recordEvent } from "@/lib/crm/events";
import { id, name, optionalId, optionalText } from "@/lib/crm/schemas";
import { ActionError, NotFoundError } from "@/lib/errors";
import { productFamilies } from "@/lib/product-rules";

/** A client's contracts, one product line each: a link or an uploaded file, active or not. */

const { clientContracts, clients, files, fileLinks } = schema;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
  .nullable()
  .optional()
  .transform((v) => v || null);

/** Links open in the browser, so only web addresses are kept. */
const link = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional()
  .transform((v) => v || null)
  .refine((v) => v === null || /^https?:\/\/[^\s.]\S*\.\S+$/i.test(v), "Enter the full link, starting with https://.");

export const contractInput = z.object({
  productLine: z.enum(productFamilies),
  name: name("a name for the contract", 160),
  url: link,
  fileId: optionalId,
  active: z.boolean().default(true),
  startsOn: day,
  endsOn: day,
  notes: optionalText(2000),
});
export type ContractInput = z.input<typeof contractInput>;

const contractPatch = contractInput.omit({ productLine: true }).partial();
export type ContractPatch = z.input<typeof contractPatch>;

function assertSource(c: { url: string | null; fileId?: string | null }) {
  if (!c.url && !c.fileId) throw new ActionError("Add the contract's link, or upload the contract.");
  if (c.url && c.fileId) throw new ActionError("A contract is a link or an uploaded file, not both.");
}

function assertDates(c: { startsOn: string | null; endsOn: string | null }) {
  if (c.startsOn && c.endsOn && c.endsOn < c.startsOn) throw new ActionError("The end date is before the start date.");
}

/** The file must be one that's on this client: a contract can't point at another record's file. */
async function assertClientFile(clientId: string, fileId: string) {
  const db = await getDb();
  const [f] = await db.select({ id: files.id, clientId: files.clientId }).from(files).where(and(eq(files.id, fileId), isNull(files.deletedAt)));
  if (!f) throw new NotFoundError("That file was removed. Upload the contract again.");
  if (f.clientId === clientId) return;
  const [linked] = await db.select({ id: fileLinks.id }).from(fileLinks).where(and(eq(fileLinks.fileId, fileId), eq(fileLinks.clientId, clientId)));
  if (!linked) throw new ActionError("That file isn't on this client. Upload the contract here.");
}

async function getContract(contractId: string) {
  const db = await getDb();
  const [row] = await db.select().from(clientContracts).where(eq(clientContracts.id, id.parse(contractId)));
  if (!row) throw new NotFoundError("That contract was removed. Reload to see what's there now.");
  return row;
}

export async function addClientContract(a: Actor, clientId: string, input: ContractInput) {
  assertCan(a, "records:write");
  const data = contractInput.parse(input);
  assertSource(data);
  assertDates(data);
  const db = await getDb();
  const [client] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, id.parse(clientId)));
  if (!client) throw new NotFoundError("This client was deleted.");
  if (data.fileId) await assertClientFile(client.id, data.fileId);
  const [row] = await db
    .insert(clientContracts)
    .values({ ...data, fileId: data.fileId ?? null, clientId: client.id, createdBy: actorUserId(a) })
    .returning({ id: clientContracts.id });
  await recordEvent({ entityType: "client", entityId: client.id, action: "contract_added", data: { contractId: row.id, name: data.name, productLine: data.productLine }, ...stamp(a) });
  return row;
}

/** Edits a contract. Giving it a link drops its file, and the other way round: the file itself stays on the client's Files. */
export async function updateClientContract(a: Actor, contractId: string, patch: ContractPatch) {
  assertCan(a, "records:write");
  const data = contractPatch.parse(patch);
  const before = await getContract(contractId);
  // Only what was sent changes: zod's defaults and transforms fill in the rest otherwise.
  const set: Partial<typeof clientContracts.$inferInsert> = {};
  for (const key of ["name", "url", "fileId", "active", "startsOn", "endsOn", "notes"] as const) if (key in patch) Object.assign(set, { [key]: data[key] });
  if (set.url && !("fileId" in patch)) set.fileId = null;
  if (set.fileId && !("url" in patch)) set.url = null;
  const after = { ...before, ...set };
  assertSource(after);
  assertDates(after);
  if (set.fileId && set.fileId !== before.fileId) await assertClientFile(before.clientId, set.fileId);
  const changed = (Object.keys(set) as (keyof typeof set)[]).filter((k) => (before[k] ?? null) !== (set[k] ?? null));
  if (!changed.length) return;
  const db = await getDb();
  await db.update(clientContracts).set({ ...set, updatedAt: new Date() }).where(eq(clientContracts.id, before.id));
  const onlyActive = changed.length === 1 && changed[0] === "active";
  await recordEvent({
    entityType: "client",
    entityId: before.clientId,
    action: onlyActive ? (after.active ? "contract_activated" : "contract_deactivated") : "contract_updated",
    data: { contractId: before.id, name: after.name, productLine: before.productLine },
    ...stamp(a),
  });
}

/** Removes a contract from the client. An uploaded contract's file stays on the client's Files. */
export async function deleteClientContract(a: Actor, contractId: string) {
  assertCan(a, "records:write");
  const before = await getContract(contractId);
  const db = await getDb();
  await db.delete(clientContracts).where(eq(clientContracts.id, before.id));
  await recordEvent({ entityType: "client", entityId: before.clientId, action: "contract_removed", data: { name: before.name, productLine: before.productLine }, ...stamp(a) });
}
