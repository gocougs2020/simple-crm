"use server";

import { labelAudiences, labelUsage, rewriteLabel } from "@/lib/crm/labels";
import { refresh } from "next/cache";
import { and, asc, count, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { run, type Result } from "@/lib/action";
import { ActionError, actionAdmin, actionOwner, actionUser, hashToken, randomToken, revokeSessions } from "@/lib/auth";
import { emailBrand } from "@/lib/brand";
import { clientCategories, clientCategoryLabels, customFieldTypes, entityTypes, userRoles, type ClientCategory } from "@/lib/constants";
import { defaultStages } from "@/lib/crm/defaults";
import { clientsOnProduct } from "@/lib/crm/product-descriptions";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { emailConfigured, sendEmail } from "@/lib/email";
import { siteOrigin } from "@/lib/origin";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { loadSampleData } from "@/lib/sample-data";
import EmailChangedEmail from "@/emails/email-changed";
import InviteEmail from "@/emails/invite";

const { users, pipelines, stages, clients, customFields, workspace } = schema;
const uuid = z.uuid();

// ─── Profile ─────────────────────────────────────────────────────────────

export async function updateProfile(input: { name: string; title: string | null }): Promise<Result> {
  return run(async () => {
    const user = await actionUser();
    const data = z.object({ name: z.string().trim().min(1, "Enter your name.").max(80), title: z.string().trim().max(80).nullable() }).parse(input);
    const db = await getDb();
    await db
      .update(users)
      .set({ name: data.name, title: data.title || null })
      .where(eq(users.id, user.id));
    refresh();
  });
}

/** Changing your password signs out every other device. */
export async function changePassword(input: { current: string; next: string }): Promise<Result> {
  return run(async () => {
    const user = await actionUser();
    if (!user.passwordHash || !(await verifyPassword(input.current, user.passwordHash))) throw new ActionError("Your current password isn't right.");
    const problem = passwordProblem(input.next, user.email);
    if (problem) throw new ActionError(problem);
    const db = await getDb();
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(input.next) })
      .where(eq(users.id, user.id));
    await revokeSessions(user.id, user.sessionId);
  });
}

// ─── Team ────────────────────────────────────────────────────────────────

/** What an admin is told after an invite: the link, and whether the email went out. If it didn't, they can send the link themselves. */
export type InviteSent = { url: string; emailed: boolean; expiresAt: Date };

const INVITE_DAYS = 7;
const inviteUrl = async (token: string) => `${await siteOrigin()}/invite/${token}`;

/**
 * Makes a new invite link for a teammate who hasn't joined, replacing any
 * earlier one, and emails it. A failed email doesn't undo the link: the admin
 * gets it back to copy and send themselves.
 */
async function issueInvite(userId: string, inviter: { id: string; name: string; role: string }): Promise<InviteSent> {
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw new ActionError("That teammate no longer exists.");
  if (u.passwordHash) throw new ActionError(`${u.name} has already joined. They can reset their password from the sign-in page.`);
  if (u.deactivatedAt) throw new ActionError(`Reactivate ${u.name} before inviting them.`);
  // The link signs in as them, so only an owner may hold one for an owner.
  if (u.role === "owner" && inviter.role !== "owner") throw new ActionError("Only an owner can invite an owner.");
  const t = schema.authTokens;
  // A new invite replaces any earlier one still waiting.
  await db.delete(t).where(and(eq(t.userId, userId), eq(t.kind, "invite"), isNull(t.usedAt)));
  const token = randomToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000);
  await db.insert(t).values({ tokenHash: await hashToken(token), sealedToken: encryptSecret(token), kind: "invite", userId, createdBy: inviter.id, expiresAt });
  const url = await inviteUrl(token);
  try {
    const brand = await emailBrand();
    await sendEmail({ to: u.email, subject: `${inviter.name} invited you to ${brand.workspaceName}'s CRM`, react: InviteEmail({ brand, inviter: inviter.name, url }), tags: [{ name: "type", value: "invite" }] });
    // Without Resend (local development) the email only prints to the terminal.
    return { url, emailed: emailConfigured(), expiresAt };
  } catch (err) {
    console.error("[invite] email failed", { userId }, err);
    return { url, emailed: false, expiresAt };
  }
}

