"use client";

import { useSyncExternalStore } from "react";
import type { Call, Device } from "@twilio/voice-sdk";
import { refreshCallToken, startCall } from "@/actions/phone";
import { CALL_RECONNECT_MS, CALL_TOKEN_REFRESH_LEAD_MS, CALL_TOKEN_RETRY_MS } from "@/lib/phone/rules";

/**
 * The one call this browser is on. Any "Call" button starts it; the call
 * panel (mounted once in the app layout) shows it and survives navigating
 * between records, so notes can be written while moving around the CRM.
 */

export type CallPhase = "idle" | "connecting" | "ringing" | "live" | "ended";

export type CallState = {
  phase: CallPhase;
  callId: string | null;
  name: string;
  to: string;
  from: string;
  /** When the other side answered, for the timer. */
  answeredAt: number | null;
  endedAt: number | null;
  muted: boolean;
  /** The connection dropped mid-call and the Voice SDK is getting it back. */
  reconnecting: boolean;
  /** What the Voice SDK is warning about right now (a poor connection, a silent microphone). */
  warnings: string[];
  error: string | null;
  /** The record the call is about, to link back to. */
  href: string | null;
};

export type CallRequest = {
  phoneNumberId: string;
  name: string;
  to?: string | null;
  personId?: string | null;
  organizationId?: string | null;
  clientId?: string | null;
};

const idle: CallState = { phase: "idle", callId: null, name: "", to: "", from: "", answeredAt: null, endedAt: null, muted: false, reconnecting: false, warnings: [], error: null, href: null };
let state: CallState = idle;
let device: Device | null = null;
let call: Call | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<CallState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useCall() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => idle,
  );
}

const busy = () => state.phase === "connecting" || state.phase === "ringing" || state.phase === "live";

/** Bumped by every new call and every hang-up, so a call still being set up knows it was cancelled. */
let attempt = 0;

/** Twilio's codes for a calling token that's invalid or ran out. */
const TOKEN_ERRORS = new Set([20101, 20104, 31202, 31204, 31205]);
const MICROPHONE_ERRORS = new Set([31401, 31208]);
const codeOf = (err: unknown) => Number((err as { code?: unknown } | null)?.code);

/** Drops a device whose token ran out, so the next call starts a new one. Never during a call. */
function retireDevice(d: Device) {
  if (device !== d || busy()) return;
  device = null;
  try {
    d.destroy();
  } catch {
    // Already gone.
  }
}

/** Gets the device a fresh token before its own runs out, trying again when the request fails (a connection blip, say). */
let refreshing = false;
async function refreshToken(d: Device) {
  if (refreshing) return;
  refreshing = true;
  try {
    for (let i = 0; ; i++) {
      const fresh = await refreshCallToken().catch(() => null);
      if (device !== d) return;
      if (fresh?.ok) return void d.updateToken(fresh.data.token);
      if (i >= CALL_TOKEN_RETRY_MS.length) return void console.error("[call] couldn't refresh the calling token");
      await new Promise((resolve) => setTimeout(resolve, CALL_TOKEN_RETRY_MS[i]));
      if (device !== d) return;
    }
  } finally {
    refreshing = false;
  }
}

function createDevice(VoiceDevice: typeof Device, VoiceCall: typeof Call, token: string) {
  const d = new VoiceDevice(token, {
    codecPreferences: [VoiceCall.Codec.Opus, VoiceCall.Codec.PCMU],
    closeProtection: "You're on a call. Leaving ends it.",
    // The SDK's default (0) ends a call the moment its signaling connection drops. With this, it keeps the call and reconnects for that long.
    maxCallSignalingTimeoutMs: CALL_RECONNECT_MS,
    tokenRefreshMs: CALL_TOKEN_REFRESH_LEAD_MS,
  });
  d.on("tokenWillExpire", () => void refreshToken(d));
  // Device errors are signaling and token problems. They never end a live call: the call's own events say when it's over.
  d.on("error", (err: unknown) => {
    console.error("[call] device error", err);
    if (TOKEN_ERRORS.has(codeOf(err))) retireDevice(d);
  });
  return d;
}

