"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import {
  ArrowUpIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronLeftIcon,
  EnvelopeIcon,
  MegaphoneIcon,
  PaperClipIcon,
  PhoneArrowDownLeftIcon,
  PhoneArrowUpRightIcon,
  PhoneIcon,
  PhoneXMarkIcon,
} from "@heroicons/react/20/solid";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import { markThreadRead } from "@/actions/inbox";
import { openTextThread, replyToTextThread } from "@/actions/messages";
import { sendTextMessage } from "@/actions/phone";
import { EmailComposer } from "@/components/activity/email-composer";
import { useApp } from "@/components/app-context";
import { RespondActions } from "@/components/email/respond-dialog";
import { CallButton } from "@/components/phone/contact-actions";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, Textarea } from "@/components/ui/field";
import { Tooltip } from "@/components/ui/menu";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import type { Channel, ConversationItem, OpenConversation } from "@/lib/conversations/unified";
import { dayKey, formatDay, formatFull, formatTime, senderName } from "@/lib/format";
import { formatPhone, smsSegments } from "@/lib/phone/numbers";
import { ReadNote } from "./read-note";

type Show = "all" | Channel;

const channelIcon = { text: ChatBubbleLeftEllipsisIcon, email: EnvelopeIcon, call: PhoneIcon };

/**
 * One person's conversation: their texts as bubbles, their emails as cards
 * and their calls as markers between them, oldest first, with one place at
 * the bottom to text, email or call them. Used by the Conversations page;
 * written to stand alone so a record page can show the same thing.
 */
