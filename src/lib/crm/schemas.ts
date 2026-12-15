import { z } from "zod";
import { agentDraftKinds, activityTypes, clientCategories, clientHealths, entityTypes } from "@/lib/constants";
import { productFamilies } from "@/lib/product-rules";

/** Files sent through the REST API or MCP: the file itself, before base64 (which adds a third). */
export const MAX_API_FILE_MB = 3;

/**
 * Validation for record changes, shared by the server actions, the REST API
 * and MCP. Pure (no server imports): the API docs and the MCP tool list are
 * generated from these schemas, so descriptions here are what developers and
 * agents read.
 */

export const id = z.uuid();
export const optionalId = z.uuid().nullable().optional();
export const name = (label: string, max = 120) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .max(max);
export const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v || null);
export const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .nullable()
  .optional()
  .transform((v) => v || null)
  .refine((v) => !v || z.email().safeParse(v).success, "Enter a valid email address.");
export const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
  .nullable()
  .optional()
  .transform((v) => v || null);
export const tagList = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(30);
const customValues = z.record(z.string(), z.unknown()).describe("Custom field values keyed by field key (see GET /custom-fields). Unknown keys are ignored; values are checked against each field's type.");

// ─── People ──────────────────────────────────────────────────────────────

export const personInput = z.object({
  firstName: name("a first name", 80).describe("Required when creating."),
  lastName: optionalText(80),
  email: optionalEmail.describe("Unique among people who aren't archived."),
  phone: optionalText(40),
  otherEmails: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .max(200)
        .refine((v) => z.email().safeParse(v).success, "Enter valid email addresses, separated by commas."),
    )
    .max(20)
    .optional()
    .describe("More addresses for the same person, besides email. Replaces the whole list."),
  otherPhones: z.array(z.string().trim().min(1).max(40)).max(20).optional().describe("More numbers for the same person, besides phone. Replaces the whole list."),
  title: optionalText(120).describe("Job title."),
  organizationId: optionalId.describe("The organization they work at."),
  ownerId: optionalId.describe("The teammate who owns the relationship. Defaults to whoever creates it; null for none."),
  tags: tagList.optional().describe("Their labels (lowercase). Replaces the whole list. They also carry their organization's labels, which aren't in this list. GET /labels says what each label means."),
  marketingOptIn: z.boolean().optional().describe("Whether campaigns may go to them. One-off emails always send."),
  decisionMaker: z.boolean().optional().describe("Star them at their organization as someone who makes or signs off on the decision."),
  textConsent: z.boolean().optional().describe("Whether they agreed to receive marketing texts (text campaigns). Setting it records when; one-to-one texts don't need it."),
  custom: customValues.optional(),
});

// ─── Organizations ───────────────────────────────────────────────────────

export const orgInput = z.object({
  name: name("a name").describe("Required when creating."),
  domain: optionalText(200)
    .transform((v) => (v ? v.replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase() : null))
    .describe("Website, without https://. Used to match inbox mail to the organization."),
  phone: optionalText(40),
  address: optionalText(300),
  industry: optionalText(80),
  isParent: z
    .boolean()
    .optional()
    .describe("Mark it as a parent organization: one that others can be part of (a franchisor and its franchises, a group and its offices). Only parent organizations can be another's parentId."),
  tags: tagList.optional().describe("Its labels (lowercase). Replaces the whole list. Everyone at the organization carries them too. GET /labels says what each label means."),
  parentId: optionalId.describe("The parent organization this one is part of. Must be an organization with isParent true; a parent organization can't have a parent itself. null for none."),
  ownerId: optionalId.describe("The teammate who owns the relationship. Defaults to whoever creates it; null for none."),
  custom: customValues.optional(),
});

// ─── Clients ─────────────────────────────────────────────────────────────

export const clientInput = z.object({
  name: name("a name", 160).describe("Required when creating."),
  value: z.number().int().min(0).max(1e15).optional().describe("Prospects: what they'd be worth, in cents (12500 is 125.00)."),
  personId: optionalId.describe("The main contact."),
  organizationId: optionalId.describe("Filled in from the contact's organization when left out."),
  ownerId: optionalId.describe("The teammate who owns the account. Defaults to whoever creates it; null for none."),
  expectedCloseDate: optionalDate.describe("Prospects: when we expect them to sign (YYYY-MM-DD)."),
  startedOn: optionalDate.describe("Client since (YYYY-MM-DD)."),
  endedOn: optionalDate.describe("Past clients: when they left (YYYY-MM-DD)."),
  churnReason: optionalText(300).describe("Past clients: why they left."),
  openToReturn: z.boolean().optional().describe("Past clients: whether they'd consider coming back."),
  health: z.enum(clientHealths).nullable().optional().describe("Current clients: how the account is doing."),
  tags: tagList.optional().describe("Its labels (lowercase). Replaces the whole list. GET /labels says what each label means."),
  productLines: z
    .array(z.enum(productFamilies))
    .max(productFamilies.length)
    // Each once, in the usual order, however they were sent.
    .overwrite((v) => productFamilies.filter((f) => v.includes(f)))
    .optional()
    .describe(
      "The product lines they're on: TalentScout, CoRecruit, ThirdPool, HiringCenter, VRA. Replaces the whole list. The daily Stripe sync replaces it again whenever their running subscriptions belong to a line, so set it for prospects, past clients and clients Stripe doesn't cover.",
    ),
  custom: customValues.optional(),
});

