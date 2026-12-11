import "server-only";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { projectItemKinds, projectItemPriorityLabels, projectItemStatuses, projectItemKindLabels, projectItemStatusLabels, type ProjectItemKind, type ProjectItemPriority, type ProjectItemStatus } from "@/lib/constants";
import { actorUserId, assertCan, can, stamp, type Actor } from "@/lib/crm/actor";
import { diff, recordEvent, recordEvents, type FieldChange } from "@/lib/crm/events";
import { mentionedTeammates } from "@/lib/crm/mentions";
import { likeTerm } from "@/lib/crm/records";
import { removeStoredBytes } from "@/lib/crm/service/files";
import { ActionError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { emailMentioned } from "@/lib/notifications/mentions";
import { notifyEach, type Notice } from "@/lib/push/notify";
import { actorFullName } from "@/lib/push/triggers";
import { rankBetween } from "@/lib/rank";
import { htmlToText, sanitizeHtml, textToHtml } from "@/lib/safe-html";
import { cleanLinks, completedAtFor, itemInput, itemPatch, itemPath, MAX_COMMENT_LENGTH, mayDeleteItem, projectInput, projectPatch, type ItemLink } from "./rules";

/**
 * The Projects page: projects (folders of work) and the items in them, with
 * comments and attachments. Every change goes through here, from the browser,
 * the REST API, MCP and the agent alike: it checks the actor's role, writes a
 * history entry (`events`, as `project` or `project_item`, which also keeps
 * open pages live) and tells whoever it concerns.
 */

const { projects, projectItems, projectComments, files, users } = schema;

export type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  emoji: string | null;
  rank: string;
  createdBy: string | null;
  createdAt: Date;
  open: number;
  done: number;
};

export type ItemFile = { id: string; name: string; size: number; contentType: string; uploadedBy: string; createdAt: Date };
export type ItemRow = {
  id: string;
  projectId: string;
  title: string;
  kind: ProjectItemKind;
  status: ProjectItemStatus;
  priority: ProjectItemPriority;
  assigneeId: string | null;
  dueOn: string | null;
  rank: string;
  links: ItemLink[];
  completedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  comments: number;
  files: number;
  /** The description, as plain text and cut short, for lists. */
  preview: string;
};
export type ItemComment = { id: string; body: string; userId: string | null; via: string | null; createdAt: Date; files: ItemFile[] };
export type ItemHistory = { id: string; action: string; data: Record<string, unknown>; userId: string | null; createdAt: Date };
/** `fileList` is what's attached to the description; each comment carries its own `files`. */
export type ItemDetail = ItemRow & { body: string | null; viaKey: string | null; commentList: ItemComment[]; fileList: ItemFile[]; history: ItemHistory[] };

// ─── Reading ─────────────────────────────────────────────────────────────

/** Every project that isn't archived, in order, with how many of its items are open and done. */
export async function listProjects(): Promise<ProjectRow[]> {
  const db = await getDb();
  return db
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      emoji: projects.emoji,
      rank: projects.rank,
      createdBy: projects.createdBy,
      createdAt: projects.createdAt,
      open: sql<number>`(select count(*) from ${projectItems} i where i.project_id = "projects"."id" and i.status <> 'done')`.mapWith(Number),
      done: sql<number>`(select count(*) from ${projectItems} i where i.project_id = "projects"."id" and i.status = 'done')`.mapWith(Number),
    })
    // The outer column is spelled out: on a one-table select drizzle writes ${projects.id} as a bare "id", which the subquery would read as its own.
    .from(projects)
    .where(isNull(projects.archivedAt))
    .orderBy(asc(projects.rank));
}

export async function getProject(id: string) {
  const db = await getDb();
  const [p] = await db.select().from(projects).where(eq(projects.id, z.uuid().parse(id)));
  if (!p || p.archivedAt) throw new NotFoundError("There's no project with that id.");
  return p;
}