const inviteInput = z.object({
  name: z.string().trim().min(1, "Enter their name.").max(80),
  email: z.email("Enter a valid email address.").transform((e) => e.trim().toLowerCase()),
  role: z.enum(["admin", "member", "viewer"]),
});

/** Adds a teammate and emails them a link to set their password. The link comes back too, so it can be sent another way. */
export async function inviteTeammate(input: z.input<typeof inviteInput>): Promise<Result<InviteSent>> {
  return run(async () => {
    const admin = await actionAdmin();
    const data = inviteInput.parse(input);
    const db = await getDb();
    const [existing] = await db.select().from(users).where(eq(users.email, data.email));
    if (existing?.passwordHash) throw new ActionError(`${data.email} is already on the team.`);
    if (existing?.role === "owner" && admin.role !== "owner") throw new ActionError("Only an owner can invite an owner.");
    const id = existing?.id ?? (await db.insert(users).values({ email: data.email, name: data.name, role: data.role }).returning({ id: users.id }))[0].id;
    if (existing) await db.update(users).set({ name: data.name, role: data.role, deactivatedAt: null }).where(eq(users.id, id));
    const sent = await issueInvite(id, admin);
    refresh();
    return sent;
  });
}

/** A new link for someone who hasn't joined, emailed to them. Earlier links stop working. */
export async function resendInvite(userId: string): Promise<Result<InviteSent>> {
  return run(async () => {
    const admin = await actionAdmin();
    const sent = await issueInvite(uuid.parse(userId), admin);
    refresh();
    return sent;
  });
}

/** The invite link a teammate was last sent, for an admin to copy and send themselves. Doesn't change it. */
export async function inviteLink(userId: string): Promise<Result<{ url: string; expiresAt: Date }>> {
  return run(async () => {
    const admin = await actionAdmin();
    const db = await getDb();
    const t = schema.authTokens;
    const [row] = await db
      .select({ sealed: t.sealedToken, expiresAt: t.expiresAt, role: users.role, deactivatedAt: users.deactivatedAt, joined: sql<boolean>`${users.passwordHash} is not null` })
      .from(t)
      .innerJoin(users, eq(users.id, t.userId))
      .where(and(eq(t.userId, uuid.parse(userId)), eq(t.kind, "invite"), isNull(t.usedAt), gt(t.expiresAt, new Date())))
      .orderBy(desc(t.expiresAt))
      .limit(1);
    if (!row || row.deactivatedAt || row.joined) throw new ActionError("There's no invite waiting. Send a new one to get a link.");
    // The link signs in as them, so only an owner may see one for an owner.
    if (row.role === "owner" && admin.role !== "owner") throw new ActionError("Only an owner can see an owner's invite link.");
    let token: string;
    try {
      if (!row.sealed) throw new Error("Invite made before links were kept.");
      token = decryptSecret(row.sealed);
    } catch {
      throw new ActionError("This invite's link can't be shown. Send a new invite to get one.");
    }
    return { url: await inviteUrl(token), expiresAt: row.expiresAt };
  });
}

export async function setRole(userId: string, role: (typeof userRoles)[number]): Promise<Result> {
  return run(async () => {
    const admin = await actionAdmin();
    const r = z.enum(userRoles).parse(role);
    const db = await getDb();
    const [target] = await db.select().from(users).where(eq(users.id, uuid.parse(userId)));
    if (!target) throw new ActionError("That teammate no longer exists.");
    if ((target.role === "owner" || r === "owner") && admin.role !== "owner") throw new ActionError("Only the owner can change who owns the workspace.");
    // An invite link signs in as its teammate, so nobody holds a link that turns into an owner's.
    if (r === "owner" && !target.passwordHash) throw new ActionError(`${target.name} hasn't joined yet. Make them an owner once they've set a password.`);
    if (target.role === "owner" && r !== "owner") {
      const [{ n }] = await db.select({ n: count() }).from(users).where(and(eq(users.role, "owner"), ne(users.id, target.id)));
      if (!n) throw new ActionError("Make someone else an owner first, so the workspace always has one.");
    }
    await db.update(users).set({ role: r }).where(eq(users.id, target.id));
    refresh();
  });
}

