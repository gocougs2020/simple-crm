"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import {
  ArrowTopRightOnSquareIcon,
  ChatBubbleBottomCenterTextIcon,
  ClipboardDocumentIcon,
  DocumentTextIcon,
  EllipsisHorizontalIcon,
  LinkIcon,
  MegaphoneIcon,
  PaperClipIcon,
  PencilSquareIcon,
  PlayCircleIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import { BookOpenIcon, Squares2X2Icon } from "@heroicons/react/24/outline";
import { addEntry, createTopic, deleteEntry, deleteTopic, getEntry, topicMarkdown, updateEntry, updateTopic } from "@/actions/context";
import { useApp } from "@/components/app-context";
import { Attachments, pastedFiles } from "@/components/files/attachments";
import { uploadFile } from "@/components/files/upload";
import { PageHeader } from "@/components/shell/app-shell";
import { FilterTabs, SearchBox, Toolbar } from "@/components/table/toolbar";
import { useListParams } from "@/components/table/use-params";
import { Avatar } from "@/components/ui/avatar";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { RichText, type RichTextHandle } from "@/components/ui/rich-text";
import { toast } from "@/components/ui/toast";
import { contextEntryKindLabels, contextEntryKinds, type ContextEntryKind } from "@/lib/constants";
import { kindForUrl, linkSource, videoEmbed } from "@/lib/context/rules";
import type { EntryRow, TopicRow } from "@/lib/context/service";
import { dayKey, formatDay, formatDateTime, formatFull, formatNumber } from "@/lib/format";

const kindIcons: Record<ContextEntryKind, typeof MegaphoneIcon> = {
  update: MegaphoneIcon,
  note: DocumentTextIcon,
  link: LinkIcon,
  video: PlayCircleIcon,
  transcript: ChatBubbleBottomCenterTextIcon,
  file: PaperClipIcon,
};

const kindHints: Record<ContextEntryKind, string> = {
  update: "What changed: shipped, fixed, decided",
  note: "Background, plans, how something works",
  link: "A pull request, doc, design or page",
  video: "A Loom, YouTube or Vimeo walkthrough",
  transcript: "A Granola, Zoom or Meet transcript",
  file: "Screenshots, specs, exports",
};

/**
 * The Context page: topics down the side (a product, a codebase, the website),
 * and the selected one's feed of updates, notes, links, videos, transcripts
 * and files, newest first. Everything here is what the agent and AI tools
 * (MCP, the API) read to catch up, and "Copy for AI" hands a topic to any
 * other tool as one Markdown document.
 */
