import { sql, type SQL } from "drizzle-orm";
import { activities, files } from "@/db/schema";
import { activityLive, aliased } from "@/lib/crm/activity-archive";
import { organizationsOfClient } from "@/lib/crm/client-organizations";

/**
 * Activity reaches a client from below. Everything that happens with a
 * client's people or organizations (notes, calls, emails, texts, meetings,
 * tasks) shows on the client too, so its page is the whole story of the
 * account without anyone logging things twice. What's logged on a client
 * stays with that client: it's about that relationship, so it doesn't show
 * on the organization's other clients. It's read, not copied: a
 * person added to a client later brings their history with them, and one
 * taken off takes it away.
 */

/**
 * The ids of a client's people, as a subquery for `in (...)`: the same people
 * as its People card (`clientPeople` in src/lib/crm/records.ts), archived ones
 * included so their history still counts. Its contact, those added on it, and
 * everyone at an organization it's tied to.
 */
export const peopleOfClient = (clientId: string | SQL) => {
  const orgs = organizationsOfClient(clientId);
  return sql`(select c.person_id from clients c where c.id = ${clientId} and c.person_id is not null
    union select cp.person_id from client_people cp where cp.client_id = ${clientId}
    union select p.id from people p where p.organization_id in ${orgs}
    union select po.person_id from person_organizations po where po.organization_id in ${orgs})`;
};

/**
 * The ids of activity with this client's people or organizations that wasn't
 * logged on a client: on one of them, or with them among others (a meeting
 * they attended, an email they were copied on). Activity logged on another
 * client stays there. Activity archived with its person or organization is
 * left out unless `includeArchived`.
 *
 * A subquery for `in (...)`, built as a union of lookups that each use an
 * index (activities by person and by organization, activity_people by
 * person), so a client's page reads only its own activity instead of
 * checking every activity in the workspace against an `or`.
 */
export const activityIdsFromBelow = (clientId: string | SQL, o: { includeArchived?: boolean } = {}) => {
  const people = peopleOfClient(clientId);
  const orgs = organizationsOfClient(clientId);
  const live = o.includeArchived ? sql`` : sql` and ${activityLive(aliased("a"))}`;
  return sql`select a.id from activities a where a.client_id is null and a.person_id in ${people}${live}
    union select a.id from activities a where a.client_id is null and a.organization_id in ${orgs}${live}
    union select a.id from activity_people ap join activities a on a.id = ap.activity_id where a.client_id is null and ap.person_id in ${people}${live}`;
};

/** Activity (in a query on `activities`) that reaches this client from below: see `activityIdsFromBelow`. */
export const activityFromBelow = (clientId: string | SQL, o: { includeArchived?: boolean } = {}) => sql`${activities.id} in (${activityIdsFromBelow(clientId, o)})`;

/**
 * Everything (in a query on `activities`) a client shows: what was logged on
 * it, archived or not, and what reaches it from below. One `in (...)` over a
 * union rather than `client_id = … or …`, which Postgres can only answer by
 * reading the whole table.
 */
export const activityOnClient = (clientId: string | SQL, o: { includeArchived?: boolean } = {}) =>
  sql`${activities.id} in (select a.id from activities a where a.client_id = ${clientId} union ${activityIdsFromBelow(clientId, o)})`;

/**
 * Files (in a query on `files`) attached to activity that reaches this client
 * from below, so a note or email that shows on the client keeps its files.
 * False, not null, for a file on no activity, so it can be negated.
 */
export const filesFromBelow = (clientId: string | SQL) => sql`coalesce(${files.activityId} in (${activityIdsFromBelow(clientId)}), false)`;

/**
 * The clients (in a query on `clients`) that activity with these people or
 * this organization shows on when it isn't logged on a client: the reverse
 * of `activityFromBelow`, for marking them as just-touched.
 *
 * Found from the people's side: their clients, then their organizations'
 * clients, each through an index. Checking every client against the people
 * would read the whole clients table on each note, call and synced email.
 */
export function clientsReachedBy(l: { personIds?: string[]; organizationId?: string | null }) {
  const ids = l.personIds?.length ? sql.join(l.personIds.map((id) => sql`${id}::uuid`), sql`, `) : null;
  const orgSources: SQL[] = [];
  if (ids) orgSources.push(sql`select p.organization_id from people p where p.id in (${ids}) and p.organization_id is not null`, sql`select po.organization_id from person_organizations po where po.person_id in (${ids})`);
  if (l.organizationId) orgSources.push(sql`select ${l.organizationId}::uuid`);
  if (!orgSources.length) return sql`false`;
  const orgs = sql.join(orgSources, sql` union `);
  const reached: SQL[] = [];
  if (ids) reached.push(sql`select c.id from clients c where c.person_id in (${ids})`, sql`select cp.client_id from client_people cp where cp.person_id in (${ids})`);
  reached.push(sql`select c.id from clients c where c.organization_id in (${orgs})`, sql`select co.client_id from client_organizations co where co.organization_id in (${orgs})`);
  // Written out in full: an update renders columns without their table.
  return sql`${sql.raw(`"clients"."id"`)} in (${sql.join(reached, sql` union `)})`;
}
