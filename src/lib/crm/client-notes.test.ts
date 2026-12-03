import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { asc, eq, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import { notesFromBelow } from "./client-notes";

const { activities, clients, organizations, people } = schema;

/**
 * Which notes on people and organizations show on a client, against a real
 * database: Acme with Jane (the deal's contact) and Bob, Kim at Globex who was
 * added to the deal by hand, Lee at Initech who has nothing to do with it, and
 * a second Acme client. Links are filled in the way logging does
 * (src/lib/crm/activities.ts, resolveLinks).
 */
describe("notes that reach a client from below", () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let ids: { deal: string; other: string; merged: string; kim: string; jane: string; hooli: string };

  before(async () => {
    client = new PGlite({ extensions: { vector, pg_trgm } });
    db = drizzle({ client, schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const [pipe] = await db.insert(schema.pipelines).values({ name: "Sales" }).returning();
    const [stage] = await db.insert(schema.stages).values({ pipelineId: pipe.id, name: "New" }).returning();
    const [acme, globex, initech, hooli] = await db.insert(organizations).values([{ name: "Acme" }, { name: "Globex" }, { name: "Initech" }, { name: "Hooli" }]).returning();
    const [jane, bob, kim, lee] = await db
      .insert(people)
      .values([
        { firstName: "Jane", organizationId: acme.id },
        { firstName: "Bob", organizationId: acme.id },
        { firstName: "Kim", organizationId: globex.id },
        { firstName: "Lee", organizationId: initech.id },
      ])
      .returning();
    const client_ = (name: string, personId: string | null) => ({ name, category: "prospective" as const, pipelineId: pipe.id, stageId: stage.id, organizationId: acme.id, personId, rank: "a" });
    const [deal, other] = await db.insert(clients).values([client_("Acme deal", jane.id), client_("Acme renewal", bob.id)]).returning();
    await db.insert(schema.clientPeople).values({ clientId: deal.id, personId: kim.id });
    const [merged] = await db.insert(clients).values({ ...client_("Hooli deal", null), organizationId: null }).returning();
    await db.insert(schema.clientOrganizations).values({ clientId: merged.id, organizationId: hooli.id });
    ids = { deal: deal.id, other: other.id, merged: merged.id, kim: kim.id, jane: jane.id, hooli: hooli.id };
    await db.insert(activities).values([
      { type: "note", subject: "jane note", personId: jane.id, organizationId: acme.id },
      { type: "note", subject: "bob note", personId: bob.id, organizationId: acme.id },
      { type: "note", subject: "kim note", personId: kim.id, organizationId: globex.id },
      { type: "note", subject: "lee note", personId: lee.id, organizationId: initech.id },
      { type: "note", subject: "acme note", organizationId: acme.id },
      { type: "note", subject: "hooli note", organizationId: hooli.id },
      { type: "note", subject: "renewal note", clientId: other.id, personId: bob.id, organizationId: acme.id },
      { type: "note", subject: "deal note", clientId: deal.id, personId: jane.id, organizationId: acme.id },
      { type: "task", subject: "jane task", personId: jane.id, organizationId: acme.id },
      { type: "call", subject: "jane call", personId: jane.id, organizationId: acme.id },
    ]);
  });
  after(() => client.close());

  const shown = async (clientId: string) =>
    (await db.select({ s: activities.subject }).from(activities).where(notesFromBelow(clientId)).orderBy(asc(activities.subject))).map((r) => r.s);

  it("shows notes on its contact, the people added to it and its organization, and on anyone there", async () => {
    assert.deepEqual(await shown(ids.deal), ["acme note", "bob note", "jane note", "kim note"]);
  });

  it("leaves out notes logged on a client, other kinds of activity, and people who aren't on it", async () => {
    const notes = await shown(ids.deal);
    for (const s of ["renewal note", "deal note", "jane task", "jane call", "lee note"]) assert.ok(!notes.includes(s), s);
  });

  it("reaches every client of the organization, not only the one the person is the contact of", async () => {
    assert.deepEqual(await shown(ids.other), ["acme note", "bob note", "jane note"]);
  });

  it("counts an organization kept from a merge", async () => {
    assert.deepEqual(await shown(ids.merged), ["hooli note"]);
  });

  it("follows the client's people as they change", async () => {
    await db.delete(schema.clientPeople).where(eq(schema.clientPeople.personId, ids.kim));
    assert.ok(!(await shown(ids.deal)).includes("kim note"));
    await db.insert(schema.clientPeople).values({ clientId: ids.deal, personId: ids.kim });
    assert.ok((await shown(ids.deal)).includes("kim note"));
  });

  it("adds to what's logged on the client itself, as the client's timeline reads it", async () => {
    const rows = await db.select({ s: activities.subject }).from(activities).where(or(eq(activities.clientId, ids.deal), notesFromBelow(ids.deal))).orderBy(asc(activities.subject));
    assert.deepEqual(rows.map((r) => r.s), ["acme note", "bob note", "deal note", "jane note", "kim note"]);
  });

  it("drops a note archived with its person", async () => {
    await db.update(people).set({ archivedAt: new Date() }).where(eq(people.id, ids.jane));
    assert.ok(!(await shown(ids.deal)).includes("jane note"));
    await db.update(people).set({ archivedAt: null }).where(eq(people.id, ids.jane));
  });
});
