import { z } from "zod";
import { projectItemKinds, projectItemPriorities, projectItemStatuses, type ProjectItemStatus, type UserRole } from "@/lib/constants";
import { safeHref } from "@/lib/safe-html";

/**
 * The rules for the Projects page. Pure (tested, and shared by the browser and
 * the server): what an item may hold, and what moving it between stages does.
 * The database work is in service.ts.
 */

export const MAX_PROJECT_NAME = 80;
export const MAX_ITEM_TITLE = 200;
export const MAX_ITEM_LINKS = 20;
export const MAX_COMMENT_LENGTH = 20_000;
/** Files an item's description holds, and files one comment holds. */
export const MAX_ITEM_ATTACHMENTS = 10;

export type ItemLink = { url: string; label: string | null };

/** A web address an item links to, made safe to open: http(s) only, with https added when it's left off. */
export function cleanLink(url: string) {
  const href = safeHref(url.trim());
  return href && /^https?:\/\//i.test(href) ? href : null;
}

export const linkInput = z.object({
  url: z.string().trim().min(1, "Enter a web address.").max(2000),
  label: z.string().trim().max(120).nullable().optional(),
});

/** The links as stored: each a safe web address, each once, labels trimmed (empty ones dropped). Throws on one that isn't a web address. */
export function cleanLinks(links: z.input<typeof linkInput>[]): ItemLink[] {
  const out = new Map<string, ItemLink>();
  for (const l of z.array(linkInput).max(MAX_ITEM_LINKS, `An item can hold ${MAX_ITEM_LINKS} links at most.`).parse(links)) {
    const url = cleanLink(l.url);
    if (!url) throw new z.ZodError([{ code: "custom", message: `${l.url} isn't a web address.`, path: ["links"], input: l.url }]);
    out.set(url, { url, label: l.label?.trim() || null });
  }
  return [...out.values()];
}

/** When an item counts as finished: set on reaching Done (kept if it was already there), cleared on leaving it. */
export function completedAtFor(status: ProjectItemStatus, before: { status: ProjectItemStatus; completedAt: Date | null }, now = new Date()) {
  if (status !== "done") return null;
  return before.status === "done" ? (before.completedAt ?? now) : now;
}

export const projectInput = z.object({
  name: z.string().trim().min(1, "Give the project a name.").max(MAX_PROJECT_NAME),
  description: z.string().trim().max(2000).nullable().optional(),
  emoji: z.string().trim().max(16).nullable().optional(),
});
export const projectPatch = projectInput.partial();

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
  .nullable()
  .optional()
  .transform((v) => v || null);

export const itemInput = z.object({
  projectId: z.uuid(),
  title: z.string().trim().min(1, "Give the item a title.").max(MAX_ITEM_TITLE),
  body: z.string().max(200_000).nullable().optional(),
  kind: z.enum(projectItemKinds).optional(),
  status: z.enum(projectItemStatuses).optional(),
  priority: z.enum(projectItemPriorities).optional(),
  assigneeId: z.uuid().nullable().optional(),
  dueOn: day,
  links: z.array(linkInput).max(MAX_ITEM_LINKS).optional(),
});
export const itemPatch = itemInput.partial().extend({
  /** Put it between these two items of its project (either may be left out: the start or end of the list). */
  after: z.uuid().nullable().optional(),
  before: z.uuid().nullable().optional(),
});

/** Where an item opens: the Projects page with it showing. */
export const itemPath = (id: string) => `/projects?item=${id}`;

/** "3 of 8 done", for a project's progress. */
export function progressLabel(done: number, total: number) {
  if (!total) return "No items yet";
  return `${done} of ${total} done`;
}

/**
 * Who may delete an item: whoever added it, or an owner. Admins and members
 * can't delete a teammate's item, directly or by deleting the project it's in.
 */
export const mayDeleteItem = (who: { id: string | null; role: UserRole | null }, item: { createdBy: string | null }) =>
  who.role === "owner" || (!!who.id && item.createdBy === who.id);
