import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { contextEntryKinds, type ContextEntryKind } from "@/lib/constants";
import { actorUserId, assertCan, can, stamp, type Actor } from "@/lib/crm/actor";
import { diff, recordEvent } from "@/lib/crm/events";
import { likeTerm } from "@/lib/crm/records";
import { removeStoredBytes } from "@/lib/crm/service/files";
import { ActionError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { cleanRichText } from "@/lib/projects/service";
import { rankBetween } from "@/lib/rank";
import { htmlToText } from "@/lib/safe-html";
import { entryInput, entryPatch, entryProblem, topicDigest, topicInput, topicPatch } from "./rules";

/**
 * The Context page: topics (a product, a codebase, the website) and what the
 * team adds to them (updates, notes, links, videos, transcripts, files), so
 * the agent, MCP clients and the API can catch up on what's changed. Every
 * change goes through here and writes a history entry (`context_topic`,
 * `context_entry`), which also keeps open pages live.
 */

const { contextTopics, contextEntries, files, users } = schema;

export type TopicRow = { id: string; name: string; description: string | null; emoji: string | null; rank: string; createdBy: string | null; entries: number; lastAt: Date | null };
export type EntryFile = { id: string; name: string; size: number; contentType: string; description: string | null };
export type EntryRow = {
  id: string;
  topicId: string;
  kind: ContextEntryKind;
  title: string | null;
  body: string | null;
  url: string | null;
  /** How long the transcript is; its text loads with the entry (getEntry), so lists stay light. */
  transcriptLength: number;
  occurredAt: Date;
  createdBy: string | null;
  via: string | null;
  createdAt: Date;
  updatedAt: Date;
  files: EntryFile[];
};

// ─── Reading ─────────────────────────────────────────────────────────────

/** Every topic that isn't archived, in order, with how many entries it has and when the latest happened. */
export async function listTopics(): Promise<TopicRow[]> {
  const db = await getDb();
  return db
    .select({
      id: contextTopics.id,
      name: contextTopics.name,
      description: contextTopics.description,
      emoji: contextTopics.emoji,
      rank: contextTopics.rank,
      createdBy: contextTopics.createdBy,
      entries: sql<number>`(select count(*) from ${contextEntries} e where e.topic_id = "context_topics"."id")`.mapWith(Number),
      lastAt: sql<Date | null>`(select max(e.occurred_at) from ${contextEntries} e where e.topic_id = "context_topics"."id")`.mapWith((v) => (v ? new Date(v) : null)),
    })
    // The outer column is spelled out: on a one-table select drizzle writes ${contextTopics.id} as a bare "id", which the subquery would read as its own.
    .from(contextTopics)
    .where(isNull(contextTopics.archivedAt))
    .orderBy(asc(contextTopics.rank));
}

export async function getTopic(id: string) {
  const db = await getDb();
  const [t] = await db.select().from(contextTopics).where(eq(contextTopics.id, z.uuid().parse(id)));
  if (!t || t.archivedAt) throw new NotFoundError("There's no context topic with that id.");
  return t;
}

export const entryFilter = z.object({
  topicId: z.uuid().optional(),
  kind: z.enum(contextEntryKinds).optional(),
  q: z.string().trim().max(200).optional(),
  since: z.date().optional(),
  until: z.date().optional(),
  /** Up to 500 a page, plus one to tell whether there are more. */
  limit: z.number().int().min(1).max(501).optional(),
  /** Entries before this one, for the next page (newest first). */
  beforeId: z.uuid().optional(),
});

const entryColumns = {
  id: contextEntries.id,
  topicId: contextEntries.topicId,
  kind: contextEntries.kind,
  title: contextEntries.title,
  body: contextEntries.body,
  url: contextEntries.url,
  transcriptLength: sql<number>`coalesce(length(${contextEntries.transcript}), 0)`.mapWith(Number),
  occurredAt: contextEntries.occurredAt,
  createdBy: contextEntries.createdBy,
  via: schema.apiKeys.name,
  createdAt: contextEntries.createdAt,
  updatedAt: contextEntries.updatedAt,
};

/** Entries, newest first (by when they happened). `q` matches the title, text, address and transcript. */
export async function listEntries(filter: z.input<typeof entryFilter>): Promise<EntryRow[]> {
  const f = entryFilter.parse(filter);
  const db = await getDb();
  const where: SQL[] = [isNull(contextTopics.archivedAt)];
  if (f.topicId) where.push(eq(contextEntries.topicId, f.topicId));
  if (f.kind) where.push(eq(contextEntries.kind, f.kind));
  if (f.since) where.push(gte(contextEntries.occurredAt, f.since));
  if (f.until) where.push(lt(contextEntries.occurredAt, f.until));
  if (f.q) {
    const t = likeTerm(f.q);
    where.push(or(ilike(contextEntries.title, t), ilike(contextEntries.body, t), ilike(contextEntries.url, t), ilike(contextEntries.transcript, t))!);
  }
  if (f.beforeId) {
    const [b] = await db.select({ at: contextEntries.occurredAt, id: contextEntries.id }).from(contextEntries).where(eq(contextEntries.id, f.beforeId));
    if (b) where.push(or(lt(contextEntries.occurredAt, b.at), and(eq(contextEntries.occurredAt, b.at), lt(contextEntries.id, b.id)))!);
  }
  const rows = await db
    .select(entryColumns)
    .from(contextEntries)
    .innerJoin(contextTopics, eq(contextTopics.id, contextEntries.topicId))
    .leftJoin(schema.apiKeys, eq(schema.apiKeys.id, contextEntries.apiKeyId))
    .where(and(...where))
    .orderBy(desc(contextEntries.occurredAt), desc(contextEntries.id))
    .limit(f.limit ?? 50);
  const byEntry = await entryFiles(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, files: byEntry.get(r.id) ?? [] }));
}