/**
 * Changes the address a teammate signs in with. Everything else (sessions,
 * password, invite and reset links, API keys, ownership, history) hangs off
 * their id, so nothing else changes and nobody is signed out. Invite and
 * reset links mailed to the old address stop working (a waiting invite is
 * sent again to the new one), and the old address gets a notice.
 */
export async function changeEmail(userId: string, email: string): Promise<Result<{ email: string; invite: InviteSent | null }>> {
  return run(async () => {
    const owner = await actionOwner();
    const next = z.email("Enter a valid email address.").max(200).transform((e) => e.trim().toLowerCase()).parse(email);
    const db = await getDb();
    const [target] = await db.select().from(users).where(eq(users.id, uuid.parse(userId)));
    if (!target) throw new ActionError("That teammate no longer exists.");
    if (target.email === next) return { email: next, invite: null };
    const [taken] = await db.select({ name: users.name }).from(users).where(and(eq(users.email, next), ne(users.id, target.id)));
    if (taken) throw new ActionError(`${next} already belongs to ${taken.name}. Change theirs first.`);
    try {
      await db.update(users).set({ email: next }).where(eq(users.id, target.id));
    } catch (err) {
      // Two changes racing for the same address: the unique index keeps one.
      const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
      if (code === "23505") throw new ActionError(`${next} already belongs to another teammate.`);
      throw err;
    }
    // Links already mailed to the old address stop working: whoever reads that mailbox may not be them any more.
    const t = schema.authTokens;
    const dropped = await db
      .delete(t)
      .where(and(eq(t.userId, target.id), isNull(t.usedAt)))
      .returning({ kind: t.kind, expiresAt: t.expiresAt });
    // A heads-up at the old address, so a change they didn't expect doesn't go unnoticed. Someone who hasn't joined has nothing to protect yet.
    if (target.passwordHash && !target.deactivatedAt && target.id !== owner.id) {
      try {
        const brand = await emailBrand();
        await sendEmail({ to: target.email, subject: `Your sign-in email for ${brand.workspaceName}'s CRM changed`, react: EmailChangedEmail({ brand, changedBy: owner.name, newEmail: next }), tags: [{ name: "type", value: "email-changed" }] });
      } catch (err) {
        console.error("[change-email] notice failed", { userId: target.id }, err);
      }
    }
    // A waiting invite moves to the new address.
    const hadInvite = dropped.some((d) => d.kind === "invite" && d.expiresAt > new Date());
    const invite = hadInvite && !target.passwordHash && !target.deactivatedAt ? await issueInvite(target.id, owner) : null;
    refresh();
    return { email: next, invite };
  });
}

/**
 * Deactivated teammates can't sign in; their history stays. Reactivating
 * restores access with their old password, or, for someone who never set one
 * (an imported teammate), sends them an invite.
 */
export async function setDeactivated(userId: string, deactivated: boolean): Promise<Result<{ invite: InviteSent | null }>> {
  return run(async () => {
    const admin = await actionAdmin();
    const db = await getDb();
    const [target] = await db.select().from(users).where(eq(users.id, uuid.parse(userId)));
    if (!target) throw new ActionError("That teammate no longer exists.");
    if (target.id === admin.id) throw new ActionError("You can't deactivate yourself.");
    if (target.role === "owner" && admin.role !== "owner") throw new ActionError("Only an owner can deactivate an owner.");
    await db
      .update(users)
      .set({ deactivatedAt: deactivated ? new Date() : null })
      .where(eq(users.id, target.id));
    if (deactivated) await revokeSessions(target.id);
    const invite = !deactivated && !target.passwordHash ? await issueInvite(target.id, admin) : null;
    refresh();
    return { invite };
  });
}

// ─── Workspace and brand kit ─────────────────────────────────────────────