const itemColumns = {
  id: projectItems.id,
  projectId: projectItems.projectId,
  title: projectItems.title,
  kind: projectItems.kind,
  status: projectItems.status,
  priority: projectItems.priority,
  assigneeId: projectItems.assigneeId,
  dueOn: projectItems.dueOn,
  rank: projectItems.rank,
  links: projectItems.links,
  completedAt: projectItems.completedAt,
  createdBy: projectItems.createdBy,
  createdAt: projectItems.createdAt,
  updatedAt: projectItems.updatedAt,
  body: projectItems.body,
  comments: sql<number>`(select count(*) from ${projectComments} c where c.item_id = ${projectItems.id})`.mapWith(Number),
  files: sql<number>`(select count(*) from ${files} f where f.project_item_id = ${projectItems.id} and f.deleted_at is null)`.mapWith(Number),
};

const toRow = ({ body, ...r }: Awaited<ReturnType<typeof selectItems>>[number]): ItemRow => ({ ...r, preview: htmlToText(body).replace(/\s+/g, " ").slice(0, 160) });

function selectItems(where: SQL | undefined, limit: number) {
  return getDb().then((db) =>
    db
      .select(itemColumns)
      .from(projectItems)
      .innerJoin(projects, eq(projects.id, projectItems.projectId))
      .where(and(isNull(projects.archivedAt), where))
      .orderBy(asc(projectItems.rank), asc(projectItems.createdAt))
      .limit(limit),
  );
}

export const itemFilter = z.object({
  projectId: z.uuid().optional(),
  assigneeId: z.string().max(40).optional(),
  status: z.enum(projectItemStatuses).optional(),
  kind: z.enum(projectItemKinds).optional(),
  open: z.boolean().optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
});
export type ItemFilter = z.input<typeof itemFilter>;

/**
 * Items in list order. `assigneeId` is a teammate id, "me" for the actor's own
 * teammate or "none" for unassigned; `open` leaves out Done (true) or keeps
 * only Done (false); `q` matches the title and description.
 */
export async function listItems(a: Actor | null, filter: ItemFilter): Promise<ItemRow[]> {
  const f = itemFilter.parse(filter);
  const where: SQL[] = [];
  if (f.projectId) where.push(eq(projectItems.projectId, f.projectId));
  if (f.assigneeId === "none") where.push(isNull(projectItems.assigneeId));
  else if (f.assigneeId === "me") {
    const me = a ? actorUserId(a) : null;
    if (!me) return [];
    where.push(eq(projectItems.assigneeId, me));
  } else if (f.assigneeId) where.push(eq(projectItems.assigneeId, z.uuid().parse(f.assigneeId)));
  if (f.status) where.push(eq(projectItems.status, f.status));
  if (f.kind) where.push(eq(projectItems.kind, f.kind));
  if (f.open === true) where.push(ne(projectItems.status, "done"));
  if (f.open === false) where.push(eq(projectItems.status, "done"));
  if (f.q) where.push(or(ilike(projectItems.title, likeTerm(f.q)), ilike(projectItems.body, likeTerm(f.q)))!);
  return (await selectItems(and(...where), f.limit ?? 500)).map(toRow);
}

/** One item with its description and its attachments, comments (each with its files) and history, oldest first. */
export async function getItem(id: string): Promise<ItemDetail> {
  const db = await getDb();
  const itemId = z.uuid().parse(id);
  const [row] = await selectItems(eq(projectItems.id, itemId), 1);
  if (!row) throw new NotFoundError("That item was deleted, or its project was archived.");
  const [[meta], comments, allFiles, history] = await Promise.all([
    db.select({ viaKey: schema.apiKeys.name }).from(projectItems).leftJoin(schema.apiKeys, eq(schema.apiKeys.id, projectItems.apiKeyId)).where(eq(projectItems.id, itemId)),
    db
      .select({ id: projectComments.id, body: projectComments.body, userId: projectComments.userId, via: schema.apiKeys.name, createdAt: projectComments.createdAt })
      .from(projectComments)
      .leftJoin(schema.apiKeys, eq(schema.apiKeys.id, projectComments.apiKeyId))
      .where(eq(projectComments.itemId, itemId))
      .orderBy(asc(projectComments.createdAt)),
    itemFiles([itemId]).then((m) => m.get(itemId) ?? []),
    db
      .select({ id: schema.events.id, action: schema.events.action, data: schema.events.data, userId: schema.events.userId, createdAt: schema.events.createdAt })
      .from(schema.events)
      .where(and(eq(schema.events.entityType, "project_item"), eq(schema.events.entityId, itemId), ne(schema.events.action, "commented")))
      .orderBy(asc(schema.events.createdAt))
      .limit(200),
  ]);
  const strip = (f: ItemFile & { commentId: string | null }): ItemFile => ({ id: f.id, name: f.name, size: f.size, contentType: f.contentType, uploadedBy: f.uploadedBy, createdAt: f.createdAt });
  const commentList = comments.map((c) => ({ ...c, files: allFiles.filter((f) => f.commentId === c.id).map(strip) }));
  const fileList = allFiles.filter((f) => !f.commentId).map(strip);
  return { ...toRow(row), body: row.body, viaKey: meta?.viaKey ?? null, commentList, fileList, history };
}

