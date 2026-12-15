import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { activityOnClient, peopleOfClient } from "@/lib/crm/client-activity";
import { getDb, schema } from "@/db";
import type { CallStatus, DeliveryStatus, TextStatus } from "@/db/schema";
import { likeTerm } from "@/lib/crm/records";
import type { RespondTarget } from "@/lib/email/respond";
import { senderName } from "@/lib/format";
import { formatPhone } from "@/lib/phone/numbers";
import { readStateFor, type ReadState } from "./read-rules";
import { unreadFor } from "./read-state";
import { getTextThread, listTextThreads } from "./texts";

/**
 * The Conversations page: one conversation per person, with every text,
 * email and call with them in the order it happened. It reads what the
 * timeline already holds (each text, email and call is an activity on its
 * person), so nothing is stored twice. Numbers and addresses that aren't on a
 * person yet are listed as conversations of their own.
 */

const { activities, people, organizations, clients, textThreads, inboxThreads, inboxMessages, textMessages, phoneCalls, outboundEmails, syncedEmails, campaigns, phoneNumbers } = schema;

export type Channel = "text" | "email" | "call";
/** The last four are the email folders: mail that was filed away, wherever it's linked. */
export type ConversationFilter = "all" | "unread" | "mine" | "unknown" | "archive" | "spam" | "trash" | "sent";
export const mailFolders = ["archive", "spam", "trash", "sent"] as const;
type MailFolder = (typeof mailFolders)[number];
const isFolder = (f: ConversationFilter): f is MailFolder => (mailFolders as readonly string[]).includes(f);

/**
 * `p_<person id>`; `c_<client id>` or `o_<organization id>` for everyone at a
 * client or an organization together; or for
 * someone not in the CRM `t_<text conversation id>` / `e_<email conversation id>`.
 */
type Kind = "p" | "c" | "o" | "t" | "e";
export type ConversationKey = `${Kind}_${string}`;

export function parseKey(raw: string | undefined): { kind: Kind; id: string } | null {
  const m = /^([pcote])_([0-9a-f-]{36})$/i.exec(raw ?? "");
  return m ? { kind: m[1] as Kind, id: m[2]! } : null;
}

/**
 * What counts as conversation, on `activities` under this alias: a text,
 * email or call that happened. Campaign sends and emails passed on to someone
 * else are on the timeline but aren't a back and forth, so they don't start a
 * conversation or move it up the list.
 */
const spoken = (a: string) =>
  sql.raw(
    `${a}.type in ('text', 'email', 'call') and ${a}.occurred_at is not null` +
      ` and not exists (select 1 from outbound_emails oe where oe.id = ${a}.email_id and (oe.campaign_id is not null or oe.passed_on))` +
      ` and not exists (select 1 from text_messages tm where tm.id = ${a}.text_message_id and tm.campaign_id is not null)`,
  );

const plain = (column: string) =>
  sql.raw(`trim(regexp_replace(replace(replace(replace(replace(regexp_replace(coalesce(${column}, ''), '<[^>]*>', ' ', 'g'), '&nbsp;', ' '), '&amp;', '&'), '&#39;', ''''), '&quot;', '"'), '\\s+', ' ', 'g'))`);

type Latest = { channel: Channel; direction: "inbound" | "outbound" | null; subject: string | null; text: string; userId: string | null; failed: boolean; callStatus: CallStatus | null };

export type ConversationRow = {
  key: ConversationKey;
  name: string;
  /** Their organization, or what the number or address came in on. */
  detail: string | null;
  inCrm: boolean;
  lastAt: string | null;
  latest: Latest | null;
  unread: boolean;
  ownerId: string | null;
};

const personName = sql<string>`${people.firstName} || coalesce(' ' || ${people.lastName}, '')`;
/** The person's owner, unless they were deactivated: then it's everyone's (read-state.ts). */
const personOwner = sql<string | null>`(select u.id from users u where u.id = ${people.ownerId} and u.deactivated_at is null)`;
/** A text or email conversation with this person that nobody has read. */
const personUnread = sql<boolean>`(exists (select 1 from text_threads tt where tt.person_id = ${people.id} and tt.last_message_at is not null and not tt.read)
  or exists (select 1 from inbox_threads it where it.person_id = ${people.id} and it.folder = 'inbox' and not it.read))`;

