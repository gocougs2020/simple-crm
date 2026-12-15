"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ComponentType } from "react";
import {
  SparklesIcon,
  BuildingOffice2Icon,
  CheckCircleIcon,
  Cog6ToothIcon,
  BriefcaseIcon,
  EnvelopeIcon,
  CreditCardIcon,
  FolderIcon,
  RectangleStackIcon,
  BookOpenIcon,
  HomeIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import { searchEverything } from "@/actions/records";
import { useApp } from "@/components/app-context";
import { Kbd } from "@/components/ui/field";
import { Spinner } from "@/components/ui/button";
import { appConfig } from "@/app.config";
import { openAssistant } from "@/components/agent/agent-store";
import { loadRecent, rememberRecent, type RecentKind, type RecentRecord } from "@/lib/recent-records";
import { openCreate } from "./create-store";

let open = false;
const listeners = new Set<() => void>();
const setOpen = (v: boolean) => {
  open = v;
  listeners.forEach((l) => l());
};
export const openPalette = () => setOpen(true);

type Item = { id: string; group: string; label: string; detail?: string; icon: ComponentType<{ className?: string }>; run: () => void };

const recordKinds: Record<RecentKind, { path: string; icon: ComponentType<{ className?: string }> }> = {
  client: { path: "/clients", icon: BriefcaseIcon },
  person: { path: "/people", icon: UserIcon },
  organization: { path: "/organizations", icon: BuildingOffice2Icon },
};

/** ⌘K: find any person, organization or client, jump anywhere, or create something. The last three records opened from it come first. */
export function CommandPalette() {
  const isOpen = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
  const router = useRouter();
  const { viewer, services } = useApp();
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<RecentRecord[]>([]);
  const [results, setResults] = useState<Awaited<ReturnType<typeof searchEverything>> | null>(null);
  const [active, setActive] = useState(0);
  const [pending, start] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!open);
      }
      // "/" opens search unless someone is typing.
      if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Recents are read when it opens, so another tab's searches show too. However it closed (Esc, or picking
  // something, which closes it without onOpenChange), it opens empty, with the recents on top.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- localStorage is only there in the browser, after mount */
    if (isOpen) return setRecent(loadRecent(viewer.id));
    setQ("");
    setResults(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [isOpen, viewer.id]);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    const t = setTimeout(() => start(async () => setResults(await searchEverything(term))), 120);
    return () => clearTimeout(t);
  }, [q]);

  const go = (href: string) => () => {
    setOpen(false);
    router.push(href);
  };

  // Opening a record from search remembers it for next time.
  const openRecord = (r: RecentRecord) => () => {
    setRecent(rememberRecent(viewer.id, r));
    go(`${recordKinds[r.kind].path}/${r.id}`)();
  };
  const result = (kind: RecentKind, group: string, r: { id: string; label: string; detail?: string | null }): Item => {
    const record: RecentRecord = { kind, id: r.id, label: r.label, ...(r.detail ? { detail: r.detail } : {}) };
    return { id: `${kind[0]}${r.id}`, group, label: r.label, detail: r.detail ?? undefined, icon: recordKinds[kind].icon, run: openRecord(record) };
  };

  const items = useMemo<Item[]>(() => {
    if (!q.trim()) {
      return [
        ...recent.map((r) => ({ ...result(r.kind, "Recent", r), id: `recent-${r.kind}-${r.id}` })),
        { id: "new-client", group: "Create", label: "New client", icon: PlusIcon, run: () => (setOpen(false), openCreate({ kind: "client" })) },
        { id: "new-person", group: "Create", label: "New person", icon: PlusIcon, run: () => (setOpen(false), openCreate({ kind: "person" })) },
        { id: "new-org", group: "Create", label: "New organization", icon: PlusIcon, run: () => (setOpen(false), openCreate({ kind: "organization" })) },
        ...(appConfig.agent.enabled ? [{ id: "ask", group: "Agent", label: `Ask ${appConfig.agent.name}`, icon: SparklesIcon, run: () => (setOpen(false), openAssistant()) }] : []),
        { id: "go-home", group: "Go to", label: "Home", icon: HomeIcon, run: go("/") },
        { id: "go-clients", group: "Go to", label: "Clients", icon: BriefcaseIcon, run: go("/clients") },
        { id: "go-current", group: "Go to", label: "Current clients", icon: BriefcaseIcon, run: go("/clients?category=current") },
        { id: "go-past", group: "Go to", label: "Past clients", icon: BriefcaseIcon, run: go("/clients?category=past") },
        { id: "go-people", group: "Go to", label: "People", icon: UserIcon, run: go("/people") },
        { id: "go-orgs", group: "Go to", label: "Organizations", icon: BuildingOffice2Icon, run: go("/organizations") },
        { id: "go-activities", group: "Go to", label: "Activities", icon: CheckCircleIcon, run: go("/activities") },
        { id: "go-files", group: "Go to", label: "Files", icon: FolderIcon, run: go("/files") },
        { id: "go-projects", group: "Go to", label: "Projects", icon: RectangleStackIcon, run: go("/projects") },
        { id: "go-context", group: "Go to", label: "Context", icon: BookOpenIcon, run: go("/context") },
        ...(services.stripe ? [{ id: "go-billing", group: "Go to", label: "Billing", icon: CreditCardIcon, run: go("/billing") }] : []),
        { id: "go-conversations", group: "Go to", label: "Conversations", icon: EnvelopeIcon, run: go("/conversations") },
        { id: "go-email", group: "Go to", label: "Campaigns", icon: EnvelopeIcon, run: go("/email/campaigns") },
        { id: "go-settings", group: "Go to", label: "Settings", icon: Cog6ToothIcon, run: go("/settings") },
      ];
    }
    if (!results) return [];
    const term = q.trim();
    return [
      ...results.clients.map((r) => result("client", "Clients", r)),
      ...results.people.map((r) => result("person", "People", r)),
      ...results.organizations.map((r) => result("organization", "Organizations", r)),
      ...(appConfig.agent.enabled ? [{ id: "ask-term", group: "Agent", label: `Ask ${appConfig.agent.name} “${term}”`, icon: SparklesIcon, run: () => (setOpen(false), openAssistant(term)) }] : []),
      { id: "create-person", group: "Create", label: `New person “${term}”`, icon: PlusIcon, run: () => (setOpen(false), openCreate({ kind: "person", defaults: { firstName: term } })) },
      { id: "create-org", group: "Create", label: `New organization “${term}”`, icon: PlusIcon, run: () => (setOpen(false), openCreate({ kind: "organization", defaults: { name: term } })) },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` and `result` only close over the router and the viewer
  }, [q, results, recent, services.stripe]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the highlight on the first result as results change
  useEffect(() => setActive(0), [items]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const groups = [...new Set(items.map((i) => i.group))];

  return (
    <D.Root
      open={isOpen}
      onOpenChange={setOpen}
    >
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 animate-fade-in bg-overlay" />
        {/* Full screen on a phone, like a search page; a floating box elsewhere. */}
        <D.Content className="fixed inset-0 z-50 flex animate-fade-in flex-col overflow-hidden bg-surface pt-[env(safe-area-inset-top)] outline-none sm:inset-auto sm:top-[10vh] sm:left-1/2 sm:block sm:w-[calc(100%-24px)] sm:max-w-xl sm:-translate-x-1/2 sm:animate-pop-in sm:rounded-xl sm:border sm:border-line sm:pt-0 sm:shadow-lg">
          <D.Title className="sr-only">Search</D.Title>
          <D.Description className="sr-only">Find people, organizations and clients, or jump to a page.</D.Description>
          <div className="flex items-center gap-2.5 border-b border-line px-4">
            {pending ? <Spinner className="text-faint" /> : <MagnifyingGlassIcon className="size-4 text-faint" aria-hidden />}
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, items.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  items[active]?.run();
                }
              }}
              placeholder="Search people, organizations, clients…"
              enterKeyHint="go"
              className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-primary outline-none placeholder:text-faint max-sm:h-14"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
            />
            <Kbd className="pointer-coarse:hidden max-sm:hidden">esc</Kbd>
            <D.Close className="-mr-2 h-10 shrink-0 rounded-md px-2 text-[15px] font-medium text-primary active:bg-sunken sm:hidden">Cancel</D.Close>
          </div>
          <div ref={listRef} id="palette-list" role="listbox" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] scroll-thin sm:max-h-[min(60vh,420px)] sm:pb-1.5">
            {q.trim() && results && items.length <= 2 && !pending ? <p className="px-3 py-6 text-center text-[13px] text-muted">No matches for “{q.trim()}”.</p> : null}
            {groups.map((g) => (
              <div key={g} role="group" aria-label={g}>
                <p className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">{g}</p>
                {items
                  .filter((i) => i.group === g)
                  .map((i) => {
                    const index = items.indexOf(i);
                    return (
                      <div
                        key={i.id}
                        id={`palette-${i.id}`}
                        role="option"
                        aria-selected={index === active}
                        data-index={index}
                        onMouseMove={() => setActive(index)}
                        onClick={i.run}
                        className={clsx("flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[14px] pointer-coarse:h-11 pointer-coarse:text-[15px]", index === active ? "bg-sunken text-primary" : "text-secondary")}
                      >
                        <i.icon className="size-4 shrink-0 text-muted" aria-hidden />
                        <span className="truncate">{i.label}</span>
                        {i.detail ? <span className="truncate text-[12.5px] text-muted">{i.detail}</span> : null}
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11.5px] text-muted pointer-coarse:hidden max-sm:hidden">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> to move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> to open
            </span>
            <span className="ml-auto flex items-center gap-1">
              <Kbd>/</Kbd> opens search anywhere
            </span>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
