import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";

/**
 * The Resend webhook and every send, run for real: the route, the signature
 * check and the Resend SDK, against an in-memory database that counts its
 * queries and a stand-in for Resend's API. The Resend account is shared with
 * other apps, and any query wakes the deployed database, so what isn't ours
 * must get its answer without one.
 */

const SECRET = `whsec_${Buffer.from("a webhook secret for tests only").toString("base64")}`;
const OTHER_SECRET = `whsec_${Buffer.from("some other secret, for tests only").toString("base64")}`;
const APP = "test-crm";
const HOUR = 60 * 60_000;

// Read when the modules under test load, below. Set over whatever the build has, so nothing here can reach a real service.
Object.assign(process.env, {
  RESEND_API_KEY: "re_test",
  RESEND_FROM: "CRM <crm@ours.example>",
  RESEND_DOMAINS: "ours.example",
  FORWARD_EMAIL_DOMAIN: "agent.ours.example",
  AI_GATEWAY_API_KEY: "test",
  NEXT_PUBLIC_APP_CONFIG: JSON.stringify({ email: { appTag: APP } }),
  AUTH_SECRET: "a secret for tests only, long enough to sign",
});
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

// What Next.js provides around a request: `server-only` resolves to nothing, and these calls have a request to belong to.
const load = createRequire(`${process.cwd()}/package.json`);
const serverOnly = load.resolve("server-only");
load.cache[serverOnly] = { id: serverOnly, filename: serverOnly, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeJS.Module;
Object.assign(load("next/server"), { connection: async () => {} });
Object.assign(load("next/cache"), { cacheTag: () => {}, cacheLife: () => {} });

const queries: string[] = [];
let client: PGlite;
let db: ReturnType<typeof drizzle<typeof schema>>;

type Call = { method: string; path: string; body: unknown };
const calls: Call[] = [];
/** What Resend answers, by "METHOD /path". Anything else is a 404. */
let resendApi: Record<string, (body: never) => unknown> = {};
const realFetch = globalThis.fetch;

let POST: (request: Request) => Promise<Response>;
let sendEmail: typeof import("@/lib/email").sendEmail;
let sendCampaign: typeof import("./campaigns").sendCampaign;
let reconcileDeliveryStatuses: typeof import("./delivery").reconcileDeliveryStatuses;

before(async () => {
  client = new PGlite({ extensions: { vector, pg_trgm } });
  db = drizzle({ client, schema, logger: { logQuery: (q) => void queries.push(q) } });
  await migrate(db, { migrationsFolder: "drizzle" });
  (globalThis as unknown as { __crmDb: unknown }).__crmDb = Promise.resolve(db);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const call: Call = { method: init?.method ?? "GET", path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const answer = resendApi[`${call.method} ${call.path}`];
    return answer ? Response.json(answer(call.body as never)) : Response.json({ name: "not_found", statusCode: 404, message: "Not found" }, { status: 404 });
  };
  ({ POST } = await import("@/app/api/webhooks/resend/route"));
  ({ sendEmail } = await import("@/lib/email"));
  ({ sendCampaign } = await import("./campaigns"));
  ({ reconcileDeliveryStatuses } = await import("./delivery"));
});
after(async () => {
  globalThis.fetch = realFetch;
  await client.close();
});

beforeEach(async () => {
  process.env.RESEND_WEBHOOK_SECRET = SECRET;
  resendApi = { "GET /inboxes": () => ({ object: "list", has_more: false, data: [{ id: "inbox-ours", email_address: "sales@ours.example", name: null, from_name: null, unread: 0 }] }) };
  await db.delete(schema.outboundEmails);
  await db.delete(schema.inboxThreads);
  await db.delete(schema.campaigns);
  await db.delete(schema.people);
  await db.delete(schema.workspace);
  queries.length = 0;
  calls.length = 0;
});

/** Posts an event to the webhook, signed the way Resend signs. */
async function deliver(type: string, data: object, { secret = SECRET, at = new Date() } = {}) {
  const payload = JSON.stringify({ type, created_at: at.toISOString(), data });
  const id = `msg_${randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64")).update(`${id}.${timestamp}.${payload}`).digest("base64");
  const res = await POST(new Request("https://crm.example/api/webhooks/resend", { method: "POST", body: payload, headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` } }));
  return res.status;
}

const email = (tags?: Record<string, string>, more: object = {}) => ({ email_id: "email-1", from: "x@ours.example", to: ["jane@client.example"], subject: "Hello", ...(tags ? { tags } : {}), ...more });
const permanent = { bounce: { type: "Permanent", subType: "General", message: "No such user" } };