/** Places a call from the browser. Asks for the microphone the first time. */
export async function placeCall(req: CallRequest) {
  if (busy()) return { ok: false as const, error: "You're already on a call. Hang up first." };
  const href = req.clientId ? `/clients/${req.clientId}` : req.personId ? `/people/${req.personId}` : req.organizationId ? `/organizations/${req.organizationId}` : null;
  const mine = ++attempt;
  const cancelled = () => mine !== attempt;
  set({ ...idle, phase: "connecting", name: req.name, to: req.to ?? "", href });
  const r = await startCall({ phoneNumberId: req.phoneNumberId, to: req.to, personId: req.personId, organizationId: req.organizationId, clientId: req.clientId });
  // Hung up while the server was preparing it: never dial.
  if (cancelled()) return { ok: false as const, error: "The call was cancelled." };
  if (!r.ok) {
    set({ phase: "ended", error: r.error, endedAt: Date.now() });
    return r;
  }
  set({ callId: r.data.callId, to: r.data.to, from: r.data.from });
  try {
    const { Device: VoiceDevice, Call: VoiceCall } = await import("@twilio/voice-sdk");
    if (!device) device = createDevice(VoiceDevice, VoiceCall, r.data.token);
    else device.updateToken(r.data.token);
    if (cancelled()) return { ok: false as const, error: "The call was cancelled." };
    const placed = await device.connect({ params: { callId: r.data.callId } });
    // Hung up while the browser was connecting: drop the call that just started.
    if (cancelled()) {
      placed.disconnect();
      return { ok: false as const, error: "The call was cancelled." };
    }
    call = placed;
    const callId = r.data.callId;
    // Only while the panel still shows this call: a late event never touches the next one.
    const mine = () => state.callId === callId;
    placed.on("ringing", () => mine() && set({ phase: "ringing" }));
    placed.on("accept", () => mine() && set({ phase: "live", answeredAt: Date.now() }));
    placed.on("mute", (muted: boolean) => mine() && set({ muted }));
    // A dropped connection: the SDK keeps the call and tries to get it back (CALL_RECONNECT_MS), then ends it if it can't.
    placed.on("reconnecting", () => mine() && set({ reconnecting: true }));
    placed.on("reconnected", () => mine() && set({ reconnecting: false }));
    placed.on("warning", (name: string) => mine() && !state.warnings.includes(name) && set({ warnings: [...state.warnings, name] }));
    placed.on("warning-cleared", (name: string) => mine() && state.warnings.includes(name) && set({ warnings: state.warnings.filter((w) => w !== name) }));
    const end = (error?: string) => {
      if (call === placed) call = null;
      if (!mine()) return;
      set({ phase: "ended", endedAt: state.endedAt ?? Date.now(), error: error ?? state.error, reconnecting: false, warnings: [] });
    };
    placed.on("disconnect", () => end());
    placed.on("cancel", () => end());
    placed.on("reject", () => end());
    placed.on("error", (e: { message?: string; code?: number }) => {
      // The SDK reports errors that end a call and ones that don't (a blip it's reconnecting from, a keypad tone that failed).
      // Only a closed call has ended, so look once the SDK has finished with the error.
      setTimeout(() => {
        if (placed.status() !== "closed") return void console.warn("[call] error, call still up", e);
        end(MICROPHONE_ERRORS.has(codeOf(e)) ? "The browser couldn't use your microphone. Allow it in the address bar and try again." : (e.message ?? "The call dropped."));
      }, 0);
    });
    return { ok: true as const };
  } catch (err) {
    call = null;
    if (cancelled()) return { ok: false as const, error: "The call was cancelled." };
    // The Voice SDK's own error (it carries a Twilio code) says why, for the browser console.
    console.error("[call] couldn't start", err);
    if (device && TOKEN_ERRORS.has(codeOf(err))) {
      const stale = device;
      device = null;
      try {
        stale.destroy();
      } catch {
        // Already gone.
      }
    }
    const message = err instanceof Error && /permission|notallowed/i.test(err.message) ? "The browser couldn't use your microphone. Allow it in the address bar and try again." : "The call couldn't start. Check your connection and try again.";
    set({ phase: "ended", error: message, endedAt: Date.now() });
    return { ok: false as const, error: message };
  }
}

export function hangUp() {
  if (call) call.disconnect();
  else if (busy()) {
    // Still being set up: cancel it, so it never dials.
    attempt++;
    set({ phase: "ended", endedAt: Date.now() });
  }
}

export function toggleMute() {
  call?.mute(!state.muted);
}

export function sendDigits(digits: string) {
  call?.sendDigits(digits);
}

/** Closes the panel after a call. */
export function dismissCall() {
  if (busy()) return;
  state = idle;
  listeners.forEach((l) => l());
}
