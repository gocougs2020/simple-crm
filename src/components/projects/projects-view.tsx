"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useOptimistic, useRef, useState, useTransition, type DragEvent, type FormEvent } from "react";
import { ChatBubbleLeftIcon, EllipsisHorizontalIcon, PaperClipIcon, PencilSquareIcon, PlusIcon, TrashIcon, UserCircleIcon, QueueListIcon } from "@heroicons/react/20/solid";
import { FolderIcon, RectangleStackIcon } from "@heroicons/react/24/outline";
import { createItem, createProject, deleteProject, setItemsStatus, updateItem, updateProject } from "@/actions/projects";
import { useApp } from "@/components/app-context";
import { PageHeader } from "@/components/shell/app-shell";
import { FilterTabs, SearchBox, Toolbar } from "@/components/table/toolbar";
import { useListParams } from "@/components/table/use-params";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { projectItemPriorityLabels, projectItemStatuses, projectItemStatusLabels, type ProjectItemStatus } from "@/lib/constants";
import { dayKey, dueTone, formatDateOnly } from "@/lib/format";
import { progressLabel } from "@/lib/projects/rules";
import type { ItemDetail, ItemRow, ProjectRow } from "@/lib/projects/service";
import { rankBetween } from "@/lib/rank";
import { DoneCheck, KindIcon, StatusChip, StatusDot, StatusMenu } from "./bits";
import { ItemPanel } from "./item-panel";

/** Which items the page shows: one project's, the viewer's open ones ("mine"), or every project's ("all"). */
export type ProjectScope = string | "mine" | "all";

const DRAG = "application/x-crm-project-item";

type Move = { id: string; status?: ProjectItemStatus; rank?: string };

/**
 * The Projects page: projects down the side like folders, the open one's items
 * as a checklist grouped by stage (or a board), and the item that's open
 * beside them. Items are added by typing a title and pressing Enter, checked
 * off to finish them, and dragged to reorder them or move them to another
 * stage.
 */