export async function updateWorkspace(input: { name: string; currency: string; timezone: string }): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const data = z
      .object({
        name: z.string().trim().min(1, "Enter a name.").max(80),
        currency: z.string().regex(/^[A-Z]{3}$/, "Pick a currency."),
        timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Pick a time zone."),
      })
      .parse(input);
    const db = await getDb();
    await db
      .insert(workspace)
      .values({ id: 1, ...data })
      .onConflictDoUpdate({ target: workspace.id, set: { ...data, updatedAt: new Date() } });
    refresh();
  });
}

const brandInput = z.object({
  logoUrl: z.union([z.url().startsWith("https://", "Use an https:// image URL."), z.literal("")]).optional(),
  accentColor: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #1f2937."), z.literal("")]).optional(),
  senderName: z.string().trim().max(80).optional(),
  postalAddress: z.string().trim().max(300).optional(),
  website: z.union([z.url(), z.literal("")]).optional(),
  signature: z.string().max(1000).optional(),
});

export async function updateBrand(input: z.input<typeof brandInput>): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const data = brandInput.parse(input);
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== "" && v !== undefined));
    const db = await getDb();
    await db
      .insert(workspace)
      .values({ id: 1, brand: clean })
      .onConflictDoUpdate({ target: workspace.id, set: { brand: clean, updatedAt: new Date() } });
    refresh();
  });
}

// ─── Pipelines and stages ────────────────────────────────────────────────

/** A new pipeline for one client category, starting with that category's usual stages. */
export async function createPipeline(name: string, category: ClientCategory): Promise<Result<{ id: string }>> {
  return run(async () => {
    await actionAdmin();
    const n = z.string().trim().min(1, "Name the pipeline.").max(60).parse(name);
    const c = z.enum(clientCategories).parse(category);
    const db = await getDb();
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${pipelines.position}), -1)::int` }).from(pipelines).where(eq(pipelines.category, c));
    const [p] = await db.insert(pipelines).values({ name: n, category: c, position: max + 1 }).returning({ id: pipelines.id });
    await db.insert(stages).values(defaultStages[c].stages.map((s, i) => ({ pipelineId: p.id, name: s.name, position: i, probability: s.probability, rottingDays: s.rottingDays })));
    refresh();
    return p;
  });
}

export async function renamePipeline(pipelineId: string, name: string): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const db = await getDb();
    await db
      .update(pipelines)
      .set({ name: z.string().trim().min(1, "Name the pipeline.").max(60).parse(name) })
      .where(eq(pipelines.id, uuid.parse(pipelineId)));
    refresh();
  });
}

export async function deletePipeline(pipelineId: string): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const db = await getDb();
    const [p] = await db.select().from(pipelines).where(eq(pipelines.id, uuid.parse(pipelineId)));
    if (!p) return;
    const [{ n }] = await db.select({ n: count() }).from(clients).where(eq(clients.pipelineId, p.id));
    if (n) throw new ActionError(`This pipeline has ${n} client${n === 1 ? "" : "s"}. Move them to another pipeline first.`);
    const [{ others }] = await db.select({ others: count() }).from(pipelines).where(and(eq(pipelines.category, p.category), ne(pipelines.id, p.id)));
    if (!others) throw new ActionError(`${clientCategoryLabels[p.category].one} clients need at least one pipeline. Add another before deleting this one.`);
    await db.delete(pipelines).where(eq(pipelines.id, p.id));
    refresh();
  });
}

const stageInput = z.object({
  name: z.string().trim().min(1, "Name the stage.").max(60),
  probability: z.number().int().min(0).max(100),
  rottingDays: z.number().int().min(1).max(365).nullable(),
});

export async function saveStage(pipelineId: string, stageId: string | null, input: z.input<typeof stageInput>): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const data = stageInput.parse(input);
    const db = await getDb();
    if (stageId) await db.update(stages).set(data).where(eq(stages.id, uuid.parse(stageId)));
    else {
      const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${stages.position}), -1)::int` }).from(stages).where(eq(stages.pipelineId, uuid.parse(pipelineId)));
      await db.insert(stages).values({ ...data, pipelineId, position: max + 1 });
    }
    refresh();
  });
}