/** The files attached to each item (its description's and its comments'), oldest first. */
export async function itemFiles(itemIds: string[]) {
  const out = new Map<string, (ItemFile & { commentId: string | null })[]>();
  if (!itemIds.length) return out;
  const db = await getDb();
  const rows = await db
    .select({ id: files.id, name: files.name, size: files.size, contentType: files.contentType, uploadedBy: files.uploadedBy, createdAt: files.createdAt, itemId: files.projectItemId, commentId: files.projectCommentId })
    .from(files)
    .where(and(inArray(files.projectItemId, itemIds), isNull(files.deletedAt)))
    .orderBy(asc(files.createdAt));
  for (const { itemId, ...f } of rows) out.set(itemId!, [...(out.get(itemId!) ?? []), f]);
  return out;
}

// ─── Projects ────────────────────────────────────────────────────────────

const clean = (s: string | null | undefined) => s?.trim() || null;

export async function createProject(a: Actor, input: z.input<typeof projectInput>) {
  assertCan(a, "records:write");
  const data = projectInput.parse(input);
  const db = await getDb();
  const [last] = await db.select({ rank: projects.rank }).from(projects).orderBy(desc(projects.rank)).limit(1);
  const [row] = await db
    .insert(projects)
    .values({ name: data.name, description: clean(data.description), emoji: clean(data.emoji), rank: rankBetween(last?.rank ?? null, null), createdBy: actorUserId(a) })
    .returning({ id: projects.id, name: projects.name });
  await recordEvent({ entityType: "project", entityId: row.id, action: "created", data: { name: row.name }, ...stamp(a) });
  return row;
}

/** Renames a project, rewrites its description or emoji, or moves it in the list (between `after` and `before`). */
export async function updateProject(a: Actor, id: string, patch: z.input<typeof projectPatch> & { after?: string | null; before?: string | null }) {
  assertCan(a, "records:write");
  const p = await getProject(id);
  const data = projectPatch.parse(patch);
  const set: Partial<typeof projects.$inferInsert> = {};
  if (data.name !== undefined) set.name = data.name;
  if (data.description !== undefined) set.description = clean(data.description);
  if (data.emoji !== undefined) set.emoji = clean(data.emoji);
  const db = await getDb();
  if (patch.after !== undefined || patch.before !== undefined) set.rank = await rankFor(projects, patch.after ?? null, patch.before ?? null);
  const changes = diff(p, set, { name: "Name", description: "Description", emoji: "Emoji" });
  if (!Object.keys(set).length) return;
  await db.update(projects).set(set).where(eq(projects.id, p.id));
  if (changes.length) await recordEvent({ entityType: "project", entityId: p.id, action: "updated", data: { changes }, ...stamp(a) });
}

/** A rank between two rows of the same table, by id. Missing ids are the start or end. */
async function rankFor(table: typeof projects | typeof projectItems, afterId: string | null, beforeId: string | null) {
  const db = await getDb();
  const rankOf = async (id: string | null) => (id ? ((await db.select({ rank: table.rank }).from(table).where(eq(table.id, z.uuid().parse(id))))[0]?.rank ?? null) : null);
  const [lo, hi] = await Promise.all([rankOf(afterId), rankOf(beforeId)]);
  // Two neighbours out of order (a stale page) still give a valid place: just after the first.
  return rankBetween(lo, hi && lo && hi <= lo ? null : hi);
}