export async function listConversations(userId: string, opts: { q?: string; filter?: ConversationFilter; limit?: number } = {}): Promise<ConversationRow[]> {
  const filter = opts.filter ?? "all";
  const q = opts.q?.trim();
  // A folder shows the mail filed there, whoever it's with.
  if (isFolder(filter)) return mailRows(userId, { q, folder: filter });
  const [known, texts, mail] = await Promise.all([
    filter === "unknown" ? [] : peopleRows(userId, { q, filter, limit: opts.limit ?? 200 }),
    filter === "mine" ? [] : // Only numbers not on a person: a known person's texts are in their own row, and mustn't use up the limit.
    listTextThreads(userId, { q, filter: filter === "unread" ? "unread" : "all", limit: 100, noPerson: true }),
    filter === "mine" ? [] : mailRows(userId, { q, unreadOnly: filter === "unread", folder: "inbox", unlinked: true }),
  ]);
  const unknownTexts: ConversationRow[] = texts.map((t) => ({
      key: `t_${t.id}`,
      name: t.organizationName ?? formatPhone(t.remote),
      detail: t.numberLabel ? `Texted ${t.numberLabel}` : null,
      inCrm: false,
      lastAt: t.lastMessageAt,
      latest: t.latest ? { channel: "text", direction: t.latest.direction, subject: null, text: t.latest.body || (t.latest.media ? "Sent a picture or file" : ""), userId: t.latest.userId, failed: t.latest.status === "failed" || t.latest.status === "undelivered", callStatus: null } : null,
      unread: t.unread,
      ownerId: t.ownerId,
    }));
  return [...known, ...unknownTexts, ...mail].sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
}

async function peopleRows(userId: string, o: { q?: string; filter: ConversationFilter; limit: number }): Promise<ConversationRow[]> {
  const db = await getDb();
  // Theirs, or an email they were one of several people on (activity_people), as in the open conversation.
  const last = db
    .select({ personId: sql<string>`x.person_id`.as("person_id"), at: sql<Date>`max(x.occurred_at)`.as("last_at") })
    .from(
      sql`(select a.person_id, a.occurred_at from activities a where a.person_id is not null and ${spoken("a")}
        union all select ap.person_id, a.occurred_at from activity_people ap join activities a on a.id = ap.activity_id where ${spoken("a")}) x`,
    )
    .groupBy(sql`x.person_id`)
    .as("last");
  /** The ids of activity with this person, each lookup through an index. */
  const theirs = sql`(select a2.id from activities a2 where a2.person_id = ${people.id} union select ap.activity_id from activity_people ap where ap.person_id = ${people.id})`;
  const where: SQL[] = [isNull(people.archivedAt)];
  const mine = sql`(${personOwner} is null or ${personOwner} = ${userId})`;
  if (o.filter === "unread") where.push(sql`${personUnread} and ${mine}`);
  if (o.filter === "mine") where.push(sql`${personOwner} = ${userId}`);
  if (o.q) {
    const term = likeTerm(o.q);
    where.push(
      or(
        sql`${personName} ilike ${term}`,
        sql`${organizations.name} ilike ${term}`,
        sql`${people.email} ilike ${term}`,
        sql`exists (select 1 from activities a where a.id in ${theirs} and ${spoken("a")} and (a.subject ilike ${term} or a.body ilike ${term}))`,
      )!,
    );
  }
  const rows = await db
    .select({
      id: people.id,
      name: personName,
      organizationName: organizations.name,
      lastAt: last.at,
      ownerId: personOwner,
      unread: personUnread,
      latest: sql<Latest | null>`(select json_build_object(
          'channel', a.type, 'direction', a.direction, 'subject', a.subject, 'text', left(${plain("a.body")}, 160), 'userId', a.user_id,
          'failed', coalesce((select tm.status in ('failed', 'undelivered') from text_messages tm where tm.id = a.text_message_id), false),
          'callStatus', (select pc.status from phone_calls pc where pc.id = a.call_id))
        from activities a where a.id in ${theirs} and ${spoken("a")} order by a.occurred_at desc limit 1)`,
    })
    .from(last)
    .innerJoin(people, eq(people.id, last.personId))
    .leftJoin(organizations, eq(organizations.id, people.organizationId))
    .where(and(...where))
    .orderBy(desc(last.at))
    .limit(o.limit);
  return rows.map((r) => ({
    key: `p_${r.id}`,
    name: r.name,
    detail: r.organizationName,
    inCrm: true,
    // The aggregate comes back as text on some drivers and a Date on others.
    lastAt: r.lastAt ? new Date(r.lastAt).toISOString() : null,
    latest: r.latest,
    unread: readStateFor({ read: !r.unread, ownerId: r.ownerId }, userId).unread,
    ownerId: r.ownerId,
  }));
}

