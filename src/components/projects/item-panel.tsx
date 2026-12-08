"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { ArrowTopRightOnSquareIcon, EllipsisHorizontalIcon, LinkIcon, PlusIcon, TrashIcon, XMarkIcon } from "@heroicons/react/20/solid";
import { addComment, deleteComment, deleteItem, updateItem } from "@/actions/projects";
import { useApp } from "@/components/app-context";
import { Attachments, pastedFiles, type AttachmentsHandle } from "@/components/files/attachments";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { useMentionOptions } from "@/components/ui/mention-menu";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { RichText, type RichTextHandle } from "@/components/ui/rich-text";
import { toast } from "@/components/ui/toast";
import { projectItemKindLabels, projectItemKinds, projectItemPriorities, projectItemPriorityLabels, projectItemStatusLabels, type ProjectItemStatus } from "@/lib/constants";
import { formatDateOnly, formatDateTime, formatFull } from "@/lib/format";
import { itemPath, mayDeleteItem, MAX_ITEM_TITLE } from "@/lib/projects/rules";
import type { ItemDetail, ItemHistory, ProjectRow } from "@/lib/projects/service";
import { linkSource } from "@/lib/context/rules";
import { StatusChip, StatusMenu } from "./bits";

/**
 * One item beside the list (full screen on a phone): its title, stage,
 * assignee, kind, priority, due date and project, then its description,
 * links and attachments, then comments and history in one thread. Every
 * field saves on its own as it changes.
 */