/** Who is deleting, for mayDeleteItem. A workspace key has no teammate and no role, so it can't delete items. */
const deleter = (a: Actor) => ({ id: actorUserId(a), role: a.kind === "user" ? a.user.role : null });

/**
 * Deletes a project with every item, comment and attachment in it. An owner can
 * delete any project; its maker or an admin only when every item in it is theirs
 * (mayDeleteItem). Can't be undone, so the browser and the agent ask first.
 */
export async function deleteProject(a: Actor, id: string) {
  assertCan(a, "records:write");
  const p = await getProject(id);
  const who = deleter(a);
  if (who.role !== "owner" && p.createdBy !== who.id && !can(a, "workspace:admin")) throw new ForbiddenError("Only whoever made this project, an admin or an owner can delete it.");
  const db = await getDb();
  const items = await db.select({ id: projectItems.id, createdBy: projectItems.createdBy }).from(projectItems).where(eq(projectItems.projectId, p.id));
  // Deleting a project deletes its items, so it takes what deleting each item takes (deleteItem): otherwise moving a
  // teammate's item into your own project and deleting that would get around it.
  if (items.some((i) => !mayDeleteItem(who, i))) {
    throw new ForbiddenError("This project has items teammates added. Move them to another project first, or ask an owner to delete it.");
  }
  // Only the items checked above go, then the project only if nothing is left in it, in one statement: an item
  // moved in meanwhile is never deleted with it.
  const itemIds = items.map((i) => i.id);
  await deleteFilesOf(itemIds);
  if (itemIds.length) await db.delete(projectItems).where(and(eq(projectItems.projectId, p.id), inArray(projectItems.id, itemIds)));
  const [gone] = await db
    .delete(projects)
    .where(and(eq(projects.id, p.id), sql`not exists (select 1 from ${projectItems} i where i.project_id = ${p.id})`))
    .returning({ id: projects.id });
  if (!gone) throw new ActionError("Someone added an item to this project while you were deleting it. Look it over, then delete it again.");
  await recordEvent({ entityType: "project", entityId: p.id, action: "deleted", data: { name: p.name, items: itemIds.length }, ...stamp(a) });
}

async function deleteFilesOf(itemIds: string[]) {
  if (!itemIds.length) return;
  const db = await getDb();
  const gone = await db
    .update(files)
    .set({ deletedAt: new Date(), publicToken: null })
    .where(and(inArray(files.projectItemId, itemIds), isNull(files.deletedAt), isNull(files.folderId)))
    .returning({ url: files.url });
  await removeStoredBytes(gone.map((f) => f.url));
}

// ─── Items ───────────────────────────────────────────────────────────────

/** Rich text from the editor (or HTML from the API) is kept and sanitized; plain text is escaped into paragraphs. */
const richTag = /<(p|br|h[1-6]|strong|b|em|i|u|s|a|ul|ol|li|blockquote|code|pre)\b[^>]*>/i;
export function cleanRichText(body: string | null | undefined) {
  if (!body?.trim()) return null;
  const html = sanitizeHtml(richTag.test(body) ? body : textToHtml(body));
  return html.replace(/<p><\/p>/g, "").trim() ? html : null;
}

async function assertAssignee(id: string | null | undefined) {
  if (!id) return null;
  const db = await getDb();
  const [u] = await db.select({ id: users.id, deactivatedAt: users.deactivatedAt }).from(users).where(eq(users.id, z.uuid().parse(id)));
  if (!u || u.deactivatedAt) throw new ActionError("That teammate isn't on the team any more. Pick someone else.");
  return u.id;
}

