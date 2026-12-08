import { z } from "zod";
import { contextEntryKinds, contextEntryKindLabels, type ContextEntryKind } from "@/lib/constants";
import { safeHref } from "@/lib/safe-html";

/**
 * The rules for the Context page. Pure (tested, shared by the browser and the
 * server): what an entry holds, which videos play in the page, where a link
 * comes from, and the Markdown digest AI tools read.
 */

export const MAX_TRANSCRIPT = 200_000;
export const MAX_TOPIC_NAME = 80;

export const topicInput = z.object({
  name: z.string().trim().min(1, "Give the topic a name.").max(MAX_TOPIC_NAME),
  description: z.string().trim().max(4000).nullable().optional(),
  emoji: z.string().trim().max(16).nullable().optional(),
});
export const topicPatch = topicInput.partial();

const webAddress = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const href = safeHref(v);
    if (!href || !/^https?:\/\//i.test(href)) {
      ctx.addIssue({ code: "custom", message: "Enter a web address (https://…)." });
      return z.NEVER;
    }
    return href;
  });

export const entryInput = z.object({
  topicId: z.uuid(),
  kind: z.enum(contextEntryKinds).optional(),
  title: z.string().trim().max(200).nullable().optional(),
  body: z.string().max(200_000).nullable().optional(),
  url: webAddress,
  transcript: z.string().max(MAX_TRANSCRIPT, `A transcript can be ${MAX_TRANSCRIPT.toLocaleString("en-US")} characters at most. Split it into parts.`).nullable().optional(),
  occurredAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export const entryPatch = entryInput.partial();

/** What an entry needs, by kind: a link or video needs its address; the rest need something written (or files, added after). */
export function entryProblem(e: { kind: ContextEntryKind; title?: string | null; body?: string | null; url?: string | null; transcript?: string | null }, hasFiles = false) {
  if ((e.kind === "link" || e.kind === "video") && !e.url) return `Add the ${e.kind === "video" ? "video's" : "link's"} web address.`;
  if (e.kind === "transcript" && !e.transcript?.trim() && !e.url) return "Paste the transcript, or add a link to it.";
  if (e.kind === "file") return null;
  if (!e.title?.trim() && !e.body?.trim() && !e.url && !e.transcript?.trim() && !hasFiles) return "Write something first.";
  return null;
}

/**
 * Where a video plays inside the page: YouTube (no-cookie), Loom and Vimeo,
 * which the page's security policy lets it frame. Anything else opens in a new tab.
 */
export function videoEmbed(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
  const id = (v: string | null | undefined) => (v && /^[\w-]{5,40}$/.test(v) ? v : null);
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const v = id(u.searchParams.get("v")) ?? id(u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1]);
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === "youtu.be") {
    const v = id(u.pathname.slice(1));
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === "loom.com") {
    const v = id(u.pathname.match(/^\/(?:share|embed)\/([\w-]+)/)?.[1]);
    return v ? `https://www.loom.com/embed/${v}` : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const v = u.pathname.match(/^\/(?:video\/)?(\d{4,12})/)?.[1];
    return v ? `https://player.vimeo.com/video/${v}` : null;
  }
  return null;
}

const sources: [RegExp, string][] = [
  [/(^|\.)granola\.(ai|so)$/, "Granola"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)gitlab\.com$/, "GitLab"],
  [/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/, "YouTube"],
  [/(^|\.)loom\.com$/, "Loom"],
  [/(^|\.)vimeo\.com$/, "Vimeo"],
  [/(^|\.)figma\.com$/, "Figma"],
  [/(^|\.)notion\.(so|site)$/, "Notion"],
  [/(^|\.)docs\.google\.com$/, "Google Docs"],
  [/(^|\.)drive\.google\.com$/, "Google Drive"],
  [/(^|\.)linear\.app$/, "Linear"],
  [/(^|\.)vercel\.(com|app)$/, "Vercel"],
  [/(^|\.)zoom\.us$/, "Zoom"],
  [/(^|\.)claude\.ai$/, "Claude"],
];

/** Where a link points, for its card: "GitHub", "Granola", else the site's domain. */
export function linkSource(url: string | null | undefined) {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return sources.find(([re]) => re.test(host))?.[1] ?? host;
  } catch {
    return null;
  }
}

/** The kind a pasted address most likely is: a video on a known video site, else a link. */
export const kindForUrl = (url: string): ContextEntryKind => (videoEmbed(url) ? "video" : "link");

export type DigestEntry = {
  kind: ContextEntryKind;
  title: string | null;
  text: string;
  url: string | null;
  transcript: string | null;
  occurredAt: Date;
  author: string | null;
  files: { name: string; description: string | null }[];
};

/** What a whole digest holds at most, so one topic can't swamp a model's context. Transcripts are cut first. */
export const MAX_DIGEST = 120_000;
const MAX_DIGEST_TRANSCRIPT = 12_000;

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).trimEnd()}\n…(cut at ${n.toLocaleString("en-US")} characters)`);

/**
 * A topic as one Markdown document, oldest first: what AI tools read to catch
 * up on it (the API's digest and "Copy for AI"). Newest entries survive when
 * it has to be cut.
 */
export function topicDigest(topic: { name: string; description: string | null }, entries: DigestEntry[], opts: { max?: number; includeTranscripts?: boolean; since?: Date | null } = {}) {
  const max = opts.max ?? MAX_DIGEST;
  const head = [`# ${topic.name}`, topic.description?.trim() || null, opts.since ? `Entries since ${opts.since.toISOString().slice(0, 10)}, oldest first.` : "Every entry, oldest first."].filter(Boolean).join("\n\n");
  const sections: string[] = [];
  let used = head.length;
  // Newest first until the budget runs out, then back in order.
  for (const e of [...entries].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())) {
    const lines = [`## ${e.occurredAt.toISOString().slice(0, 10)} · ${contextEntryKindLabels[e.kind]}${e.title ? `: ${e.title}` : ""}`];
    if (e.author) lines.push(`Added by ${e.author}.`);
    if (e.url) lines.push(`Link: ${e.url}`);
    if (e.text.trim()) lines.push(e.text.trim());
    if (e.files.length) lines.push(["Files:", ...e.files.map((f) => `- ${f.name}${f.description ? `: ${f.description}` : ""}`)].join("\n"));
    if (e.transcript?.trim() && opts.includeTranscripts !== false) lines.push(`Transcript:\n\n${cut(e.transcript.trim(), MAX_DIGEST_TRANSCRIPT)}`);
    const section = lines.join("\n\n");
    if (used + section.length + 2 > max) break;
    used += section.length + 2;
    sections.unshift(section);
  }
  const left = entries.length - sections.length;
  return [head, ...sections, left > 0 ? `(${left} older ${left === 1 ? "entry" : "entries"} left out to keep this short. Read them with list_context_entries.)` : null].filter(Boolean).join("\n\n");
}