/** Jane, and an email this CRM sent her. */
async function sentToJane(row: Partial<typeof schema.outboundEmails.$inferInsert> = {}) {
  const [jane] = await db.insert(schema.people).values({ firstName: "Jane", email: "jane@client.example" }).returning();
  await db.insert(schema.outboundEmails).values({ personId: jane.id, to: "jane@client.example", subject: "Hello", resendId: "email-1", ...row });
  queries.length = 0;
}
const status = async () => (await db.select().from(schema.outboundEmails))[0]?.deliveryStatus;
const jane = async () => (await db.select().from(schema.people))[0];

describe("Resend webhook: events that aren't ours run no query", () => {
  it("refuses an invalid signature", async () => {
    assert.equal(await deliver("email.delivered", email({ app: APP }), { secret: OTHER_SECRET }), 401);
    assert.deepEqual(queries, []);
  });

  it("acknowledges delivery reports without our tag", async () => {
    for (const type of ["email.sent", "email.delivered", "email.delivery_delayed", "email.bounced", "email.complained", "email.failed", "email.suppressed", "email.opened", "email.clicked"]) {
      assert.equal(await deliver(type, email(undefined, permanent)), 200, type);
    }
    assert.deepEqual(queries, []);
  });

  it("acknowledges another app's report even when its type is one of ours, and never asks for a retry", async () => {
    for (const type of ["campaign", "direct"]) {
      assert.equal(await deliver("email.delivered", email({ type })), 200);
      assert.equal(await deliver("email.bounced", email({ type, app: "another-app" }, permanent)), 200);
    }
    assert.deepEqual(queries, []);
  });

  it("ignores mail received for an address that isn't the agent's", async () => {
    assert.equal(await deliver("email.received", { email_id: "in-1", from: "a@b.example", to: ["support@other.example"] }), 200);
    assert.deepEqual(queries, []);
    // Mail that is for the agent gets past that check: its first query looks for the teammate who sent it.
    assert.equal(await deliver("email.received", { email_id: "in-2", from: "a@b.example", to: ["agent@agent.ours.example"] }), 200);
    assert.equal(queries.length, 1);
  });

  it("ignores inboxes on another app's domain, after asking Resend whose they are", async () => {
    resendApi["GET /inboxes/inbox-theirs"] = () => ({ object: "inbox", id: "inbox-theirs", email_address: "help@other.example" });
    for (const type of ["inbox.email.received", "inbox.email.sent", "inbox.thread.created", "inbox.thread.folder.updated"]) {
      calls.length = 0;
      assert.equal(await deliver(type, { inbox_id: "inbox-theirs", thread_id: "thread-1", from: "inbox", to: "archive" }), 200, type);
      assert.ok(calls.some((c) => c.path === "/inboxes/inbox-theirs"), type);
    }
    // One deleted since: Resend no longer knows it.
    assert.equal(await deliver("inbox.email.received", { inbox_id: "inbox-gone", thread_id: "thread-1" }), 200);
    assert.equal(await deliver("inbox.deleted", { inbox_id: "inbox-theirs" }), 200);
    assert.deepEqual(queries, []);
  });
});

describe("Resend webhook: our own events still work", () => {
  it("records a delivered report", async () => {
    await sentToJane();
    assert.equal(await deliver("email.delivered", email({ app: APP, type: "direct" })), 200);
    assert.equal(await status(), "delivered");
  });

  it("records a permanent bounce and stops campaigns to the address", async () => {
    await sentToJane();
    assert.equal(await deliver("email.bounced", email({ app: APP, type: "campaign" }, permanent)), 200);
    assert.equal(await status(), "bounced");
    assert.ok((await jane()).emailBouncedAt);
  });

  it("records a complaint and unsubscribes the person", async () => {
    await sentToJane();
    assert.equal(await deliver("email.complained", email({ app: APP, type: "campaign" })), 200);
    assert.equal(await status(), "complained");
    const person = await jane();
    assert.ok(person.unsubscribedAt);
    assert.equal(person.marketingOptIn, false);
  });

  it("asks Resend to retry a recent report that beat its row, and lets an old one go", async () => {
    assert.equal(await deliver("email.delivered", email({ app: APP, type: "campaign" })), 503);
    assert.equal(await deliver("email.delivered", email({ app: APP, type: "campaign" }), { at: new Date(Date.now() - 2 * HOUR) }), 200);
    assert.equal(await deliver("email.delivered", email({ app: APP, type: "invite" })), 200, "an invite never gets a row");
  });

  it("moves a conversation in our inbox, listed or too new for the cached list", async () => {
    resendApi["GET /inboxes/inbox-new"] = () => ({ object: "inbox", id: "inbox-new", email_address: "new@ours.example" });
    for (const [inbox, thread] of [["inbox-ours", "thread-1"], ["inbox-new", "thread-2"]]) {
      await db.insert(schema.inboxThreads).values({ resendThreadId: thread, resendInboxId: inbox, inboxAddress: "x@ours.example" });
      assert.equal(await deliver("inbox.thread.folder.updated", { inbox_id: inbox, thread_id: thread, from: "inbox", to: "archive" }), 200);
      const [row] = await db.select().from(schema.inboxThreads).where(eq(schema.inboxThreads.resendThreadId, thread));
      assert.equal(row.folder, "archive");
    }
  });

  it("reads the saved secret only when RESEND_WEBHOOK_SECRET isn't set", async () => {
    await db.insert(schema.workspace).values({ id: 1, email: { webhookSecret: OTHER_SECRET } });
    queries.length = 0;
    // As .env.example leaves it: there, but empty.
    process.env.RESEND_WEBHOOK_SECRET = "";
    assert.equal(await deliver("email.delivered", email(), { secret: OTHER_SECRET }), 200);
    assert.equal(queries.length, 1);
    assert.equal(await deliver("email.delivered", email()), 401);
  });
});