/** Adds an item at the end of its project's list (or where `after` says). */
export async function createItem(a: Actor, input: z.input<typeof itemInput> & { after?: string | null }) {
  assertCan(a, "records:write");
  const data = itemInput.parse(input);
  const project = await getProject(data.projectId);
  const db = await getDb();
  const assigneeId = await assertAssignee(data.assigneeId);
  let rank: string;
  if (input.after) {
    const [next] = await db
      .select({ id: projectItems.id })
      .from(projectItems)
      .where(and(eq(projectItems.projectId, project.id), gt(projectItems.rank, sql`(select rank from ${projectItems} where id = ${z.uuid().parse(input.after)})`)))
      .orderBy(asc(projectItems.rank))
      .limit(1);
    rank = await rankFor(projectItems, input.after, next?.id ?? null);
  } else {
    const [last] = await db.select({ rank: projectItems.rank }).from(projectItems).where(eq(projectItems.projectId, project.id)).orderBy(desc(projectItems.rank)).limit(1);
    rank = rankBetween(last?.rank ?? null, null);
  }
  const status = data.status ?? "todo";
  const [row] = await db
    .insert(projectItems)
    .values({
      projectId: project.id,
      title: data.title,
      body: cleanRichText(data.body),
      kind: data.kind ?? "task",
      status,
      priority: data.priority ?? "none",
      assigneeId,
      dueOn: data.dueOn,
      links: cleanLinks(data.links ?? []),
      rank,
      completedAt: status === "done" ? new Date() : null,
      createdBy: actorUserId(a),
      apiKeyId: a.keyId,
    })
    .returning();
  await recordEvent({ entityType: "project_item", entityId: row.id, action: "created", data: { title: row.title, projectId: project.id, project: project.name }, ...stamp(a) });
  if (assigneeId) assigned(a, row, project.name);
  return row;
}

const fieldLabels = { title: "Title", kind: "Kind", status: "Stage", priority: "Priority", assigneeId: "Assignee", dueOn: "Due", projectId: "Project", body: "Description", links: "Links" } as const;

/** What a change reads as in history: names, not ids, for the project; labels for the fixed lists. */
async function labelChanges(changes: FieldChange[]) {
  const db = await getDb();
  for (const c of changes) {
    if (c.field === "status") [c.fromLabel, c.toLabel] = [projectItemStatusLabels[c.from as ProjectItemStatus] ?? null, projectItemStatusLabels[c.to as ProjectItemStatus] ?? null];
    if (c.field === "kind") [c.fromLabel, c.toLabel] = [projectItemKindLabels[c.from as ProjectItemKind] ?? null, projectItemKindLabels[c.to as ProjectItemKind] ?? null];
    if (c.field === "priority") [c.fromLabel, c.toLabel] = [projectItemPriorityLabels[c.from as ProjectItemPriority] ?? null, projectItemPriorityLabels[c.to as ProjectItemPriority] ?? null];
    if (c.field === "projectId") {
      const names = await db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, [c.from, c.to].filter((x): x is string => typeof x === "string")));
      c.fromLabel = names.find((n) => n.id === c.from)?.name ?? null;
      c.toLabel = names.find((n) => n.id === c.to)?.name ?? null;
    }
    // A description or link list is too long to show twice: history says it changed.
    if (c.field === "body" || c.field === "links") [c.from, c.to] = [null, null];
  }
  return changes;
}

/**
 * Changes an item: any field, its project, or its place in the list
 * (`after` / `before`, ids of its new neighbours). Moving it to Done stamps
 * when it finished; giving it to a teammate tells them.
 */
export async function updateItem(a: Actor, id: string, patch: z.input<typeof itemPatch>) {
  assertCan(a, "records:write");
  const data = itemPatch.parse(patch);
  const db = await getDb();
  const [before] = await db.select().from(projectItems).where(eq(projectItems.id, z.uuid().parse(id)));
  if (!before) throw new NotFoundError("That item was deleted.");
  const set: Partial<typeof projectItems.$inferInsert> = {};
  if (data.title !== undefined) set.title = data.title;
  if (data.body !== undefined) set.body = cleanRichText(data.body);
  if (data.kind !== undefined) set.kind = data.kind;
  if (data.priority !== undefined) set.priority = data.priority;
  if (data.dueOn !== undefined) set.dueOn = data.dueOn;
  if (data.links !== undefined) set.links = cleanLinks(data.links);
  if (data.assigneeId !== undefined) set.assigneeId = await assertAssignee(data.assigneeId);
  if (data.status !== undefined) {
    set.status = data.status;
    set.completedAt = completedAtFor(data.status, before);
  }
  let project: { id: string; name: string } | null = null;
  if (data.projectId !== undefined && data.projectId !== before.projectId) {
    project = await getProject(data.projectId);
    set.projectId = project.id;
    // A moved item goes to the end of its new project unless it was told where.
    if (data.after === undefined && data.before === undefined) {
      const [last] = await db.select({ rank: projectItems.rank }).from(projectItems).where(eq(projectItems.projectId, project.id)).orderBy(desc(projectItems.rank)).limit(1);
      set.rank = rankBetween(last?.rank ?? null, null);
    }
  }
  if (data.after !== undefined || data.before !== undefined) set.rank = await rankFor(projectItems, data.after ?? null, data.before ?? null);
  if (!Object.keys(set).length) return before;
  const changes = await labelChanges(diff(before, set, fieldLabels));
  const [row] = await db.update(projectItems).set(set).where(eq(projectItems.id, before.id)).returning();
  // A reorder alone isn't history, but open pages still need to see it.
  await recordEvent({ entityType: "project_item", entityId: row.id, action: changes.length ? "updated" : "moved", data: changes.length ? { changes } : {}, ...stamp(a) });
  if (set.assigneeId && set.assigneeId !== before.assigneeId) assigned(a, row, project?.name ?? (await getProject(row.projectId)).name);
  return row;
}

