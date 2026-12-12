/**
 * Merge tags, shared by the editors (which offer them) and the senders (which
 * fill them). A tag is written {{first_name}} or, with text to use when the
 * value is missing, {{first_name|there}}. A person's custom fields are
 * {{custom.<key>}}, using the field's stable key.
 */
export const mergeTags = [
  "first_name",
  "last_name",
  "full_name",
  "email",
  "job_title",
  "company",
  "client_name",
  "owner_name",
  "owner_first_name",
  "sender_name",
  "sender_first_name",
] as const;
export type MergeTag = (typeof mergeTags)[number];

export const mergeTagLabels: Record<MergeTag, string> = {
  first_name: "First name",
  last_name: "Last name",
  full_name: "Full name",
  email: "Email address",
  job_title: "Job title",
  company: "Company",
  client_name: "Client name",
  owner_name: "Their owner's name",
  owner_first_name: "Their owner's first name",
  sender_name: "Your name",
  sender_first_name: "Your first name",
};

/** A field's name as a teammate reads it: "First name", or a custom field's label (from the person's custom fields). */
export function mergeFieldLabel(tag: string, custom: { key: string; label: string }[]) {
  if (tag.startsWith("custom.")) return custom.find((f) => f.key === tag.slice(7))?.label ?? tag.slice(7).replace(/_/g, " ");
  return Object.hasOwn(mergeTagLabels, tag) ? mergeTagLabels[tag as MergeTag] : tag;
}

/**
 * Tags that mean something in a campaign. Campaigns have no single sender,
 * and a client name is only there when the audience filters by client.
 */
export const campaignMergeTags = mergeTags.filter((t) => !t.startsWith("sender"));

/** Used when a tag has no fallback of its own. */
const defaultFallbacks: Partial<Record<MergeTag, string>> = { first_name: "there", full_name: "there" };

/** What a tag says when it has no value and no fallback of its own: "there" for names, otherwise nothing. */
export const defaultFallback = (tag: string) => defaultFallbacks[tag as MergeTag] ?? "";

export type MergeValues = Partial<Record<MergeTag, string | null>> & {
  /** Custom field values by key, already turned into text. */
  custom?: Record<string, string | null>;
};

const pattern = () => /\{\{\s*([a-z_]+|custom\.[a-z0-9_]+)\s*(?:\|([^{}|]*))?\}\}/gi;

/** Whether a name is a field that fills in when sent: one of `mergeTags` or a custom field (custom.<key>). Never an inherited name like "__proto__". */
export function isMergeTag(name: string) {
  return (mergeTags as readonly string[]).includes(name) || (/^custom\.[a-z0-9_]+$/.test(name) && !(name.slice(7) in Object.prototype));
}

/** The tags in a piece of text that fill in when sent: known tags and custom fields, with where each starts and ends and its fallback, if any. */
export function findMergeTags(text: string) {
  const found: { start: number; end: number; tag: string; fallback: string | null }[] = [];
  for (const m of text.matchAll(pattern())) {
    const tag = m[1].toLowerCase();
    if (!isMergeTag(tag)) continue;
    found.push({ start: m.index, end: m.index + m[0].length, tag, fallback: m[2]?.trim() || null });
  }
  return found;
}

/** A tag as it's written in text: {{first_name}}, or {{first_name|there}} with a fallback. */
export const mergeTagText = (tag: string, fallback?: string | null) => `{{${tag}${fallback ? `|${cleanFallback(fallback)}` : ""}}}`;

/** A fallback can't hold the characters that end a tag. */
export const cleanFallback = (s: string) => s.replace(/[{}|]/g, "").trim();

/** The text a custom field value reads as in an email: lists joined with commas, checkboxes as Yes/No. */
export function customValueText(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (Array.isArray(v)) return v.length ? v.join(", ") : null;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

export type MergeSource = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  title?: string | null;
  organizationName?: string | null;
  clientName?: string | null;
  ownerName?: string | null;
  custom?: Record<string, unknown> | null;
};

export function mergeValues(p: MergeSource, sender?: { name: string }): MergeValues {
  return {
    first_name: p.firstName ?? null,
    last_name: p.lastName ?? null,
    full_name: [p.firstName, p.lastName].filter(Boolean).join(" ") || null,
    email: p.email ?? null,
    job_title: p.title ?? null,
    company: p.organizationName ?? null,
    client_name: p.clientName ?? null,
    owner_name: p.ownerName ?? null,
    owner_first_name: p.ownerName?.split(" ")[0] ?? null,
    sender_name: sender?.name ?? null,
    sender_first_name: sender?.name.split(" ")[0] ?? null,
    custom: Object.fromEntries(Object.entries(p.custom ?? {}).map(([k, v]) => [k, customValueText(v)])),
  };
}

/**
 * Fills tags. Missing values use the tag's fallback (which came from the
 * author, so it's already in the right format); only real values go through
 * `escape`. Unknown tags are left alone, except {{unsubscribe_url}}, which
 * campaigns fill separately.
 */
export function fillMergeTags(text: string, values: MergeValues, escape: (s: string) => string = (s) => s) {
  return text.replace(pattern(), (match, raw: string, fallback?: string) => {
    const name = raw.toLowerCase();
    if (!name.startsWith("custom.") && !(mergeTags as readonly string[]).includes(name)) return match;
    const v = mergeValue(values, name);
    return v ? escape(v) : (fallback ?? defaultFallback(name));
  });
}

/**
 * A field's own value for one person, before any fallback: null when it's
 * empty or isn't a field. Never a working tag itself: a value is a person's
 * data (an imported name could be "{{custom.notes}}"), and an email filled in
 * the browser is filled again when it's sent, so a tag in a value would pull
 * in a field the author never chose. An invisible zero-width space on both
 * sides of every brace keeps the text as it reads and stops it being, or
 * joining the text or value next to it into, a tag.
 */
export function mergeValue(values: MergeValues, tag: string): string | null {
  const name = tag.toLowerCase();
  let v: string | null | undefined;
  if (name.startsWith("custom.")) v = values.custom && Object.hasOwn(values.custom, name.slice(7)) ? values.custom[name.slice(7)] : null;
  else if ((mergeTags as readonly string[]).includes(name)) v = values[name as MergeTag];
  v = v?.trim();
  return v ? v.replace(/[{}]/g, "\u200B$&\u200B") : null;
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Fills tags in rich-text HTML: chips from the editor become plain values. */
export function fillMergeTagsHtml(html: string, values: MergeValues) {
  const unchipped = html.replace(/<span[^>]*\bdata-merge-tag="[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "$1");
  return fillMergeTags(unchipped, values, escapeHtml);
}
