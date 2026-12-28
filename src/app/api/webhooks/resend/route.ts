import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getResend } from "@/lib/email";
import { recordEmailEvent, type EmailEvent } from "@/lib/email/delivery";
import { inboxInScope, syncThread } from "@/lib/email/inbox";
import { handleReceived } from "@/lib/forwarding/inbound";

export const maxDuration = 60;

/** The signing secret saved by Settings → Email domains → Connect webhook. A query on every event, so only without RESEND_WEBHOOK_SECRET. */
async function savedSecret() {
  const db = await getDb();
  const [ws] = await db.select({ email: schema.workspace.email }).from(schema.workspace).limit(1);
  return ws?.email.webhookSecret;
}

/**
 * Resend calls this when mail arrives in (or leaves) a connected inbox, and
 * with delivery reports for email the CRM sent (sent, delivered, delayed,
 * bounced, complained, failed, suppressed). The signature is
 * checked against RESEND_WEBHOOK_SECRET (or the secret saved when the webhook
 * was connected). Anything we can't verify is refused, so this can't be used
 * to inject mail or fake a bounce.
 *
 * A webhook hears about everything in the Resend account, other apps' email
 * included. Each branch below decides whether an event is ours before its
 * first query, so theirs never wake a database that sleeps when it's idle.
 */
export async function POST(request: Request) {
  const resend = getResend();
  if (!resend) return new NextResponse("Not configured", { status: 404 });
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() || (await savedSecret());
  if (!secret) return new NextResponse("Not configured", { status: 404 });

  const payload = await request.text();
  let event: ReturnType<typeof resend.webhooks.verify>;
  try {
    // Resend signs with Svix; the same values may arrive under the Standard Webhooks names.
    const h = (name: string) => request.headers.get(`svix-${name}`) ?? request.headers.get(`webhook-${name}`) ?? "";
    event = resend.webhooks.verify({ payload, headers: { id: h("id"), timestamp: h("timestamp"), signature: h("signature") }, webhookSecret: secret });
  } catch {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  // Mail to a teammate's forwarding address (docs/AGENT.md#email-forwarding). Every check happens on the email fetched back from Resend.
  if (event.type === "email.received") {
    try {
      const handled = await handleReceived(event.data);
      return NextResponse.json({ ok: true, handled });
    } catch (err) {
      console.error("[resend webhook] email.received", err);
      return new NextResponse("Couldn't read the email. Retry later.", { status: 500 });
    }
  }

  if (event.type.startsWith("email.")) {
    try {
      const result = await recordEmailEvent(event as EmailEvent);
      // Resend retries anything that isn't a 2xx, which is what a report that beat its row needs.
      if (result.retryLater) return new NextResponse("That email isn't recorded yet. Retry later.", { status: 503 });
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      // A 5xx makes Resend retry, which is right if the database hiccups.
      console.error("[resend webhook]", event.type, err);
      return new NextResponse("Couldn't record the event", { status: 500 });
    }
  }

  switch (event.type) {
    case "inbox.email.received":
    case "inbox.email.sent":
    case "inbox.thread.created":
      if (await inboxInScope(event.data.inbox_id)) await syncThread(event.data.inbox_id, event.data.thread_id);
      break;
    case "inbox.thread.folder.updated":
      if (!(await inboxInScope(event.data.inbox_id))) break;
      await (await getDb()).update(schema.inboxThreads).set({ folder: event.data.to, updatedAt: new Date() }).where(eq(schema.inboxThreads.resendThreadId, event.data.thread_id));
      break;
    default:
      break;
  }
  return NextResponse.json({ ok: true });
}
