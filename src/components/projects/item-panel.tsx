"use client";

import clsx from "clsx";
import { useRef, useState, useTransition, type DragEvent, type RefObject } from "react";
import { ArrowTopRightOnSquareIcon, EllipsisHorizontalIcon, LinkIcon, PaperClipIcon, TrashIcon, XMarkIcon } from "@heroicons/react/20/solid";
import { addComment, deleteComment, deleteItem, updateItem } from "@/actions/projects";
import { useApp, useDictationOn } from "@/components/app-context";
import { Dictation } from "@/components/dictation/dictation";
import { Attachments, pastedFiles, type AttachmentsHandle } from "@/components/files/attachments";
import { useUploader } from "@/components/files/files-panel";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { useMentionOptions } from "@/components/ui/mention-menu";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { RichText, type RichTextHandle } from "@/components/ui/rich-text";
import { toast } from "@/components/ui/toast";
import { projectItemKindLabels, projectItemKinds, projectItemPriorities, projectItemPriorityLabels, projectItemStatusLabels, type ProjectItemStatus } from "@/lib/constants";
import { formatDateOnly, formatDateTime, formatFull } from "@/lib/format";
import { itemPath, mayDeleteItem, MAX_ITEM_ATTACHMENTS, MAX_ITEM_TITLE, type ItemLink } from "@/lib/projects/rules";
import type { ItemDetail, ItemHistory, ProjectRow } from "@/lib/projects/service";
import { linkSource } from "@/lib/context/rules";
import { StatusChip, StatusMenu } from "./bits";

/**
 * One item beside the list (full screen on a phone): its title, stage,
 * assignee, kind, priority, due date and project, then its description (with
 * its links and attachments in the same box), then comments and history in
 * one thread, newest first. Every field saves on its own as it changes.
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

        <Description item={item} files={attachments} onSave={(body) => save({ body }, "Description saved")} onLinks={(links) => save({ links })} />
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

/** Drag-and-drop of files onto an area: whether files are over it, and the handlers that take them. */
function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!enabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!enabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        onFiles([...e.dataTransfer.files]);
      },
    },
  };
}

/** "Attach" in a text box's toolbar: worded, so it reads apart from the link button beside it. */
function AttachButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <Button size="sm" variant="ghost" className="h-7" onClick={onClick} disabled={disabled} title={label}>
      <PaperClipIcon />
      Attach
    </Button>
  );
}

/**
 * The description: its text, then the links and files that go with it, all in
 * one box. Links go in the text (the toolbar's link button); files go in with
 * the paperclip, by dropping them on the box or by pasting a screenshot, while
 * editing or any time after, up to MAX_ITEM_ATTACHMENTS.
 */
