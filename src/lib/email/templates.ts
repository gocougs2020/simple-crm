import "server-only";
import { and, desc, eq, or } from "drizzle-orm";
import { getDb, schema } from "@/db";

const t = schema.emailTemplates;
const columns = { id: t.id, name: t.name, subject: t.subject, body: t.body, attachments: t.attachments, shared: t.shared, createdBy: t.createdBy };

/** The templates a teammate can use: the shared ones and their own. */
const visibleTo = (userId: string) => or(eq(t.shared, true), eq(t.createdBy, userId));

/** Every template the teammate can see, most recently changed first. */
export async function visibleTemplates(userId: string) {
  const db = await getDb();
  return db.select(columns).from(t).where(visibleTo(userId)).orderBy(desc(t.updatedAt));
}

/** One template, or nothing when it's gone or private to someone else. */
export async function visibleTemplate(userId: string, id: string) {
  const db = await getDb();
  const [row] = await db
    .select(columns)
    .from(t)
    .where(and(eq(t.id, id), visibleTo(userId)));
  return row ?? null;
}