/** One entry, with its transcript. */
export async function getEntry(id: string) {
  const db = await getDb();
  const entryId = z.uuid().parse(id);
  const [row] = await db
    .select({ ...entryColumns, transcript: contextEntries.transcript, archivedTopic: contextTopics.archivedAt })
    .from(contextEntries)
    .innerJoin(contextTopics, eq(contextTopics.id, contextEntries.topicId))
    .leftJoin(schema.apiKeys, eq(schema.apiKeys.id, contextEntries.apiKeyId))
    .where(eq(contextEntries.id, entryId));
  if (!row || row.archivedTopic) throw new NotFoundError("There's no context entry with that id.");
  const entry: Omit<typeof row, "archivedTopic"> & { archivedTopic?: unknown } = { ...row };
  delete entry.archivedTopic;
  return { ...entry, files: (await entryFiles([entryId])).get(entryId) ?? [] };
}

async function entryFiles(entryIds: string[]) {
  const out = new Map<string, EntryFile[]>();
  if (!entryIds.length) return out;
  const db = await getDb();
  const rows = await db
    .select({ id: files.id, name: files.name, size: files.size, contentType: files.contentType, description: files.description, entryId: files.contextEntryId })
    .from(files)
    .where(and(inArray(files.contextEntryId, entryIds), isNull(files.deletedAt)))
    .orderBy(asc(files.createdAt));
  for (const { entryId, ...f } of rows) out.set(entryId!, [...(out.get(entryId!) ?? []), f]);
  return out;
}

/**
 * A topic as one Markdown document for an AI tool: its description, then its
 * entries oldest first (since a date, when given), with links, file
 * descriptions and transcripts. "Copy for AI" and the API's digest both read this.
 */