/** Deletes an item, its comments and attachments. Whoever added it, or an owner (mayDeleteItem). */
export async function deleteItem(a: Actor, id: string) {
  assertCan(a, "records:write");
  const db = await getDb();
  const [item] = await db.select().from(projectItems).where(eq(projectItems.id, z.uuid().parse(id)));
  if (!item) return;
  if (!mayDeleteItem(deleter(a), item)) throw new ForbiddenError("Only whoever added this item, or an owner, can delete it. Move it to Done instead.");
  await deleteFilesOf([item.id]);
  await db.delete(projectItems).where(eq(projectItems.id, item.id));
  await recordEvent({ entityType: "project_item", entityId: item.id, action: "deleted", data: { title: item.title, projectId: item.projectId }, ...stamp(a) });
}

/** Moves several items to a stage at once (the list's checkboxes, a board column). */
export async function setItemsStatus(a: Actor, ids: string[], status: ProjectItemStatus) {
  assertCan(a, "records:write");
  const list = z.array(z.uuid()).min(1).max(200).parse(ids);
  const db = await getDb();
  const rows = await db.select().from(projectItems).where(and(inArray(projectItems.id, list), ne(projectItems.status, status)));
  const now = new Date();
  for (const r of rows) await db.update(projectItems).set({ status, completedAt: completedAtFor(status, r, now) }).where(eq(projectItems.id, r.id));
  await recordEvents(rows.map((r) => ({ entityType: "project_item" as const, entityId: r.id, action: "updated", data: { changes: [{ field: "status", label: "Stage", from: r.status, to: status, fromLabel: projectItemStatusLabels[r.status], toLabel: projectItemStatusLabels[status] }] }, ...stamp(a) })));
  return { count: rows.length };
}

// ─── Comments ────────────────────────────────────────────────────────────

/** `withFiles`: files follow the comment (uploaded with its id), so it may have no text of its own. */
const commentInput = z.object({ body: z.string().max(MAX_COMMENT_LENGTH * 2), withFiles: z.boolean().optional() });

async function team() {
  const db = await getDb();
  return (await db.select({ id: users.id, name: users.name, deactivatedAt: users.deactivatedAt }).from(users)).map((u) => ({ id: u.id, name: u.name, active: !u.deactivatedAt }));
}

/**
 * Adds a comment under an item. Teammates it @mentions get the "Mentioned in a
 * note" push and email; the item's assignee and whoever added it hear about
 * it as a reply.
 */