export const clientCreateInput = clientInput.extend({
  category: z.enum(clientCategories).describe("prospective, current or past. Decides which pipelines it can move through."),
  stageId: optionalId.describe("A stage in one of the category's pipelines. Defaults to the first stage of the first pipeline."),
});

export const moveInput = z.object({
  stageId: id.describe("A stage in a pipeline of the client's own category. To change category, use the category endpoint."),
});

export const categoryInput = z.object({
  category: z.enum(clientCategories),
  stageId: z.uuid().nullable().optional().describe("Where it lands. Defaults to the first stage of the category's first pipeline."),
  /** Becoming current: client since. Becoming past: left on. Defaults to today. */
  on: optionalDate.describe("Becoming current: client since. Becoming past: left on. Defaults to today in the workspace's time zone."),
  churnReason: optionalText(300).describe("Becoming past: why they left."),
  openToReturn: z.boolean().optional().describe("Becoming past: whether they'd consider coming back."),
});

export const metricInput = z.object({
  label: z.string().trim().min(1, "Name what you're measuring.").max(60).describe('What is measured, like "Leads". The same label (any capitalization) is one series.'),
  value: z.number({ error: "Enter the number." }).finite().min(-1e12).max(1e12),
  period: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date this number is for.")
    .describe("The day or month the number is for (YYYY-MM-DD)."),
  note: optionalText(300),
});

// ─── Activities ──────────────────────────────────────────────────────────

/** A moment in time. The offset matters: it's what makes "3pm" mean the right 3pm. */
export const datetime = z.iso.datetime({ offset: true, error: "Use an ISO 8601 time with an offset, like 2026-05-01T15:00:00-06:00." });

/** How many people one activity can name (meeting attendees). */
export const MAX_ACTIVITY_PEOPLE = 20;
/** How many addresses one email from a record can go to, To and Cc together. Lives in constants.ts so the composer can read it without zod. */
export { MAX_EMAIL_RECIPIENTS } from "@/lib/constants";

export const activityInput = z.object({
  type: z.enum(activityTypes).describe("note, call, email, text, meeting or task."),
  subject: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => v || null)
    .describe("A short title. Tasks need a subject or a body."),
  body: z.string().max(100_000).nullable().optional().describe("Rich text as HTML (p, strong, em, a, ul, ol, li, blockquote, code). Anything else is stripped. Plain text is fine."),
  direction: z.enum(["outbound", "inbound"]).nullable().optional().describe("Calls, emails and texts: did we reach out, or did they?"),
  outcome: z.string().trim().max(80).nullable().optional().describe('Calls and meetings, like "Connected" or "Left voicemail".'),
  durationMinutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
  occurredAt: datetime.nullable().optional().describe("When it happened (ISO 8601 with offset). Defaults to now for things logged as done."),
  dueAt: datetime.nullable().optional().describe("Tasks and planned calls or meetings: when it's due (ISO 8601 with offset)."),
  dueHasTime: z.boolean().optional().describe("Whether dueAt carries a time of day, or only the date matters."),
  assigneeId: z.uuid().nullable().optional().describe("Who it's assigned to. Defaults to whoever creates it."),
  personId: z.uuid().nullable().optional(),
  personIds: z
    .array(z.uuid())
    .max(MAX_ACTIVITY_PEOPLE)
    .optional()
    .describe("Everyone on it, for a meeting with several attendees. It shows on each person's timeline. Replaces the whole list. Without personId, the first one becomes it."),
  organizationId: z.uuid().nullable().optional(),
  clientId: z.uuid().nullable().optional().describe("Linking a client also links its contact and organization; linking a person also links their organization."),
  agent: z
    .boolean()
    .optional()
    .describe("Tasks: true hands the task to the CRM's agent, which does the work in the background as you, adds its answer to the task and marks it done. Needs background work set up on the deployment."),
  /** Logging something that already happened (a call you just made) vs planning it. */
  done: z.boolean().optional().describe("true logs something that already happened; false plans it. Defaults to false for tasks and anything with a dueAt, true otherwise."),
});