export function ItemPanel({ item, projects, onClose }: { item: ItemDetail; projects: ProjectRow[]; onClose: () => void }) {
  const { canEdit, team, viewer } = useApp();
  const [, start] = useTransition();
  const attachments = useRef<AttachmentsHandle>(null);
  const save = (patch: Parameters<typeof updateItem>[1], done?: string) =>
    start(async () => {
      const r = await updateItem(item.id, patch);
      if (!r.ok) toast.error(r.error);
      else if (done) toast.success(done);
    });

  return (
    <aside
      aria-label={item.title}
      className="fixed inset-x-0 top-[var(--shell-top)] bottom-[var(--shell-bottom)] z-30 flex flex-col bg-surface lg:static lg:z-auto lg:w-[28rem] lg:shrink-0 lg:border-l lg:border-line xl:w-[32rem]"
      onPaste={(e) => {
        if (!canEdit || (e.target as HTMLElement).closest("[contenteditable=true],input,textarea")) return;
        const list = pastedFiles(e);
        if (!list.length) return;
        e.preventDefault();
        attachments.current?.upload(list);
      }}
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted">
          {projects.find((p) => p.id === item.projectId)?.name} · {projectItemKindLabels[item.kind]}
        </span>
        <Menu>
          <MenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="More actions">
              <EllipsisHorizontalIcon />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem
              icon={<LinkIcon />}
              onSelect={() => {
                void navigator.clipboard.writeText(`${location.origin}${itemPath(item.id)}`).then(() => toast.success("Link copied"));
              }}
            >
              Copy link
            </MenuItem>
            {canEdit && mayDeleteItem(viewer, item) ? (
              <>
                <MenuSeparator />
                <MenuItem
                  destructive
                  icon={<TrashIcon />}
                  onSelect={() => {
                    if (!confirm(`Delete ${item.title}? Its comments and attachments go too. This can't be undone.`)) return;
                    start(async () => {
                      const r = await deleteItem(item.id);
                      if (!r.ok) return void toast.error(r.error);
                      toast.success("Item deleted");
                      onClose();
                    });
                  }}
                >
                  Delete item
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close">
          <XMarkIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scroll-thin">
        <Title item={item} onSave={(title) => save({ title })} />

        <dl className="mt-3 grid grid-cols-[6.5rem_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
          <dt className="text-muted">Stage</dt>
          <dd>
            <StatusMenu
              value={item.status}
              disabled={!canEdit}
              onChange={(status) => save({ status }, `Moved to ${projectItemStatusLabels[status]}`)}
              trigger={
                <button type="button" aria-label={`Stage: ${projectItemStatusLabels[item.status]}. Change it`} className="rounded-md focus-visible:outline-2 focus-visible:outline-ring">
                  <StatusChip status={item.status} />
                </button>
              }
            />
          </dd>
          <dt className="text-muted">
            <label htmlFor="item-assignee">Assignee</label>
          </dt>
          <dd>
            <Select id="item-assignee" disabled={!canEdit} value={item.assigneeId ?? ""} onChange={(e) => save({ assigneeId: e.target.value || null })} className="[&_select]:h-8 [&_select]:text-[13px]">
              <option value="">No one</option>
              {team
                .filter((m) => m.active || m.id === item.assigneeId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === viewer.id ? `${m.name} (you)` : m.name}
                  </option>
                ))}
            </Select>
          </dd>
          <dt className="text-muted">
            <label htmlFor="item-kind">Kind</label>
          </dt>
          <dd>
            <Select id="item-kind" disabled={!canEdit} value={item.kind} onChange={(e) => save({ kind: e.target.value as (typeof projectItemKinds)[number] })} className="[&_select]:h-8 [&_select]:text-[13px]">
              {projectItemKinds.map((k) => (
                <option key={k} value={k}>
                  {projectItemKindLabels[k]}
                </option>
              ))}
            </Select>
          </dd>
          <dt className="text-muted">
            <label htmlFor="item-priority">Priority</label>
          </dt>
          <dd>
            <Select id="item-priority" disabled={!canEdit} value={item.priority} onChange={(e) => save({ priority: e.target.value as (typeof projectItemPriorities)[number] })} className="[&_select]:h-8 [&_select]:text-[13px]">
              {projectItemPriorities.map((k) => (
                <option key={k} value={k}>
                  {projectItemPriorityLabels[k]}
                </option>
              ))}
            </Select>
          </dd>
          <dt className="text-muted">
            <label htmlFor="item-due">Due</label>
          </dt>
          <dd className="flex items-center gap-1">
            <Input id="item-due" type="date" disabled={!canEdit} value={item.dueOn ?? ""} onChange={(e) => save({ dueOn: e.target.value || null })} className="h-8 text-[13px]" />
            {item.dueOn && canEdit ? (
              <Button size="icon-sm" variant="ghost" onClick={() => save({ dueOn: null })} aria-label="Clear the due date">
                <XMarkIcon />
              </Button>
            ) : null}
          </dd>
          <dt className="text-muted">
            <label htmlFor="item-project">Project</label>
          </dt>
          <dd>
            <Select
              id="item-project"
              disabled={!canEdit}
              value={item.projectId}
              onChange={(e) => save({ projectId: e.target.value }, `Moved to ${projects.find((p) => p.id === e.target.value)?.name ?? "another project"}`)}
              className="[&_select]:h-8 [&_select]:text-[13px]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.emoji ? `${p.emoji} ` : ""}
                  {p.name}
                </option>
              ))}
            </Select>
          </dd>
        </dl>

        <Description item={item} onSave={(body) => save({ body }, "Description saved")} />
        <Links item={item} onSave={(links) => save({ links })} />
        <div className="mt-5">
          <Attachments handle={attachments} files={item.fileList} place={{ origin: "project", projectItemId: item.id }} canAdd={canEdit} />
        </div>
        <Thread item={item} />
      </div>
      {canEdit ? <CommentBox itemId={item.id} /> : null}
    </aside>
  );
}

function Title({ item, onSave }: { item: ItemDetail; onSave: (title: string) => void }) {
  const { canEdit } = useApp();
  const [title, setTitle] = useState(item.title);
  const commit = () => {
    const t = title.trim();
    if (!t) return setTitle(item.title);
    if (t !== item.title) onSave(t);
  };
  if (!canEdit) return <h2 className="text-[18px] leading-snug font-semibold break-words text-primary">{item.title}</h2>;
  return (
    <textarea
      aria-label="Title"
      value={title}
      maxLength={MAX_ITEM_TITLE}
      rows={1}
      onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
        if (e.key === "Escape") setTitle(item.title);
      }}
      className="field-sizing-content -mx-1.5 w-[calc(100%+0.75rem)] resize-none rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[18px] leading-snug font-semibold text-primary hover:border-line focus:border-ring focus:outline-none"
    />
  );
}

