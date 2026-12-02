/**
 * Replying to and forwarding an email: who it goes to, its subject and the
 * quoted original. Pure, so the dialog and the server agree and it can be tested.
 */

export type RespondMode = "reply" | "replyAll" | "forward";

/** The email being answered, whichever way it reached the CRM. Addresses may carry a display name ("Sam Lee <sam@acme.com>"). */
export type OriginalEmail = {
  direction: "inbound" | "outbound";
  from: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  /** Sanitized HTML. */
  html: string | null;
  sentAt: Date;
  /** Where the sender asked for replies to go (the Reply-To header), when the mailbox or inbox it's in says. */
  replyTo?: string[];
};

/** "Sam Lee <sam@acme.com>" → "sam@acme.com". */
export const bareAddress = (raw: string) => (/<([^>]+)>/.exec(raw)?.[1] ?? raw).trim().toLowerCase();

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "Re: " or "Fwd: " in front, once: a subject that already has it (in any case, "FW:" included) stays as it is. */
export function respondSubject(subject: string | null | undefined, mode: RespondMode) {
  const s = (subject ?? "").trim();
  if (mode === "forward") return /^(fwd?|fw)\s*:/i.test(s) ? s : `Fwd: ${s || "(no subject)"}`;
  return /^re\s*:/i.test(s) ? s : `Re: ${s || "(no subject)"}`;
}

/**
 * Who a reply starts addressed to. Mail that came in goes back to its sender
 * or the Reply-To address it names (and, for reply all, everyone else on it). Mail we sent goes to the people
 * it went to, the way a mail client follows up on a sent message. `mine` are
 * the sender's own addresses (their mailbox, their sign-in address, the inbox
 * it sends from), which never go on a line. A forward starts with nobody.
 */
export function respondRecipients(original: Pick<OriginalEmail, "direction" | "from" | "to" | "cc" | "replyTo">, mode: RespondMode, mine: string[]): { to: string[]; cc: string[] } {
  if (mode === "forward") return { to: [], cc: [] };
  const own = new Set(mine.map(bareAddress));
  const seen = new Set<string>();
  const keep = (list: (string | null)[]) =>
    list
      .map((a) => (a ? bareAddress(a) : ""))
      .filter((a) => {
        if (!a || !a.includes("@") || own.has(a) || seen.has(a)) return false;
        seen.add(a);
        return true;
      });
  if (original.direction === "outbound") {
    const to = keep(original.to);
    return { to, cc: mode === "replyAll" ? keep(original.cc) : [] };
  }
  // A Reply-To says where answers go (a list, a help desk, an assistant): it replaces the sender, as in any mail app.
  const to = keep(original.replyTo?.length ? original.replyTo : [original.from]);
  return { to, cc: mode === "replyAll" ? keep([...original.to, ...original.cc]) : [] };
}

const formatDate = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d);

/**
 * The original under a reply or a forward, for email that isn't answered
 * inside its own mailbox (which quotes it itself): "On …, … wrote:" and the
 * message indented, or the forwarded-message header block and the message.
 */
export function quotedOriginal(original: OriginalEmail, mode: RespondMode, timeZone: string) {
  const when = formatDate(original.sentAt, timeZone);
  const body = original.html?.trim() || "<p>(No text in this email.)</p>";
  if (mode === "forward") {
    const lines = [
      "---------- Forwarded message ----------",
      original.from ? `From: ${escape(original.from)}` : null,
      `Date: ${escape(when)}`,
      `Subject: ${escape(original.subject?.trim() || "(no subject)")}`,
      original.to.length ? `To: ${escape(original.to.join(", "))}` : null,
      original.cc.length ? `Cc: ${escape(original.cc.join(", "))}` : null,
    ].filter(Boolean);
    return `<p>${lines.join("<br>")}</p>${body}`;
  }
  return `<p>On ${escape(when)}, ${escape(original.from ?? "the sender")} wrote:</p><blockquote>${body}</blockquote>`;
}

/** Addresses typed on a line, split on commas, semicolons and spaces. */
export const splitAddresses = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
