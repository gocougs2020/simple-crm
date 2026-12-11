import "server-only";
import { getDb, schema } from "@/db";
import * as context from "@/lib/context/service";
import * as projects from "@/lib/projects/service";
import { itemPath } from "@/lib/projects/rules";
import { NotFoundError } from "@/lib/errors";
import { htmlToText } from "@/lib/safe-html";
import type { HandlerContext } from "./handlers";

/**
 * The API shapes of Projects and Context (models.ts: Project, ProjectItem,
 * ProjectItemDetail, ContextTopic, ContextEntry). Teammates are named, so
 * a tool can read who did what without another call.
 */

type Names = Map<string, string>;

async function teammates(): Promise<Names> {
  const db = await getDb();
  return new Map((await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)).map((u) => [u.id, u.name]));
}

const who = (names: Names, id: string | null) => (id ? { id, name: names.get(id) ?? "Former teammate" } : null);
const text = (html: string | null) => (html ? htmlToText(html) || null : null);

export async function projectList(ctx: HandlerContext) {
  const [rows, names] = await Promise.all([projects.listProjects(), teammates()]);
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    emoji: p.emoji,
    open: p.open,
    done: p.done,
    createdBy: who(names, p.createdBy),
    url: `${ctx.origin}/projects?project=${p.id}`,
    createdAt: p.createdAt.toISOString(),
  }));
}

export async function projectById(id: string, ctx: HandlerContext) {
  const found = (await projectList(ctx)).find((p) => p.id === id);
  if (!found) throw new NotFoundError("There's no project with that id.");
  return found;
}

type ItemShapeInput = projects.ItemRow;

function toItem(i: ItemShapeInput, names: Names, projectNames: Names, ctx: HandlerContext) {
  return {
    id: i.id,
    project: { id: i.projectId, name: projectNames.get(i.projectId) ?? "" },
    title: i.title,
    kind: i.kind,
    status: i.status,
    priority: i.priority,
    assignee: who(names, i.assigneeId),
    dueOn: i.dueOn,
    links: i.links,
    preview: i.preview,
    comments: i.comments,
    files: i.files,
    createdBy: who(names, i.createdBy),
    url: `${ctx.origin}${itemPath(i.id)}`,
    completedAt: i.completedAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

async function projectNames(): Promise<Names> {
  return new Map((await projects.listProjects()).map((p) => [p.id, p.name]));
}

export async function itemList(rows: projects.ItemRow[], ctx: HandlerContext) {
  const [names, pn] = await Promise.all([teammates(), projectNames()]);
  return rows.map((i) => toItem(i, names, pn, ctx));
}

const attachment = (f: projects.ItemFile, ctx: HandlerContext) => ({ id: f.id, name: f.name, size: f.size, contentType: f.contentType, url: `${ctx.origin}/api/files/${f.id}` });

export async function itemDetail(id: string, ctx: HandlerContext) {
  const [d, names, pn] = await Promise.all([projects.getItem(id), teammates(), projectNames()]);
  return {
    ...toItem(d, names, pn, ctx),
    body: d.body,
    bodyText: text(d.body),
    commentList: d.commentList.map((c) => ({ id: c.id, author: who(names, c.userId), via: c.via, body: c.body, bodyText: htmlToText(c.body), createdAt: c.createdAt.toISOString(), attachments: c.files.map((f) => attachment(f, ctx)) })),
    attachments: d.fileList.map((f) => attachment(f, ctx)),
  };
}

export async function topicList(ctx: HandlerContext) {
  return (await context.listTopics()).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    emoji: t.emoji,
    entries: t.entries,
    lastAt: t.lastAt ? new Date(t.lastAt).toISOString() : null,
    url: `${ctx.origin}/context?topic=${t.id}`,
  }));
}

export async function topicById(id: string, ctx: HandlerContext) {
  const found = (await topicList(ctx)).find((t) => t.id === id);
  if (!found) throw new NotFoundError("There's no context topic with that id.");
  return found;
}

type EntryShapeInput = context.EntryRow & { transcript?: string | null };

async function topicNames(): Promise<Names> {
  return new Map((await context.listTopics()).map((t) => [t.id, t.name]));
}

function toEntry(e: EntryShapeInput, names: Names, tn: Names, ctx: HandlerContext) {
  return {
    id: e.id,
    topic: { id: e.topicId, name: tn.get(e.topicId) ?? "" },
    kind: e.kind,
    title: e.title,
    body: e.body,
    bodyText: text(e.body),
    url: e.url,
    transcriptLength: e.transcriptLength,
    ...(e.transcript !== undefined ? { transcript: e.transcript } : {}),
    files: e.files.map((f) => ({ ...f, url: `${ctx.origin}/api/files/${f.id}` })),
    author: who(names, e.createdBy),
    via: e.via,
    occurredAt: e.occurredAt.toISOString(),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export async function entryList(rows: context.EntryRow[], ctx: HandlerContext) {
  const [names, tn] = await Promise.all([teammates(), topicNames()]);
  return rows.map((e) => toEntry(e, names, tn, ctx));
}

export async function entryDetail(id: string, ctx: HandlerContext) {
  const [e, names, tn] = await Promise.all([context.getEntry(id), teammates(), topicNames()]);
  return toEntry(e, names, tn, ctx);
}
