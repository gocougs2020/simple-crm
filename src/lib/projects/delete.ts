import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { projectItems, projects } from "@/db/schema";

/** What Postgres reports when a row still points at the one being deleted: 23503, or 23001 for a "restrict" key from Postgres 18. */
const stillReferenced = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return [e?.code, e?.cause?.code].some((code) => code === "23503" || code === "23001");
};

/**
 * Deletes a project only if nothing is in it; false when something is. `not exists` alone can't see an item whose
 * move or insert hasn't committed yet, so the item's foreign key ("restrict" in src/db/schema.ts) has the last word.
 */
export async function deleteEmptyProject(db: Database, id: string): Promise<boolean> {
  try {
    const gone = await db
      .delete(projects)
      .where(and(eq(projects.id, id), sql`not exists (select 1 from ${projectItems} i where i.project_id = ${id})`))
      .returning({ id: projects.id });
    return gone.length > 0;
  } catch (err) {
    if (stillReferenced(err)) return false;
    throw err;
  }
}