/** Mail in the team's inboxes, one row a conversation: what isn't on a person yet (`unlinked`), or everything in a folder. */
async function mailRows(userId: string, o: { q?: string; unreadOnly?: boolean; folder: "inbox" | MailFolder; unlinked?: boolean }): Promise<ConversationRow[]> {
  const db = await getDb();
  const where: SQL[] = [eq(inboxThreads.folder, o.folder)];
  if (o.unlinked) where.push(isNull(inboxThreads.personId));
  if (o.unreadOnly) where.push(unreadFor("inbox_threads", userId));
  if (o.q) {
    const term = likeTerm(o.q);
    where.push(or(sql`${inboxThreads.subject} ilike ${term}`, sql`${inboxThreads.snippet} ilike ${term}`, sql`${inboxThreads.participants}::text ilike ${term}`)!);
  }
  const rows = await db
    .select({
      id: inboxThreads.id,
      subject: inboxThreads.subject,
      snippet: inboxThreads.snippet,
      participants: inboxThreads.participants,
      inboxAddress: inboxThreads.inboxAddress,
      lastMessageAt: inboxThreads.lastMessageAt,
      personId: inboxThreads.personId,
      personName: sql<string | null>`case when ${people.id} is null then null else ${personName} end`,
      unread: unreadFor("inbox_threads", userId),
      lastFrom: sql<string | null>`(select m."from" from inbox_messages m where m.thread_id = "inbox_threads"."id" and m.direction = 'inbound' order by m.sent_at desc limit 1)`,
    })
    .from(inboxThreads)
    .leftJoin(people, eq(people.id, inboxThreads.personId))
    .where(and(...where))
    .orderBy(sql`${inboxThreads.lastMessageAt} desc nulls last`)
    .limit(100);
  return rows.map((r) => ({
    key: `e_${r.id}`,
    name: r.personName ?? (r.lastFrom ? senderName(r.lastFrom) : (r.participants[0] ?? r.inboxAddress)),
    detail: `Emailed ${r.inboxAddress}`,
    inCrm: !!r.personId,
    lastAt: r.lastMessageAt?.toISOString() ?? null,
    latest: { channel: "email", direction: r.lastFrom ? "inbound" : "outbound", subject: r.subject, text: r.snippet ?? "", userId: null, failed: false, callStatus: null },
    unread: r.unread,
    ownerId: null,
  }));
}

/** One thing said: a text, an email or a call. */
export type ConversationItem = {
  id: string;
  /** The timeline entry behind it, when there is one: what Remove deletes. */
  activityId: string | null;
  channel: Channel;
  direction: "inbound" | "outbound" | null;
  at: string;
  /** The teammate who sent, made or logged it. */
  userId: string | null;
  subject: string | null;
  /** Sanitized HTML: an email's body, a call's notes. Texts read `text.body`. */
  html: string | null;
  /** Who it was with, for a thread with several people in it. */
  personId: string | null;
  personName: string | null;
  /** Sent by a campaign: shown, but marked as not one-to-one. */
  campaign: { name: string | null } | null;
  text?: { body: string; status: TextStatus | null; error: string | null; media: number };
  call?: { status: CallStatus | null; seconds: number | null; outcome: string | null; minutes: number | null };
  email?: { from: string | null; to: string[]; cc: string[]; attachments: string[]; respond: RespondTarget; delivery: DeliveryStatus | null; opened: boolean };
};