export function ConversationThread({ conversation: c, via, onBack }: { conversation: OpenConversation; via?: Channel | null; onBack?: () => void }) {
  const { workspace } = useApp();
  const tz = workspace.timezone;
  const [show, setShow] = useState<Show>("all");
  const end = useRef<HTMLDivElement>(null);

  // Opening it reads it, when it's this teammate's to read: every unread text and email conversation underneath.
  const canChange = c.readState.canChange;
  const unreadKey = [...c.unreadTextThreads, ...c.unreadMailThreads].join(",");
  useEffect(() => {
    if (!canChange || !unreadKey) return;
    for (const id of c.unreadTextThreads) void openTextThread(id);
    for (const id of c.unreadMailThreads) void markThreadRead(id, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids are in unreadKey
  }, [canChange, unreadKey]);

  const items = show === "all" ? c.items : c.items.filter((i) => i.channel === show);
  const count = items.length;
  useEffect(() => {
    // After the emails have measured and folded themselves, so the newest thing ends up fully in view.
    const frame = requestAnimationFrame(() => end.current?.scrollIntoView({ block: "end" }));
    return () => cancelAnimationFrame(frame);
  }, [count, show]);

  const counts = { text: 0, email: 0, call: 0 };
  for (const i of c.items) counts[i.channel]++;
  const first = c.person?.firstName ?? c.name;
  const href = c.person ? `/people/${c.person.id}` : c.organizationId ? `/organizations/${c.organizationId}` : null;
  const sub = c.person
    ? [[c.person.title, c.person.organizationName].filter(Boolean).join(" at "), c.person.phone ? formatPhone(c.person.phone) : null, c.person.email].filter(Boolean).join(" · ")
    : `Not in the CRM · ${c.unknown?.phone ? "texted" : "emailed"} ${c.unknown?.via ?? ""}`;

  return (
    <>
      <header className="border-b border-line bg-surface px-4 py-3 lg:px-5">
        <div className="flex items-start gap-2.5">
          {onBack ? (
            <button type="button" onClick={onBack} className="-ml-1 rounded-md p-1 text-muted hover:bg-sunken hover:text-primary lg:hidden" aria-label="Back to conversations">
              <ChevronLeftIcon className="size-5" />
            </button>
          ) : null}
          <Avatar name={c.person ? c.name : "#"} size="md" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-primary">
              {href ? (
                <Link href={href} className="hover:underline">
                  {c.name}
                </Link>
              ) : (
                c.name
              )}
            </h2>
            <p className="truncate text-[12.5px] text-muted">{sub || "No phone or email on their record"}</p>
            <ReadNote state={c.readState} read={c.read} />
          </div>
          {c.person ? <CallButton variant="ghost" target={{ name: c.name, phone: c.person.phone, personId: c.person.id }} /> : null}
        </div>
        {c.items.length ? (
          <div className="mt-2.5 flex flex-wrap gap-1" role="group" aria-label="Show">
            {(
              [
                { value: "all", label: "Everything", n: c.items.length },
                { value: "text", label: "Texts", n: counts.text },
                { value: "email", label: "Emails", n: counts.email },
                { value: "call", label: "Calls", n: counts.call },
              ] as const
            ).map((f) =>
              f.value === "all" || f.n ? (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={show === f.value}
                  onClick={() => setShow(f.value)}
                  className={clsx("flex h-6.5 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium", show === f.value ? "border-accent bg-accent text-accent-foreground" : "border-line text-secondary hover:border-line-strong")}
                >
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
              return (
                <li key={item.id} className="flex flex-col">
                  {divider ? (
                    <p className="my-3 text-center text-[11.5px] font-medium text-faint" suppressHydrationWarning>
                      {formatDay(item.at, tz)}
                    </p>
                  ) : null}
                  {item.channel === "text" ? <TextBubble item={item} name={c.name} /> : item.channel === "email" ? <EmailCard item={item} name={c.name} /> : <CallMarker item={item} first={first} />}
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState variant="minimal" icon={ChatBubbleLeftRightIcon} title={`Nothing with ${first} yet`} description="Text, email or call them below. Everything you send and everything they answer shows up here." className="h-full" />
        )}
        <div ref={end} />
      </div>

      <Reply conversation={c} via={via ?? null} />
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

function TextBubble({ item, name }: { item: ConversationItem; name: string }) {
  const { member } = useApp();
  const out = item.direction === "outbound";
  const t = item.text!;
  const failed = t.status === "failed" || t.status === "undelivered";
  return (
    <div className={clsx("flex max-w-[85%]", out ? "self-end" : "self-start")}>
      <div className={clsx("flex min-w-0 flex-col", out ? "items-end" : "items-start")}>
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

/** An email in the flow: on the side of whoever sent it, wider than a text, long ones folded until asked for. */
function EmailCard({ item, name }: { item: ConversationItem; name: string }) {
  const { member } = useApp();
  const out = item.direction === "outbound";
  const e = item.email!;
  const author = out ? member(item.userId) : undefined;
  const failed = e.delivery === "bounced" || e.delivery === "failed" || e.delivery === "suppressed" || e.delivery === "complained";
  const status = out ? (e.opened && !failed ? "Opened" : e.delivery ? deliveryLabel[e.delivery] : null) : null;
  // Who else was on it: the other recipients of one we sent, or whoever they copied.
  const others = [...(out ? e.to.slice(1) : []), ...e.cc].map(senderName);
  return (
    <div className={clsx("flex w-full max-w-[min(92%,38rem)] flex-col", out ? "items-end self-end" : "items-start self-start")}>
      <CampaignTag item={item} />
      <article className={clsx("w-full min-w-0 rounded-2xl border px-3.5 py-2.5", item.campaign ? "border-dashed border-line-strong bg-accent-soft/50" : out ? "border-accent/25 bg-accent-soft/60" : "border-line bg-surface", out ? "rounded-br-md" : "rounded-bl-md")}>
        <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted">
          <EnvelopeIcon className="size-3.5 text-faint" aria-hidden />
          Email
          {others.length ? <span className="min-w-0 truncate font-normal">· also to {others.join(", ")}</span> : null}
        </p>
        <h3 className="mt-0.5 text-[13.5px] font-semibold text-primary">{item.subject || "(no subject)"}</h3>
        {item.html ? <FoldedBody html={item.html} /> : <p className="mt-1 text-[13px] text-muted">No text in this email.</p>}
        {e.attachments.length ? (
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
            <PaperClipIcon className="size-3.5" aria-hidden />
            {e.attachments.join(", ")}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] empty:hidden">
          <RespondActions target={e.respond} />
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
          {open ? "Show less" : "Show the whole email"}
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
function useBlocked(c: OpenConversation): Record<Channel, string | null> {
  const { comms, canEdit } = useApp();
  const name = c.person?.firstName ?? c.name;
  if (!canEdit) {
    const no = "Your role can read conversations but not answer them. Ask an admin for edit access.";
    return { text: no, email: no, call: no };
  }
  return {
    text: !comms.phone
      ? "Texting isn't set up yet. An admin can connect Twilio in Settings → Phone numbers."
      : !comms.texting
        ? "You don't have a number to text from. Ask an admin to add you in Settings → Phone numbers."
        : c.person
          ? !c.person.phone
            ? `${name} has no phone number. Add one on their record to text them.`
            : c.person.textOptedOut
              ? `${name} replied STOP, so texts to them are blocked. They can reply START to opt back in.`
              : null
          : c.unknown?.textThreadId
            ? c.unknown.canText && comms.numbers.some((n) => n.id === c.textNumberId)
              ? null
              : "You can't text from the number this conversation is on. Ask an admin to add you in Settings → Phone numbers."
            : "There's no phone number for this address. Add them as a person to text them.",
    email: c.person ? (c.person.email ? null : `${name} has no email address. Add one on their record to email them.`) : c.unknown?.email ? "Use Reply under an email above. To write to them from scratch, add them as a person first." : "There's no email address for this number. Add them as a person to email them.",
    call: !comms.calling ? "Calling from the browser isn't set up yet. An admin can turn it on in Settings → Phone numbers." : c.person ? (c.person.phone ? null : `${name} has no phone number. Add one on their record to call them.`) : "Add them as a person to call them from here.",
  };
}

/** The bottom of a conversation: pick how to answer, then write it. */
function Reply({ conversation: c, via }: { conversation: OpenConversation; via: Channel | null }) {
  const { comms } = useApp();
  const router = useRouter();
  const blocked = useBlocked(c);
  const last = c.items.at(-1)?.channel;
  // Starts on what was asked for, else how they were last in touch (a call is answered by text).
  const [channel, setChannel] = useState<Channel>(via ?? (last === "email" ? "email" : blocked.text && !blocked.email ? "email" : "text"));
  const [body, setBody] = useState("");
  const [numberId, setNumberId] = useState((comms.numbers.find((n) => n.id === c.textNumberId) ?? comms.numbers.find((n) => n.id === comms.defaultNumberId) ?? comms.numbers[0])?.id ?? "");
  const [pending, start] = useTransition();
  const first = c.person?.firstName ?? c.name;
  const segments = smsSegments(body);

  const send = () =>
    start(async () => {
      if (!body.trim()) return;
      const r = c.person ? await sendTextMessage({ phoneNumberId: numberId, personId: c.person.id, body }) : await replyToTextThread(c.unknown!.textThreadId!, { body });
      if (!r.ok) return void toast.error(r.error);
      setBody("");
      router.refresh();
    });

  const why = blocked[channel];
  return (
    // Room on the right for the agent's button, which sits over this corner until the details column takes it.
    <div className="max-h-[70%] overflow-y-auto border-t border-line bg-surface py-3 pr-[5.5rem] pl-4 scroll-thin lg:pl-5 xl:pr-5">
      <div className="mb-2.5 flex items-center gap-2">
        <Segmented
          value={channel}
          onChange={setChannel}
          options={(["text", "email", "call"] as const).map((v) => {
            const Icon = channelIcon[v];
            return { value: v, label: v === "text" ? "Text" : v === "email" ? "Email" : "Call", icon: <Icon className="size-3.5" aria-hidden /> };
          })}
        />
        {channel === "text" && !why && comms.numbers.length > 1 ? (
          <Select aria-label="Text from" value={numberId} onChange={(e) => setNumberId(e.target.value)} disabled={!c.person} className="min-w-0 max-w-64 [&_select]:h-8 [&_select]:text-[12.5px]">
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
              aria-label={`Text ${c.name}`}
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
        <EmailComposer links={{ personId: c.person!.id }} recipient={{ personId: c.person!.id, name: c.name, email: c.person!.email }} />
      ) : (
        <div className="flex flex-wrap items-center gap-3 py-1">
          <CallButton variant="primary" size="md" label={`Call ${first}`} target={{ name: c.name, phone: c.person!.phone, personId: c.person!.id }} />
          <p className="text-[12.5px] text-muted">Rings {formatPhone(c.person!.phone)} from your browser. The call and your notes are saved here when you hang up.</p>
        </div>
      )}
    </div>
  );
}
