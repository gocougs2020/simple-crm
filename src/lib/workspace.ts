import "server-only";
import { cache } from "react";
import { getDb, schema } from "@/db";
import type { AppLook } from "@/db/schema";
import { brandImagePath } from "@/lib/brand-files";

export type Workspace = typeof schema.workspace.$inferSelect;

/** The workspace's one settings row. Created on first read, so a fresh database never errors. */
export const getWorkspace = cache(async (): Promise<Workspace> => {
  const db = await getDb();
  const [row] = await db.select().from(schema.workspace).limit(1);
  if (row) return row;
  const [created] = await db.insert(schema.workspace).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(schema.workspace).limit(1))[0];
});

/** Where the app's own logo and icon are served from (Settings → Workspace), or null for the workspace name and letter. */
export function appLook(look: AppLook | null | undefined): { logo: string | null; icon: string | null } {
  return { logo: look?.logo ? brandImagePath(look.logo) : null, icon: look?.icon ? brandImagePath(look.icon) : null };
}