/** Someone a conversation can be answered to. */
export type ConversationContact = { id: string; name: string; firstName: string; title: string | null; organizationName: string | null; email: string | null; phone: string | null; textOptedOut: boolean };

export type OpenConversation = {
  key: ConversationKey;
  name: string;
  /** Who it's with: one person, or everyone at a client. Empty for someone not in the CRM. */
  contacts: ConversationContact[];
  /** Set when it's the combined conversation with a client's people. */
  client: { id: string; name: string } | null;
  /** Set when it's the combined conversation with an organization's people. */
  organization: { id: string; name: string } | null;
  /** Not in the CRM: the number or address, and the one conversation it is. */
  unknown: { phone?: string; email?: string; textThreadId?: string; canText?: boolean; via: string } | null;
  /** One email conversation on its own (not on a person, or filed in a folder): what can be filed or linked. */
  mail: { threadId: string; folder: "inbox" | "archive" | "spam" | "sent" | "trash"; personId: string | null } | null;
  personId: string | null;
  organizationId: string | null;
  readState: ReadState;
  read: boolean;
  /** Unread conversations underneath, marked read when the teammate whose they are opens this. */
  unreadTextThreads: string[];
  unreadMailThreads: string[];
  /** The newest text and email conversation underneath, for Mark unread. */
  latestTextThread: string | null;
  latestMailThread: string | null;
  /** The team number they last texted with, to reply from. */
  textNumberId: string | null;
  items: ConversationItem[];
};

