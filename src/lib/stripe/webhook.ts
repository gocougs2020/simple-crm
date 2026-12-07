import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stripe's webhook, kept free of server-only imports so the rules can be
 * tested. Each connected account has its own signing secret:
 *
 *   STRIPE_WEBHOOK_SECRET          for the account called "default"
 *   STRIPE_WEBHOOK_SECRET_<NAME>   for the account STRIPE_SECRET_KEY_<NAME> reads
 *
 * Every account points its endpoint at the same URL; the secret that checks
 * out says which account sent the event.
 */

const PREFIX = "STRIPE_WEBHOOK_SECRET";

/** Each account's signing secret, by account id, for the accounts that have one. */
export function webhookSecrets(env: Record<string, string | undefined>): { account: string; secret: string }[] {
  const out: { account: string; secret: string }[] = [];
  for (const [name, value] of Object.entries(env)) {
    const secret = value?.trim();
    if (!secret) continue;
    if (name === PREFIX) out.push({ account: "default", secret });
    else if (name.startsWith(`${PREFIX}_`) && /^[A-Z0-9_]+$/.test(name.slice(PREFIX.length + 1))) out.push({ account: name.slice(PREFIX.length + 1).toLowerCase(), secret });
  }
  return out;
}

/** How old a signed event may be, in seconds, so a captured request can't be replayed later. Stripe's own libraries use the same. */
export const SIGNATURE_TOLERANCE = 300;

/** Whether `header` (Stripe-Signature: `t=…,v1=…`) signs `payload` with `secret`, recently enough. */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  let t: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s?.trim());
    if (k === "t" && v && /^\d+$/.test(v)) t = Number(v);
    else if (k === "v1" && v) signatures.push(v);
  }
  if (t === null || !signatures.length) return false;
  if (Math.abs(now / 1000 - t) > SIGNATURE_TOLERANCE) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`, "utf8").digest();
  return signatures.some((s) => {
    if (!/^[0-9a-f]+$/i.test(s)) return false;
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/** The events that change what a payment collected: a refund made, or one that failed or was canceled afterwards. */
export const refundEvents = ["charge.refunded", "charge.refund.updated", "refund.created", "refund.updated", "refund.failed"] as const;

type StripeEvent = { type?: string; data?: { object?: { object?: string; id?: string; charge?: string | { id?: string } | null } } };

/** The payment a refund event is about, or null for any other event. */
export function refundedChargeId(event: StripeEvent): string | null {
  if (!event.type || !(refundEvents as readonly string[]).includes(event.type)) return null;
  const o = event.data?.object;
  if (!o) return null;
  if (o.object === "charge") return o.id ?? null;
  const charge = typeof o.charge === "string" ? o.charge : (o.charge?.id ?? null);
  return charge || null;
}