export function ProjectsView({ projects, scope, view, show, q, items, detail }: { projects: ProjectRow[]; scope: ProjectScope; view: "list" | "board"; show: "open" | "done" | "all"; q: string; items: ItemRow[]; detail: ItemDetail | null }) {
  const { canEdit, viewer, isAdmin } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const { set } = useListParams();
  const [, start] = useTransition();
  const [dialog, setDialog] = useState<{ mode: "new" } | { mode: "edit"; project: ProjectRow } | null>(null);
  // Moves and check-offs show at once; the server's answer replaces them when it lands.
  const [shown, apply] = useOptimistic(items, (list: ItemRow[], m: Move) => list.map((i) => (i.id === m.id ? { ...i, ...(m.status ? { status: m.status } : {}), ...(m.rank ? { rank: m.rank } : {}) } : i)).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0)));
  const project = projects.find((p) => p.id === scope);
  const names = new Map(projects.map((p) => [p.id, p]));
  const canReorder = canEdit && !!project && !q;

  const hrefFor = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    const s = p.toString();
    return s ? `/projects?${s}` : "/projects";
  };
  const open = (id: string) => set({ item: id });

  const change = (m: Move & { before?: string | null; after?: string | null }) =>
    start(async () => {
      apply(m);
      const r = await updateItem(m.id, { ...(m.status ? { status: m.status } : {}), ...(m.rank ? { after: m.after ?? null, before: m.before ?? null } : {}) });
      if (!r.ok) toast.error(r.error);
    });

  const toggle = (item: ItemRow) =>
    start(async () => {
      const status = item.status === "done" ? "todo" : "done";
      apply({ id: item.id, status });
      const r = await setItemsStatus([item.id], status);
      if (!r.ok) toast.error(r.error);
    });

  /** Puts a dragged item just before `beforeId` (or at the end of `status`'s group), in that stage. */
  const dropAt = (id: string, status: ProjectItemStatus, beforeId: string | null) => {
    const rest = shown.filter((i) => i.id !== id);
    let after: ItemRow | undefined;
    let before: ItemRow | undefined;
    if (beforeId) {
      const at = rest.findIndex((i) => i.id === beforeId);
      before = rest[at];
      after = at > 0 ? rest[at - 1] : undefined;
    } else {
      const group = rest.filter((i) => i.status === status);
      after = group[group.length - 1] ?? rest.filter((i) => projectItemStatuses.indexOf(i.status) < projectItemStatuses.indexOf(status)).at(-1);
      before = after ? rest[rest.indexOf(after) + 1] : rest[0];
    }
    const item = shown.find((i) => i.id === id);
    if (!item) return;
    const moved = item.status !== status;
    const reordered = canReorder && (after?.id !== shown[shown.indexOf(item) - 1]?.id || before?.id !== shown[shown.indexOf(item) + 1]?.id);
    if (!moved && !reordered) return;
    change({ id, status: moved ? status : undefined, ...(reordered ? { rank: rankBetween(after?.rank ?? null, before?.rank ?? null), after: after?.id ?? null, before: before?.id ?? null } : {}) });
  };

  const title = project ? (
    <span className="flex min-w-0 items-center gap-2">
      {project.emoji ? <span aria-hidden>{project.emoji}</span> : null}
      <span className="truncate">{project.name}</span>
    </span>
  ) : scope === "mine" ? (
    "Assigned to me"
  ) : (
    "All projects"
  );

  return (
    <div className="flex h-app flex-col">
      <PageHeader title="Projects" sub={<p className="mt-0.5 text-[12.5px] text-muted">What the team is working on: features, bugs, reports and to-dos, in one place.</p>}>
        {canEdit ? (
          <Button variant="primary" onClick={() => setDialog({ mode: "new" })}>
            <PlusIcon />
            New project
          </Button>
        ) : null}
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        {/* Below 2xl an open item takes the project list's place, so the page stays two panes wide. */}
        <nav aria-label="Projects" className={clsx("hidden w-60 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line px-2 py-3 scroll-thin", detail ? "2xl:flex" : "lg:flex")}>
          <ScopeLink href={hrefFor({ project: "mine", item: null, show: null })} active={scope === "mine"} icon={<UserCircleIcon className="size-4 text-faint" />} label="Assigned to me" />
          <ScopeLink href={hrefFor({ project: "all", item: null })} active={scope === "all"} icon={<QueueListIcon className="size-4 text-faint" />} label="All projects" />
          <p className="mt-3 mb-1 flex items-center justify-between px-2 text-[11px] font-semibold tracking-wide text-faint uppercase">
            Projects
            {canEdit ? (
              <button type="button" onClick={() => setDialog({ mode: "new" })} className="rounded p-0.5 text-faint hover:bg-sunken hover:text-primary" aria-label="New project">
                <PlusIcon className="size-4" />
              </button>
            ) : null}
          </p>
          {projects.map((p) => (
            <ScopeLink
              key={p.id}
              href={hrefFor({ project: p.id, item: null })}
              active={scope === p.id}
              icon={p.emoji ? <span className="w-4 text-center text-[13px] leading-none" aria-hidden>{p.emoji}</span> : <FolderIcon className="size-4 text-faint" aria-hidden />}
              label={p.name}
              count={p.open}
            />
          ))}
          {!projects.length ? <p className="px-2 py-1 text-[12.5px] text-muted">No projects yet.</p> : null}
        </nav>

        <section className={clsx("flex min-w-0 flex-1 flex-col", detail && "max-lg:hidden")}>
          {!projects.length && scope !== "all" ? (
            <div className="p-4 lg:p-6">
              <EmptyState
                icon={RectangleStackIcon}
                title="No projects yet"
                description="Make a project for each thing the team is working on, like a product, a report or a bug queue. Then add items to it and assign them."
                action={
                  canEdit ? (
                    <Button variant="primary" onClick={() => setDialog({ mode: "new" })}>
                      <PlusIcon />
                      New project
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <>
              <div className="flex items-start gap-3 px-4 pt-3 lg:px-6">
                <div className="min-w-0 flex-1">
                  {/* On a phone the project list is this menu. */}
                  <Select
                    className="mb-2 lg:hidden"
                    aria-label="Project"
                    value={scope}
                    onChange={(e) => router.push(hrefFor({ project: e.target.value, item: null }))}
                  >
                    <option value="mine">Assigned to me</option>
                    <option value="all">All projects</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.emoji ? `${p.emoji} ` : ""}
                        {p.name}
                      </option>
                    ))}
                  </Select>
                  <h2 className="text-section max-lg:hidden">{title}</h2>
                  {project?.description ? <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{project.description}</p> : null}
                  {project ? <p className="mt-0.5 text-fine">{progressLabel(project.done, project.open + project.done)}</p> : null}
                </div>
                {project && canEdit ? (
                  <Menu>
                    <MenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${project.name}`}>
                        <EllipsisHorizontalIcon />
                      </Button>
                    </MenuTrigger>
                    <MenuContent>
                      <MenuItem icon={<PencilSquareIcon />} onSelect={() => setDialog({ mode: "edit", project })}>
                        Edit project
                      </MenuItem>
                      {project.createdBy === viewer.id || isAdmin ? (
                        <>
                          <MenuSeparator />
                          <MenuItem
                            destructive
                            icon={<TrashIcon />}
                            onSelect={() => {
                              const n = project.open + project.done;
                              if (!confirm(n ? `Delete ${project.name} and its ${n === 1 ? "item" : `${n} items`}? Their comments and attachments go too. This can't be undone.` : `Delete ${project.name}?`)) return;
                              start(async () => {
                                const r = await deleteProject(project.id);
                                if (!r.ok) return void toast.error(r.error);
                                toast.success(`${project.name} deleted`);
                                router.push("/projects");
                              });
                            }}
                          >
                            Delete project
                          </MenuItem>
                        </>
                      ) : null}
                    </MenuContent>
                  </Menu>
                ) : null}
              </div>
              <Toolbar>
                <FilterTabs
                  param="view"
                  fallback="list"
                  options={[
                    { value: "list", label: "List" },
                    { value: "board", label: "Board" },
                  ]}
                />
                {view === "list" && scope !== "mine" ? (
                  <FilterTabs
                    param="show"
                    fallback="open"
                    options={[
                      { value: "open", label: "Open" },
                      { value: "done", label: "Done" },
                      { value: "all", label: "All" },
                    ]}
                  />
                ) : null}
                <SearchBox placeholder="Search items" />
              </Toolbar>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 scroll-thin lg:px-6">
                {project && canEdit && view === "list" && show !== "done" ? <QuickAdd projectId={project.id} /> : null}
                {view === "board" ? (
                  <Board items={shown} names={scope === "all" || scope === "mine" ? names : null} selected={detail?.id ?? null} onOpen={open} onDrop={dropAt} onToggle={toggle} canEdit={canEdit} />
                ) : (
                  <List items={shown} show={scope === "mine" ? "open" : show} q={q} scope={scope} names={scope === "all" || scope === "mine" ? names : null} selected={detail?.id ?? null} onOpen={open} onDrop={dropAt} onToggle={toggle} onStatus={(id, status) => change({ id, status })} canEdit={canEdit} />
                )}
              </div>
            </>
          )}
        </section>

        {detail ? <ItemPanel key={detail.id} item={detail} projects={projects} onClose={() => set({ item: null })} /> : null}
      </div>
      {dialog ? <ProjectDialog project={dialog.mode === "edit" ? dialog.project : null} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function ScopeLink({ href, active, icon, label, count }: { href: string; active: boolean; icon: React.ReactNode; label: string; count?: number }) {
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

/** Type a title, press Enter: the item goes at the end of the list, and the box stays ready for the next one. */
function QuickAdd({ projectId }: { projectId: string }) {
  const [title, setTitle] = useState("");
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    start(async () => {
      const r = await createItem({ projectId, title: t });
      if (!r.ok) return void toast.error(r.error);
      setTitle("");
      input.current?.focus();
    });
  };
  return (
    <form onSubmit={submit} className="mb-3 flex items-center gap-2.5 rounded-lg border border-dashed border-line-strong bg-surface px-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
      <PlusIcon className="size-4 shrink-0 text-faint" aria-hidden />
      <input
        ref={input}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Add an item, then press Enter"
        aria-label="New item title"
        maxLength={200}
        disabled={pending}
        className="h-10 min-w-0 flex-1 bg-transparent text-[14px] text-primary placeholder:text-faint focus:outline-none pointer-coarse:h-11 pointer-coarse:text-[16px]"
      />
      {title.trim() ? <span className="hidden text-fine sm:inline">Enter to add</span> : null}
    </form>
  );
}

type ListProps = {
  items: ItemRow[];
  names: Map<string, ProjectRow> | null;
  selected: string | null;
  onOpen: (id: string) => void;
  onDrop: (id: string, status: ProjectItemStatus, beforeId: string | null) => void;
  onToggle: (item: ItemRow) => void;
  canEdit: boolean;
};

/** Drop handlers for a place an item can land: a row (before it) or a group's end. */
function useDrop(onDrop: ListProps["onDrop"], canEdit: boolean) {
  const [over, setOver] = useState<string | null>(null);
  const target = (key: string, status: ProjectItemStatus, beforeId: string | null) =>
    canEdit
      ? {
          onDragOver: (e: DragEvent) => {
            if (!e.dataTransfer.types.includes(DRAG)) return;
            e.preventDefault();
            e.stopPropagation();
            setOver(key);
          },
          onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver((o) => (o === key ? null : o)),
          onDrop: (e: DragEvent) => {
            const id = e.dataTransfer.getData(DRAG);
            setOver(null);
            if (!id) return;
            e.preventDefault();
            e.stopPropagation();
            if (id !== beforeId) onDrop(id, status, beforeId);
          },
        }
      : {};
  return { over, target };
}

const dragStart = (id: string) => (e: DragEvent) => {
  e.dataTransfer.setData(DRAG, id);
  e.dataTransfer.effectAllowed = "move";
};

function List({ items, show, q, scope, names, selected, onOpen, onDrop, onToggle, onStatus, canEdit }: ListProps & { show: "open" | "done" | "all"; q: string; scope: ProjectScope; onStatus: (id: string, s: ProjectItemStatus) => void }) {
  const { over, target } = useDrop(onDrop, canEdit);
  const [doneOpen, setDoneOpen] = useState(show !== "all");
  if (!items.length) {
    return (
      <EmptyState
        variant="subtle"
        icon={RectangleStackIcon}
        title={q ? "No items match" : show === "done" ? "Nothing done yet" : scope === "mine" ? "Nothing assigned to you" : "Nothing open"}
        description={q ? "Try another word from the title or description." : show === "done" ? "Items checked off show here." : scope === "mine" ? "Items teammates give you show here until they're done." : canEdit ? "Add an item above. Anyone on the team can pick it up." : "Items the team adds show here."}
      />
    );
  }
  const groups = show === "done" ? (["done"] as const) : projectItemStatuses.filter((s) => (show === "open" ? s !== "done" : true));
  return (
    <div className="flex flex-col gap-4">
      {groups.map((status) => {
        const rows = items.filter((i) => i.status === status);
        if (!rows.length && show !== "open") return null;
        const collapsible = status === "done" && show === "all";
        return (
          <section key={status} aria-label={projectItemStatusLabels[status]} {...target(`end:${status}`, status, null)} className={clsx("rounded-lg", over === `end:${status}` && "bg-accent-soft/60 ring-2 ring-accent")}>
            <h3 className="mb-1 flex items-center gap-2 px-1 text-[12.5px] font-semibold text-secondary">
              <StatusDot status={status} />
              {collapsible ? (
                <button type="button" onClick={() => setDoneOpen(!doneOpen)} className="hover:text-primary" aria-expanded={doneOpen}>
                  {projectItemStatusLabels[status]}
                </button>
              ) : (
                projectItemStatusLabels[status]
              )}
              <span className="font-medium text-faint tabular-nums">{rows.length}</span>
            </h3>
            {collapsible && !doneOpen ? null : rows.length ? (
              <ul className="overflow-hidden rounded-lg border border-line bg-surface">
                {rows.map((item) => (
                  <li
                    key={item.id}
                    draggable={canEdit}
                    onDragStart={dragStart(item.id)}
                    {...target(item.id, status, item.id)}
                    onClick={() => onOpen(item.id)}
                    className={clsx(
                      "group relative flex cursor-pointer items-start gap-3 border-t border-line px-3 py-2 first:border-t-0 hover:bg-sunken/60",
                      selected === item.id && "bg-accent-soft",
                      over === item.id && "shadow-[inset_0_2px_0_var(--accent)]",
                    )}
                  >
                    <DoneCheck done={item.status === "done"} onToggle={() => onToggle(item)} label={item.status === "done" ? `Mark ${item.title} as not done` : `Mark ${item.title} as done`} disabled={!canEdit} />
                    <KindIcon kind={item.kind} />
                    <div className="min-w-0 flex-1">
                      <button type="button" onClick={(e) => (e.stopPropagation(), onOpen(item.id))} className={clsx("block max-w-full truncate text-left text-[14px] font-medium focus-visible:underline focus-visible:outline-none", item.status === "done" ? "text-muted line-through" : "text-primary")}>
                        {item.title}
                      </button>
                      <ItemFacts item={item} names={names} onStatus={canEdit ? (s) => onStatus(item.id, s) : undefined} />
                    </div>
                    <Counts item={item} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[12.5px] text-faint">{canEdit ? "Nothing here. Drag an item here to move it." : "Nothing here."}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Board({ items, names, selected, onOpen, onDrop, onToggle, canEdit }: ListProps) {
  const { over, target } = useDrop(onDrop, canEdit);
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 lg:-mx-6 lg:px-6">
    <div className="grid min-w-[48rem] grid-cols-4 gap-3">
      {projectItemStatuses.map((status) => {
        const cards = items.filter((i) => i.status === status);
        return (
          <section key={status} aria-label={projectItemStatusLabels[status]} {...target(`end:${status}`, status, null)} className={clsx("flex min-h-40 flex-col rounded-lg bg-sunken/70 p-2", over === `end:${status}` && "ring-2 ring-accent")}>
            <h3 className="mb-2 flex items-center gap-2 px-1 text-[12.5px] font-semibold text-secondary">
              <StatusDot status={status} />
              {projectItemStatusLabels[status]}
              <span className="font-medium text-faint tabular-nums">{cards.length}</span>
            </h3>
            <ul className="flex flex-col gap-2">
              {cards.map((item) => (
                <li
                  key={item.id}
                  draggable={canEdit}
                  onDragStart={dragStart(item.id)}
                  {...target(item.id, status, item.id)}
                  onClick={() => onOpen(item.id)}
                  className={clsx(
                    "cursor-pointer rounded-lg border border-line bg-surface p-2.5 shadow-sm transition-colors hover:border-line-strong",
                    selected === item.id && "ring-2 ring-accent",
                    over === item.id && "shadow-[0_-2px_0_var(--accent)]",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <DoneCheck done={item.status === "done"} onToggle={() => onToggle(item)} label={item.status === "done" ? `Mark ${item.title} as not done` : `Mark ${item.title} as done`} disabled={!canEdit} />
                    <button type="button" onClick={(e) => (e.stopPropagation(), onOpen(item.id))} className={clsx("min-w-0 flex-1 text-left text-[13.5px] leading-5 font-medium break-words", item.status === "done" ? "text-muted line-through" : "text-primary")}>
                      {item.title}
                    </button>
                  </div>
                  <div className="mt-1 flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <ItemFacts item={item} names={names} wrap />
                    </div>
                    <KindIcon kind={item.kind} />
                    <Counts item={item} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
    </div>
  );
}

/**
 * The line under an item's title: its stage, then who has it and who added it,
 * when it's due ("Assigned to Ana by Sam, due Dec 12"), its priority and
 * project, in quiet text. In the list the stage is a menu that moves it.
 */
function ItemFacts({ item, names, onStatus, wrap }: { item: ItemRow; names: Map<string, ProjectRow> | null; onStatus?: (s: ProjectItemStatus) => void; wrap?: boolean }) {
  const { member, viewer } = useApp();
  const name = (id: string | null) => (id === viewer.id ? "you" : (member(id)?.name ?? null));
  const assignee = name(item.assigneeId);
  const by = name(item.createdBy);
  const who = assignee ? `Assigned to ${assignee}${by ? ` by ${by}` : ""}` : by ? `Added by ${by}` : null;
  const project = names?.get(item.projectId);
  const chip = <StatusChip status={item.status} className="h-5 px-1.5 text-[11px]" />;
  const facts = [
    who || item.dueOn ? (
      <span key="who" className={clsx("min-w-0", !wrap && "truncate")}>
        {who}
        {item.dueOn ? (
          <>
            {who ? ", due " : "Due "}
            <DueLabel dueOn={item.dueOn} done={item.status === "done"} />
          </>
        ) : null}
      </span>
    ) : null,
    item.priority !== "none" ? (
      <span key="priority" className="shrink-0">
        {projectItemPriorityLabels[item.priority]}
        <span className="sr-only"> priority</span>
      </span>
    ) : null,
    project ? (
      <span key="project" className="min-w-0 truncate">
        {project.emoji ? `${project.emoji} ` : ""}
        {project.name}
      </span>
    ) : null,
  ].filter((f) => f !== null);
  return (
    <div className={clsx("mt-1 flex min-w-0 items-center gap-x-1.5 gap-y-1 text-[12px] text-faint", wrap && "flex-wrap")}>
      {onStatus ? (
        <StatusMenu
          value={item.status}
          onChange={onStatus}
          trigger={
            <button type="button" onClick={(e) => e.stopPropagation()} className="flex shrink-0 rounded-md" aria-label={`Stage: ${projectItemStatusLabels[item.status]}. Change it`}>
              {chip}
            </button>
          }
        />
      ) : (
        chip
      )}
      {facts.map((f, i) => (
        // The dot travels with what follows it, so a wrapped line never starts with one.
        <span key={f.key} className="flex min-w-0 items-center gap-1.5">
          {i ? <span aria-hidden>·</span> : null}
          {f}
        </span>
      ))}
    </div>
  );
}

function Counts({ item }: { item: ItemRow }) {
  return (
    <>
      {item.comments ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-muted tabular-nums" title={`${item.comments} ${item.comments === 1 ? "comment" : "comments"}`}>
          <ChatBubbleLeftIcon className="size-3.5 text-faint" aria-hidden />
          {item.comments}
        </span>
      ) : null}
      {item.files ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-muted tabular-nums" title={`${item.files} ${item.files === 1 ? "file" : "files"}`}>
          <PaperClipIcon className="size-3.5 text-faint" aria-hidden />
          {item.files}
        </span>
      ) : null}
    </>
  );
}

function DueLabel({ dueOn, done }: { dueOn: string | null; done: boolean }) {
  const { workspace } = useApp();
  if (!dueOn) return null;
  // A day against a day: both at noon UTC, so neither the server's clock nor the browser's can move it to the next one.
  const tone = done ? "neutral" : dueTone(`${dueOn}T12:00:00Z`, "UTC", new Date(`${dayKey(new Date(), workspace.timezone)}T12:00:00Z`));
  return (
    <span className={clsx("shrink-0 whitespace-nowrap tabular-nums", tone === "error" ? "font-medium text-error" : tone === "warning" ? "font-medium text-warning" : null)} suppressHydrationWarning>
      {formatDateOnly(dueOn, workspace.timezone)}
    </span>
  );
}

/** New project, or a project's name, emoji and description. */
function ProjectDialog({ project, onClose }: { project: ProjectRow | null; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(project?.name ?? "");
  const [emoji, setEmoji] = useState(project?.emoji ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    start(async () => {
      const input = { name, emoji: emoji || null, description: description || null };
      const r = project ? await updateProject(project.id, input) : await createProject(input);
      if (!r.ok) return setError(r.error);
      toast.success(project ? "Project saved" : `${name.trim()} created. Add its first item.`);
      onClose();
      if (!project && r.data) router.push(`/projects?project=${r.data.id}`);
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={project ? "Edit project" : "New project"}
      description={project ? undefined : "A project holds the items for one piece of work: a product, a report, a bug queue."}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={pending} onClick={() => save()}>
            {project ? "Save" : "Create project"}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="flex gap-3">
          <Field label="Emoji" optional className="w-20">
            {(p) => <Input {...p} value={emoji} onChange={(e) => setEmoji(e.target.value.slice(0, 8))} placeholder="🚀" className="text-center" />}
          </Field>
          <Field label="Name" error={error} className="flex-1">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Hiring Center CRM" maxLength={80} required />}
          </Field>
        </div>
        <Field label="Description" optional hint="What it's for, and where the work lives (a repository, a doc).">
          {(p) => <Textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={2000} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
