import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "@/db";
import * as schema from "@/db/schema";
import { deleteEmptyProject } from "./delete";

const { projects, projectItems } = schema;

describe("deleteEmptyProject", () => {
  let client: PGlite;
  let db: Database;
  let mine: string;
  let theirs: string;

  before(async () => {
    client = new PGlite({ extensions: { vector, pg_trgm } });
    const local = drizzle({ client, schema });
    await migrate(local, { migrationsFolder: "drizzle" });
    db = local as unknown as Database;
  });
  after(() => client.close());
  beforeEach(async () => {
    await db.delete(projectItems);
    await db.delete(projects);
    [{ id: mine }, { id: theirs }] = await db.insert(projects).values([{ name: "Mine", rank: "a" }, { name: "Theirs", rank: "b" }]).returning({ id: projects.id });
  });

  const projectNames = async () => (await db.select({ name: projects.name }).from(projects)).map((p) => p.name).sort();
  const itemsIn = async () => (await db.select({ projectId: projectItems.projectId }).from(projectItems)).map((i) => i.projectId);

  it("deletes an empty project", async () => {
    assert.equal(await deleteEmptyProject(db, mine), true);
    assert.deepEqual(await projectNames(), ["Theirs"]);
  });

  it("keeps a project that has an item in it", async () => {
    await db.insert(projectItems).values({ projectId: mine, title: "Item", rank: "a" });
    assert.equal(await deleteEmptyProject(db, mine), false);
    assert.deepEqual(await projectNames(), ["Mine", "Theirs"]);
  });

  // The embedded database has one connection, so a trigger stands in for the other request: it moves the item in
  // after `not exists` has passed and before the row is deleted, which is where a concurrent move lands.
  it("keeps the project and the item when the item is moved in during the deletion", async () => {
    await db.insert(projectItems).values({ projectId: theirs, title: "A teammate's item", rank: "a" });
    await client.exec(`
      create function move_in() returns trigger language plpgsql as $$ begin update project_items set project_id = old.id; return old; end $$;
      create trigger move_in before delete on projects for each row execute function move_in();
    `);
    try {
      assert.equal(await deleteEmptyProject(db, mine), false);
    } finally {
      await client.exec("drop trigger move_in on projects; drop function move_in();");
    }
    assert.deepEqual(await projectNames(), ["Mine", "Theirs"]);
    assert.equal((await itemsIn()).length, 1);
  });

  it("passes on any other database error", async () => {
    await assert.rejects(deleteEmptyProject(db, "not-a-uuid"));
  });
});
