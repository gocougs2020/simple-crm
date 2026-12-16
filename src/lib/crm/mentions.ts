/**
 * Mentioning a teammate in a note or a reply: "@" and their name, as it's
 * written on the team ("@Sam Lee"), or their first name alone when nobody
 * else on the team shares it ("@Sam"). The picker always puts in the full name. Pure, so the composer and the server
 * agree on who a note calls on. The agent has its own rule (`mentionsAgent`
 * in src/lib/agent/run-rules.ts).
 */

import { appConfig } from "@/app.config";
import { sanitizeHtml } from "@/lib/safe-html";

type Teammate = { id: string; name: string; active: boolean };

/** The id the agent goes by in the @ list. Never a teammate's: theirs are uuids. */
export const AGENT_MENTION_ID = "agent";

/**
 * "@Everyone": every active teammate, as if each were mentioned by name, so
 * each hears about it the way they asked to for a mention. Never the agent.
 */
export const EVERYONE_MENTION = "Everyone";
/** The id "@Everyone" goes by in the @ list and in highlights. */
export const EVERYONE_MENTION_ID = "everyone";

/**
 * The names that call on the agent, once each: its handle (`agent.mentionName`, "Agent"), its full name
 * ("Recruiting Insight AI") and plain "agent". The first is what the @ list puts in.
 */
