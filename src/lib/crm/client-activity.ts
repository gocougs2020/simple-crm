import { or, sql, type SQL } from "drizzle-orm";
import { activities, files } from "@/db/schema";
import { activityLive } from "@/lib/crm/activity-archive";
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
 * Activity with this client's people or organizations that wasn't logged on a
 * client: on one of them, or with them among others (a meeting they attended,
 * an email they were copied on). Activity logged on another client stays
 * there. Activity archived with its person or organization is left out unless
 * `includeArchived` (the API's lists ask for it); the client's own is matched
 * separately (`activities.client_id`), archived or not.
 */
export const activityFromBelow = (clientId: string | SQL, o: { includeArchived?: boolean } = {}) => {
  const people = peopleOfClient(clientId);
  return sql`(${activities.clientId} is null and ${or(
    sql`${activities.personId} in ${people}`,
    sql`${activities.organizationId} in ${organizationsOfClient(clientId)}`,
    sql`exists (select 1 from activity_people ap where ap.activity_id = ${activities.id} and ap.person_id in ${people})`,
  )}${o.includeArchived ? sql`` : sql` and ${activityLive()}`})`;
};

/**
 * Files (in a query on `files`) attached to activity that reaches this client
 * from below, so a note or email that shows on the client keeps its files.
 * The subquery names `activities` itself, so it reads the file's own activity
 * even when the outer query joined that table too.
 */
export const filesFromBelow = (clientId: string | SQL) =>
  sql`exists (select 1 from activities where activities.id = ${files.activityId} and ${activityFromBelow(clientId)})`;

/**
 * The clients (in a query on `clients`) that activity with these people or
 * this organization shows on when it isn't logged on a client: the reverse
 * of `activityFromBelow`, for marking them as just-touched.
 */
export function clientsReachedBy(l: { personIds?: string[]; organizationId?: string | null }) {
  const ids = l.personIds?.length ? sql.join(l.personIds.map((id) => sql`${id}::uuid`), sql`, `) : null;
  // Written out in full: an update renders columns without their table, which a subquery on people would read as its own.
  const orgs = sql.raw(`(select "clients"."organization_id" where "clients"."organization_id" is not null union select co.organization_id from client_organizations co where co.client_id = "clients"."id")`);
  const conditions: SQL[] = [];
  if (ids) {
    conditions.push(
      sql`"clients"."person_id" in (${ids})`,
      sql`exists (select 1 from client_people cp where cp.client_id = "clients"."id" and cp.person_id in (${ids}))`,
      sql`exists (select 1 from people p where p.id in (${ids}) and p.organization_id in ${orgs})`,
      sql`exists (select 1 from person_organizations po where po.person_id in (${ids}) and po.organization_id in ${orgs})`,
    );
  }
  if (l.organizationId) conditions.push(sql`${l.organizationId}::uuid in ${orgs}`);
  return conditions.length ? or(...conditions)! : sql`false`;
}