export async function digest(topicId: string, opts: { since?: Date | null; includeTranscripts?: boolean } = {}) {
  const topic = await getTopic(topicId);
  const db = await getDb();
  const where: SQL[] = [eq(contextEntries.topicId, topic.id)];
  if (opts.since) where.push(gte(contextEntries.occurredAt, opts.since));
  const rows = await db
    .select({ id: contextEntries.id, kind: contextEntries.kind, title: contextEntries.title, body: contextEntries.body, url: contextEntries.url, transcript: contextEntries.transcript, occurredAt: contextEntries.occurredAt, author: users.name })
    .from(contextEntries)
    .leftJoin(users, eq(users.id, contextEntries.createdBy))
    .where(and(...where))
    .orderBy(desc(contextEntries.occurredAt))
    .limit(500);
  const byEntry = await entryFiles(rows.map((r) => r.id));
  const markdown = topicDigest(
    topic,
    rows.map((r) => ({ kind: r.kind, title: r.title, text: htmlToText(r.body), url: r.url, transcript: r.transcript, occurredAt: r.occurredAt, author: r.author, files: (byEntry.get(r.id) ?? []).map((f) => ({ name: f.name, description: f.description })) })),
    { since: opts.since, includeTranscripts: opts.includeTranscripts },
  );
  return { topic: { id: topic.id, name: topic.name }, entries: rows.length, markdown };
}

// ─── Topics ──────────────────────────────────────────────────────────────

const clean = (s: string | null | undefined) => s?.trim() || null;

export async function createTopic(a: Actor, input: z.input<typeof topicInput>) {
  assertCan(a, "records:write");
  const data = topicInput.parse(input);
  const db = await getDb();
  const [last] = await db.select({ rank: contextTopics.rank }).from(contextTopics).orderBy(desc(contextTopics.rank)).limit(1);
  const [row] = await db
    .insert(contextTopics)
    .values({ name: data.name, description: clean(data.description), emoji: clean(data.emoji), rank: rankBetween(last?.rank ?? null, null), createdBy: actorUserId(a) })
    .returning({ id: contextTopics.id, name: contextTopics.name });
  await recordEvent({ entityType: "context_topic", entityId: row.id, action: "created", data: { name: row.name }, ...stamp(a) });
  return row;
}

export async function updateTopic(a: Actor, id: string, patch: z.input<typeof topicPatch>) {
  assertCan(a, "records:write");
  const t = await getTopic(id);
  const data = topicPatch.parse(patch);
  const set: Partial<typeof contextTopics.$inferInsert> = {};
  if (data.name !== undefined) set.name = data.name;
  if (data.description !== undefined) set.description = clean(data.description);
  if (data.emoji !== undefined) set.emoji = clean(data.emoji);
  const changes = diff(t, set, { name: "Name", description: "Description", emoji: "Emoji" });
  if (!changes.length) return;
  const db = await getDb();
  await db.update(contextTopics).set(set).where(eq(contextTopics.id, t.id));
  await recordEvent({ entityType: "context_topic", entityId: t.id, action: "updated", data: { changes }, ...stamp(a) });
}

/** Deletes a topic with every entry and attachment in it. Its maker or an admin. */
export async function deleteTopic(a: Actor, id: string) {
  assertCan(a, "records:write");
  const t = await getTopic(id);
  if (t.createdBy !== actorUserId(a) && !can(a, "workspace:admin")) throw new ForbiddenError("Only whoever made this topic, or an admin, can delete it.");
  const db = await getDb();
  const ids = (await db.select({ id: contextEntries.id }).from(contextEntries).where(eq(contextEntries.topicId, t.id))).map((r) => r.id);
  await deleteFilesOf(ids);
  await db.delete(contextTopics).where(eq(contextTopics.id, t.id));
  await recordEvent({ entityType: "context_topic", entityId: t.id, action: "deleted", data: { name: t.name, entries: ids.length }, ...stamp(a) });
}

async function deleteFilesOf(entryIds: string[]) {
  if (!entryIds.length) return;
  const db = await getDb();
  const gone = await db
    .update(files)
    .set({ deletedAt: new Date(), publicToken: null })
    .where(and(inArray(files.contextEntryId, entryIds), isNull(files.deletedAt), isNull(files.folderId)))
    .returning({ url: files.url });
  await removeStoredBytes(gone.map((f) => f.url));
}

// ─── Entries ─────────────────────────────────────────────────────────────

const cleanTranscript = (t: string | null | undefined) => (t ? t.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim() || null : null);