export function agentMentionNames(name = appConfig.agent.name, handle = appConfig.agent.mentionName) {
  const seen = new Set<string>();
  return [handle, name, "agent"]
    .map((n) => (n ?? "").trim().replace(/\s+/g, " "))
    .filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "@Name" as its own word: not part of an email address, not the start of a longer name. */
const mentions = (text: string, name: string) => new RegExp(`(^|[^\\w@.])@${escape(name).replace(/\s+/g, "\\s+")}(?![\\w@]|\\.\\w)`, "i").test(text);

/** Whether a text says "@Everyone". */
export const mentionsEveryone = (text: string | null | undefined) => !!text && text.includes("@") && mentions(text, EVERYONE_MENTION);

/** The active teammates a note's plain text mentions: all of them for "@Everyone". */
export function mentionedTeammates(text: string | null | undefined, team: Teammate[]): string[] {
  if (!text || !text.includes("@")) return [];
  const active = team.filter((m) => m.active && m.name.trim());
  if (mentionsEveryone(text)) return active.map((m) => m.id);
  const first = (m: Teammate) => m.name.trim().split(/\s+/)[0].toLowerCase();
  const shared = new Map<string, number>();
  for (const m of active) shared.set(first(m), (shared.get(first(m)) ?? 0) + 1);
  return active.filter((m) => mentions(text, m.name.trim()) || (shared.get(first(m)) === 1 && mentions(text, first(m)))).map((m) => m.id);
}

/**
 * The names that mention each active teammate: their full name, and their
 * first name too when no other active teammate shares it.
 */
export function mentionAliases(team: readonly Teammate[]): Map<string, string[]> {
  const active = team.filter((m) => m.active && m.name.trim());
  const first = (m: Teammate) => m.name.trim().split(/\s+/)[0];
  const shared = new Map<string, number>();
  for (const m of active) shared.set(first(m).toLowerCase(), (shared.get(first(m).toLowerCase()) ?? 0) + 1);
  return new Map(
    active.map((m) => {
      const full = m.name.trim();
      const f = first(m);
      return [m.id, shared.get(f.toLowerCase()) === 1 && f !== full ? [full, f] : [full]];
    }),
  );
}

/**
 * Where a text mentions teammates: each "@Name" with its start, end and who
 * it is. The longest name wins, so "@Sam Lee" is one mention, not "@Sam".
 * What the chat and the note editor highlight.
 */
export function findMentions(text: string, people: readonly { id: string; aliases: readonly string[] }[]): { start: number; end: number; id: string }[] {
  if (!text.includes("@")) return [];
  const names = people.flatMap((p) => p.aliases.map((name) => ({ name, id: p.id }))).sort((a, b) => b.name.length - a.name.length);
  if (!names.length) return [];
  const pattern = new RegExp(`(^|[^\\w@.])@(${names.map((n) => escape(n.name).replace(/\s+/g, "\\s+")).join("|")})(?![\\w@]|\\.\\w)`, "gi");
  const out: { start: number; end: number; id: string }[] = [];
  for (const m of text.matchAll(pattern)) {
    const said = m[2].replace(/\s+/g, " ").toLowerCase();
    const who = names.find((n) => n.name.toLowerCase() === said);
    if (!who) continue;
    const start = m.index + m[1].length;
    out.push({ start, end: start + 1 + m[2].length, id: who.id });
  }
  return out;
}

/**
 * Who the "@" picker offers, in alphabetical order by name: the active
 * teammates other than the one typing, each with what picking them inserts
 * (always their full name, "@Sam Lee") and the names that mention them.
 */
export function mentionOptions<T extends Teammate>(team: readonly T[], viewerId: string): (T & { insert: string; aliases: string[] })[] {
  const aliases = mentionAliases(team);
  return team
    .filter((m) => aliases.has(m.id) && m.id !== viewerId)
    .map((m) => ({ ...m, insert: `@${m.name.trim()}`, aliases: aliases.get(m.id)! }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The options whose name (or another name they go by), or any word of it, starts with what's typed after "@". Everyone for a bare "@". */
export function matchMentions<T extends { name: string; aliases?: readonly string[] }>(options: readonly T[], query: string): T[] {
  const term = query.trim().toLowerCase();
  if (!term) return [...options];
  return options.filter((m) =>
    [m.name, ...(m.aliases ?? [])].some((n) => {
      const name = n.toLowerCase();
      return name.startsWith(term) || name.split(/\s+/).some((w) => w.startsWith(term));
    }),
  );
}

const named = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["nbsp", "\u00a0"]]);
const entity = /&(#\d+|#x[0-9a-f]+|[a-z]+);/gi;

/** A run of HTML text as the reader sees it, with where each character starts in the HTML (and its end last), so a match maps back to the raw text. */
function decodeText(raw: string) {
  let text = "";
  const at: number[] = [];
  let last = 0;
  const plain = (to: number) => {
    for (let i = last; i < to; i++) {
      text += raw[i];
      at.push(i);
    }
  };
  for (const m of raw.matchAll(entity)) {
    plain(m.index);
    const name = m[1].toLowerCase();
    const n = name.startsWith("#x") ? parseInt(name.slice(2), 16) : name.startsWith("#") ? Number(name.slice(1)) : NaN;
    const ch = name.startsWith("#") ? (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\uFFFD") : named.get(name);
    if (ch === undefined) {
      last = m.index;
      plain(m.index + m[0].length);
    } else {
      for (let k = 0; k < ch.length; k++) at.push(m.index);
      text += ch;
    }
    last = m.index + m[0].length;
  }
  plain(raw.length);
  at.push(raw.length);
  return { text, at };
}

/**
 * A note's HTML with each "@Name" wrapped in `<span class="mention">`, the
 * light blue the note editor and the team chat use, and `mention mention-me`
 * (yellow) where it calls on `viewerId`: their own name, or "@Everyone" in
 * something someone else wrote. Mentions inside links and code are left
 * alone. For showing only: what's saved never carries the classes.
 *
 * The HTML is sanitized here first, whatever the caller did: splitting tags
 * from text with a pattern is only safe on HTML whose every tag is rebuilt and
 * whose text and attributes have "<" and ">" escaped, which is what
 * sanitizeHtml returns. On raw HTML a ">" inside an attribute could put the
 * span's quotes inside that attribute and turn the rest into live markup.
 */
export function highlightMentionsHtml(input: string, people: readonly { id: string; aliases: readonly string[] }[], viewerId: string, authorId?: string | null): string {
  const html = sanitizeHtml(input);
  if (!html.includes("@") || !people.length) return html;
  const out: string[] = [];
  let skip = 0;
  let last = 0;
  const text = (raw: string) => {
    if (skip || !raw.includes("@")) return out.push(raw);
    const { text: shown, at } = decodeText(raw);
    let from = 0;
    for (const m of findMentions(shown, people)) {
      const start = at[m.start];
      const end = at[m.end];
      const mine = m.id === viewerId || (m.id === EVERYONE_MENTION_ID && authorId !== viewerId);
      out.push(raw.slice(from, start), `<span class="${mine ? "mention mention-me" : "mention"}">${raw.slice(start, end)}</span>`);
      from = end;
    }
    out.push(raw.slice(from));
  };
  for (const m of html.matchAll(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g)) {
    text(html.slice(last, m.index));
    out.push(m[0]);
    last = m.index + m[0].length;
    if (/^(a|code|pre)$/i.test(m[2])) skip = Math.max(0, skip + (m[1] ? -1 : 1));
  }
  text(html.slice(last));
  return out.join("");
}
