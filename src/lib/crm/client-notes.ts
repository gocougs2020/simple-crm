import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { activities } from "@/db/schema";
import { activityLive } from "@/lib/crm/activity-archive";
import { organizationsOfClient } from "@/lib/crm/client-organizations";

/**
 * Notes reach a client from below. A note written on a person or an
 * organization also shows on every client that person or organization is on,
 * so the client's page has what the team wrote about its people without
 * anyone logging it twice. It's read, not copied: a person added to a client
 * later brings their notes with them, and one taken off takes them away.
 */

/** The ids of a client's people: its contact and those added on it, as a subquery for `in (...)`. */
export const peopleOfClient = (clientId: string | SQL) =>
  sql`(select c.person_id from clients c where c.id = ${clientId} and c.person_id is not null union select cp.person_id from client_people cp where cp.client_id = ${clientId})`;

/**
 * Notes on this client's people or organizations that weren't logged on a
 * client: on its contact, someone added to it, or an organization it's tied
 * to (its main one or one kept from a merge; a note on a person carries
 * their organization, so notes on anyone there come too). A note logged on
 * another client stays with that client. One archived with its person or
 * organization is left out.
 */
export const notesFromBelow = (clientId: string | SQL) =>
  and(
    eq(activities.type, "note"),
    isNull(activities.clientId),
    or(sql`${activities.personId} in ${peopleOfClient(clientId)}`, sql`${activities.organizationId} in ${organizationsOfClient(clientId)}`),
    activityLive(),
  )!;
