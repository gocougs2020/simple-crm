import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import { activityFromBelow, activityOnClient, clientsReachedBy, filesFromBelow } from "./client-activity";

const { activities, clients, organizations, people } = schema;

/**
 * What a client shows of the activity with its people and organizations,
 * against a real database: Acme with Jane (the deal's contact) and Bob, Kim
 * at Globex who was added to the deal by hand, Ana at Globex who is also at
 * Acme, Lee at Initech who has nothing to do with it, a second Acme client,
 * and a client tied to Hooli through a merge. Links are filled in the way
 * logging does (src/lib/crm/activities.ts, resolveLinks).
 */
describe("activity that reaches a client from below", () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let ids: { deal: string; other: string; merged: string; kim: string; jane: string; lee: string; hooli: string; initech: string };

  before(async () => {
    client = new PGlite({ extensions: { vector, pg_trgm } });
    db = drizzle({ client, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const [pipe] = await db.insert(schema.pipelines).values({ name: "Sales" }).returning();
    const [stage] = await db.insert(schema.stages).values({ pipelineId: pipe.id, name: "New" }).returning();
    const [acme, globex, initech, hooli] = await db.insert(organizations).values([{ name: "Acme" }, { name: "Globex" }, { name: "Initech" }, { name: "Hooli" }]).returning();
    const [jane, bob, kim, lee, ana] = await db
      .insert(people)
      .values([
        { firstName: "Jane", organizationId: acme.id },
        { firstName: "Bob", organizationId: acme.id },
        { firstName: "Kim", organizationId: globex.id },
        { firstName: "Lee", organizationId: initech.id },
        { firstName: "Ana", organizationId: globex.id },
      ])
      .returning();
    await db.insert(schema.personOrganizations).values({ personId: ana.id, organizationId: acme.id });
    const client_ = (name: string, personId: string | null) => ({ name, category: "prospective" as const, pipelineId: pipe.id, stageId: stage.id, organizationId: acme.id, personId, rank: "a" });
    const [deal, other] = await db.insert(clients).values([client_("Acme deal", jane.id), client_("Acme renewal", bob.id)]).returning();
    await db.insert(schema.clientPeople).values({ clientId: deal.id, personId: kim.id });
    const [merged] = await db.insert(clients).values({ ...client_("Hooli deal", null), organizationId: null }).returning();
    await db.insert(schema.clientOrganizations).values({ clientId: merged.id, organizationId: hooli.id });
    ids = { deal: deal.id, other: other.id, merged: merged.id, kim: kim.id, jane: jane.id, lee: lee.id, hooli: hooli.id, initech: initech.id };
    const due = new Date("2026-12-10T09:00:00Z");
    const [meeting] = await db
      .insert(activities)
      .values([
        { type: "meeting", subject: "lee meeting", personId: lee.id, organizationId: initech.id },
        { type: "note", subject: "jane note", personId: jane.id, organizationId: acme.id },
        { type: "call", subject: "jane call", personId: jane.id, organizationId: acme.id },
        { type: "task", subject: "jane task", dueAt: due, personId: jane.id, organizationId: acme.id },
        { type: "email", subject: "bob email", personId: bob.id, organizationId: acme.id },
        { type: "text", subject: "kim text", personId: kim.id, organizationId: globex.id },
        { type: "note", subject: "ana note", personId: ana.id, organizationId: globex.id },
        { type: "note", subject: "lee note", personId: lee.id, organizationId: initech.id },
        { type: "note", subject: "acme note", organizationId: acme.id },
        { type: "note", subject: "hooli note", organizationId: hooli.id },
        { type: "note", subject: "renewal note", clientId: other.id, personId: bob.id, organizationId: acme.id },
        { type: "note", subject: "deal note", clientId: deal.id, personId: jane.id, organizationId: acme.id },
      ])
      .returning();
    // Lee's meeting had Kim in it too.
    await db.insert(schema.activityPeople).values({ activityId: meeting.id, personId: kim.id });
  });
  after(() => client.close());

  const shown = async (clientId: string) =>
    (await db.select({ s: activities.subject }).from(activities).where(activityFromBelow(clientId)).orderBy(asc(activities.subject))).map((r) => r.s);

  it("shows every kind of activity with its people and organizations", async () => {
    assert.deepEqual(await shown(ids.deal), ["acme note", "ana note", "bob email", "jane call", "jane note", "jane task", "kim text", "lee meeting"]);
  });

  it("keeps what was logged on a client with that client", async () => {
    assert.ok(!(await shown(ids.deal)).includes("renewal note"));
    assert.ok(!(await shown(ids.other)).includes("deal note"));
  });

  it("leaves out people and organizations that aren't on it", async () => {
    const all = await shown(ids.deal);
    assert.ok(!all.includes("lee note"));
    assert.ok(!all.includes("hooli note"));
  });

  it("reaches every client of the organization", async () => {
    assert.deepEqual(await shown(ids.other), ["acme note", "ana note", "bob email", "jane call", "jane note", "jane task"]);
  });

  it("counts an organization kept from a merge", async () => {
    assert.deepEqual(await shown(ids.merged), ["hooli note"]);
  });

  it("adds to what's logged on the client itself, as the client's timeline reads it", async () => {
    const rows = await db.select({ s: activities.subject }).from(activities).where(activityOnClient(ids.deal)).orderBy(asc(activities.subject));
    assert.deepEqual(rows.map((r) => r.s), ["acme note", "ana note", "bob email", "deal note", "jane call", "jane note", "jane task", "kim text", "lee meeting"]);
  });

  it("keeps the client's own activity when its contact is archived", async () => {
    await db.update(people).set({ archivedAt: new Date() }).where(eq(people.id, ids.jane));
    const rows = (await db.select({ s: activities.subject }).from(activities).where(activityOnClient(ids.deal))).map((r) => r.s);
    assert.ok(rows.includes("deal note"));
    assert.ok(!rows.includes("jane note"));
    await db.update(people).set({ archivedAt: null }).where(eq(people.id, ids.jane));
  });

  it("follows the client's people as they change", async () => {
    await db.delete(schema.clientPeople).where(eq(schema.clientPeople.personId, ids.kim));
    assert.ok(!(await shown(ids.deal)).includes("kim text"));
    await db.insert(schema.clientPeople).values({ clientId: ids.deal, personId: ids.kim });
    assert.ok((await shown(ids.deal)).includes("kim text"));
  });

  it("drops activity archived with its person", async () => {
    await db.update(people).set({ archivedAt: new Date() }).where(eq(people.id, ids.jane));
    const all = await shown(ids.deal);
    for (const s of ["jane note", "jane call", "jane task"]) assert.ok(!all.includes(s), s);
    await db.update(people).set({ archivedAt: null }).where(eq(people.id, ids.jane));
  });

  it("includes activity archived with its person when asked to", async () => {
    await db.update(people).set({ archivedAt: new Date() }).where(eq(people.id, ids.jane));
    const all = (await db.select({ s: activities.subject }).from(activities).where(activityFromBelow(ids.deal, { includeArchived: true }))).map((r) => r.s);
    for (const s of ["jane note", "jane call", "jane task"]) assert.ok(all.includes(s), s);
    await db.update(people).set({ archivedAt: null }).where(eq(people.id, ids.jane));
  });

  it("brings the files attached to activity that rolls up, and only those", async () => {
    const [bobEmail] = await db.select().from(activities).where(eq(activities.subject, "bob email"));
    const [leeNote] = await db.select().from(activities).where(eq(activities.subject, "lee note"));
    const [renewal] = await db.select().from(activities).where(eq(activities.subject, "renewal note"));
    const [user] = await db.insert(schema.users).values({ name: "Sam", email: "sam@example.test" }).returning();
    // Stored the way uploadLinks stores them: on the one record the activity was logged on.
    const file = (name: string, a: typeof bobEmail) => ({ name, size: 1, contentType: "text/plain", url: `https://blob.test/${name}`, pathname: name, uploadedBy: user.id, personId: a.clientId ? null : a.personId, clientId: a.clientId, activityId: a.id });
    await db.insert(schema.files).values([file("bob.txt", bobEmail), file("lee.txt", leeNote), file("renewal.txt", renewal)]);
    // Joined to activities, as the timeline reads them.
    const rows = await db
      .select({ name: schema.files.name })
      .from(schema.files)
      .leftJoin(activities, eq(activities.id, schema.files.activityId))
      .where(filesFromBelow(ids.deal))
      .orderBy(asc(schema.files.name));
    assert.deepEqual(rows.map((r) => r.name), ["bob.txt"]);
    // A file on no activity isn't one of them, and negating that keeps it.
    const [loose] = await db.insert(schema.files).values({ name: "loose.txt", size: 1, contentType: "text/plain", url: "https://blob.test/loose.txt", pathname: "loose.txt", uploadedBy: user.id, clientId: ids.deal }).returning();
    const kept = await db.select({ name: schema.files.name }).from(schema.files).where(sql`not ${filesFromBelow(ids.deal)}`);
    assert.ok(kept.some((r) => r.name === loose.name));
    assert.ok(!kept.some((r) => r.name === "bob.txt"));
  });

  it("finds the clients to mark as just-touched, the reverse way", async () => {
    const reached = async (l: Parameters<typeof clientsReachedBy>[0]) => {
      const at = new Date("2030-01-01T00:00:00Z");
      await db.update(clients).set({ lastActivityAt: null });
      await db.update(clients).set({ lastActivityAt: at }).where(clientsReachedBy(l));
      const rows = await db.select({ id: clients.id }).from(clients).where(eq(clients.lastActivityAt, at));
      return rows.map((r) => r.id).sort();
    };
    assert.deepEqual(await reached({ personIds: [ids.jane] }), [ids.deal, ids.other].sort());
    assert.deepEqual(await reached({ personIds: [ids.kim] }), [ids.deal]);
    assert.deepEqual(await reached({ organizationId: ids.hooli }), [ids.merged]);
    assert.deepEqual(await reached({ personIds: [ids.lee], organizationId: ids.initech }), []);
    assert.deepEqual(await reached({}), []);
    // Through a second organization the person is at (Ana is at Globex and Acme).
    const [ana] = await db.select().from(people).where(eq(people.firstName, "Ana"));
    assert.deepEqual(await reached({ personIds: [ana.id] }), [ids.deal, ids.other].sort());
    // Every client the activity shows on is touched by it.
    const [jane] = await db.select().from(activities).where(inArray(activities.subject, ["jane call"]));
    for (const c of await reached({ personIds: [jane.personId!], organizationId: jane.organizationId })) assert.ok((await shown(c)).includes("jane call"));
  });
});
