import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ActionError, type User } from "@/lib/auth";
import { emailBrand } from "@/lib/brand";
import { MAX_EMAIL_RECIPIENTS } from "@/lib/constants";
import { touch, touchPeople } from "@/lib/crm/events";
import type { Links } from "@/lib/crm/match";
import { setActivityPeople } from "@/lib/crm/service/activities";
import { emailFrom, fromAs, getResend, inEmailScope, sendEmail } from "@/lib/email";
import { escapeHtml, fillMergeTagsHtml, mergeValues, type MergeValues } from "@/lib/email/merge-tags";
import { creditSender, InboxError, must, syncThread } from "@/lib/email/inbox";
import { outlookSignature, workspaceSignature } from "@/lib/email/signature";
import { microsoftConfigured } from "@/lib/microsoft/config";
import { accountOf, GraphError, type ConnectedAccount } from "@/lib/microsoft/graph";
import { dropPrivateReply, findMailboxMessage, mailboxReplyTo, ownPrivateEmail, respondFromMailbox, savePrivateReply, sendFromMailbox } from "@/lib/microsoft/mail";
import { htmlToText, sanitizeHtml } from "@/lib/safe-html";
import { viewerTimeZone } from "@/lib/viewer-time-zone";
import { getWorkspace } from "@/lib/workspace";
import DirectEmail from "@/emails/direct";
import { plainEmailFragment } from "@/emails/plain";
import { bareAddress, quotedOriginal, respondRecipients, respondSubject, type OriginalEmail, type RespondMode } from "./respond-rules";

/**
 * Replying to and forwarding an email that's in the CRM, from wherever it's
 * shown: the shared inbox, My Outlook, or a record's timeline.
 *
 * It goes out the way the original came in. Mail in a Resend inbox is answered
 * from that inbox, inside its conversation. Anything else goes from the
 * teammate's own Outlook when it's connected: when their mailbox has the
 * message, Outlook drafts the reply or forward itself (same conversation, the
 * original quoted, a forward's attachments carried over); when it doesn't, a
 * new email quotes it. Without a mailbox it's sent from the CRM's address with
 * replies to the teammate. Whatever is sent is logged on the original's records,
 * except an answer to a private email, which stays private to its teammate.
 */

const { activities, syncedEmails, outboundEmails, inboxMessages, inboxThreads, connectedAccounts, people, users } = schema;

/** Which email: an entry on a timeline, one of the viewer's private synced emails, or a message in a Resend inbox conversation. */
export type RespondTarget = { kind: "activity" | "synced" | "inbox"; id: string };

type Loaded = {
  original: OriginalEmail;
  links: Links;
  /** Private to the viewer: what's sent in answer is kept private too. */
  private: boolean;
  /** In a Resend inbox: answered from there. */
  inbox: { inboxId: string; threadId: string; emailId: string; address: string } | null;
  /** How to find it in the viewer's own mailbox. */
  mailbox: { externalId: string | null; internetMessageId: string | null; conversationId: string | null };
};