export async function addComment(a: Actor, itemId: string, input: z.input<typeof commentInput>) {
  assertCan(a, "records:write");
  const data = commentInput.parse(input);
  const body = cleanRichText(data.body) ?? (data.withFiles ? "" : null);
  if (body === null) throw new ActionError("Write a comment first.");
  const text = htmlToText(body);
  if (text.length > MAX_COMMENT_LENGTH) throw new ActionError(`A comment can be ${MAX_COMMENT_LENGTH.toLocaleString("en-US")} characters at most.`);
  const db = await getDb();
  const [item] = await db.select().from(projectItems).where(eq(projectItems.id, z.uuid().parse(itemId)));
  if (!item) throw new NotFoundError("That item was deleted.");
  const [row] = await db.insert(projectComments).values({ itemId: item.id, body, ...stamp(a) }).returning({ id: projectComments.id, createdAt: projectComments.createdAt });
  await db.update(projectItems).set({ updatedAt: new Date() }).where(eq(projectItems.id, item.id));
  await recordEvent({ entityType: "project_item", entityId: item.id, action: "commented", data: { commentId: row.id }, ...stamp(a) });
  const mentioned = text.includes("@") ? mentionedTeammates(text, await team()) : [];
  commented(a, item, row.id, text, mentioned);
  return row;
}

/** Deletes a comment: its author, or an admin. */
export async function deleteComment(a: Actor, commentId: string) {
  assertCan(a, "records:write");
  const db = await getDb();
  const [c] = await db.select().from(projectComments).where(eq(projectComments.id, z.uuid().parse(commentId)));
  if (!c) return;
  if (c.userId !== actorUserId(a) && !can(a, "activities:moderate")) throw new ForbiddenError("You can delete your own comments. Ask an admin to delete this one.");
  // Its files go with it, rather than dropping into the description. One a teammate filed in a folder
  // stays there, off the item, as an item's filed files do when the item is deleted (deleteFilesOf).
  const gone = await db
    .update(files)
    .set({ deletedAt: new Date(), publicToken: null })
    .where(and(eq(files.projectCommentId, c.id), isNull(files.deletedAt), isNull(files.folderId)))
    .returning({ url: files.url });
  await removeStoredBytes(gone.map((f) => f.url));
  await db.update(files).set({ projectItemId: null, projectCommentId: null }).where(eq(files.projectCommentId, c.id));
  await db.delete(projectComments).where(eq(projectComments.id, c.id));
  await db.update(projectItems).set({ updatedAt: new Date() }).where(eq(projectItems.id, c.itemId));
  await recordEvent({ entityType: "project_item", entityId: c.itemId, action: "comment_deleted", data: {}, ...stamp(a) });
}

// ─── Notifications ───────────────────────────────────────────────────────

const firstName = (a: Actor) => (a.kind === "user" ? a.user.name.split(" ")[0] : a.keyName);

/** "Sam gave you an item": the same alert as a task given to someone. */
function assigned(a: Actor, item: { id: string; title: string; assigneeId: string | null; status: ProjectItemStatus }, project: string) {
  if (!item.assigneeId || item.status === "done") return;
  notifyEach([{ userId: item.assigneeId, notices: [{ kind: "task_assigned", title: `${firstName(a)} gave you ${item.title}`, body: `In ${project}`, url: itemPath(item.id), dedupeKey: `project_assigned:${item.id}:${item.assigneeId}:${Math.floor(Date.now() / 60_000)}` }] }], {
    except: actorUserId(a),
  });
}

function commented(a: Actor, item: { id: string; title: string; assigneeId: string | null; createdBy: string | null }, commentId: string, text: string, mentioned: string[]) {
  const who = firstName(a);
  const url = itemPath(item.id);
  const body = text.replace(/\s+/g, " ").trim().slice(0, 140) || "Open it to read the comment.";
  const mention: Notice = { kind: "note_mention", title: `${who} mentioned you on ${item.title}`, body, url, dedupeKey: `project_comment:${commentId}` };
  const reply: Notice = { kind: "note_reply", title: `${who} commented on ${item.title}`, body, url, dedupeKey: `project_comment:${commentId}` };
  const thread = [item.assigneeId, item.createdBy].filter((x): x is string => !!x);
  const ids = [...new Set([...mentioned, ...thread])];
  notifyEach(
    ids.map((userId) => ({ userId, notices: mentioned.includes(userId) ? [mention, reply] : [reply] })),
    { except: actorUserId(a) },
  );
  emailMentioned(
    mentioned,
    async () => {
      const author = await actorFullName(a);
      return { kind: "note", who: author, title: `${author} mentioned you on ${item.title}`, text, path: url, action: "Open the item", record: null, dedupeKey: `project_comment:${commentId}` };
    },
    { except: actorUserId(a) },
  );
}
