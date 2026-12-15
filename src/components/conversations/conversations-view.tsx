"use client";

import clsx from "clsx";
import { useState, useTransition } from "react";
import {
  ArchiveBoxIcon,
  ArrowPathIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronDownIcon,
  EnvelopeIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  PhoneIcon,
  PhoneXMarkIcon,
  TrashIcon,
} from "@heroicons/react/20/solid";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import { syncNow } from "@/actions/inbox";
import { useApp } from "@/components/app-context";
import { RecordPicker, type PickerValue } from "@/components/records/record-picker";
import { PageHeader } from "@/components/shell/app-shell";
import { SearchBox } from "@/components/table/toolbar";
import { useListParams } from "@/components/table/use-params";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger, Tooltip } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { Segmented } from "@/components/ui/segmented";
import type { RecordContext } from "@/lib/conversations/record-context";
import type { Channel, ConversationFilter, ConversationRow, OpenConversation } from "@/lib/conversations/unified";
import { formatAgo } from "@/lib/format";
import { ConversationThread } from "./conversation-thread";
import { RecordDetails } from "./record-details";

type Filters = { filter: ConversationFilter; q?: string };

const filterList: { value: ConversationFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "mine", label: "My records" },
  { value: "unknown", label: "Not in the CRM" },
];

/** Email that was filed away. It's out of the main list, and comes back with Move back to conversations. */
const folderList: {
  value: ConversationFilter;
  label: string;
  icon: typeof ArchiveBoxIcon;
}[] = [
  { value: "archive", label: "Archived email", icon: ArchiveBoxIcon },
  { value: "sent", label: "Sent, no reply yet", icon: PaperAirplaneIcon },
  { value: "spam", label: "Spam", icon: ExclamationTriangleIcon },
  { value: "trash", label: "Trash", icon: TrashIcon },
];

/**
 * Conversations, side by side like a chat app: everyone the team has texted,
 * emailed or called on the left (newest first, unread marked), the whole back
 * and forth with the open one in the middle, and who they are on the right.
 * Filters and the open conversation live in the URL.
 */
export function ConversationsView({ rows, open, context, filters, via }: { rows: ConversationRow[]; open: OpenConversation | null; context: RecordContext | null; filters: Filters; via: Channel | null }) {
  const { canEdit } = useApp();
  const { set } = useListParams();
  const [composing, setComposing] = useState(false);
  const [syncing, startSync] = useTransition();
  const unread = rows.filter((r) => r.unread).length;
  const sync = () =>
    startSync(async () => {
      const r = await syncNow();
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data.synced ? `${r.data.synced} email conversation${r.data.synced === 1 ? "" : "s"} updated` : "Email is up to date");
    });

  return (
    <div className="flex h-app flex-col">
      {/* On a phone an open conversation takes the whole screen; the page title comes back with the list. */}
      <div className={clsx(open && "hidden lg:block")}>
        <PageHeader
          title="Conversations"
          sub={<p className="text-[12.5px] text-muted">{filters.filter === "all" && !filters.q ? (unread ? `${unread} unread for you` : "Nothing unread for you") : "Texts, emails and calls with each person"}</p>}
        >
          {canEdit ? (
            <Tooltip content="Check the team's inboxes for new email now">
              <Button variant="outline" onClick={sync} loading={syncing}>
                {!syncing ? <ArrowPathIcon /> : null}
                Check email
              </Button>
            </Tooltip>
          ) : null}
          {canEdit ? (
            <Button variant="primary" onClick={() => setComposing(true)}>
              <PencilSquareIcon />
              New conversation
            </Button>
          ) : null}
        </PageHeader>
      </div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)_300px]">
        <List rows={rows} filters={filters} unread={unread} openKey={open?.key ?? null} hidden={!!open} />
        <div className={clsx("min-h-0 min-w-0 flex-col border-line lg:flex lg:border-l", open ? "flex" : "hidden xl:col-span-2")}>
          {open ? (
            <ConversationThread
              key={open.key}
              conversation={open}
              via={via}
              onBack={() => set({ c: null, via: null })}
              onClose={(next) =>
                set({
                  c: next ?? null,
                  via: null,
                  ...(next ? { filter: null } : {}),
                })
              }
            />
          ) : (
            <EmptyState
              variant="minimal"
              icon={ChatBubbleLeftRightIcon}
              title="Pick a conversation"
              description="Every text, email and call with a person is in one place. Answer by text, email or a call from the bottom of it."
              className="h-full"
            />
          )}
        </div>
        {open ? (
          <aside aria-label="Who it's with" className="hidden min-h-0 overflow-y-auto border-l border-line bg-canvas scroll-thin xl:block">
            <RecordDetails
              context={context}
              unknown={{
                phone: open.unknown?.phone,
                email: open.unknown?.email,
              }}
            />
          </aside>
        ) : null}
      </div>
      {composing ? <NewConversation onClose={() => setComposing(false)} /> : null}
    </div>
  );
}