const GONE = "This email isn't in the CRM anymore. Refresh the page and try again.";
const list = (s: string | null | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

async function loadOriginal(target: RespondTarget, user: User): Promise<Loaded> {
  const db = await getDb();
  if (target.kind === "synced") {
    const e = await ownPrivateEmail(user.id, target.id);
    if (!e) throw new ActionError("That email isn't in your synced mail anymore.");
    return {
      original: { direction: e.direction, from: e.from, to: e.to, cc: [], subject: e.subject, html: e.body, sentAt: e.sentAt },
      links: { personId: e.personId, organizationId: e.organizationId, clientId: e.clientId },
      private: true,
      inbox: null,
      mailbox: { externalId: e.externalId, internetMessageId: e.internetMessageId, conversationId: e.conversationId },
    };
  }

  const message = async (where: ReturnType<typeof eq>) => {
    const [m] = await db
      .select({ message: inboxMessages, thread: inboxThreads })
      .from(inboxMessages)
      .innerJoin(inboxThreads, eq(inboxThreads.id, inboxMessages.threadId))
      .where(and(where, isNull(inboxMessages.hiddenAt)))
      .limit(1);
    return m ?? null;
  };
  const inboxOf = (m: NonNullable<Awaited<ReturnType<typeof message>>>): Loaded["inbox"] => ({ inboxId: m.thread.resendInboxId, threadId: m.thread.resendThreadId, emailId: m.message.resendEmailId, address: m.thread.inboxAddress });
  const fromMessage = (m: NonNullable<Awaited<ReturnType<typeof message>>>): OriginalEmail => ({
    direction: m.message.direction,
    from: m.message.from,
    to: m.message.to,
    cc: m.message.cc,
    subject: m.message.subject ?? m.thread.subject,
    html: m.message.html,
    sentAt: m.message.sentAt,
  });

  if (target.kind === "inbox") {
    const m = await message(eq(inboxMessages.id, target.id));
    if (!m) throw new ActionError(GONE);
    return {
      original: fromMessage(m),
      links: { personId: m.thread.personId, organizationId: m.thread.organizationId, clientId: m.thread.clientId },
      private: false,
      inbox: inboxOf(m),
      mailbox: { externalId: null, internetMessageId: null, conversationId: null },
    };
  }

  const [row] = await db
    .select({ a: activities, synced: syncedEmails, mailboxUserId: connectedAccounts.userId, out: outboundEmails, senderEmail: users.email, personEmail: people.email })
    .from(activities)
    .leftJoin(syncedEmails, eq(syncedEmails.id, activities.syncedEmailId))
    .leftJoin(connectedAccounts, eq(connectedAccounts.id, syncedEmails.accountId))
    .leftJoin(outboundEmails, eq(outboundEmails.id, activities.emailId))
    .leftJoin(users, eq(users.id, activities.userId))
    .leftJoin(people, eq(people.id, activities.personId))
    .where(and(eq(activities.id, target.id), eq(activities.type, "email")));
  if (!row) throw new ActionError(GONE);
  const { a } = row;
  const links = { personId: a.personId, organizationId: a.organizationId, clientId: a.clientId };
  const direction = a.direction === "inbound" ? ("inbound" as const) : ("outbound" as const);
  const sentAt = a.occurredAt ?? a.createdAt;
  const m = a.inboxThreadId ? await message(eq(inboxMessages.activityId, a.id)) : null;
  if (m) {
    return { original: { ...fromMessage(m), subject: a.subject ?? m.message.subject, html: a.body ?? m.message.html }, links, private: false, inbox: inboxOf(m), mailbox: { externalId: null, internetMessageId: null, conversationId: null } };
  }
  const content = { direction, subject: a.subject, html: a.body, sentAt };
  if (row.synced) {
    return {
      original: { ...content, from: row.synced.from, to: row.synced.to, cc: [] },
      links,
      private: false,
      inbox: null,
      // The stored id is the message's id in the mailbox it was copied from: only good in the viewer's own.
      mailbox: { externalId: row.mailboxUserId === user.id ? row.synced.externalId : null, internetMessageId: row.synced.internetMessageId, conversationId: row.synced.conversationId },
    };
  }
  if (row.out) {
    return { original: { ...content, from: row.senderEmail, to: list(row.out.to), cc: list(row.out.cc) }, links, private: false, inbox: null, mailbox: { externalId: null, internetMessageId: row.out.messageId, conversationId: null } };
  }
  // Logged by hand: it was with the record's person.
  const theirs = row.personEmail ? [row.personEmail] : [];
  return {
    original: direction === "inbound" ? { ...content, from: theirs[0] ?? null, to: [], cc: [] } : { ...content, from: row.senderEmail, to: theirs, cc: [] },
    links,
    private: false,
    inbox: null,
    mailbox: { externalId: null, internetMessageId: null, conversationId: null },
  };
}

type Channel = { kind: "inbox"; inbox: NonNullable<Loaded["inbox"]> } | { kind: "mailbox"; account: ConnectedAccount } | { kind: "crm" };

async function channelFor(loaded: Loaded, user: User): Promise<Channel> {
  if (loaded.inbox && getResend()) {
    if (!inEmailScope(loaded.inbox.address)) throw new ActionError(`${loaded.inbox.address} is on a domain this CRM doesn't manage. Add the domain to RESEND_DOMAINS to answer its mail here.`);
    return { kind: "inbox", inbox: loaded.inbox };
  }
  const account = microsoftConfigured() ? await accountOf(user.id) : null;
  if (account && account.status === "active" && account.sendMail) return { kind: "mailbox", account };
  if (loaded.private) {
    throw new ActionError(
      account && account.status !== "active"
        ? "Your Microsoft account needs reconnecting before you can answer a private email. Reconnect it in Settings → Email and calendar."
        : "Private email is answered from your own Outlook. Turn on sending from your mailbox in Settings → Email and calendar, then try again.",
    );
  }
  return { kind: "crm" };
}

const mine = (channel: Channel, user: User) => [user.email, ...(channel.kind === "mailbox" ? [channel.account.email] : []), ...(channel.kind === "inbox" ? [channel.inbox.address] : [])];

/** Whether the viewer's own mailbox holds the message, so Outlook can draft the answer itself. A mailbox that doesn't answer counts as no. */
async function inMailbox(account: ConnectedAccount, loaded: Loaded) {
  if (!loaded.mailbox.externalId && !loaded.mailbox.internetMessageId) return null;
  try {
    return await findMailboxMessage(account, loaded.mailbox);
  } catch (err) {
    if (err instanceof GraphError) return null;
    throw err;
  }
}

/**
 * The Reply-To of mail that came in, read from where the message lives (the
 * Resend inbox, or the viewer's own mailbox): the CRM's copy doesn't keep it.
 * Nothing when it has none or the lookup fails, and the reply goes to the sender.
 */
async function replyToOf(channel: Channel, graphId: string | null): Promise<string[]> {
  try {
    if (channel.kind === "inbox") {
      const { inboxId, threadId, emailId } = channel.inbox;
      const res = await getResend()!.inboxes.threads.emails.get({ inboxId, threadId, emailId });
      return res.data?.reply_to ?? [];
    }
    if (channel.kind === "mailbox" && graphId) return await mailboxReplyTo(channel.account, graphId);
  } catch (err) {
    console.error("[email] reply-to lookup", err);
  }
  return [];
}

/** What the dialog starts with: where it sends from, who it's addressed to, the subject, and what goes along. */
export async function respondContext(user: User, target: RespondTarget, mode: RespondMode) {
  const loaded = await loadOriginal(target, user);
  const channel = await channelFor(loaded, user);
  const graphId = channel.kind === "mailbox" ? await inMailbox(channel.account, loaded) : null;
  const native = !!graphId;
  const original = { ...loaded.original, replyTo: mode !== "forward" && loaded.original.direction === "inbound" ? await replyToOf(channel, graphId) : [] };
  const from = channel.kind === "inbox" ? channel.inbox.address : channel.kind === "mailbox" ? channel.account.email : bareAddress(emailFrom);
  return {
    channel: channel.kind,
    from,
    /** From the CRM's address, replies come back to the teammate. */
    replyTo: channel.kind === "crm" ? user.email : null,
    ...respondRecipients(original, mode, mine(channel, user)),
    subject: respondSubject(loaded.original.subject, mode),
    /** A forward takes the original's attachments along only when the mailbox or inbox it's in sends it. */
    carriesAttachments: mode === "forward" && (channel.kind === "inbox" || native),
    private: loaded.private,
  };
}

export type RespondContext = Awaited<ReturnType<typeof respondContext>>;

/**
 * What fields from a template say in an answer going to `address`: worked out
 * the same way sending does (mergeValuesFor), for the dialog to show in the
 * fields' chips before it's sent.
 */
export async function respondFieldValues(user: User, target: RespondTarget, address: string) {
  const loaded = await loadOriginal(target, user);
  return mergeValuesFor(bareAddress(address), loaded.links, user);
}

export type RespondInput = { target: RespondTarget; mode: RespondMode; to: string[]; cc: string[]; subject: string; body: string };

/** Sends the reply or forward and logs it. Returns where it went out from. */
export async function sendResponse(user: User, input: RespondInput): Promise<{ channel: Channel["kind"] }> {
  const { mode } = input;
  const to = [...new Set(input.to.map(bareAddress))];
  const cc = [...new Set(input.cc.map(bareAddress))].filter((a) => !to.includes(a));
  if (!to.length) throw new ActionError("Add who it's to, then send.");
  if (to.length + cc.length > MAX_EMAIL_RECIPIENTS) {
    throw new ActionError(`An email can go to ${MAX_EMAIL_RECIPIENTS} addresses at most, counting To and Cc. This one has ${to.length + cc.length}: take ${to.length + cc.length - MAX_EMAIL_RECIPIENTS} off and send again.`);
  }
  const loaded = await loadOriginal(input.target, user);
  const channel = await channelFor(loaded, user);
  // Fields from a template ({{first_name}}) fill in for the first person it's to, in the message the teammate wrote only: never the quoted original.
  const values = await mergeValuesFor(to[0], loaded.links, user);
  const html = fillMergeTagsHtml(sanitizeHtml(input.body), values);
  const written = !!htmlToText(html);
  if (!written && mode !== "forward") throw new ActionError("Write a reply first.");
  const message = written ? html : "";
  // The subject is sent as written: it's inherited from the other side's email, so a tag in it must never pull CRM data into the answer.
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim() || respondSubject(loaded.original.subject, mode);

  if (channel.kind === "inbox") {
    const { inboxId, threadId, emailId } = channel.inbox;
    const resend = getResend()!;
    const key = crypto.randomUUID();
    try {
      let sentId: string;
      if (mode === "forward") {
        sentId = must(await resend.inboxes.threads.emails.forward({ inboxId, threadId, emailId, to, cc: cc.length ? cc : undefined, subject, html: message || undefined }, { idempotencyKey: `forward-${key}` }), "forward the email").id;
      } else {
        const draft = must(await resend.inboxes.drafts.create({ inboxId, threadId, replyToEmailId: emailId, to, cc: cc.length ? cc : undefined, subject, html: message }, { idempotencyKey: `draft-${key}` }), "prepare the reply");
        sentId = must(await resend.inboxes.drafts.send({ inboxId, draftId: draft.id }, { idempotencyKey: `send-${key}` }), "send the reply").id;
      }
      // The sync logs it on the conversation's records, credited to whoever sent it.
      await creditSender(sentId, user.id);
      await syncThread(inboxId, threadId);
    } catch (err) {
      if (err instanceof InboxError) throw new ActionError(err.message);
      throw err;
    }
    return { channel: "inbox" };
  }

  const [brand, ws] = await Promise.all([emailBrand(), getWorkspace()]);
  const signature = workspaceSignature(brand.signature, user);
  // Stored bodies are sanitized when they're saved; once more before one goes out in an email.
  const quoted = quotedOriginal({ ...loaded.original, html: sanitizeHtml(loaded.original.html) }, mode, await viewerTimeZone(ws.timezone));

  if (channel.kind === "mailbox") {
    const { account } = channel;
    const top = plainEmailFragment(message, outlookSignature(user, signature));
    // A private answer is on record as private before it's sent, so the sync can never put its Sent Items copy on the record first.
    let privateRow: string | null = null;
    const keepPrivate = loaded.private
      ? async (draft: { graphId: string; messageId: string | null }) => {
          privateRow = await savePrivateReply(account, draft, { to: [...to, ...cc], subject, body: message || null, conversationId: loaded.mailbox.conversationId, ...loaded.links });
        }
      : undefined;
    let sent: { messageId: string | null; graphId: string };
    try {
      const graphId = await inMailbox(account, loaded);
      sent = graphId
        ? await respondFromMailbox(account, graphId, mode, { to, cc, subject, html: top }, keepPrivate)
        : await sendFromMailbox(account, { to, cc, subject, html: `<html><head><meta charset="utf-8"></head><body>${top}${plainEmailFragment(quoted)}</body></html>`, attachments: [] }, keepPrivate);
    } catch (err) {
      if (err instanceof GraphError) {
        // Microsoft said no, so nothing went out. Any other failure leaves the row: better a private entry for an email that may not have gone than a sent one with no marker.
        if (privateRow) await dropPrivateReply(privateRow);
        throw new ActionError(err.message);
      }
      throw err;
    }
    if (!loaded.private) await logSent(user, loaded, { mode, to, cc, subject, body: message, provider: "microsoft", messageId: sent.messageId });
    return { channel: "mailbox" };
  }

  // From the CRM's own address: a new email with the original under it, and replies to the teammate.
  const db = await getDb();
  const [outbound] = await db
    .insert(outboundEmails)
    .values({ personId: loaded.links.personId, clientId: loaded.links.clientId, userId: user.id, to: to.join(", "), cc: cc.join(", ") || null, replyTo: user.email, subject, provider: "resend" })
    .returning({ id: outboundEmails.id });
  // A Message-ID comes from the other side's mail: only one shaped like an id goes into a header.
  const threadId = /^<[^\s<>]+>$/.test(loaded.mailbox.internetMessageId ?? "") ? loaded.mailbox.internetMessageId : null;
  let resendId: string | null;
  try {
    resendId = (
      await sendEmail({
        from: fromAs(brand.senderName ? `${user.name} · ${brand.senderName}` : user.name),
        to,
        cc: cc.length ? cc : undefined,
        replyTo: user.email,
        subject,
        react: DirectEmail({ brand, html: `${message}${signature ? `<p>${signature.split("\n").map(escapeHtml).join("<br>")}</p>` : ""}${quoted}`, preview: htmlToText(message).split("\n").find(Boolean)?.slice(0, 120) ?? subject, signature: null }),
        // So the reply joins the conversation in the other side's mail app.
        headers: mode !== "forward" && threadId ? { "In-Reply-To": threadId, References: threadId } : undefined,
        tags: [{ name: "type", value: "direct" }],
        idempotencyKey: `direct-${outbound.id}`,
      })
    ).id;
  } catch (err) {
    await db.delete(outboundEmails).where(eq(outboundEmails.id, outbound.id));
    throw err;
  }
  if (resendId) await db.update(outboundEmails).set({ resendId }).where(eq(outboundEmails.id, outbound.id));
  await logSent(user, loaded, { mode, to, cc, subject, body: message, outboundId: outbound.id });
  return { channel: "crm" };
}

/**
 * What merge fields fill in with for an answer: the CRM person the first To
 * address belongs to, and the sender. The record's own person wins when the
 * address is theirs, then whoever has it as their main address, then whoever
 * has it as one of their other addresses. An address nobody in the CRM has
 * leaves the fields to their fallbacks.
 */
async function mergeValuesFor(address: string, links: Links, user: User): Promise<MergeValues> {
  const db = await getDb();
  const lower = address.toLowerCase();
  const matches = await db
    .select({ person: people, organizationName: schema.organizations.name, ownerName: users.name })
    .from(people)
    .leftJoin(schema.organizations, eq(schema.organizations.id, people.organizationId))
    .leftJoin(users, eq(users.id, people.ownerId))
    .where(
      and(
        isNull(people.archivedAt),
        or(eq(sql`lower(${people.email})`, lower), sql`exists (select 1 from jsonb_array_elements_text(${people.otherEmails}) o(email) where lower(o.email) = ${lower})`),
      ),
    )
    .limit(20);
  const row = matches.find((m) => m.person.id === links.personId) ?? matches.find((m) => m.person.email?.toLowerCase() === lower) ?? matches[0];
  if (!row) return mergeValues({ email: address }, user);
  const [client] = links.clientId ? await db.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, links.clientId)) : [];
  // {{email}} is the address this is going to, which may be one of their other ones.
  return mergeValues({ ...row.person, email: address, organizationName: row.organizationName, ownerName: row.ownerName, clientName: client?.name }, user);
}

