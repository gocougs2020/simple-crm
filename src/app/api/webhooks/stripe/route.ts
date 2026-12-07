import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { stripeAccounts, stripeCustomerTag } from "@/lib/stripe";
import { syncCharge } from "@/lib/stripe/sync";
import { refundedChargeId, verifyStripeSignature, webhookSecrets } from "@/lib/stripe/webhook";

export const maxDuration = 60;

/**
 * Stripe calls this when a payment is refunded (or a refund fails or is
 * canceled), so collected totals change now instead of at the next daily
 * sync: the customer's last 30 days and 12 months, the Billing page's rows
 * and totals, and the client's rollup. Each connected account signs with its
 * own secret (src/lib/stripe/webhook.ts); anything no secret verifies is
 * refused. Nothing is taken from the event but the payment's id: the payment
 * itself is read back from Stripe.
 */
export async function POST(request: Request) {
  const connected = new Set(stripeAccounts().map((a) => a.id));
  const secrets = webhookSecrets(process.env).filter((s) => connected.has(s.account));
  if (!secrets.length) return new NextResponse("Not configured", { status: 404 });

  const payload = await request.text();
  const signature = request.headers.get("stripe-signature");
  const account = secrets.find((s) => verifyStripeSignature(payload, signature, s.secret))?.account;
  if (!account) return new NextResponse("Invalid signature", { status: 401 });

  let event: Parameters<typeof refundedChargeId>[0];
  try {
    event = JSON.parse(payload);
  } catch {
    return new NextResponse("Invalid payload", { status: 400 });
  }
  const chargeId = refundedChargeId(event);
  // Other events are acknowledged, so Stripe doesn't retry them.
  if (!chargeId) return NextResponse.json({ ok: true, ignored: event.type ?? null });

  try {
    const r = await syncCharge(account, chargeId);
    // The client page keeps each customer's live billing for two minutes; drop it so the refund shows there too.
    if (r.customerId) revalidateTag(stripeCustomerTag(account, r.customerId), { expire: 0 });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    // A 5xx makes Stripe retry, which is right if Stripe or the database hiccuped.
    console.error("[stripe webhook]", event.type, (err as Error).message);
    return new NextResponse("Couldn't refresh the payment. Retry later.", { status: 500 });
  }
}