function Description({ item, onSave }: { item: ItemDetail; onSave: (body: string | null) => void }) {
  const { canEdit } = useApp();
  const mentions = useMentionOptions();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.body ?? "");
  return (
    <section className="mt-5">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-label">Description</h3>
        {canEdit && !editing && item.body ? (
          <Button size="sm" variant="ghost" className="-mr-2" onClick={() => (setDraft(item.body ?? ""), setEditing(true))}>
            Edit
          </Button>
        ) : null}
      </div>
      {editing ? (
        <>
          <RichText value={draft} onChange={setDraft} autoFocus mentions={mentions} minHeight={120} placeholder="What it is, why it matters, how to check it's done" onSubmit={() => (onSave(draft || null), setEditing(false))} />
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={() => (onSave(draft || null), setEditing(false))}>
              Save
            </Button>
          </div>
        </>
      ) : item.body ? (
        <div className="prose-crm text-[13.5px]" dangerouslySetInnerHTML={{ __html: item.body }} />
      ) : canEdit ? (
        <button type="button" onClick={() => (setDraft(""), setEditing(true))} className="w-full rounded-md border border-dashed border-line px-3 py-2.5 text-left text-[13px] text-faint hover:border-line-strong hover:text-muted">
          Add a description: what it is, steps to reproduce, what done looks like
        </button>
      ) : (
        <p className="text-[13px] text-muted">No description.</p>
      )}
    </section>
  );
}