export function ContextView({ topics, topic, kind, q, entries, more, shown }: { topics: TopicRow[]; topic: string; kind: ContextEntryKind | null; q: string; entries: EntryRow[]; more: boolean; shown: number }) {
  const { canEdit, viewer, isAdmin, workspace } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const { set } = useListParams();
  const [, start] = useTransition();
  const [dialog, setDialog] = useState<{ mode: "new" } | { mode: "edit"; topic: TopicRow } | null>(null);
  const current = topics.find((t) => t.id === topic);
  const names = new Map(topics.map((t) => [t.id, t]));
  const tz = workspace.timezone;

  const hrefFor = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    const s = p.toString();
    return s ? `/context?${s}` : "/context";
  };

  const copy = (sinceDays: number | null) =>
    start(async () => {
      if (!current) return;
      const r = await topicMarkdown(current.id, sinceDays);
      if (!r.ok) return void toast.error(r.error);
      await navigator.clipboard.writeText(r.data.markdown);
      toast.success(r.data.entries ? `Copied ${r.data.entries === 1 ? "1 entry" : `${r.data.entries} entries`} as Markdown. Paste it into any AI tool.` : "Copied the topic. It has no entries in that period yet.");
    });

  return (
    <div className="flex h-app flex-col">
      <PageHeader title="Context" sub={<p className="mt-0.5 text-[12.5px] text-muted">Notes, updates, links, videos and transcripts about what the team is building, so people and AI tools can catch up.</p>}>
        {canEdit ? (
          <Button variant="primary" onClick={() => setDialog({ mode: "new" })}>
            <PlusIcon />
            New topic
          </Button>
        ) : null}
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Topics" className="hidden w-60 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line px-2 py-3 scroll-thin lg:flex">
          <NavLink href={hrefFor({ topic: "all", n: null })} active={topic === "all"} icon={<Squares2X2Icon className="size-4 text-faint" />} label="Everything" />
          <p className="mt-3 mb-1 flex items-center justify-between px-2 text-[11px] font-semibold tracking-wide text-faint uppercase">
            Topics
            {canEdit ? (
              <button type="button" onClick={() => setDialog({ mode: "new" })} className="rounded p-0.5 text-faint hover:bg-sunken hover:text-primary" aria-label="New topic">
                <PlusIcon className="size-4" />
              </button>
            ) : null}
          </p>
          {topics.map((t) => (
            <NavLink
              key={t.id}
              href={hrefFor({ topic: t.id, n: null })}
              active={topic === t.id}
              icon={t.emoji ? <span className="w-4 text-center text-[13px] leading-none" aria-hidden>{t.emoji}</span> : <BookOpenIcon className="size-4 text-faint" aria-hidden />}
              label={t.name}
              count={t.entries}
            />
          ))}
          {!topics.length ? <p className="px-2 py-1 text-[12.5px] text-muted">No topics yet.</p> : null}
        </nav>

        <section className="min-h-0 min-w-0 flex-1 overflow-y-auto scroll-thin">
          {!topics.length ? (
            <div className="p-4 lg:p-6">
              <EmptyState
                icon={BookOpenIcon}
                title="No topics yet"
                description="Make a topic for each thing you keep context about, like a product, a codebase or the website. Then add updates, notes, links, videos and transcripts to it."
                action={
                  canEdit ? (
                    <Button variant="primary" onClick={() => setDialog({ mode: "new" })}>
                      <PlusIcon />
                      New topic
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <div className="mx-auto max-w-3xl">
              <div className="flex items-start gap-3 px-4 pt-4 lg:px-6">
                <div className="min-w-0 flex-1">
                  <Select className="mb-2 lg:hidden" aria-label="Topic" value={topic} onChange={(e) => router.push(hrefFor({ topic: e.target.value, n: null }))}>
                    <option value="all">Everything</option>
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.emoji ? `${t.emoji} ` : ""}
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <h2 className="flex items-center gap-2 text-section max-lg:hidden">
                    {current?.emoji ? <span aria-hidden>{current.emoji}</span> : null}
                    {current?.name ?? "Everything"}
                  </h2>
                  {current?.description ? <p className="mt-1 text-[13px] whitespace-pre-line text-muted">{current.description}</p> : !current ? <p className="mt-1 text-[13px] text-muted">The latest from every topic.</p> : null}
                </div>
                {current ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <Menu>
                      <MenuTrigger asChild>
                        <Button size="sm">
                          <ClipboardDocumentIcon />
                          Copy for AI
                        </Button>
                      </MenuTrigger>
                      <MenuContent className="w-60">
                        <MenuLabel>Copy as Markdown</MenuLabel>
                        <MenuItem onSelect={() => copy(7)}>The last 7 days</MenuItem>
                        <MenuItem onSelect={() => copy(30)}>The last 30 days</MenuItem>
                        <MenuItem onSelect={() => copy(null)}>Everything</MenuItem>
                      </MenuContent>
                    </Menu>
                    {canEdit ? (
                      <Menu>
                        <MenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${current.name}`}>
                            <EllipsisHorizontalIcon />
                          </Button>
                        </MenuTrigger>
                        <MenuContent>
                          <MenuItem icon={<PencilSquareIcon />} onSelect={() => setDialog({ mode: "edit", topic: current })}>
                            Edit topic
                          </MenuItem>
                          {current.createdBy === viewer.id || isAdmin ? (
                            <>
                              <MenuSeparator />
                              <MenuItem
                                destructive
                                icon={<TrashIcon />}
                                onSelect={() => {
                                  if (!confirm(current.entries ? `Delete ${current.name} and its ${current.entries === 1 ? "entry" : `${current.entries} entries`}? Their files go too. This can't be undone.` : `Delete ${current.name}?`)) return;
                                  start(async () => {
                                    const r = await deleteTopic(current.id);
                                    if (!r.ok) return void toast.error(r.error);
                                    toast.success(`${current.name} deleted`);
                                    router.push("/context");
                                  });
                                }}
                              >
                                Delete topic
                              </MenuItem>
                            </>
                          ) : null}
                        </MenuContent>
                      </Menu>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {canEdit ? (
                <div className="px-4 pt-4 lg:px-6">
                  <Composer topics={topics} topicId={current?.id ?? null} />
                </div>
              ) : null}

              <Toolbar>
                <FilterTabs param="kind" fallback="" options={[{ value: "", label: "All" }, ...contextEntryKinds.map((k) => ({ value: k, label: `${contextEntryKindLabels[k]}s` }))]} />
                <SearchBox placeholder="Search text, links and transcripts" />
              </Toolbar>

              <div className="px-4 pb-10 lg:px-6">
                {!entries.length ? (
                  <EmptyState
                    variant="subtle"
                    icon={BookOpenIcon}
                    title={q || kind ? "Nothing matches" : "Nothing here yet"}
                    description={q || kind ? "Try other words, or another kind." : canEdit ? "Add the first update above: what changed, a link to the pull request, a video walkthrough or a meeting transcript." : "Updates the team adds show here."}
                  />
                ) : (
                  <ol className="flex flex-col">
                    {entries.map((e, i) => {
                      const newDay = i === 0 || dayKey(entries[i - 1].occurredAt, tz) !== dayKey(e.occurredAt, tz);
                      return (
                        <li key={e.id}>
                          {newDay ? (
                            <p className="sticky top-0 z-10 -mx-1 bg-background/95 px-1 pt-4 pb-2 text-[12px] font-semibold text-muted backdrop-blur" suppressHydrationWarning>
                              {formatDay(e.occurredAt, tz)}
                            </p>
                          ) : null}
                          <EntryCard entry={e} topic={topic === "all" ? names.get(e.topicId) : undefined} topics={topics} />
                        </li>
                      );
                    })}
                  </ol>
                )}
                {more ? (
                  <div className="mt-4 flex justify-center">
                    <Button onClick={() => set({ n: String(shown + 50) })}>Show older entries</Button>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </section>
      </div>
      {dialog ? <TopicDialog topic={dialog.mode === "edit" ? dialog.topic : null} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function NavLink({ href, active, icon, label, count }: { href: string; active: boolean; icon: React.ReactNode; label: string; count?: number }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={clsx("flex h-8 items-center gap-2 rounded-md px-2 text-[13.5px] font-medium transition-colors", active ? "bg-accent-soft text-accent-soft-foreground" : "text-secondary hover:bg-sunken hover:text-primary")}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? <span className="text-[12px] text-faint tabular-nums">{count}</span> : null}
    </Link>
  );
}

type Draft = { kind: ContextEntryKind; title: string; body: string; url: string; transcript: string; day: string };

const today = () => new Date().toLocaleDateString("en-CA");
const emptyDraft = (kind: ContextEntryKind = "update"): Draft => ({ kind, title: "", body: "", url: "", transcript: "", day: today() });

/** A day picked in the form, as a time: midday in the browser, so it lands on that day wherever it's read. A day of today keeps the current time. */
function dayToIso(day: string) {
  if (!day || day === today()) return null;
  return new Date(`${day}T12:00:00`).toISOString();
}

/** The fields for an entry, shown for its kind: a web address for links, videos and transcripts; rich text for most; a big box for a transcript. */
function EntryFields({ draft, setDraft, editor }: { draft: Draft; setDraft: (d: Draft) => void; editor?: React.Ref<RichTextHandle> }) {
  const needsUrl = draft.kind === "link" || draft.kind === "video" || draft.kind === "transcript";
  const embed = draft.kind === "video" ? videoEmbed(draft.url) : null;
  return (
    <div className="flex flex-col gap-2.5">
      <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder={draft.kind === "transcript" ? "What the meeting was (optional)" : "Title (optional)"} aria-label="Title" maxLength={200} />
      {needsUrl ? (
        <div>
          <Input
            value={draft.url}
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            onBlur={() => {
              // A pasted YouTube or Loom address in a link entry is a video.
              if (draft.kind === "link" && draft.url && kindForUrl(draft.url) === "video") setDraft({ ...draft, kind: "video" });
            }}
            placeholder={draft.kind === "video" ? "https://www.loom.com/share/…" : draft.kind === "transcript" ? "Link to it, like the Granola note (optional)" : "https://…"}
            aria-label="Web address"
            inputMode="url"
          />
          {draft.kind === "video" && draft.url && !embed ? <p className="mt-1 text-fine">This one opens in a new tab. YouTube, Loom and Vimeo videos play right on the page.</p> : null}
        </div>
      ) : null}
      {draft.kind === "transcript" ? (
        <Textarea
          value={draft.transcript}
          onChange={(e) => setDraft({ ...draft, transcript: e.target.value })}
          placeholder="Paste the transcript"
          aria-label="Transcript"
          rows={8}
          className="font-mono text-[12.5px] leading-relaxed"
        />
      ) : null}
      <RichText
        handle={editor}
        value={draft.body}
        onChange={(body) => setDraft({ ...draft, body })}
        minHeight={draft.kind === "transcript" || draft.kind === "file" ? 44 : 88}
        placeholder={draft.kind === "transcript" ? "Your summary or takeaways (optional)" : draft.kind === "link" || draft.kind === "video" ? "What it is and why it matters (optional)" : draft.kind === "file" ? "What these files are (optional)" : kindHints[draft.kind]}
      />
    </div>
  );
}

/**
 * Adds an entry: pick its kind, write or paste, attach files, post. Files are
 * uploaded once the entry exists, so it's saved even if an upload fails.
 */
function Composer({ topics, topicId }: { topics: TopicRow[]; topicId: string | null }) {
  const { services } = useApp();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [target, setTarget] = useState(topicId ?? topics[0]?.id ?? "");
  const [staged, setStaged] = useState<File[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [progress, setProgress] = useState<string | null>(null);
  const editor = useRef<RichTextHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const topic = topicId ?? target;

  const post = (e?: FormEvent) => {
    e?.preventDefault();
    if (!topic) return void toast.error("Pick a topic first.");
    start(async () => {
      const r = await addEntry({ topicId: topic, kind: draft.kind, title: draft.title || null, body: draft.body || null, url: draft.url || null, transcript: draft.transcript || null, occurredAt: dayToIso(draft.day) }, staged.length > 0);
      if (!r.ok) return void toast.error(r.error);
      let failed = 0;
      for (const [i, f] of staged.entries()) {
        setProgress(`Uploading ${i + 1} of ${staged.length}`);
        try {
          await uploadFile(f, { origin: "context", contextEntryId: r.data.id }, services.blob);
        } catch (err) {
          failed++;
          toast.error((err as Error).message);
        }
      }
      setProgress(null);
      toast.success(failed ? "Added. Some files didn't upload: attach them to the entry again." : `${contextEntryKindLabels[draft.kind]} added`);
      editor.current?.clear();
      setDraft(emptyDraft(draft.kind));
      setStaged([]);
      setOpen(false);
    });
  };

  if (!open) {
    return (
      <div className="rounded-xl border border-line bg-surface p-2 shadow-sm">
        <button type="button" onClick={() => setOpen(true)} className="w-full rounded-md px-2 py-2 text-left text-[14px] text-faint hover:bg-sunken/60">
          Add an update, note, link, video or transcript…
        </button>
        <div className="mt-1 flex flex-wrap gap-1 px-1">
          {contextEntryKinds.map((k) => {
            const Icon = kindIcons[k];
            return (
              <button key={k} type="button" onClick={() => (setDraft(emptyDraft(k)), setOpen(true))} className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted hover:bg-sunken hover:text-primary pointer-coarse:h-9">
                <Icon className="size-4 text-faint" aria-hidden />
                {contextEntryKindLabels[k]}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={post}
      onPaste={(e) => {
        const list = pastedFiles(e);
        if (!list.length || (e.target as HTMLElement).closest("[contenteditable=true]")) return;
        e.preventDefault();
        setStaged((s) => [...s, ...list]);
      }}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setStaged((s) => [...s, ...e.dataTransfer.files]);
      }}
      className="rounded-xl border border-line bg-surface p-3 shadow-sm"
    >
      <div className="mb-3 flex flex-wrap items-center gap-1" role="tablist" aria-label="Kind">
        {contextEntryKinds.map((k) => {
          const Icon = kindIcons[k];
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={draft.kind === k}
              onClick={() => setDraft({ ...draft, kind: k })}
              className={clsx("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium transition-colors pointer-coarse:h-9", draft.kind === k ? "bg-accent-soft text-accent-soft-foreground" : "text-muted hover:bg-sunken hover:text-primary")}
            >
              <Icon className="size-4" aria-hidden />
              {contextEntryKindLabels[k]}
            </button>
          );
        })}
      </div>
      <p className="-mt-1 mb-2 text-fine">{kindHints[draft.kind]}</p>
      <EntryFields draft={draft} setDraft={setDraft} editor={editor} />
      {staged.length ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Files to attach">
          {staged.map((f, i) => (
            <li key={`${f.name}-${i}`} className="inline-flex h-7 max-w-64 items-center gap-1.5 rounded-full border border-line bg-sunken pr-1 pl-2.5 text-[12px] text-secondary">
              <PaperClipIcon className="size-3.5 shrink-0 text-faint" aria-hidden />
              <span className="truncate">{f.name}</span>
              <button type="button" onClick={() => setStaged((s) => s.filter((_, j) => j !== i))} className="rounded-full p-0.5 text-faint hover:bg-surface hover:text-primary" aria-label={`Don't attach ${f.name}`}>
                <XMarkIcon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && (setStaged((s) => [...s, ...e.target.files!]), (e.target.value = ""))} />
        <Button size="sm" variant="ghost" onClick={() => fileInput.current?.click()}>
          <PaperClipIcon />
          Attach files
        </Button>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
          <span>When</span>
          <Input type="date" value={draft.day} max={today()} onChange={(e) => setDraft({ ...draft, day: e.target.value })} className="h-8 w-auto text-[13px]" />
        </label>
        {!topicId ? (
          <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Topic" className="w-48 [&_select]:h-8 [&_select]:text-[13px]">
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.emoji ? `${t.emoji} ` : ""}
                {t.name}
              </option>
            ))}
          </Select>
        ) : null}
        <span className="flex-1" />
        {progress ? <span className="text-fine">{progress}</span> : null}
        <Button size="sm" onClick={() => (setOpen(false), setDraft(emptyDraft()), setStaged([]))}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" loading={pending}>
          Add {contextEntryKindLabels[draft.kind].toLowerCase()}
        </Button>
      </div>
    </form>
  );
}

function EntryCard({ entry: e, topic, topics }: { entry: EntryRow; topic?: TopicRow; topics: TopicRow[] }) {
  const { member, workspace, canEdit, viewer, isAdmin } = useApp();
  const tz = workspace.timezone;
  const [, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [transcript, setTranscript] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const Icon = kindIcons[e.kind];
  const author = member(e.createdBy)?.name ?? "Someone";
  const mine = canEdit && (e.createdBy === viewer.id || isAdmin);
  const embed = e.kind === "video" ? videoEmbed(e.url) : null;

  const showTranscript = async () => {
    if (transcript !== undefined) return setTranscript(undefined);
    setLoading(true);
    const r = await getEntry(e.id);
    setLoading(false);
    if (!r.ok) return void toast.error(r.error);
    setTranscript(r.data.transcript);
  };

  return (
    <article id={`e-${e.id}`} className="group mb-3 rounded-xl border border-line bg-surface p-3.5 shadow-sm">
      <header className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-sunken text-muted" title={contextEntryKindLabels[e.kind]}>
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] leading-snug font-semibold break-words text-primary">{e.title || contextEntryKindLabels[e.kind]}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted">
            <Avatar name={author} size="xs" />
            <span>{author}</span>
            {e.via ? <span>via {e.via}</span> : null}
            <span aria-hidden>·</span>
            <time dateTime={new Date(e.occurredAt).toISOString()} title={formatFull(e.occurredAt, tz)} suppressHydrationWarning>
              {formatDateTime(e.occurredAt, tz)}
            </time>
            {topic ? (
              <>
                <span aria-hidden>·</span>
                <Link href={`/context?topic=${topic.id}`} className="font-medium text-secondary hover:underline">
                  {topic.emoji ? `${topic.emoji} ` : ""}
                  {topic.name}
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <Menu>
          <MenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100" aria-label="Entry actions">
              <EllipsisHorizontalIcon />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem icon={<LinkIcon />} onSelect={() => void navigator.clipboard.writeText(`${location.origin}/context?topic=${e.topicId}#e-${e.id}`).then(() => toast.success("Link copied"))}>
              Copy link
            </MenuItem>
            {mine ? (
              <>
                <MenuItem icon={<PencilSquareIcon />} onSelect={() => setEditing(true)}>
                  Edit
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  destructive
                  icon={<TrashIcon />}
                  onSelect={() => {
                    if (!confirm(e.files.length ? "Delete this entry and its files?" : "Delete this entry?")) return;
                    start(async () => {
                      const r = await deleteEntry(e.id);
                      if (!r.ok) toast.error(r.error);
                      else toast.success("Entry deleted");
                    });
                  }}
                >
                  Delete
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      </header>

      {embed ? (
        <div className="mt-3 aspect-video max-w-xl overflow-hidden rounded-lg border border-line bg-primary">
          <iframe
            src={embed}
            title={e.title || "Video"}
            loading="lazy"
            allow="fullscreen; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            className="size-full"
          />
        </div>
      ) : null}
      {e.url ? (
        <a href={e.url} target="_blank" rel="noopener noreferrer" className="mt-3 flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 hover:border-line-strong hover:bg-sunken/50">
          <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] font-semibold text-secondary">{linkSource(e.url)}</span>
            <span className="block truncate text-[12.5px] text-muted">{e.url.replace(/^https?:\/\/(www\.)?/, "")}</span>
          </span>
        </a>
      ) : null}
      {e.body ? <div className="prose-crm mt-3 text-[13.5px]" dangerouslySetInnerHTML={{ __html: e.body }} /> : null}
      {e.transcriptLength ? (
        <div className="mt-3">
          <button type="button" onClick={showTranscript} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted hover:text-primary" aria-expanded={transcript !== undefined}>
            {loading ? <Spinner className="size-3.5" /> : <ChatBubbleBottomCenterTextIcon className="size-4 text-faint" aria-hidden />}
            {transcript !== undefined ? "Hide transcript" : `Show transcript (${formatNumber(e.transcriptLength)} characters)`}
          </button>
          {transcript ? <pre className="mt-2 max-h-96 overflow-y-auto rounded-lg bg-sunken px-3 py-2.5 font-sans text-[12.5px] leading-relaxed whitespace-pre-wrap text-secondary scroll-thin">{transcript}</pre> : null}
        </div>
      ) : null}
      {e.files.length || mine ? (
        <div className={clsx("mt-3", !e.files.length && "hidden group-hover:block group-focus-within:block")}>
          <Attachments files={e.files} place={{ origin: "context", contextEntryId: e.id }} canAdd={mine} title={<span className="text-[12px] font-medium text-muted">Files</span>} empty="Drop files here, or use Attach." />
        </div>
      ) : null}
      {editing ? <EntryDialog entry={e} topics={topics} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

function EntryDialog({ entry, topics, onClose }: { entry: EntryRow; topics: TopicRow[]; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [topicId, setTopicId] = useState(entry.topicId);
  const [pending, start] = useTransition();
  const loadedDay = useRef("");
  // The transcript isn't in the list: load the entry in full first.
  useEffect(() => {
    let live = true;
    void getEntry(entry.id).then((r) => {
      if (!live) return;
      if (!r.ok) return void toast.error(r.error);
      const d = r.data;
      loadedDay.current = new Date(d.occurredAt).toLocaleDateString("en-CA");
      setDraft({ kind: d.kind, title: d.title ?? "", body: d.body ?? "", url: d.url ?? "", transcript: d.transcript ?? "", day: new Date(d.occurredAt).toLocaleDateString("en-CA") });
    });
    return () => {
      live = false;
    };
  }, [entry.id]);
  const save = () =>
    draft &&
    start(async () => {
      // The date only moves when it was changed: an entry keeps its time of day otherwise.
      const moved = draft.day !== loadedDay.current;
      const r = await updateEntry(entry.id, { topicId, kind: draft.kind, title: draft.title || null, body: draft.body || null, url: draft.url || null, transcript: draft.transcript || null, ...(moved ? { occurredAt: new Date(`${draft.day}T12:00:00`).toISOString() } : {}) });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Entry saved");
      onClose();
    });
  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="Edit entry"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={pending} disabled={!draft} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {draft ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <Field label="Kind" className="w-40">
              {(p) => (
                <Select {...p} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as ContextEntryKind })}>
                  {contextEntryKinds.map((k) => (
                    <option key={k} value={k}>
                      {contextEntryKindLabels[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Topic" className="min-w-40 flex-1">
              {(p) => (
                <Select {...p} value={topicId} onChange={(e) => setTopicId(e.target.value)}>
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="When" className="w-40">
              {(p) => <Input {...p} type="date" value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />}
            </Field>
          </div>
          <EntryFields draft={draft} setDraft={(d) => setDraft(d)} />
        </div>
      ) : (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      )}
    </Dialog>
  );
}

function TopicDialog({ topic, onClose }: { topic: TopicRow | null; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(topic?.name ?? "");
  const [emoji, setEmoji] = useState(topic?.emoji ?? "");
  const [description, setDescription] = useState(topic?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    start(async () => {
      const input = { name, emoji: emoji || null, description: description || null };
      const r = topic ? await updateTopic(topic.id, input) : await createTopic(input);
      if (!r.ok) return setError(r.error);
      toast.success(topic ? "Topic saved" : `${name.trim()} created. Add its first update.`);
      onClose();
      if (!topic && r.data) router.push(`/context?topic=${r.data.id}`);
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={topic ? "Edit topic" : "New topic"}
      description={topic ? undefined : "One topic for each thing you keep context about: a product, a codebase, the website."}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={pending} onClick={() => save()}>
            {topic ? "Save" : "Create topic"}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="flex gap-3">
          <Field label="Emoji" optional className="w-20">
            {(p) => <Input {...p} value={emoji} onChange={(e) => setEmoji(e.target.value.slice(0, 8))} placeholder="🌐" className="text-center" />}
          </Field>
          <Field label="Name" error={error} className="flex-1">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Capacities Index" maxLength={80} required />}
          </Field>
        </div>
        <Field label="What it is" optional hint="AI tools read this first: what the product does, who it's for, where the code lives.">
          {(p) => <Textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={4000} placeholder="Our public index of recruiting capacity. Repo: github.com/acme/capacities-index" />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