const textOf = (html: string | null) =>
  (html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

const ITEMS = 300;

export async function getConversation(key: { kind: Kind; id: string }, userId: string): Promise<OpenConversation | null> {
  if (key.kind === "p") return personConversation(key.id, userId);
  if (key.kind === "c") return clientConversation(key.id, userId);
  if (key.kind === "o") return organizationConversation(key.id, userId);
  if (key.kind === "t") return unknownTexts(key.id, userId);
  return mailConversation(key.id, userId);
}

const contactColumns = {
  id: people.id,
  firstName: people.firstName,
  name: personName,
  title: people.title,
  email: people.email,
  phone: people.phone,
  organizationId: people.organizationId,
  organizationName: organizations.name,
  textOptOutAt: people.textOptOutAt,
  ownerId: personOwner,
};
type ContactRow = { id: string; firstName: string; name: string; title: string | null; email: string | null; phone: string | null; organizationName: string | null; textOptOutAt: Date | null };
const toContact = (p: ContactRow): ConversationContact => ({ id: p.id, name: p.name, firstName: p.firstName, title: p.title, organizationName: p.organizationName, email: p.email, phone: p.phone, textOptedOut: !!p.textOptOutAt });

/** The texts, emails and calls matching `where`, oldest first (the latest 300). */
async function itemsWhere(where: SQL): Promise<ConversationItem[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: activities.id,
      type: activities.type,
      direction: activities.direction,
      at: activities.occurredAt,
      userId: activities.userId,
      subject: activities.subject,
      body: activities.body,
      outcome: activities.outcome,
      minutes: activities.durationMinutes,
      personId: activities.personId,
      personName: sql<string | null>`case when ${people.id} is null then null else ${personName} end`,
      text: { body: textMessages.body, status: textMessages.status, error: textMessages.error, media: textMessages.media },
      call: { status: phoneCalls.status, seconds: phoneCalls.durationSeconds },
      sent: { to: outboundEmails.to, cc: outboundEmails.cc, attachments: outboundEmails.attachments, delivery: outboundEmails.deliveryStatus, openedAt: outboundEmails.firstOpenedAt },
      synced: { from: syncedEmails.from, to: syncedEmails.to },
      campaignId: sql<string | null>`coalesce(${outboundEmails.campaignId}, ${textMessages.campaignId})`,
      campaignName: campaigns.name,
      inbox: sql<{ id: string; from: string; to: string[]; cc: string[]; attachments: { filename: string | null }[] } | null>`(select json_build_object('id', m.id, 'from', m."from", 'to', m."to", 'cc', m.cc, 'attachments', m.attachments)
        from inbox_messages m where ${activities.inboxThreadId} is not null and m.activity_id = ${activities.id} limit 1)`,
    })
    .from(activities)
    .leftJoin(people, eq(people.id, activities.personId))
    .leftJoin(textMessages, eq(textMessages.id, activities.textMessageId))
    .leftJoin(phoneCalls, eq(phoneCalls.id, activities.callId))
    .leftJoin(outboundEmails, eq(outboundEmails.id, activities.emailId))
    .leftJoin(syncedEmails, eq(syncedEmails.id, activities.syncedEmailId))
    .leftJoin(campaigns, or(eq(campaigns.id, outboundEmails.campaignId), eq(campaigns.id, textMessages.campaignId)))
    .where(and(inArray(activities.type, ["text", "email", "call"]), sql`${activities.occurredAt} is not null`, where, sql`not coalesce(${outboundEmails.passedOn}, false)`))
    .orderBy(desc(activities.occurredAt))
    .limit(ITEMS);
  return rows.reverse().map((r) => {
    const base = { id: r.id, activityId: r.id, direction: r.direction, at: r.at!.toISOString(), userId: r.userId, subject: r.subject, personId: r.personId, personName: r.personName, campaign: r.campaignId ? { name: r.campaignName } : null };
    if (r.type === "text") return { ...base, channel: "text", html: null, text: { body: r.text?.body || textOf(r.body), status: r.text?.status ?? null, error: r.text?.error ?? null, media: r.text?.media?.length ?? 0 } };
    if (r.type === "call") return { ...base, channel: "call", html: r.body, call: { status: r.call?.status ?? null, seconds: r.call?.seconds ?? null, outcome: r.outcome, minutes: r.minutes } };
    return {
      ...base,
      channel: "email",
      html: r.body,
      email: {
        from: r.inbox?.from ?? r.synced?.from ?? null,
        to: r.inbox?.to ?? r.synced?.to ?? (r.sent?.to ? [r.sent.to] : []),
        cc: r.inbox?.cc ?? (r.sent?.cc ? r.sent.cc.split(",").map((s) => s.trim()) : []),
        attachments: (r.inbox?.attachments ?? r.sent?.attachments ?? []).map((a) => ("filename" in a ? a.filename : a.name) ?? "Attachment"),
        respond: r.inbox ? { kind: "inbox", id: r.inbox.id } : { kind: "activity", id: r.id },
        delivery: r.sent?.delivery ?? null,
        opened: !!r.sent?.openedAt,
      },
    };
  });
}

/** The text and email conversations with these people: what's unread, the newest of each, and the number to text from. */
async function threadsWith(personIn: SQL) {
  const db = await getDb();
  const [texts, mail] = await Promise.all([
    db
      .select({ id: textThreads.id, read: textThreads.read, phoneNumberId: textThreads.phoneNumberId, archivedAt: phoneNumbers.archivedAt })
      .from(textThreads)
      .leftJoin(phoneNumbers, eq(phoneNumbers.id, textThreads.phoneNumberId))
      .where(and(sql`${textThreads.personId} in ${personIn}`, sql`${textThreads.lastMessageAt} is not null`))
      .orderBy(desc(textThreads.lastMessageAt)),
    db
      .select({ id: inboxThreads.id, read: inboxThreads.read })
      .from(inboxThreads)
      .where(and(sql`${inboxThreads.personId} in ${personIn}`, eq(inboxThreads.folder, "inbox")))
      .orderBy(sql`${inboxThreads.lastMessageAt} desc nulls last`)
      .limit(200),
  ]);
  const unreadTextThreads = texts.filter((t) => !t.read).map((t) => t.id);
  const unreadMailThreads = mail.filter((m) => !m.read).map((m) => m.id);
  return {
    unreadTextThreads,
    unreadMailThreads,
    read: !unreadTextThreads.length && !unreadMailThreads.length,
    latestTextThread: texts[0]?.id ?? null,
    latestMailThread: mail[0]?.id ?? null,
    textNumberId: texts.find((t) => t.phoneNumberId && !t.archivedAt)?.phoneNumberId ?? null,
  };
}