/**
 * Adds an entry to a topic. `files` says attachments will follow (the browser
 * uploads them once the entry exists), so an entry that's only files passes.
 */
export async function addEntry(a: Actor, input: z.input<typeof entryInput>, opts: { files?: boolean } = {}) {
  assertCan(a, "records:write");
  const data = entryInput.parse(input);
  const topic = await getTopic(data.topicId);
  const kind = data.kind ?? (data.transcript ? "transcript" : "update");
  const values = { title: clean(data.title), body: cleanRichText(data.body), url: data.url ?? null, transcript: cleanTranscript(data.transcript) };
  const problem = entryProblem({ kind, ...values }, opts.files);
  if (problem) throw new ActionError(problem);
  const db = await getDb();
  const [row] = await db
    .insert(contextEntries)
    .values({ topicId: topic.id, kind, ...values, occurredAt: data.occurredAt ? new Date(data.occurredAt) : new Date(), createdBy: actorUserId(a), apiKeyId: a.keyId })
    .returning({ id: contextEntries.id });
  await db.update(contextTopics).set({ updatedAt: new Date() }).where(eq(contextTopics.id, topic.id));
  await recordEvent({ entityType: "context_entry", entityId: row.id, action: "created", data: { topicId: topic.id, topic: topic.name, kind, title: values.title }, ...stamp(a) });
  return row;
}

/** Changes an entry. Its author, or an admin, like anything on a timeline. */
export async function updateEntry(a: Actor, id: string, patch: z.input<typeof entryPatch>) {
  assertCan(a, "records:write");
  const db = await getDb();
  const [before] = await db.select().from(contextEntries).where(eq(contextEntries.id, z.uuid().parse(id)));
  if (!before) throw new NotFoundError("That entry was deleted.");
  if (before.createdBy !== actorUserId(a) && !can(a, "activities:moderate")) throw new ForbiddenError("Only whoever added this, or an admin, can change it.");
  const data = entryPatch.parse(patch);
  const set: Partial<typeof contextEntries.$inferInsert> = {};
  if (data.kind !== undefined) set.kind = data.kind;
  if (data.title !== undefined) set.title = clean(data.title);
  if (data.body !== undefined) set.body = cleanRichText(data.body);
  if (data.url !== undefined) set.url = data.url;
  if (data.transcript !== undefined) set.transcript = cleanTranscript(data.transcript);
  if (data.occurredAt) set.occurredAt = new Date(data.occurredAt);
  if (data.topicId !== undefined && data.topicId !== before.topicId) set.topicId = (await getTopic(data.topicId)).id;
  const next = { ...before, ...set };
  const [{ n }] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(files).where(and(eq(files.contextEntryId, before.id), isNull(files.deletedAt)));
  const problem = entryProblem(next, n > 0);
  if (problem) throw new ActionError(problem);
  const changes = diff(before, set, { kind: "Kind", title: "Title", url: "Link", occurredAt: "Date", topicId: "Topic", body: "Text", transcript: "Transcript" }).map((c) => (c.field === "body" || c.field === "transcript" ? { ...c, from: null, to: null } : c));
  if (!changes.length) return;
  await db.update(contextEntries).set(set).where(eq(contextEntries.id, before.id));
  await recordEvent({ entityType: "context_entry", entityId: before.id, action: "updated", data: { changes }, ...stamp(a) });
}

/** Deletes an entry and its attachments. Its author, or an admin. */
export async function deleteEntry(a: Actor, id: string) {
  assertCan(a, "records:write");
  const db = await getDb();
  const [e] = await db.select().from(contextEntries).where(eq(contextEntries.id, z.uuid().parse(id)));
  if (!e) return;
  if (e.createdBy !== actorUserId(a) && !can(a, "activities:moderate")) throw new ForbiddenError("Only whoever added this, or an admin, can delete it.");
  await deleteFilesOf([e.id]);
  await db.delete(contextEntries).where(eq(contextEntries.id, e.id));
  await recordEvent({ entityType: "context_entry", entityId: e.id, action: "deleted", data: { topicId: e.topicId, title: e.title }, ...stamp(a) });
}
