import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { mergeValues, type MergeValues } from "./merge-tags";

const { people, organizations, users, clients } = schema;

/**
 * What merge fields fill in with for an email from a record: the person it's
 * to (with their organization and owner), the client it's sent from, if any,
 * and the sender. Sending (sendRecordEmail) and the composer's preview of the
 * fields both read it, so what's shown is what goes out.
 *
 * Nothing when the person is gone; `client` is null when a client was asked
 * for and is gone.
 */
export async function recordMergeValues(personId: string, clientId: string | null | undefined, sender: { name: string }) {
  const db = await getDb();
  const [row] = await db
    .select({ person: people, organizationName: organizations.name, ownerName: users.name })
    .from(people)
    .leftJoin(organizations, eq(organizations.id, people.organizationId))
    .leftJoin(users, eq(users.id, people.ownerId))
    .where(eq(people.id, personId));
  if (!row) return null;
  const [client] = clientId ? await db.select({ name: clients.name, organizationId: clients.organizationId }).from(clients).where(eq(clients.id, clientId)) : [];
  const values: MergeValues = mergeValues({ ...row.person, organizationName: row.organizationName, ownerName: row.ownerName, clientName: client?.name }, sender);
  return { person: row.person, client: clientId ? (client ?? null) : undefined, values };
}
