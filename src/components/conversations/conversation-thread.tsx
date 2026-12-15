"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import {
  ArchiveBoxIcon,
  ArrowUpIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronUpIcon,
  EllipsisHorizontalIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  InboxIcon,
  LinkIcon,
  TrashIcon,
  MegaphoneIcon,
  PaperClipIcon,
  PencilSquareIcon,
  PhoneArrowDownLeftIcon,
  PhoneArrowUpRightIcon,
  PhoneIcon,
  PhoneXMarkIcon,
} from "@heroicons/react/20/solid";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import { deleteActivity } from "@/actions/activities";
import { linkThread, markThreadRead, moveThread } from "@/actions/inbox";
import { markTextThreadRead, openTextThread, replyToTextThread } from "@/actions/messages";
import { sendTextMessage } from "@/actions/phone";
import { EmailComposer } from "@/components/activity/email-composer";
import { useApp } from "@/components/app-context";
import { RespondActions } from "@/components/email/respond-dialog";
import { CallButton } from "@/components/phone/contact-actions";
import { RecordPicker } from "@/components/records/record-picker";
import { Dialog } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, Textarea } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tooltip } from "@/components/ui/menu";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import type { Channel, ConversationContact, ConversationItem, OpenConversation } from "@/lib/conversations/unified";
import { dayKey, formatDay, formatFull, formatTime, senderName } from "@/lib/format";
import { formatPhone, smsSegments } from "@/lib/phone/numbers";
import { ReadNote } from "./read-note";

type Show = "all" | Channel;

const channelIcon = { text: ChatBubbleLeftEllipsisIcon, email: EnvelopeIcon, call: PhoneIcon };

/**
 * A conversation: texts as bubbles, emails as cards and calls as markers
 * between them, oldest first, with one place at the bottom to text, email or
 * call. With one person on the Conversations page and a person's record; with
 * everyone at a client on the client's record, where it can be narrowed to
 * one of them. `onClose` is how it's left after Mark unread or filing it.
 */