async function personConversation(personId: string, userId: string): Promise<OpenConversation | null> {
  const db = await getDb();
  const [person] = await db.select(contactColumns).from(people).leftJoin(organizations, eq(organizations.id, people.organizationId)).where(eq(people.id, personId));
  if (!person) return null;
  const [items, threads] = await Promise.all([
    // Theirs, or an email they were one of several people on.
    itemsWhere(or(eq(activities.personId, personId), sql`exists (select 1 from activity_people ap where ap.activity_id = ${activities.id} and ap.person_id = ${personId})`)!),
    threadsWith(sql`(${personId})`),
  ]);
  return {
    key: `p_${person.id}`,
    name: person.name,
    contacts: [toContact(person)],
    client: null,
    organization: null,
    unknown: null,
    mail: null,
    personId: person.id,
    organizationId: person.organizationId,
    readState: readStateFor({ read: threads.read, ownerId: person.ownerId }, userId),
    ...threads,
    items,
  };
}

/** Everyone at a client in one thread: what was logged on the client, and everything with its people. */
async function clientConversation(clientId: string, userId: string): Promise<OpenConversation | null> {
  const db = await getDb();
  const [client] = await db.select({ id: clients.id, name: clients.name, personId: clients.personId, organizationId: clients.organizationId }).from(clients).where(eq(clients.id, clientId));
  if (!client) return null;
  const mine = peopleOfClient(clientId);
  const [contacts, items, threads] = await Promise.all([
    db
      .select(contactColumns)
      .from(people)
      .leftJoin(organizations, eq(organizations.id, people.organizationId))
      .where(and(sql`${people.id} in ${mine}`, isNull(people.archivedAt)))
      // The client's own contact first, then by name.
      .orderBy(sql`${people.id} = ${client.personId} desc nulls last`, asc(people.firstName))
      .limit(100),
    itemsWhere(activityOnClient(clientId, { includeArchived: true })),
    threadsWith(mine),
  ]);
  return {
    key: `c_${client.id}`,
    name: client.name,
    contacts: contacts.map(toContact),
    client: { id: client.id, name: client.name },
    organization: null,
    unknown: null,
    mail: null,
    personId: null,
    organizationId: client.organizationId,
    // Each conversation underneath is its person's owner's to read; the server holds that line when this marks them.
    readState: readStateFor({ read: threads.read, ownerId: null }, userId),
    ...threads,
    items,
  };
}

/**
 * Everyone at an organization in one thread: the texts, emails and calls on
 * the organization (its main line, and whatever was logged on its clients,
 * which carries its id) and everything with its people, the same people as
 * its People card.
 */
async function organizationConversation(organizationId: string, userId: string): Promise<OpenConversation | null> {
  const db = await getDb();
  const [org] = await db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(eq(organizations.id, organizationId));
  if (!org) return null;
  const theirs = sql`(select p.id from people p where p.organization_id = ${organizationId} union select po.person_id from person_organizations po where po.organization_id = ${organizationId})`;
  const [contacts, items, threads] = await Promise.all([
    db
      .select(contactColumns)
      .from(people)
      .leftJoin(organizations, eq(organizations.id, people.organizationId))
      .where(and(sql`${people.id} in ${theirs}`, isNull(people.archivedAt)))
      // Decision makers first, then by name, as on the organization's page.
      .orderBy(desc(people.decisionMaker), asc(people.firstName))
      .limit(100),
    // A union of indexed lookups rather than an `or`, as for a client (client-activity.ts).
    itemsWhere(sql`${activities.id} in (select a.id from activities a where a.organization_id = ${organizationId}
      union select a.id from activities a where a.person_id in ${theirs}
      union select ap.activity_id from activity_people ap where ap.person_id in ${theirs})`),
    threadsWith(theirs),
  ]);
  return {
    key: `o_${org.id}`,
    name: org.name,
    contacts: contacts.map(toContact),
    client: null,
    organization: { id: org.id, name: org.name },
    unknown: null,
    mail: null,
    personId: null,
    organizationId: org.id,
    readState: readStateFor({ read: threads.read, ownerId: null }, userId),
    ...threads,
    items,
  };
}