/** `(id, position)` rows for an `update … from (values …)`: each id with its place in the list. */
const positions = (ids: string[]) =>
  sql.join(
    ids.map((id, i) => sql`(${id}::uuid, ${i}::int)`),
    sql`, `,
  );

export async function reorderStages(pipelineId: string, ids: string[]): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const list = z.array(uuid).max(50).parse(ids);
    const db = await getDb();
    const pipeline = uuid.parse(pipelineId);
    // One statement for the whole order, not a round trip per stage.
    if (list.length) await db.execute(sql`update stages set position = v.position from (values ${positions(list)}) as v(id, position) where stages.id = v.id and stages.pipeline_id = ${pipeline}`);
    refresh();
  });
}

/** Deleting a stage moves its clients to another stage of the same pipeline first, so nothing is orphaned. */
export async function deleteStage(stageId: string, moveTo: string | null): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const db = await getDb();
    const [s] = await db.select().from(stages).where(eq(stages.id, uuid.parse(stageId)));
    if (!s) return;
    const others = await db.select().from(stages).where(and(eq(stages.pipelineId, s.pipelineId), ne(stages.id, s.id))).orderBy(asc(stages.position));
    if (!others.length) throw new ActionError("A pipeline needs at least one stage.");
    const [{ n }] = await db.select({ n: count() }).from(clients).where(eq(clients.stageId, s.id));
    if (n) {
      const target = others.find((o) => o.id === moveTo);
      if (!target) throw new ActionError(`Pick where this stage's ${n} client${n === 1 ? "" : "s"} should go.`);
      await db.update(clients).set({ stageId: target.id, stageChangedAt: new Date() }).where(eq(clients.stageId, s.id));
    }
    await db.delete(stages).where(eq(stages.id, s.id));
    refresh();
  });
}

// ─── Services (Stripe products) ─────────────────────────────────────────

const productInput = z.object({
  name: z.string().trim().min(1, "Name the Stripe product.").max(200, "Keep the name to 200 characters."),
  description: z.string().trim().max(2000, "Keep the description to 2,000 characters."),
});

/**
 * Says what a Stripe product delivers, by its name as Stripe has it.
 * An empty description removes it (an archived product stays archived).
 * `current` is the name it's saved under now, when that's being changed (a
 * product renamed in Stripe).
 */
export async function saveProductDescription(current: string | null, input: z.input<typeof productInput>): Promise<Result<{ name: string }>> {
  return run(async () => {
    const admin = await actionAdmin();
    const data = productInput.parse(input);
    const db = await getDb();
    const t = schema.productDescriptions;
    const key = (name: string) => sql`lower(${t.name}) = lower(${name})`;
    const renamed = current !== null && current.trim().toLowerCase() !== data.name.toLowerCase();
    let carriedArchive: Date | null = null;
    if (renamed) {
      const [taken] = await db.select({ id: t.id }).from(t).where(key(data.name));
      if (taken) throw new ActionError(`${data.name} already has a description. Edit that one instead.`);
      // Renamed: the old name's description, and whether it's archived, move to the new one.
      const [old] = await db.delete(t).where(key(current)).returning({ archivedAt: t.archivedAt });
      carriedArchive = old?.archivedAt ?? null;
    }
    const [existing] = await db.select({ archivedAt: t.archivedAt }).from(t).where(key(data.name));
    const archivedAt = existing?.archivedAt ?? carriedArchive;
    // A row with no description is only kept to say the product is archived.
    if (!data.description && !archivedAt) await db.delete(t).where(key(data.name));
    else {
      const [row] = await db.update(t).set({ name: data.name, description: data.description, archivedAt, updatedBy: admin.id, updatedAt: new Date() }).where(key(data.name)).returning({ id: t.id });
      // The unique index on lower(name) turns a race between two admins into a refusal, not a second row.
      if (!row) await db.insert(t).values({ name: data.name, description: data.description, archivedAt, updatedBy: admin.id });
    }
    refresh();
    return { name: data.name };
  });
}

const productName = z.string().trim().min(1, "Name the Stripe product.").max(200, "Keep the name to 200 characters.");