export function ConversationThread({ conversation: c, via, onBack, onClose, embedded }: { conversation: OpenConversation; via?: Channel | null; onBack?: () => void; onClose?: (next?: string) => void; embedded?: boolean }) {
  const { workspace } = useApp();
  const tz = workspace.timezone;
  const [show, setShow] = useState<Show>("all");
  /** On a client: the one person to show, or everyone. */
  const [withId, setWithId] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // Opening it reads it, when it's this teammate's to read: every unread text and email conversation underneath.
  const canChange = c.readState.canChange;
  const unreadKey = [...c.unreadTextThreads, ...c.unreadMailThreads].join(",");
  // Marked unread from the menu while it's still open (inside a record page): leave it unread.
  const keptUnread = useRef(false);
  useEffect(() => {
    if (!canChange || !unreadKey || keptUnread.current) return;
    for (const id of c.unreadTextThreads) void openTextThread(id);
    for (const id of c.unreadMailThreads) void markThreadRead(id, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids are in unreadKey
  }, [canChange, unreadKey]);

  const shared = c.contacts.length > 1;
  const mine = withId ? c.items.filter((i) => i.personId === withId) : c.items;
  const items = show === "all" ? mine : mine.filter((i) => i.channel === show);
  const count = items.length;
  useEffect(() => {
    // After the emails have laid out, so the newest thing ends up fully in view. Inside a record page only this box scrolls.
    const frame = requestAnimationFrame(() => end.current?.scrollIntoView({ block: embedded ? "nearest" : "end" }));
    return () => cancelAnimationFrame(frame);
  }, [count, show, withId, embedded]);

  const counts = { text: 0, email: 0, call: 0 };
  for (const i of mine) counts[i.channel]++;
  // Everyone at a client or an organization together, rather than one person.
  const group = c.client ?? c.organization;
  const groupWord = c.client ? "client" : "organization";
  const one = c.contacts.length === 1 ? c.contacts[0]! : null;
  const picked = c.contacts.find((p) => p.id === withId) ?? null;
  // Who the composer answers: the person picked, else whoever was last in touch, else the client's contact.
  const lastWith = [...c.items].reverse().find((i) => i.personId && c.contacts.some((p) => p.id === i.personId))?.personId;
  const target = picked ?? one ?? c.contacts.find((p) => p.id === lastWith) ?? c.contacts[0] ?? null;
  const first = (picked ?? one)?.firstName ?? c.name;
  const href = c.client ? `/clients/${c.client.id}` : c.personId ? `/people/${c.personId}` : c.organizationId ? `/organizations/${c.organizationId}` : null;
  const sub = one
    ? [[one.title, one.organizationName].filter(Boolean).join(" at "), one.phone ? formatPhone(one.phone) : null, one.email].filter(Boolean).join(" · ") || "No phone or email on their record"
    : group
      ? c.contacts.length
        ? `Everything with ${c.contacts.length} people at this ${groupWord}`
        : `Nobody is on this ${groupWord} yet. Add a person to start a conversation.`
      : `${c.mail?.personId ? "" : "Not in the CRM · "}${c.unknown?.phone ? "texted" : "emailed"} ${c.unknown?.via ?? ""}`;
  // The people who actually appear in it, for narrowing a client's thread.
  const speakers = shared ? c.contacts.filter((p) => c.items.some((i) => i.personId === p.id)) : [];
  const chip = (on: boolean) => clsx("flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium", on ? "border-accent bg-accent text-accent-foreground" : "border-line text-secondary hover:border-line-strong");

  return (
    <>
      <header className="border-b border-line bg-surface px-4 py-3 lg:px-5">
        <div className="flex items-start gap-2.5">
          {onBack ? (
            <button type="button" onClick={onBack} className="-ml-1 rounded-md p-1 text-muted hover:bg-sunken hover:text-primary lg:hidden" aria-label="Back to conversations">
              <ChevronLeftIcon className="size-5" aria-hidden />
            </button>
          ) : null}
          <Avatar name={c.contacts.length || c.mail?.personId ? (picked?.name ?? c.name) : "#"} size="md" square={!!group && !picked} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-primary">
              {href && !embedded ? (
                <Link href={href} className="hover:underline">
                  {c.name}
                </Link>
              ) : (
                c.name
              )}
            </h2>
            <p className="truncate text-[12.5px] text-muted">{sub}</p>
            {group ? null : <ReadNote state={c.readState} read={c.read} />}
          </div>
          {target ? <CallButton variant="ghost" target={{ name: target.name, phone: target.phone, personId: target.id, clientId: c.client?.id, organizationId: c.organization?.id }} /> : null}
          <ThreadMenu conversation={c} onClose={onClose} onUnread={() => (keptUnread.current = true)} />
        </div>
        {speakers.length > 1 ? (
          <div className="mt-2.5 flex flex-wrap gap-1" role="group" aria-label="With">
            <button type="button" aria-pressed={!withId} onClick={() => setWithId(null)} className={chip(!withId)}>
              Everyone
            </button>
            {speakers.map((p) => (
              <button key={p.id} type="button" aria-pressed={withId === p.id} onClick={() => setWithId(p.id)} className={chip(withId === p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        ) : null}
        {mine.length ? (
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Show">
            {(
              [
                { value: "all", label: "Everything", n: mine.length },
                { value: "text", label: "Texts", n: counts.text },
                { value: "email", label: "Emails", n: counts.email },
                { value: "call", label: "Calls", n: counts.call },
              ] as const
            ).map((f) =>
              f.value === "all" || f.n ? (
                <button key={f.value} type="button" aria-pressed={show === f.value} onClick={() => setShow(f.value)} className={chip(show === f.value)}>
                  {f.label}
                  <span className="tabular-nums opacity-70">{f.n}</span>
                </button>
              ) : null,
            )}
          </div>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-4 py-4 scroll-thin lg:px-5">
        {items.length ? (
          <ol className="mx-auto flex max-w-3xl flex-col gap-1.5">
            {items.map((item, i) => {
              const prev = items[i - 1];
              const divider = !prev || dayKey(prev.at, tz) !== dayKey(item.at, tz);
              // In a thread with several people, each thing says who it was with.
              const who = shared && !withId ? item.personName : null;
              const name = item.personName ?? c.name;
              return (
                <li key={item.id} className="flex flex-col">
                  {divider ? (
                    <p className="my-3 text-center text-[11.5px] font-medium text-faint" suppressHydrationWarning>
                      {formatDay(item.at, tz)}
                    </p>
                  ) : null}
                  {item.channel === "text" ? <TextBubble item={item} name={name} withName={who} /> : item.channel === "email" ? <EmailCard item={item} name={name} withName={who} /> : <CallMarker item={item} first={item.personName?.split(" ")[0] ?? first} />}
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState variant="minimal" icon={ChatBubbleLeftRightIcon} title={`Nothing with ${first} yet`} description="Text, email or call them below. Everything you send and everything they answer shows up here." className="h-full" />
        )}
        <div ref={end} />
      </div>

      <Reply key={target?.id ?? "none"} conversation={c} target={target} via={via ?? null} onTarget={shared ? setWithId : undefined} />
    </>
  );
}

/** Mark unread, and for an email conversation on its own: file it, or say whose it is. */
function ThreadMenu({ conversation: c, onClose, onUnread }: { conversation: OpenConversation; onClose?: (next?: string) => void; onUnread: () => void }) {
  const { canEdit } = useApp();
  const [, start] = useTransition();
  const [linking, setLinking] = useState(false);
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, message: string, next?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Something went wrong.");
      toast.success(message);
      onClose?.(next);
    });
  const unread = () =>
    act(async () => {
      onUnread();
      // The newest conversation underneath carries the unread mark; a text wins when there are both.
      if (c.latestTextThread) return markTextThreadRead(c.latestTextThread, false);
      return markThreadRead(c.latestMailThread!, false);
    }, "Marked unread");
  const mail = canEdit ? c.mail : null;
  const move = (folder: "inbox" | "archive" | "spam" | "trash", message: string) => act(() => moveThread(mail!.threadId, folder), message);
  const canUnread = c.readState.canChange && c.read && !c.client && !c.organization && !!(c.latestTextThread || c.latestMailThread);
  if (!canUnread && !mail) return null;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More actions">
            <EllipsisHorizontalIcon />
          </Button>
        </MenuTrigger>
        <MenuContent align="end" className="w-52">
          {canUnread ? (
            <MenuItem icon={<EnvelopeIcon />} onSelect={unread}>
              Mark unread
            </MenuItem>
          ) : null}
          {mail ? (
            <>
              {!mail.personId ? (
                <MenuItem icon={<LinkIcon />} onSelect={() => setLinking(true)}>
                  Link to a person
                </MenuItem>
              ) : null}
              <MenuSeparator />
              {mail.folder !== "inbox" ? (
                <MenuItem icon={<InboxIcon />} onSelect={() => move("inbox", "Moved back to conversations")}>
                  Move back to conversations
                </MenuItem>
              ) : null}
              {mail.folder !== "archive" ? (
                <MenuItem icon={<ArchiveBoxIcon />} onSelect={() => move("archive", "Conversation archived")}>
                  Archive
                </MenuItem>
              ) : null}
              {mail.folder !== "spam" ? (
                <MenuItem icon={<ExclamationTriangleIcon />} onSelect={() => move("spam", "Marked as spam")}>
                  Mark as spam
                </MenuItem>
              ) : null}
              {mail.folder !== "trash" ? (
                <MenuItem destructive icon={<TrashIcon />} onSelect={() => move("trash", "Moved to trash")}>
                  Move to trash
                </MenuItem>
              ) : null}
            </>
          ) : null}
        </MenuContent>
      </Menu>
      {linking && mail ? (
        <Dialog open onOpenChange={(o) => !o && setLinking(false)} title="Link to a person" description="Every email in this conversation moves to their timeline, and it joins the rest of their conversation.">
          <div className="min-h-48">
            <RecordPicker
              kind="person"
              value={null}
              allowCreate={false}
              placeholder="Find a person"
              autoFocus
              onChange={(v) => {
                if (!v || !("record" in v)) return;
                const personId = v.record.id;
                setLinking(false);
                act(() => linkThread(mail.threadId, { personId }), "Linked to the person", mail.folder === "inbox" ? `p_${personId}` : undefined);
              }}
            />
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function Meta({ item, who, out, status, failed }: { item: ConversationItem; who: string; out: boolean; status?: string | null; failed?: boolean }) {
  const { workspace } = useApp();
  return (
    <Tooltip content={formatFull(item.at, workspace.timezone)}>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-faint" suppressHydrationWarning>
        {out ? `${item.campaign ? `Campaign by ${who}` : who} · ` : ""}
        {formatTime(item.at, workspace.timezone)}
        {status ? <span className={failed ? "text-error" : undefined}>· {status}</span> : null}
      </span>
    </Tooltip>
  );
}

/** Whose it is, in a thread with several people. */
function WithTag({ name, out }: { name: string | null; out: boolean }) {
  if (!name) return null;
  return <span className="mb-0.5 px-1 text-[11px] font-medium text-secondary">{out ? `To ${name}` : name}</span>;
}

function CampaignTag({ item }: { item: ConversationItem }) {
  if (!item.campaign) return null;
  return (
    <span className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-secondary">
      <MegaphoneIcon className="size-3.5 text-faint" aria-hidden />
      Campaign{item.campaign.name ? `: ${item.campaign.name}` : ""}
    </span>
  );
}

const textStatus: Partial<Record<string, string>> = { queued: "Sending", sending: "Sending", sent: "Sent", delivered: "Delivered", undelivered: "Not delivered", failed: "Didn't send" };

function TextBubble({ item, name, withName }: { item: ConversationItem; name: string; withName: string | null }) {
  const { member } = useApp();
  const out = item.direction === "outbound";
  const t = item.text!;
  const failed = t.status === "failed" || t.status === "undelivered";
  return (
    <div className={clsx("flex max-w-[85%]", out ? "self-end" : "self-start")}>
      <div className={clsx("flex min-w-0 flex-col", out ? "items-end" : "items-start")}>
        <WithTag name={withName} out={out} />
        <CampaignTag item={item} />
        <div
          className={clsx(
            "rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap",
            !t.body && !t.media ? "border border-dashed border-line bg-transparent text-muted italic" : out ? (failed ? "border border-error-border bg-error-surface text-primary" : item.campaign ? "border border-dashed border-line-strong bg-accent-soft text-accent-soft-foreground" : "bg-accent text-accent-foreground") : "border border-line bg-surface text-primary",
            out ? "rounded-br-md" : "rounded-bl-md",
          )}
        >
          {t.body || (t.media ? "" : "Deleted from the record")}
          {t.media ? (
            <span className={clsx("flex items-center gap-1 text-[12px]", t.body ? "mt-1" : "", out ? "opacity-80" : "text-muted")}>
              <PaperClipIcon className="size-3.5" aria-hidden />
              {t.media === 1 ? "A picture or file" : `${t.media} pictures or files`} (open them in Twilio)
            </span>
          ) : null}
        </div>
        <Meta item={item} out={out} who={out ? (member(item.userId)?.name ?? "A teammate") : name} status={out && t.status ? textStatus[t.status] : null} failed={failed} />
        {out && failed && t.error ? <p className="mt-0.5 max-w-full text-right text-[11.5px] text-error">{t.error}</p> : null}
      </div>
    </div>
  );
}

const deliveryLabel: Partial<Record<string, string>> = { delivered: "Delivered", delayed: "Delayed", bounced: "Bounced", failed: "Didn't send", suppressed: "Not sent, they're on the block list", complained: "Marked as spam" };

/** An email's text without its markup, for the folded preview. */
function previewOf(html: string | null) {
  if (!html) return "";
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

/**
 * An email in the flow, on the side of whoever sent it. Folded by default to
 * its subject and the first two lines; the whole card opens and closes it.
 */
function EmailCard({ item, name, withName }: { item: ConversationItem; name: string; withName: string | null }) {
  const { member, viewer, isAdmin, canEdit } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, startRemove] = useTransition();
  const out = item.direction === "outbound";
  const e = item.email!;
  // Admins can take any email off the records; everyone else only one they sent (the server holds the same line).
  const canRemove = canEdit && !!item.activityId && (isAdmin || item.userId === viewer.id);
  const remove = () => {
    if (!confirm("Remove this email? It comes off every record and conversation, for everyone, and can't be put back. The history notes that an email was removed, not what it said.")) return;
    startRemove(async () => {
      const r = await deleteActivity(item.activityId!);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Email removed");
      router.refresh();
    });
  };
  const author = out ? member(item.userId) : undefined;
  const failed = e.delivery === "bounced" || e.delivery === "failed" || e.delivery === "suppressed" || e.delivery === "complained";
  const status = out ? (e.opened && !failed ? "Opened" : e.delivery ? deliveryLabel[e.delivery] : null) : null;
  // Who else was on it: the other recipients of one we sent, or whoever they copied.
  const others = [...(out ? e.to.slice(1) : []), ...e.cc].map(senderName);
  const preview = previewOf(item.html);
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <div className={clsx("flex w-full max-w-[min(92%,38rem)] flex-col", out ? "items-end self-end" : "items-start self-start")}>
      <WithTag name={withName} out={out} />
      <CampaignTag item={item} />
      <article className={clsx("w-full min-w-0 rounded-2xl border", item.campaign ? "border-dashed border-line-strong bg-accent-soft/50" : out ? "border-accent/25 bg-accent-soft/60" : "border-line bg-surface", out ? "rounded-br-md" : "rounded-bl-md")}>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-2 rounded-2xl px-3.5 pt-2.5 pb-2 text-left">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted">
              <EnvelopeIcon className="size-3.5 text-faint" aria-hidden />
              Email
              {e.attachments.length ? <PaperClipIcon className="size-3.5 text-faint" aria-label={`${e.attachments.length} attached`} /> : null}
              {others.length ? <span className="min-w-0 truncate font-normal">· also to {others.join(", ")}</span> : null}
            </span>
            <span className="mt-0.5 block text-[13.5px] font-semibold text-primary">{item.subject || "(no subject)"}</span>
            {!open ? <span className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-secondary">{preview || "No text in this email."}</span> : null}
          </span>
          <span className="mt-0.5 flex shrink-0 items-center gap-0.5 rounded-md border border-line bg-surface py-0.5 pr-1 pl-2 text-[11.5px] font-medium text-secondary">
            {open ? "Collapse" : "Expand"}
            <Chevron className="size-4 text-muted" aria-hidden />
          </span>
        </button>
        {open ? (
          <div className="px-3.5 pb-1">
            {item.html ? <div className="prose-crm text-[13.5px] break-words" dangerouslySetInnerHTML={{ __html: item.html }} /> : <p className="text-[13px] text-muted">No text in this email.</p>}
            {e.attachments.length ? (
              <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                <PaperClipIcon className="size-3.5" aria-hidden />
                {e.attachments.join(", ")}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 pb-2.5 text-[12px] empty:hidden">
          <RespondActions target={e.respond} />
          {canRemove ? (
            <button type="button" onClick={remove} disabled={removing} className="-my-1.5 ml-auto flex min-h-6 items-center gap-1 rounded px-1 py-1.5 text-muted hover:text-error disabled:opacity-50">
              <TrashIcon className="size-3.5" aria-hidden />
              Remove
            </button>
          ) : null}
        </div>
      </article>
      <Meta item={item} out={out} who={out ? (author?.name ?? "A teammate") : name} status={status} failed={failed} />
    </div>
  );
}

function FoldedBody({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 8);
  }, [html]);
  return (
    <>
      <div ref={box} className={clsx("prose-crm mt-1 text-[13.5px] break-words", !open && "max-h-36 overflow-hidden", !open && long && "[mask-image:linear-gradient(to_bottom,black_60%,transparent)]")} dangerouslySetInnerHTML={{ __html: html }} />
      {long || open ? (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-1 text-[12px] font-medium text-secondary hover:text-primary">
          {open ? "Show less" : "Show all the notes"}
        </button>
      ) : null}
    </>
  );
}

const missed = new Set(["no-answer", "busy", "failed", "canceled"]);

/** A call, as a marker in the middle of the conversation: which way, how it went, how long, and the notes. */
function CallMarker({ item, first }: { item: ConversationItem; first: string }) {
  const { member, workspace } = useApp();
  const call = item.call!;
  const out = item.direction !== "inbound";
  const didntConnect = (call.status && missed.has(call.status)) || call.outcome === "No answer" || call.outcome === "Busy";
  const Icon = didntConnect ? PhoneXMarkIcon : out ? PhoneArrowUpRightIcon : PhoneArrowDownLeftIcon;
  const seconds = call.seconds ?? (call.minutes ? call.minutes * 60 : null);
  const length = seconds ? (seconds < 60 ? `${seconds} sec` : `${Math.round(seconds / 60)} min`) : null;
  const title = didntConnect ? (out ? `Called ${first}, no answer` : `Missed call from ${first}`) : out ? `Called ${first}` : `${first} called`;
  // A call nobody picked up has no teammate to credit.
  const who = didntConnect && !out ? null : member(item.userId)?.name;
  return (
    <div className="my-1.5 flex flex-col items-center gap-1.5">
      <Tooltip content={formatFull(item.at, workspace.timezone)}>
        <p className={clsx("flex max-w-full flex-wrap items-center justify-center gap-x-1.5 rounded-full border px-3 py-1 text-[12px]", didntConnect ? "border-error-border bg-error-surface text-error" : "border-line bg-surface text-secondary")}>
          <Icon className="size-3.5" aria-hidden />
          <span className="font-medium">{title}</span>
          <span className={didntConnect ? undefined : "text-muted"} suppressHydrationWarning>
            {[call.outcome && !didntConnect ? call.outcome : null, length, who, formatTime(item.at, workspace.timezone)].filter(Boolean).join(" · ")}
          </span>
        </p>
      </Tooltip>
      {item.html ? (
        <div className="w-full max-w-xl rounded-xl border border-dashed border-line bg-surface/60 px-3.5 py-2">
          <p className="text-[11.5px] font-medium text-muted">Call notes</p>
          <FoldedBody html={item.html} />
        </div>
      ) : null}
    </div>
  );
}

/** Why a channel can't be used right now, or null when it can. */
function useBlocked(c: OpenConversation, target: ConversationContact | null): Record<Channel, string | null> {
  const { comms, canEdit } = useApp();
  const name = target?.firstName ?? c.name;
  if (!canEdit) {
    const no = "Your role can read conversations but not answer them. Ask an admin for edit access.";
    return { text: no, email: no, call: no };
  }
  if ((c.client || c.organization) && !target) {
    const no = `Nobody is on this ${c.client ? "client" : "organization"} yet. Add a person on its page to text, email or call them.`;
    return { text: no, email: no, call: no };
  }
  return {
    text: !comms.phone
      ? "Texting isn't set up yet. An admin can connect Twilio in Settings → Phone numbers."
      : !comms.texting
        ? "You don't have a number to text from. Ask an admin to add you in Settings → Phone numbers."
        : target
          ? !target.phone
            ? `${name} has no phone number. Add one on their record to text them.`
            : target.textOptedOut
              ? `${name} replied STOP, so texts to them are blocked. They can reply START to opt back in.`
              : null
          : c.unknown?.textThreadId
            ? c.unknown.canText && comms.numbers.some((n) => n.id === c.textNumberId)
              ? null
              : "You can't text from the number this conversation is on. Ask an admin to add you in Settings → Phone numbers."
            : "There's no phone number for this address. Link it to a person to text them.",
    email: target ? (target.email ? null : `${name} has no email address. Add one on their record to email them.`) : c.unknown?.email ? "Use Reply under an email above. To write to them from scratch, link this to a person first." : "There's no email address for this number. Add them as a person to email them.",
    call: !comms.calling ? "Calling from the browser isn't set up yet. An admin can turn it on in Settings → Phone numbers." : target ? (target.phone ? null : `${name} has no phone number. Add one on their record to call them.`) : "Add them as a person to call them from here.",
  };
}

/** The bottom of a conversation: pick how to answer (and, at a client, who), then write it. */
function Reply({ conversation: c, target, via, onTarget }: { conversation: OpenConversation; target: ConversationContact | null; via: Channel | null; onTarget?: (id: string) => void }) {
  const { comms } = useApp();
  const router = useRouter();
  const blocked = useBlocked(c, target);
  const last = c.items.at(-1)?.channel;
  // Starts on what was asked for, else how they were last in touch (a call is answered by text).
  const [channel, setChannel] = useState<Channel>(via ?? (last === "email" ? "email" : blocked.text && !blocked.email ? "email" : "text"));
  const [body, setBody] = useState("");
  const [numberId, setNumberId] = useState((comms.numbers.find((n) => n.id === c.textNumberId) ?? comms.numbers.find((n) => n.id === comms.defaultNumberId) ?? comms.numbers[0])?.id ?? "");
  const [pending, start] = useTransition();
  // Asked to start with an email (New conversation, or a link from a record): its window opens straight away.
  const [writing, setWriting] = useState(via === "email" && !blocked.email);
  const first = target?.firstName ?? c.name;
  const segments = smsSegments(body);
  const links = c.client ? { clientId: c.client.id } : c.organization ? { organizationId: c.organization.id } : { personId: target?.id };

  const send = () =>
    start(async () => {
      if (!body.trim()) return;
      const r = target ? await sendTextMessage({ phoneNumberId: numberId, personId: target.id, clientId: c.client?.id ?? null, body }) : await replyToTextThread(c.unknown!.textThreadId!, { body });
      if (!r.ok) return void toast.error(r.error);
      setBody("");
      router.refresh();
    });

  const why = blocked[channel];
  return (
    // Room on the right for the agent's button, which sits over this corner until the details column takes it.
    <div className="max-h-[70%] overflow-y-auto border-t border-line bg-surface py-3 pr-[5.5rem] pl-4 scroll-thin lg:pl-5 xl:pr-5">
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <Segmented
          value={channel}
          onChange={setChannel}
          options={(["text", "email", "call"] as const).map((v) => {
            const Icon = channelIcon[v];
            return { value: v, label: v === "text" ? "Text" : v === "email" ? "Email" : "Call", icon: <Icon className="size-3.5" aria-hidden /> };
          })}
        />
        {onTarget && target ? (
          <Select aria-label="To" value={target.id} onChange={(e) => onTarget(e.target.value)} className="min-w-0 max-w-56 [&_select]:h-8 [&_select]:text-[12.5px]">
            {c.contacts.map((p) => (
              <option key={p.id} value={p.id}>
                To {p.name}
              </option>
            ))}
          </Select>
        ) : null}
        {channel === "text" && !why && comms.numbers.length > 1 ? (
          <Select aria-label="Text from" value={numberId} onChange={(e) => setNumberId(e.target.value)} disabled={!target} className="min-w-0 max-w-64 [&_select]:h-8 [&_select]:text-[12.5px]">
            {comms.numbers.map((n) => (
              <option key={n.id} value={n.id}>
                From {n.label} · {formatPhone(n.number)}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {why ? (
        <p className="flex items-start gap-1.5 py-1 text-[13px] text-muted">{why}</p>
      ) : channel === "text" ? (
        <>
          <div className="flex items-end gap-2">
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!pending) send();
                }
              }}
              rows={2}
              maxLength={1600}
              placeholder={`Text ${first}`}
              aria-label={`Text ${target?.name ?? c.name}`}
              className="min-h-11 flex-1 resize-none"
            />
            <Button variant="primary" size="icon" loading={pending} disabled={!body.trim()} onClick={send} aria-label="Send text">
              {!pending ? <ArrowUpIcon /> : null}
            </Button>
          </div>
          <p className="mt-1.5 flex flex-wrap gap-x-2 text-[11.5px] text-faint">
            <span>Enter sends, Shift+Enter adds a line</span>
            {body.length ? (
              <span className="ml-auto tabular-nums">
                {body.length} characters · {segments} {segments === 1 ? "message" : "messages"}
              </span>
            ) : null}
          </p>
        </>
      ) : channel === "email" ? (
        <>
          {/* Written in a window of its own, so the conversation keeps its height behind it. */}
          <Button variant="outline" onClick={() => setWriting(true)}>
            <PencilSquareIcon />
            Write an email to {first}
          </Button>
          {writing ? (
            <Dialog open onOpenChange={(o) => !o && setWriting(false)} title={`Email ${target!.name}`} size="lg" sticky>
              <EmailComposer
                links={links}
                recipient={{ personId: target!.id, name: target!.name, email: target!.email }}
                contacts={c.client || c.organization ? c.contacts.map((p) => ({ personId: p.id, name: p.name, email: p.email })) : []}
                onDraftSent={() => {
                  setWriting(false);
                  router.refresh();
                }}
              />
            </Dialog>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3 py-1">
          <CallButton variant="primary" size="md" label={`Call ${first}`} target={{ name: target!.name, phone: target!.phone, personId: target!.id, clientId: c.client?.id, organizationId: c.organization?.id }} />
          <p className="text-[12.5px] text-muted">Rings {formatPhone(target!.phone)} from your browser. The call and your notes are saved here when you hang up.</p>
        </div>
      )}
    </div>
  );
}