export type ActivityInput = z.input<typeof activityInput>;

/** A reply under a note (src/lib/crm/service/activities.ts). */
export const replyInput = z.object({
  body: z.string().max(100_000).describe("The reply. Rich text as HTML (p, strong, em, a, ul, ol, li, blockquote, code), or plain text. Mention a teammate with @ and their name to notify them."),
});

// ─── Drafts ──────────────────────────────────────────────────────────────

/** An email or text written for a teammate to review and send (src/lib/crm/service/drafts.ts). */
export const draftInput = z.object({
  kind: z.enum(agentDraftKinds).describe("email or text."),
  personId: z.uuid().describe("Who it's to. They need an email address (for an email) or a phone number (for a text) on their record."),
  clientId: z.uuid().nullable().optional().describe("The client it's about, if one, so the sent message lands on its timeline too."),
  subject: z.string().trim().max(200).nullable().optional().describe("Emails: the subject line."),
  body: z.string().trim().min(1, "Write the message first.").max(50_000).describe("The message. Emails: plain text or simple HTML (p, strong, em, a, ul, ol, li). Texts: plain text, up to 1,600 characters. Merge tags like {{first_name}} work in emails."),
  attachmentFileIds: z
    .array(z.uuid())
    .max(10)
    .optional()
    .describe("Emails only: ids of CRM files to attach (a brochure, a price sheet). Find them with search_files. Up to 10 files and 20 MB in all; the teammate can remove any before sending."),
});
export type DraftInput = z.input<typeof draftInput>;

// ─── Files ───────────────────────────────────────────────────────────────

/** A record a file is on. */
export const fileRecordInput = z.object({ entity: z.enum(entityTypes), id: z.uuid() });
export type FileRecordInput = z.infer<typeof fileRecordInput>;

export const bytesUploadInput = z.object({
  name: z.string().trim().min(1, "Give the file a name, with its extension (price-sheet.pdf).").max(180).describe("The file's name, with its extension: price-sheet.pdf."),
  contentBase64: z.string().min(1).describe(`The file's bytes, base64-encoded. Up to ${MAX_API_FILE_MB} MB before encoding; upload bigger files on the Files page.`),
  contentType: z.string().max(200).optional().describe("Its media type (application/pdf). Worked out from the name when left out."),
  personId: z.uuid().nullable().optional().describe("Add it to this person. Give at most one of personId, organizationId and clientId; with none it's a general file."),
  organizationId: z.uuid().nullable().optional().describe("Add it to this organization."),
  clientId: z.uuid().nullable().optional().describe("Add it to this client."),
  folderId: z.uuid().nullable().optional().describe("Put it in this folder on the Files page."),
  description: z.string().trim().max(300).optional().describe("What's in it. Left out, one is written from the file a moment after it's uploaded."),
});

// ─── Contracts ───────────────────────────────────────────────────────────

const contractDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")
  .nullable()
  .optional()
  .transform((v) => v || null);

/** Links open in the browser, so only web addresses are kept. */
const contractLink = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional()
  .transform((v) => v || null)
  .refine((v) => v === null || /^https?:\/\/[^\s.]\S*\.\S+$/i.test(v), "Enter the full link, starting with https://.");

export const contractInput = z.object({
  productLine: z.enum(productFamilies),
  name: name("a name for the contract", 160),
  url: contractLink.describe("A link to the contract, like a Dropbox share link. Not together with fileId."),
  fileId: optionalId.describe("An uploaded file that is on this client. Not together with url."),
  active: z.boolean().default(true).describe("Whether the contract is in force."),
  signedOn: contractDay.describe("When it was signed (the last signature on it), YYYY-MM-DD."),
  startsOn: contractDay.describe("YYYY-MM-DD."),
  endsOn: contractDay,
  notes: optionalText(2000),
});
export type ContractInput = z.input<typeof contractInput>;

/** For edits. `active` has no default here: a change that doesn't mention it leaves the contract active or inactive as it was. */
export const contractPatch = contractInput
  .omit({ productLine: true, active: true })
  .partial()
  .extend({ active: z.boolean().optional().describe("Whether the contract is in force.") });
export type ContractPatch = z.input<typeof contractPatch>;

/** A suggestion from a contract import, as a teammate corrects it before adding it. Only what's sent changes. */
export const contractImportPatch = z
  .object({
    clientId: z.uuid().nullable(),
    productLine: z.enum(productFamilies).nullable(),
    name: z.string().trim().max(160).nullable().transform((v) => v || null),
    active: z.boolean(),
    signedOn: contractDay,
    startsOn: contractDay,
    endsOn: contractDay,
    notes: optionalText(2000),
  })
  .partial();
export type ContractImportPatch = z.input<typeof contractImportPatch>;