/**
 * Archives a product no client is on, or brings it back. Archived, it's no
 * longer offered: Settings → Services tucks it away and the agent is told
 * not to offer it. Nothing in Stripe changes, and the description is kept.
 */
export async function setProductArchived(name: string, archived: boolean): Promise<Result<{ name: string }>> {
  return run(async () => {
    const admin = await actionAdmin();
    const product = productName.parse(name);
    const db = await getDb();
    const t = schema.productDescriptions;
    const key = sql`lower(${t.name}) = lower(${product})`;
    if (archived) {
      const on = await clientsOnProduct(product);
      if (on) throw new ActionError(`${on.toLocaleString()} ${on === 1 ? "client is" : "clients are"} on ${product} now. Archive it once none are.`);
    }
    const archivedAt = archived ? new Date() : null;
    const [row] = await db.update(t).set({ archivedAt, updatedBy: admin.id, updatedAt: new Date() }).where(key).returning({ id: t.id, description: t.description });
    if (!row) {
      if (archived) await db.insert(t).values({ name: product, description: "", archivedAt, updatedBy: admin.id });
    } else if (!archived && !row.description.trim()) {
      // It only held that the product was archived.
      await db.delete(t).where(key);
    }
    refresh();
    return { name: product };
  });
}

// ─── Custom fields ───────────────────────────────────────────────────────

const fieldInput = z.object({
  entityType: z.enum(entityTypes),
  label: z.string().trim().min(1, "Name the field.").max(60),
  type: z.enum(customFieldTypes),
  options: z.array(z.string().trim().min(1).max(60)).max(100).default([]),
  showInTable: z.boolean().default(false),
});

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40) || "field";