/** The sent reply or forward on the original's records, like any email sent from a record. */
async function logSent(
  user: User,
  loaded: Loaded,
  sent: { mode: RespondMode; to: string[]; cc: string[]; subject: string; body: string } & ({ outboundId: string } | { provider: "microsoft"; messageId: string | null }),
) {
  const db = await getDb();
  const { links } = loaded;
  // Everyone it went to who's in the CRM. A reply is contact with the record; passing an email on is only when it went to the record's own person.
  const everyone = [...sent.to, ...sent.cc];
  const reached = (
    await db
      .select({ id: people.id })
      .from(people)
      .where(and(isNull(people.archivedAt), inArray(sql`lower(${people.email})`, everyone)))
  ).map((p) => p.id);
  const contact = sent.mode !== "forward" || (!!links.personId && reached.includes(links.personId));
  let emailId: string;
  if ("outboundId" in sent && !contact) await db.update(outboundEmails).set({ passedOn: true }).where(eq(outboundEmails.id, sent.outboundId));
  if ("outboundId" in sent) emailId = sent.outboundId;
  else {
    const [row] = await db
      .insert(outboundEmails)
      .values({ personId: links.personId, clientId: links.clientId, userId: user.id, to: sent.to.join(", "), cc: sent.cc.join(", ") || null, subject: sent.subject, provider: sent.provider, messageId: sent.messageId, passedOn: !contact })
      .returning({ id: outboundEmails.id });
    emailId = row.id;
  }
  if (!links.personId && !links.organizationId && !links.clientId) return;
  const now = new Date();
  const [activity] = await db
    .insert(activities)
    .values({ type: "email", direction: "outbound", subject: sent.subject, body: sent.body || null, occurredAt: now, userId: user.id, assigneeId: user.id, emailId, ...links })
    .returning({ id: activities.id });
  const otherIds = reached.filter((id) => id !== links.personId);
  if (otherIds.length) await setActivityPeople(activity.id, otherIds);
  if (contact) {
    await touch(links, now);
    await touchPeople(otherIds, now, links.clientId);
  }
}