function Links({ item, onSave }: { item: ItemDetail; onSave: (links: { url: string; label: string | null }[]) => void }) {
  const { canEdit } = useApp();
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    onSave([...item.links, { url: url.trim(), label: label.trim() || null }]);
    setUrl("");
    setLabel("");
    setAdding(false);
  };
  if (!canEdit && !item.links.length) return null;
  return (
    <section className="mt-5">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-label">Links</h3>
        {canEdit && !adding ? (
          <Button size="sm" variant="ghost" className="-mr-2" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add link
          </Button>
        ) : null}
      </div>
      {item.links.length ? (
        <ul className="flex flex-col">
          {item.links.map((l) => (
            <li key={l.url} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-sunken">
              <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary hover:underline">
                {l.label ?? l.url.replace(/^https?:\/\/(www\.)?/, "")}
              </a>
              <span className="shrink-0 text-[12px] text-muted">{linkSource(l.url)}</span>
              {canEdit ? (
                <button type="button" onClick={() => onSave(item.links.filter((x) => x.url !== l.url))} className="rounded-full p-0.5 text-faint opacity-0 group-hover:opacity-100 hover:text-error focus:opacity-100 pointer-coarse:opacity-100" aria-label={`Remove the link to ${l.label ?? l.url}`}>
                  <XMarkIcon className="size-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : !adding ? (
        <p className="text-[12.5px] text-muted">A pull request, a design, a doc: anything that goes with it.</p>
      ) : null}
      {adding ? (
        <form onSubmit={add} className="mt-1 flex flex-col gap-2 rounded-md border border-line p-2 sm:flex-row">
          <Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/…" aria-label="Web address" className="h-8 flex-[2] text-[13px]" />
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" aria-label="Label" maxLength={120} className="h-8 flex-1 text-[13px]" />
          <div className="flex gap-2">
            <Button size="sm" type="submit" variant="primary">
              Add
            </Button>
            <Button size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** Comments and history in one thread, oldest first. */
function Thread({ item }: { item: ItemDetail }) {
  const { member, workspace, viewer, isAdmin, canEdit } = useApp();
  const tz = workspace.timezone;
  const [, start] = useTransition();
  const entries = [
    ...item.commentList.map((c) => ({ kind: "comment" as const, at: new Date(c.createdAt).getTime(), c })),
    ...item.history.flatMap((h) => (describe(h, member) ? [{ kind: "event" as const, at: new Date(h.createdAt).getTime(), h }] : [])),
  ].sort((a, b) => a.at - b.at);
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-label">Activity</h3>
      <ol className="flex flex-col gap-3">
        {entries.map((e) =>
          e.kind === "event" ? (
            <li key={e.h.id} className="flex items-start gap-2 pl-1 text-[12.5px] text-muted">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-line-strong" aria-hidden />
              <span className="min-w-0">
                <span className="font-medium text-secondary">{member(e.h.userId)?.name ?? "Someone"}</span> {describe(e.h, member)}{" "}
                <time dateTime={new Date(e.h.createdAt).toISOString()} title={formatFull(e.h.createdAt, tz)} className="text-faint" suppressHydrationWarning>
                  · {formatDateTime(e.h.createdAt, tz)}
                </time>
              </span>
            </li>
          ) : (
            <li key={e.c.id} className="group flex gap-2.5">
              <Avatar name={member(e.c.userId)?.name ?? "Someone"} size="md" />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-2">
                  <span className="text-[13px] font-semibold text-primary">{member(e.c.userId)?.name ?? "Someone"}</span>
                  {e.c.via ? <span className="text-[12px] text-muted">via {e.c.via}</span> : null}
                  <time dateTime={new Date(e.c.createdAt).toISOString()} title={formatFull(e.c.createdAt, tz)} className="text-[11.5px] text-faint" suppressHydrationWarning>
                    {formatDateTime(e.c.createdAt, tz)}
                  </time>
                  {canEdit && (e.c.userId === viewer.id || isAdmin) ? (
                    <button
                      type="button"
                      className="ml-auto rounded p-0.5 text-faint opacity-0 group-hover:opacity-100 hover:text-error focus:opacity-100 pointer-coarse:opacity-100"
                      aria-label="Delete comment"
                      onClick={() => {
                        if (!confirm("Delete this comment?")) return;
                        start(async () => {
                          const r = await deleteComment(e.c.id);
                          if (!r.ok) toast.error(r.error);
                        });
                      }}
                    >
                      <TrashIcon className="size-3.5" />
                    </button>
                  ) : null}
                </p>
                <div className="prose-crm mt-0.5 rounded-lg bg-sunken px-3 py-2 text-[13.5px]" dangerouslySetInnerHTML={{ __html: e.c.body }} />
              </div>
            </li>
          ),
        )}
      </ol>
      {!item.commentList.length ? <p className="mt-3 text-[12.5px] text-muted">No comments yet. Ask a question, share progress, or @mention a teammate.</p> : null}
    </section>
  );
}

/** A history entry as a sentence after the teammate's name, or null for ones not worth showing. */
function describe(h: ItemHistory, member: (id: string | null) => { name: string } | undefined): string | null {
  if (h.action === "created") return "added this";
  if (h.action === "file_added") return `attached ${String(h.data.name ?? "a file")}`;
  if (h.action === "file_deleted") return `removed ${String(h.data.name ?? "a file")}`;
  if (h.action !== "updated") return null;
  const changes = (h.data.changes ?? []) as { field: string; to: unknown; fromLabel?: string | null; toLabel?: string | null }[];
  const parts = changes.map((c) => {
    switch (c.field) {
      case "status":
        return `moved it to ${c.toLabel ?? projectItemStatusLabels[c.to as ProjectItemStatus]}`;
      case "assigneeId":
        return c.to ? `assigned it to ${member(c.to as string)?.name ?? "a former teammate"}` : "unassigned it";
      case "dueOn":
        return c.to ? `set it due ${formatDateOnly(c.to as string, "UTC")}` : "cleared the due date";
      case "priority":
        return `set priority to ${c.toLabel ?? c.to}`;
      case "kind":
        return `made it a ${(c.toLabel ?? String(c.to)).toLowerCase()}`;
      case "projectId":
        return `moved it to ${c.toLabel ?? "another project"}`;
      case "title":
        return "renamed it";
      case "body":
        return "edited the description";
      case "links":
        return "changed the links";
      default:
        return null;
    }
  });
  const said = parts.filter(Boolean);
  return said.length ? said.join(", ") : null;
}

function CommentBox({ itemId }: { itemId: string }) {
  const mentions = useMentionOptions();
  const editor = useRef<RichTextHandle>(null);
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  const post = () => {
    if (!body.trim() || pending) return;
    start(async () => {
      const r = await addComment(itemId, body);
      if (!r.ok) return void toast.error(r.error);
      editor.current?.clear();
      setBody("");
    });
  };
  // Clear of the agent button in the corner on desktop, as the team chat composer is.
  return (
    <div className="border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pr-[5.25rem]">
      <RichText handle={editor} value={body} onChange={setBody} onSubmit={post} mentions={mentions} toolbar={false} minHeight={44} placeholder="Comment, or @mention a teammate" />
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="hidden text-fine sm:inline">⌘ Enter to post</span>
        <Button size="sm" variant="primary" onClick={post} loading={pending} disabled={!body.trim()}>
          Comment
        </Button>
      </div>
    </div>
  );
}