export async function saveCustomField(fieldId: string | null, input: z.input<typeof fieldInput>): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const data = fieldInput.parse(input);
    if ((data.type === "select" || data.type === "multiselect") && !data.options.length) throw new ActionError("Add at least one option.");
    const options = [...new Set(data.options)];
    const db = await getDb();
    if (fieldId) {
      // The type and key never change after creation, so existing values stay valid.
      await db.update(customFields).set({ label: data.label, options, showInTable: data.showInTable }).where(eq(customFields.id, uuid.parse(fieldId)));
    } else {
      const base = slug(data.label);
      const taken = new Set((await db.select({ key: customFields.key }).from(customFields).where(eq(customFields.entityType, data.entityType))).map((r) => r.key));
      let key = base;
      for (let i = 2; taken.has(key); i++) key = `${base}_${i}`;
      const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${customFields.position}), -1)::int` }).from(customFields).where(eq(customFields.entityType, data.entityType));
      await db.insert(customFields).values({ ...data, options, key, position: max + 1 });
    }
    refresh();
  });
}

/** Archived fields disappear from forms; their values stay on records and come back if the field is restored. */
export async function archiveCustomField(fieldId: string, archived: boolean): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const db = await getDb();
    await db
      .update(customFields)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(customFields.id, uuid.parse(fieldId)));
    refresh();
  });
}

export async function reorderCustomFields(ids: string[]): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const db = await getDb();
    const list = z.array(uuid).max(200).parse(ids);
    if (list.length) await db.execute(sql`update custom_fields set position = v.position from (values ${positions(list)}) as v(id, position) where custom_fields.id = v.id`);
    refresh();
  });
}

// ─── Sample data (development only) ──────────────────────────────────────

export async function addSampleData(): Promise<Result<{ people: number }>> {
  return run(async () => {
    const admin = await actionAdmin();
    if (process.env.VERCEL) throw new ActionError("Sample data is only available in local development.");
    const db = await getDb();
    const [{ n }] = await db.select({ n: count() }).from(schema.people);
    if (n) throw new ActionError("Sample data can only be added to an empty workspace.");
    const r = await loadSampleData(admin.id);
    refresh();
    return r;
  });
}

/** The brand kit applied to a sample email, rendered exactly as it will send. */
export async function previewBrand(input: z.input<typeof brandInput>): Promise<string> {
  const user = await actionAdmin();
  const data = brandInput.safeParse(input);
  const brand = data.success ? Object.fromEntries(Object.entries(data.data).filter(([, v]) => v)) : {};
  const db = await getDb();
  const [ws] = await db.select({ name: workspace.name }).from(workspace).limit(1);
  const { render } = await import("@react-email/render");
  const { default: DirectEmail } = await import("@/emails/direct");
  const signature = (brand.signature as string | undefined)?.replace(/\{\{\s*sender_name\s*\}\}/gi, user.name).replace(/\{\{\s*sender_title\s*\}\}/gi, user.title ?? "").replace(/\n{2,}/g, "\n").trim();
  return render(
    DirectEmail({
      brand: { ...brand, workspaceName: ws?.name ?? "Your company" },
      preview: "",
      html: "<p>Hi Sam,</p><p>Thanks for your time today. I've attached the <a href=\"https://example.com\">proposal</a> we discussed.</p>",
      signature,
    }),
  );
}

// ─── Labels ──────────────────────────────────────────────────────────────

const labelInput = z.object({
  name: z.string().trim().toLowerCase().min(1, "Name the label.").max(40, "Keep the name to 40 characters."),
  description: z
    .string()
    .trim()
    .max(500, "Keep the description to 500 characters.")
    .nullable()
    .optional()
    .transform((v) => v || null),
  hidden: z.boolean().optional(),
});

/**
 * Adds a label, or changes one: its name, what it means and whether the app
 * shows it. `current` is the name it has now (null for a new one); a label
 * in use that has no definition yet gets one. Renaming changes it on every
 * record, audience and unsent campaign that uses it.
 */
export async function saveLabel(current: string | null, input: z.input<typeof labelInput>): Promise<Result<{ name: string }>> {
  return run(async () => {
    await actionAdmin();
    const data = labelInput.parse(input);
    const from = current === null ? null : z.string().trim().toLowerCase().min(1).max(40).parse(current);
    const db = await getDb();
    const { labels } = schema;
    if (data.name !== from) {
      const [taken] = await db.select({ id: labels.id }).from(labels).where(eq(labels.name, data.name));
      const inUse = from === null ? false : !!(await labelUsage())[data.name];
      if (taken || inUse) throw new ActionError(`There's already a label called ${data.name}. Pick another name, or put that label on the records instead.`);
    }
    if (from && data.name !== from) await rewriteLabel(from, data.name);
    const values = { name: data.name, description: data.description, ...(data.hidden !== undefined ? { hidden: data.hidden } : {}), updatedAt: new Date() };
    const [existing] = from ? await db.select({ id: labels.id }).from(labels).where(eq(labels.name, from)) : [];
    if (existing) await db.update(labels).set(values).where(eq(labels.id, existing.id));
    else await db.insert(labels).values(values);
    refresh();
    return { name: data.name };
  });
}

/** Shows a label in the app again, or hides it. Hidden labels stay on their records. */
export async function setLabelHidden(name: string, hidden: boolean): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const n = z.string().trim().toLowerCase().min(1).max(40).parse(name);
    const db = await getDb();
    await db
      .insert(schema.labels)
      .values({ name: n, hidden })
      .onConflictDoUpdate({ target: schema.labels.name, set: { hidden, updatedAt: new Date() } });
    refresh();
  });
}

/** Deletes a label and takes it off every record. Refused while a saved audience or an unsent campaign filters on it. Can't be undone. */
export async function deleteLabel(name: string): Promise<Result> {
  return run(async () => {
    await actionAdmin();
    const n = z.string().trim().toLowerCase().min(1).max(40).parse(name);
    const db = await getDb();
    // Taking a label out of a filter would widen who it reaches, so that's the teammate's call, made on the audience.
    const { audiences, campaigns } = await labelAudiences(n);
    const used = [...audiences.map((a) => `the audience "${a}"`), ...campaigns.map((c) => `the campaign "${c}"`)];
    if (used.length) throw new ActionError(`${n} is a filter in ${used.slice(0, 3).join(", ")}${used.length > 3 ? ` and ${used.length - 3} more` : ""}. Take it out there first, or hide the label instead.`);
    await rewriteLabel(n, null);
    await db.delete(schema.labels).where(eq(schema.labels.name, n));
    refresh();
  });
}