function List({ rows, filters, unread, openKey, hidden }: { rows: ConversationRow[]; filters: Filters; unread: number; openKey: string | null; hidden: boolean }) {
  const { set } = useListParams();
  const folder = folderList.find((f) => f.value === filters.filter);
  return (
    <div className={clsx("min-h-0 flex-col overflow-hidden", hidden ? "hidden lg:flex" : "flex")}>
      <div className="flex flex-col gap-2 border-b border-line p-2">
        <SearchBox placeholder="Search people and what was said" />
        <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
          {filterList.map((f) => {
            const on = filters.filter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  set({
                    filter: f.value === "all" ? null : f.value,
                    c: null,
                    via: null,
                  })
                }
                className={clsx("flex h-7 items-center gap-1 rounded-full border px-2.5 text-[12.5px] font-medium", on ? "border-accent bg-accent text-accent-foreground" : "border-line text-secondary hover:border-line-strong")}
              >
                {f.label}
                {f.value === "unread" && unread && filters.filter === "all" ? <span className="tabular-nums">{unread}</span> : null}
              </button>
            );
          })}
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className={clsx(
                  "flex h-7 items-center gap-0.5 rounded-full border py-0 pr-1.5 pl-2.5 text-[12.5px] font-medium",
                  folder ? "border-accent bg-accent text-accent-foreground" : "border-line text-secondary hover:border-line-strong",
                )}
              >
                {folder?.label ?? "Filed"}
                <ChevronDownIcon className="size-4" aria-hidden />
              </button>
            </MenuTrigger>
            <MenuContent align="start" className="w-52">
              <MenuLabel>Email that was filed away</MenuLabel>
              {folderList.map((f) => (
                <MenuItem key={f.value} icon={<f.icon />} onSelect={() => set({ filter: f.value, c: null, via: null })}>
                  {f.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto scroll-thin">
        {rows.map((r) => (
          <Row key={r.key} row={r} active={openKey === r.key} />
        ))}
        {!rows.length ? (
          <li>
            <EmptyState
              variant="minimal"
              title={filters.q ? "Nothing matches" : filters.filter === "unread" ? "You're all caught up" : folder ? `Nothing in ${folder.label.toLowerCase()}` : "No conversations yet"}
              description={
                filters.q
                  ? "Try a name, a company or words from a text or email."
                  : filters.filter === "unread"
                    ? "Nothing is unread for you. Conversations with people someone else owns are unread for them."
                    : filters.filter === "mine"
                      ? "Nobody you own has been texted, emailed or called yet."
                      : filters.filter === "unknown"
                        ? "Every number and address that got in touch is on a person."
                        : folder
                          ? "Email you archive, mark as spam or trash from a conversation's menu is kept here."
                          : "Texts, emails and calls with people show up here. Start one with New conversation."
              }
            />
          </li>
        ) : null}
      </ul>
    </div>
  );
}

const missed = new Set(["no-answer", "busy", "failed", "canceled"]);

function Row({ row: r, active }: { row: ConversationRow; active: boolean }) {
  const { workspace, viewer, member } = useApp();
  const { set } = useListParams();
  const l = r.latest;
  const out = l?.direction === "outbound";
  const by = out ? (l.userId === viewer.id ? "You" : (member(l.userId)?.name.split(" ")[0] ?? "Team")) : null;
  const missedCall = l?.channel === "call" && !!l.callStatus && missed.has(l.callStatus);
  const Icon = !l ? null : l.channel === "email" ? EnvelopeIcon : l.channel === "call" ? (missedCall ? PhoneXMarkIcon : PhoneIcon) : ChatBubbleLeftEllipsisIcon;
  const said = !l
    ? ""
    : l.channel === "call"
      ? [missedCall ? (out ? "Called, no answer" : "Missed call") : out ? `${by} called` : "Called in", l.text].filter(Boolean).join(" · ")
      : `${by ? `${by}: ` : ""}${l.channel === "email" ? [l.subject || "(no subject)", l.text].filter(Boolean).join(" — ") : l.text}`;
  return (
    <li>
      <button type="button" onClick={() => set({ c: r.key, via: null })} aria-current={active ? "true" : undefined} className={clsx("flex w-full gap-2.5 px-3 py-2.5 text-left", active ? "bg-accent-soft" : "hover:bg-sunken/60")}>
        <span className="relative mt-0.5">
          <Avatar name={r.inCrm ? r.name : "#"} size="md" />
          {r.unread ? <span className="absolute -top-0.5 -left-0.5 size-2.5 rounded-full border-2 border-surface bg-accent" aria-hidden /> : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className={clsx("min-w-0 flex-1 truncate text-[13.5px]", r.unread ? "font-semibold text-primary" : "text-secondary")}>
              {r.name}
              {r.unread ? <span className="sr-only">, unread</span> : null}
            </span>
            {r.lastAt ? (
              <time className={clsx("shrink-0 text-[11.5px]", r.unread ? "font-medium text-primary" : "text-faint")} dateTime={r.lastAt} suppressHydrationWarning>
                {formatAgo(r.lastAt, workspace.timezone)}
              </time>
            ) : null}
          </span>
          <span className={clsx("line-clamp-2 text-[12.5px]", r.unread ? "text-primary" : "text-muted")}>
            {l?.failed ? (
              <ExclamationCircleIcon className="mr-1 inline size-3.5 align-[-2px] text-error" aria-label="Didn't send" />
            ) : Icon ? (
              <Icon className={clsx("mr-1 inline size-3.5 align-[-2px]", missedCall ? "text-error" : "text-faint")} aria-hidden />
            ) : null}
            {said}
          </span>
          {r.detail || !r.inCrm ? (
            <span className="mt-0.5 flex min-w-0 flex-wrap gap-1">
              {!r.inCrm ? <span className="truncate rounded-sm border border-line px-1.5 py-0.5 text-[11px] text-muted">Not in the CRM</span> : null}
              {r.detail ? <span className="truncate rounded-sm bg-sunken px-1.5 py-0.5 text-[11px] font-medium text-secondary">{r.detail}</span> : null}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Pick someone and how to start: it opens their conversation with that composer ready, whether or not they've been in touch before. */
function NewConversation({ onClose }: { onClose: () => void }) {
  const { set } = useListParams();
  const [person, setPerson] = useState<PickerValue>(null);
  const [channel, setChannel] = useState<Channel>("text");
  const personId = person && "record" in person ? person.record.id : null;
  const start = () => {
    if (!personId) return;
    set({ c: `p_${personId}`, via: channel, filter: null, q: null });
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New conversation"
      description="Opens everything you've had with them, ready to write. If you've never been in touch, this starts it."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!personId} onClick={start}>
            {channel === "text" ? "Write a text" : channel === "email" ? "Write an email" : "Get ready to call"}
          </Button>
        </>
      }
    >
      {/* Tall enough for the list of people to open inside it. */}
      <div className="flex min-h-48 flex-col gap-3">
        <Field label="With">{(p) => <RecordPicker id={p.id} kind="person" value={person} onChange={setPerson} allowCreate={false} placeholder="Find a person" autoFocus />}</Field>
        <Field label="Start with">
          {() => (
            <Segmented
              value={channel}
              onChange={setChannel}
              options={[
                {
                  value: "text",
                  label: "Text",
                  icon: <ChatBubbleLeftEllipsisIcon className="size-3.5" aria-hidden />,
                },
                {
                  value: "email",
                  label: "Email",
                  icon: <EnvelopeIcon className="size-3.5" aria-hidden />,
                },
                {
                  value: "call",
                  label: "Call",
                  icon: <PhoneIcon className="size-3.5" aria-hidden />,
                },
              ]}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