function Description({ item, files, onSave, onLinks }: { item: ItemDetail; files: RefObject<AttachmentsHandle | null>; onSave: (body: string | null) => void; onLinks: (links: ItemLink[]) => void }) {
  const { canEdit } = useApp();
  const mentions = useMentionOptions();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.body ?? "");
  const full = item.fileList.length >= MAX_ITEM_ATTACHMENTS;
  const attachLabel = full ? `${MAX_ITEM_ATTACHMENTS} attachments at most. Remove one to add another` : "Attach files";
  const drop = useFileDrop(canEdit, (list) => files.current?.upload(list));
  const edit = () => (setDraft(item.body ?? ""), setEditing(true));
  const save = () => (onSave(draft || null), setEditing(false));

  const extras = (
    <>
      <LinkList links={item.links} onRemove={canEdit ? (url) => onLinks(item.links.filter((x) => x.url !== url)) : undefined} />
      <Attachments
        handle={files}
        header={false}
        files={item.fileList}
        place={{ origin: "project", projectItemId: item.id }}
        canAdd={canEdit}
        max={MAX_ITEM_ATTACHMENTS}
        empty={editing ? `Drop files or paste a screenshot here, or use Attach. Up to ${MAX_ITEM_ATTACHMENTS}.` : null}
      />
    </>
  );
  const hasExtras = item.links.length > 0 || item.fileList.length > 0;

  return (
    <section
      aria-label="Description"
      className={clsx("mt-5 rounded-lg", drop.over && "bg-accent-soft ring-2 ring-accent")}
      {...drop.handlers}
      onPaste={(e) => {
        // A screenshot pasted while writing goes with the description, not into the text.
        if (!canEdit) return;
        const list = pastedFiles(e);
        if (!list.length) return;
        e.preventDefault();
        e.stopPropagation();
        files.current?.upload(list);
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-1">
        <h3 className="text-label">Description</h3>
        {canEdit && !editing ? (
          <div className="-mr-2 flex items-center gap-0.5">
            <AttachButton onClick={() => files.current?.pick()} disabled={full} label={attachLabel} />
            {item.body ? (
              <Button size="sm" variant="ghost" onClick={edit}>
                Edit
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {editing ? (
        <>
          <RichText
            value={draft}
            onChange={setDraft}
            autoFocus
            mentions={mentions}
            minHeight={120}
            dictation
            actions={<AttachButton onClick={() => files.current?.pick()} disabled={full} label={attachLabel} />}
            placeholder="What it is, why it matters, how to check it's done"
            onSubmit={save}
            footer={extras}
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={save}>
              Save
            </Button>
          </div>
        </>
      ) : (
        <>
          {item.body ? (
            <div className="prose-crm text-[13.5px]" dangerouslySetInnerHTML={{ __html: item.body }} />
          ) : canEdit ? (
            <button type="button" onClick={edit} className="w-full rounded-md border border-dashed border-line px-3 py-2.5 text-left text-[13px] text-faint hover:border-line-strong hover:text-muted">
              Add a description: what it is, steps to reproduce, what done looks like. Links and files go in here too.
            </button>
          ) : !hasExtras ? (
            <p className="text-[13px] text-muted">No description.</p>
          ) : null}
          {/* Always mounted, so the paperclip, a drop or a paste can add a file with nothing attached yet. */}
          <div className={clsx(hasExtras && "mt-3 border-t border-line pt-3")}>{extras}</div>
        </>
      )}
    </section>
  );
}

/**
 * Web addresses kept on the item outside its text: ones added before links
 * went into the description, and ones the API or agent adds. New links from
 * the browser go in the text.
 */
function LinkList({ links, onRemove }: { links: ItemLink[]; onRemove?: (url: string) => void }) {
  if (!links.length) return null;
  return (
    <ul className="mb-2 flex flex-col" aria-label="Links">
      {links.map((l) => (
        <li key={l.url} className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-sunken">
          <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
          <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary hover:underline">
            {l.label ?? l.url.replace(/^https?:\/\/(www\.)?/, "")}
          </a>
          <span className="shrink-0 text-[12px] text-muted">{linkSource(l.url)}</span>
          {onRemove ? (
            <button type="button" onClick={() => onRemove(l.url)} className="rounded-full p-0.5 text-faint opacity-0 group-hover:opacity-100 hover:text-error focus:opacity-100 pointer-coarse:opacity-100" aria-label={`Remove the link to ${l.label ?? l.url}`}>
              <XMarkIcon className="size-4" />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Comments and history in one thread, newest first. */
function Thread({ item }: { item: ItemDetail }) {
  const { member, workspace, viewer, isAdmin, canEdit } = useApp();
  const tz = workspace.timezone;
  const [, start] = useTransition();
  const entries = [
    ...item.commentList.map((c) => ({ kind: "comment" as const, at: new Date(c.createdAt).getTime(), c })),
    ...item.history.flatMap((h) => (describe(h, member) ? [{ kind: "event" as const, at: new Date(h.createdAt).getTime(), h }] : [])),
  ].sort((a, b) => b.at - a.at);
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
                {e.c.body ? <div className="prose-crm mt-0.5 rounded-lg bg-sunken px-3 py-2 text-[13.5px]" dangerouslySetInnerHTML={{ __html: e.c.body }} /> : null}
                {e.c.files.length ? (
                  <div className="mt-1.5">
                    <Attachments header={false} files={e.c.files} place={{ origin: "project", projectItemId: item.id, projectCommentId: e.c.id }} canAdd={canEdit && e.c.userId === viewer.id} max={MAX_ITEM_ATTACHMENTS} empty={null} />
                  </div>
                ) : null}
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
  // A comment's files show with the comment.
  if (h.data.commentId) return null;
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

/**
 * Writes a comment: text (typed or dictated), files (the paperclip, a drop or
 * a pasted screenshot), or both. The comment is posted first, then its files
 * are uploaded with its id.
 */
function CommentBox({ itemId }: { itemId: string }) {
  const mentions = useMentionOptions();
  const speak = useDictationOn();
  const editor = useRef<RichTextHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uploader = useUploader({ origin: "project", projectItemId: itemId });
  const [body, setBody] = useState("");
  const [attached, setAttached] = useState<File[]>([]);
  const [pending, start] = useTransition();
  const attach = (list: File[]) => {
    const room = MAX_ITEM_ATTACHMENTS - attached.length;
    if (list.length > room) toast.error(`A comment can hold ${MAX_ITEM_ATTACHMENTS} files at most. ${room ? "The rest weren't added." : "Remove one to add another."}`);
    if (room > 0) setAttached((a) => [...a, ...list.slice(0, room)]);
  };
  const drop = useFileDrop(true, attach);
  const ready = !!body.trim() || attached.length > 0;
  const post = () => {
    if (!ready || pending) return;
    start(async () => {
      const r = await addComment(itemId, body, attached.length > 0);
      if (!r.ok) return void toast.error(r.error);
      if (attached.length) {
        const ok = await uploader.run(attached, { projectCommentId: r.data.id });
        // Nothing to say and nothing uploaded: take the empty comment back, and keep the files to try again.
        if (!ok && !body.trim()) {
          await deleteComment(r.data.id);
          return;
        }
      }
      editor.current?.clear();
      setBody("");
      setAttached([]);
    });
  };
  // Clear of the agent button in the corner on desktop, as the team chat composer is.
  return (
    <div
      className={clsx("border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pr-[5.25rem]", drop.over && "bg-accent-soft")}
      {...drop.handlers}
      onPaste={(e) => {
        const list = pastedFiles(e);
        if (!list.length) return;
        e.preventDefault();
        e.stopPropagation();
        attach(list);
      }}
    >
      {/* No toolbar row over the text: the microphone sits with Attach below. */}
      <RichText handle={editor} value={body} onChange={setBody} onSubmit={post} mentions={mentions} toolbar={false} minHeight={44} placeholder="Comment, or @mention a teammate" />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          attach([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" className="-ml-2 h-7" onClick={() => picker.current?.click()} disabled={attached.length >= MAX_ITEM_ATTACHMENTS}>
          <PaperClipIcon />
          Attach
        </Button>
        {speak ? <Dictation onText={(text) => editor.current?.dictate(text)} /> : null}
        {attached.map((f, i) => (
          <span key={`${f.name}-${i}`} className="inline-flex h-7 max-w-48 items-center gap-1 rounded-full border border-line bg-sunken pr-1 pl-2.5 text-[12px] text-secondary">
            <span className="truncate">{f.name}</span>
            <button type="button" onClick={() => setAttached((list) => list.filter((_, j) => j !== i))} className="rounded-full p-0.5 text-faint hover:text-primary" aria-label={`Don't attach ${f.name}`}>
              <XMarkIcon className="size-3.5" />
            </button>
          </span>
        ))}
        {uploader.uploads.length ? <span className="text-[12px] text-muted">Uploading {uploader.uploads.length === 1 ? uploader.uploads[0].name : `${uploader.uploads.length} files`}…</span> : null}
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-fine sm:inline">⌘ Enter to post</span>
          <Button size="sm" variant="primary" onClick={post} loading={pending} disabled={!ready}>
            Comment
          </Button>
        </div>
      </div>
    </div>
  );
}