describe("the hourly delivery check", () => {
  it("still updates email sent before the tag", async () => {
    await sentToJane({ createdAt: new Date(Date.now() - HOUR) });
    resendApi["GET /emails/email-1"] = () => ({ object: "email", id: "email-1", to: ["jane@client.example"], last_event: "delivered" });
    assert.equal(await deliver("email.delivered", email({ type: "campaign" })), 200);
    assert.equal(await status(), null, "the webhook leaves it alone");
    assert.equal((await reconcileDeliveryStatuses()).updated, 1);
    assert.equal(await status(), "delivered");
  });
});

describe("every send carries this deployment's tag", () => {
  type Sent = { tags: { name: string; value: string }[]; attachments?: unknown[] };
  const mark = { name: "app", value: APP };
  const sentTo = (path: string) => calls.filter((c) => c.method === "POST" && c.path === path).map((c) => c.body);

  it("sendEmail, with or without tags of its own", async () => {
    resendApi["POST /emails"] = () => ({ id: "email-1" });
    await sendEmail({ to: "a@b.example", subject: "Hi", html: "<p>Hi</p>" });
    await sendEmail({ to: "a@b.example", subject: "Hi", html: "<p>Hi</p>", tags: [{ name: "type", value: "direct" }, { name: "app", value: "nope" }] });
    assert.deepEqual((sentTo("/emails") as Sent[]).map((s) => s.tags), [[mark], [mark, { name: "type", value: "direct" }]]);
  });

  async function campaign() {
    await db.insert(schema.workspace).values({ id: 1, brand: { postalAddress: "1 Main St" } });
    await db.insert(schema.people).values([{ firstName: "Jane", email: "jane@client.example" }, { firstName: "Bob", email: "bob@client.example" }]);
    const [c] = await db.insert(schema.campaigns).values({ name: "News", subject: "News", body: "<p>Hi</p>", html: "<p>Hi</p>", status: "sending" }).returning();
    return c;
  }

  it("a campaign, in a batch", async () => {
    resendApi["POST /emails/batch"] = (body: Sent[]) => ({ data: body.map((_, i) => ({ id: `batch-${i}` })) });
    const c = await campaign();
    assert.deepEqual(await sendCampaign(c.id, "https://crm.example"), { sent: 2 });
    const [batch] = sentTo("/emails/batch") as Sent[][];
    assert.equal(batch.length, 2);
    for (const m of batch) assert.deepEqual(m.tags, [mark, { name: "type", value: "campaign" }, { name: "campaign", value: c.id }]);
  });

  it("a campaign with attachments, one email at a time", async () => {
    const name = `resend-webhook-test-${randomUUID()}.txt`;
    const path = `.data/uploads/${name}`;
    await mkdir(".data/uploads", { recursive: true });
    await writeFile(path, "hello");
    try {
      let n = 0;
      resendApi["POST /emails"] = () => ({ id: `single-${n++}` });
      const c = await campaign();
      const [user] = await db.insert(schema.users).values({ name: "Sam", email: "sam@ours.example" }).returning();
      const [file] = await db.insert(schema.files).values({ uploadedBy: user.id, name: "a.txt", url: `local:${name}`, pathname: name, size: 5, contentType: "text/plain" }).returning();
      await db.update(schema.campaigns).set({ attachments: [{ fileId: file.id, name: "a.txt", size: 5, contentType: "text/plain" }] });
      assert.deepEqual(await sendCampaign(c.id, "https://crm.example"), { sent: 2 });
      const sent = sentTo("/emails") as Sent[];
      assert.equal(sent.length, 2);
      for (const m of sent) {
        assert.equal(m.attachments?.length, 1);
        assert.deepEqual(m.tags, [mark, { name: "type", value: "campaign" }, { name: "campaign", value: c.id }]);
      }
    } finally {
      await rm(path, { force: true });
    }
  });
});