async function unknownTexts(threadId: string, userId: string): Promise<OpenConversation | null> {
  const t = await getTextThread(threadId);
  if (!t) return null;
  // Since added to the CRM: their whole conversation is the person's.
  if (t.personId) return personConversation(t.personId, userId);
  return {
    key: `t_${t.id}`,
    name: t.organizationName ?? formatPhone(t.remote),
    contacts: [],
    client: null,
    organization: null,
    unknown: { phone: t.remote, textThreadId: t.id, canText: !!t.number, via: t.number ? `${t.number.label}, ${formatPhone(t.number.number)}` : "a deleted number" },
    mail: null,
    personId: null,
    organizationId: t.organizationId,
    readState: readStateFor({ read: t.read, ownerId: t.ownerId }, userId),
    read: t.read,
    unreadTextThreads: t.read ? [] : [t.id],
    unreadMailThreads: [],
    latestTextThread: t.id,
    latestMailThread: null,
    textNumberId: t.number?.id ?? null,
    items: t.messages
      .filter((m) => !m.deleted)
      .map((m) => ({
        id: m.id,
        activityId: null,
        channel: "text",
        direction: m.direction,
        at: m.createdAt,
        userId: m.userId,
        subject: null,
        html: null,
        personId: null,
        personName: null,
        campaign: m.campaignId ? { name: m.campaignName } : null,
        text: { body: m.body, status: m.status, error: m.error, media: m.media.length },
      })),
  };
}

/** One email conversation on its own: from someone not in the CRM, or filed in a folder. */
async function mailConversation(threadId: string, userId: string): Promise<OpenConversation | null> {
  const db = await getDb();
  const [row] = await db
    .select({ t: inboxThreads, personName: sql<string | null>`case when ${people.id} is null then null else ${personName} end`, ownerId: sql<string | null>`case when ${people.id} is null then null else ${personOwner} end` })
    .from(inboxThreads)
    .leftJoin(people, eq(people.id, inboxThreads.personId))
    .where(eq(inboxThreads.id, threadId));
  if (!row) return null;
  const t = row.t;
  // In the inbox and on a person: it's part of that person's conversation.
  if (t.personId && t.folder === "inbox") return personConversation(t.personId, userId);
  const messages = await db
    .select({ m: inboxMessages, userId: activities.userId })
    .from(inboxMessages)
    .leftJoin(activities, eq(activities.id, inboxMessages.activityId))
    .where(and(eq(inboxMessages.threadId, threadId), isNull(inboxMessages.hiddenAt)))
    .orderBy(asc(inboxMessages.sentAt))
    .limit(ITEMS);
  const from = [...messages].reverse().find((x) => x.m.direction === "inbound")?.m.from;
  return {
    key: `e_${t.id}`,
    name: row.personName ?? (from ? senderName(from) : (t.participants[0] ?? t.inboxAddress)),
    contacts: [],
    client: null,
    organization: null,
    unknown: { email: from ? (/<([^>]+)>/.exec(from)?.[1] ?? from) : t.participants[0], via: t.inboxAddress },
    mail: { threadId: t.id, folder: t.folder, personId: t.personId },
    personId: t.personId,
    organizationId: t.organizationId,
    readState: readStateFor({ read: t.read, ownerId: row.ownerId }, userId),
    read: t.read,
    unreadTextThreads: [],
    unreadMailThreads: t.read ? [] : [t.id],
    latestTextThread: null,
    latestMailThread: t.id,
    textNumberId: null,
    items: messages.map(({ m, userId: author }) => ({
      id: m.id,
      activityId: m.activityId,
      channel: "email",
      direction: m.direction,
      at: m.sentAt.toISOString(),
      userId: author,
      subject: m.subject,
      html: m.html,
      personId: t.personId,
      personName: row.personName,
      campaign: null,
      email: { from: m.from, to: m.to, cc: m.cc, attachments: m.attachments.map((a) => a.filename ?? "Attachment"), respond: { kind: "inbox", id: m.id }, delivery: null, opened: false },
    })),
  };
}
