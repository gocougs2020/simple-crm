import type { CallStatus, TextStatus } from "@/db/schema";

/**
 * Small rules for calls and texts, pure so they're tested on their own and
 * shared with the browser.
 */

/** What a call's outcome reads as on the timeline, from where it ended up. */
export function callOutcome(status: CallStatus, direction: "inbound" | "outbound", seconds: number | null): string | null {
  switch (status) {
    case "completed":
      return (seconds ?? 0) > 0 ? (direction === "inbound" ? "Answered" : "Connected") : direction === "inbound" ? "Missed" : "No answer";
    case "busy":
      return direction === "inbound" ? "Missed" : "Busy";
    case "no-answer":
      return direction === "inbound" ? "Missed" : "No answer";
    case "failed":
      return "Didn't go through";
    case "canceled":
      return direction === "inbound" ? "Missed" : "Hung up before an answer";
    default:
      return null;
  }
}

/** Ended: no more reports change it. */
export const finalCallStatuses: CallStatus[] = ["completed", "busy", "no-answer", "failed", "canceled"];

/** "3 min", "45 sec", "1 hr 2 min". */
export function formatCallDuration(seconds: number | null | undefined) {
  if (!seconds) return null;
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** How long a live call waits for a dropped connection to come back before it ends (the Voice SDK allows up to 30 seconds). */
export const CALL_RECONNECT_MS = 15_000;

/** How long before a calling token runs out the browser asks for a fresh one. */
export const CALL_TOKEN_REFRESH_LEAD_MS = 3 * 60_000;

/** Waits between tries at a fresh calling token. */
export const CALL_TOKEN_RETRY_MS = [2_000, 5_000, 15_000];

/** Voice SDK warnings that mean the teammate's own connection is why the call sounds bad. */
const NETWORK_WARNINGS = new Set(["high-rtt", "low-mos", "high-jitter", "high-packet-loss", "high-packets-lost-fraction", "low-bytes-received", "low-bytes-sent", "ice-connectivity-lost"]);
const MICROPHONE_WARNING = "constant-audio-input-level";

export type CallNotice = "reconnecting" | "microphone" | "network";

/** The one thing to tell a teammate about a live call's connection, most serious first. */
export function callNotice(input: { reconnecting: boolean; warnings: readonly string[]; muted: boolean }): CallNotice | null {
  if (input.reconnecting) return "reconnecting";
  // A muted microphone is silent on purpose.
  if (!input.muted && input.warnings.includes(MICROPHONE_WARNING)) return "microphone";
  if (input.warnings.some((w) => NETWORK_WARNINGS.has(w))) return "network";
  return null;
}

export const callNoticeText: Record<CallNotice, string> = {
  reconnecting: "Your connection dropped. Stay on this page while the call reconnects.",
  microphone: "Your microphone isn't picking up sound. Check that it's plugged in and not muted on your headset.",
  network: "Your internet connection is unstable, so the call may cut out or lag.",
};

/**
 * Keywords carriers and Twilio treat as opting out of, or back in to, texts
 * from a number (Twilio's Advanced Opt-Out defaults). Matched on the whole
 * message, ignoring case and punctuation.
 */
const OPT_OUT = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout", "revoke", "stop all", "opt out"]);
const OPT_IN = new Set(["start", "unstop", "yes"]);

export function optKeyword(body: string): "out" | "in" | null {
  const word = body
    .trim()
    .toLowerCase()
    .replace(/[^a-z ]/g, "")
    .replace(/\s+/g, " ");
  if (OPT_OUT.has(word)) return "out";
  if (OPT_IN.has(word)) return "in";
  return null;
}

/** A text's status only moves forward: a late "sent" never undoes "delivered". */
const textRank: Record<TextStatus, number> = { queued: 0, sending: 1, sent: 2, received: 2, delivered: 3, undelivered: 4, failed: 4 };
export function laterTextStatus(current: TextStatus, next: TextStatus) {
  return textRank[next] >= textRank[current];
}

export const textStatusLabels: Record<TextStatus, string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  undelivered: "Not delivered",
  failed: "Failed",
  received: "Received",
};
