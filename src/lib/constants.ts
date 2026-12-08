/** Shared by the database schema and client components (keeps drizzle out of client bundles). */

export const userRoles = ["owner", "admin", "member", "viewer"] as const;
export type UserRole = (typeof userRoles)[number];

export const roleLabels: Record<UserRole, string> = { owner: "Owner", admin: "Admin", member: "Member", viewer: "Viewer" };
export const roleHints: Record<UserRole, string> = {
  owner: "Everything admins can do, plus deciding who owns the workspace.",
  admin: "Works every record and manages settings, pipelines, fields, the team and workspace API keys.",
  member: "Works every record: creates, edits and archives them, and logs activity. Can't change settings.",
  viewer: "Sees every record but can't change anything. Their MCP access is read-only too.",
};

/**
 * API keys: a workspace key acts with full access for integrations; a
 * personal key acts as one teammate, with their role. An "oauth" key is a
 * connected app (Claude, ChatGPT…) a teammate approved through OAuth: it also
 * acts as them, and its access tokens come and go while the grant stays.
 * Personal keys and connected apps work with MCP; workspace keys don't.
 * An "assistant" row stands for a teammate's in-app agent: it holds no
 * usable token (the agent runs on their signed-in session) and exists so
 * history can say "Sam via Agent".
 */
export const apiKeyKinds = ["workspace", "personal", "oauth", "assistant"] as const;
export type ApiKeyKind = (typeof apiKeyKinds)[number];
/** The kinds people create by hand in Settings. */
export const manualKeyKinds = ["workspace", "personal"] as const;
export type ManualKeyKind = (typeof manualKeyKinds)[number];

export const entityTypes = ["person", "organization", "client"] as const;
export type EntityType = (typeof entityTypes)[number];

/** The Clients tab last opened in this browser session (src/components/clients/clients-view.tsx). */
export const CLIENTS_TAB_COOKIE = "clients-tab";

/**
 * Every client sits in one of three buckets. The bucket decides which stages
 * they move through and what their record shows: prospects get pipeline
 * value, current clients get account management, past clients get what they
 * had and why they left.
 */
export const clientCategories = ["prospective", "current", "past"] as const;
export type ClientCategory = (typeof clientCategories)[number];

export const clientCategoryLabels: Record<ClientCategory, { one: string; many: string; hint: string }> = {
  prospective: { one: "Prospective", many: "Prospective", hint: "Anyone we've talked to who might become a client." },
  current: { one: "Current", many: "Current", hint: "Paying clients we manage today." },
  past: { one: "Past", many: "Past", hint: "Former clients: what they had, why they left, and whether to win them back." },
};

/** How a current client is doing, set by their account manager. */
export const clientHealths = ["good", "watch", "at_risk"] as const;
export type ClientHealth = (typeof clientHealths)[number];
export const clientHealthLabels: Record<ClientHealth, string> = { good: "Healthy", watch: "Watch", at_risk: "At risk" };

/** Billing periods of the retired hand-tracked services: still how their old history entries read. */
export const billingIntervals = ["month", "four_weeks", "quarter", "year", "once"] as const;
export type BillingInterval = (typeof billingIntervals)[number];
export const billingIntervalLabels: Record<BillingInterval, { label: string; per: string }> = {
  month: { label: "Monthly", per: "/mo" },
  four_weeks: { label: "Every 4 weeks", per: "/4 wks" },
  quarter: { label: "Quarterly", per: "/qtr" },
  year: { label: "Yearly", per: "/yr" },
  once: { label: "One time", per: "" },
};

/** Why a client left. The list is a starting point; anything can be typed instead. */
export const churnReasons = ["Price", "Switched to a competitor", "Budget cut", "Didn't see results", "Service issues", "No longer needed", "Business closed", "Contract ended"] as const;

/**
 * Interactions people log by hand, plus tasks. Order is the order of the
 * composer tabs. `email` covers both emails sent from the CRM and ones logged
 * by hand (sent from Gmail, say).
 */
export const activityTypes = ["note", "call", "email", "text", "meeting", "task"] as const;
export type ActivityType = (typeof activityTypes)[number];

export const activityLabels: Record<ActivityType, string> = {
  note: "Note",
  call: "Call",
  email: "Email",
  text: "Text",
  meeting: "Meeting",
  task: "Task",
};

/** Interactions with the other side. Notes and tasks are internal. */
export const interactionTypes: ActivityType[] = ["call", "email", "text", "meeting"];

export const callOutcomes = ["Connected", "Left voicemail", "No answer", "Wrong number", "Busy"] as const;
export const meetingOutcomes = ["Held", "No-show", "Rescheduled"] as const;

export const customFieldTypes = ["text", "longtext", "number", "currency", "date", "select", "multiselect", "checkbox", "url", "email", "phone"] as const;
export type CustomFieldType = (typeof customFieldTypes)[number];

export const customFieldTypeLabels: Record<CustomFieldType, string> = {
  text: "Text",
  longtext: "Long text",
  number: "Number",
  currency: "Money",
  date: "Date",
  select: "Single option",
  multiselect: "Multiple options",
  checkbox: "Checkbox",
  url: "Link",
  email: "Email",
  phone: "Phone",
};

export const entityLabels: Record<EntityType, { one: string; many: string; path: string }> = {
  person: { one: "Person", many: "People", path: "/people" },
  organization: { one: "Organization", many: "Organizations", path: "/organizations" },
  client: { one: "Client", many: "Clients", path: "/clients" },
};

/** Files people can attach to records. Executables and HTML are refused because they can carry script. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Attachments on one email, together. Resend accepts 40 MB once encoded and an
 * inbox draft 25 MB, so 20 MB of files leaves room for the message itself.
 */
export const MAX_EMAIL_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_EMAIL_ATTACHMENTS = 10;

/**
 * Push notifications a teammate can turn on per device (Settings →
 * Notifications). Each one is about the teammate's own work, so nobody is
 * notified about something they did themselves.
 */
export const notificationKinds = [
  "task_assigned",
  "task_due",
  "task_digest",
  "meeting_soon",
  "note_mention",
  "note_reply",
  "chat_mention",
  "chat_message",
  "record_assigned",
  "owned_activity",
  "client_stage",
  "inbound_email",
  "inbound_text",
  "agent_done",
] as const;
export type NotificationKind = (typeof notificationKinds)[number];
export const notificationLabels: Record<NotificationKind, { label: string; hint: string }> = {
  task_assigned: { label: "Tasks assigned to me", hint: "When a teammate (or their agent) gives you a task, call or meeting." },
  task_due: { label: "Tasks with a time", hint: "On the day, 15 minutes before a task or planned call with a time is due." },
  task_digest: { label: "Today's tasks, in the morning", hint: "One notification each morning for your tasks due today that have no time." },
  meeting_soon: { label: "Meetings", hint: "15 minutes before each of your meetings starts." },
  note_mention: { label: "Mentioned in a note", hint: "When a teammate writes @ and your name in a note or a reply to one." },
  note_reply: { label: "Replies to my notes", hint: "When someone replies to a note you wrote or already replied to." },
  chat_mention: { label: "Mentioned in team chat", hint: "When a teammate writes @ and your name in the team chat." },
  chat_message: { label: "Every team chat message", hint: "Each new message anyone posts in the team chat. Mentions still say so." },
  record_assigned: { label: "Records assigned to me", hint: "When a teammate makes you the owner of a client, person or organization." },
  owned_activity: { label: "Notes and activity on my records", hint: "When a teammate adds a note, reply, call, meeting or task on a client, person or organization you own." },
  client_stage: { label: "Stage changes on my clients", hint: "When a teammate moves a client you own to another stage, or signs, loses or wins it back." },
  inbound_email: { label: "Replies from my contacts", hint: "When email arrives in a connected inbox from a client, person or organization you own." },
  inbound_text: { label: "Texts from my contacts", hint: "When someone you own texts one of the team's phone numbers, or texts a number you look after." },
  agent_done: { label: "The agent finished", hint: "When background work you gave the agent is done, has a draft for you to approve, or couldn't finish." },
};
/** How Settings → Notifications groups the alerts. Every kind is in exactly one group. */
export const notificationGroups: { title: string; kinds: NotificationKind[] }[] = [
  { title: "Tasks and meetings", kinds: ["task_assigned", "task_due", "task_digest", "meeting_soon"] },
  { title: "Mentions and team chat", kinds: ["note_mention", "note_reply", "chat_mention", "chat_message"] },
  { title: "Records I own", kinds: ["record_assigned", "owned_activity", "client_stage"] },
  { title: "Messages and the agent", kinds: ["inbound_email", "inbound_text", "agent_done"] },
];
/** What a newly added device gets. Every team chat message is opt-in: on a busy team it's a lot. */
export const defaultNotificationKinds: NotificationKind[] = notificationKinds.filter((k) => k !== "chat_message");

/** Where a background run of the agent came from (docs/AGENT.md). */
export const agentRunSources = ["chat", "mention", "task", "bulk", "api", "schedule", "email", "enrich", "team_chat"] as const;
export type AgentRunSource = (typeof agentRunSources)[number];
/** queued: accepted, not started. running: the agent is working. The rest are final. */
export const agentRunStatuses = ["queued", "running", "done", "failed", "cancelled"] as const;
export type AgentRunStatus = (typeof agentRunStatuses)[number];
/** Email at a teammate's forwarding address: received, then working (a run started), then answered (the reply went out); or refused, or failed. */
export const emailForwardStatuses = ["received", "refused", "working", "answered", "failed"] as const;
export type EmailForwardStatus = (typeof emailForwardStatuses)[number];
export const emailForwardStatusLabels: Record<EmailForwardStatus, string> = { received: "Checking", refused: "Refused", working: "Working", answered: "Answered", failed: "Couldn't finish" };
export const agentRunStatusLabels: Record<AgentRunStatus, string> = { queued: "Starting", running: "Working", done: "Done", failed: "Couldn't finish", cancelled: "Cancelled" };
/** Messages the agent writes for a teammate to review and send. */
export const agentDraftKinds = ["email", "text"] as const;
export type AgentDraftKind = (typeof agentDraftKinds)[number];
export const agentDraftStatuses = ["pending", "sent", "discarded"] as const;
export type AgentDraftStatus = (typeof agentDraftStatuses)[number];
/**
 * Who a skill or scheduled job is for (docs/AGENT.md). personal: one teammate's own.
 * workspace: shared by an admin with everyone. A shared skill is used by every
 * teammate's agent; a shared job is offered, and runs for whoever adds it.
 */
export const agentScopes = ["personal", "workspace"] as const;
export type AgentScope = (typeof agentScopes)[number];
/** always: in the agent's instructions on every conversation. on_demand: listed, and read when the work calls for it. */
export const agentSkillModes = ["on_demand", "always"] as const;
export type AgentSkillMode = (typeof agentSkillModes)[number];
export const agentSkillModeLabels: Record<AgentSkillMode, { label: string; hint: string }> = {
  on_demand: { label: "When it's relevant", hint: "The agent reads it when a request matches the description." },
  always: { label: "Always", hint: "Part of the agent's instructions in every conversation. Keep it short." },
};
/** How often a scheduled job runs. once: on one date. */
export const scheduleEvery = ["day", "weekday", "week", "month", "once"] as const;
export type ScheduleEvery = (typeof scheduleEvery)[number];
export const agentRunActive = (status: AgentRunStatus) => status === "queued" || status === "running";

/** Agenda emails a teammate can get (Settings → Notifications), sent in the morning in the workspace's time zone. */
export const emailDigestKinds = ["daily", "weekly"] as const;
export type EmailDigestKind = (typeof emailDigestKinds)[number];
export const emailDigestLabels: Record<EmailDigestKind, { label: string; hint: string }> = {
  daily: { label: "Daily agenda, every weekday morning", hint: "Today's meetings, plus tasks due today and anything overdue. On Mondays the weekly agenda takes its place if it's on." },
  weekly: { label: "Weekly agenda, every Monday morning", hint: "This week's meetings, tasks due today or overdue, and tasks coming up later in the week." },
};

/**
 * Emails a teammate gets when someone mentions them (Settings → Notifications). On unless they turn
 * them off: a mention is someone asking for them by name. Push alerts for the same mentions are chosen per device.
 */
export const mentionEmailKinds = ["note", "chat"] as const;
export type MentionEmailKind = (typeof mentionEmailKinds)[number];
export const mentionEmailLabels: Record<MentionEmailKind, { label: string; hint: string }> = {
  note: { label: "Mentioned in a note", hint: "When a teammate writes @ and your name in a note or a reply on a client, person or organization. The email links to the note." },
  chat: { label: "Mentioned in team chat", hint: "When a teammate writes @ and your name in the team chat. The email links to the message." },
};
/** Whether a teammate wants this mention email: on unless they turned it off. */
export const wantsMentionEmail = (prefs: { emailMentions?: Partial<Record<MentionEmailKind, boolean>> } | null | undefined, kind: MentionEmailKind) => prefs?.emailMentions?.[kind] !== false;

/** Campaigns go out as email (Resend) or as texts (Twilio). */
export const campaignChannels = ["email", "text"] as const;
export type CampaignChannel = (typeof campaignChannels)[number];

/**
 * What teammates see of someone's connected calendar in Calendar: nothing,
 * when they're busy, or the events themselves. CRM meetings and planned calls
 * are records, so everyone sees those either way.
 */
export const calendarSharings = ["none", "busy", "details"] as const;
export type CalendarSharing = (typeof calendarSharings)[number];
export const calendarSharingLabels: Record<CalendarSharing, { label: string; hint: string }> = {
  none: { label: "Only me", hint: "Teammates see the CRM meetings and calls you have, not the rest of your calendar." },
  busy: { label: "Free and busy", hint: "Teammates see when you're busy, without titles or details." },
  details: { label: "Full details", hint: "Teammates see your events' titles, times and places." },
};

/** How many addresses one email from a record can go to, To and Cc together (checked in the composer and on the server). */
export const MAX_EMAIL_RECIPIENTS = 10;

// ─── Projects ──────────────────────────────────────────────────────────────

/** What a project item is. A label, not a workflow: every kind moves through the same stages. */
export const projectItemKinds = ["task", "feature", "bug", "report"] as const;
export type ProjectItemKind = (typeof projectItemKinds)[number];
export const projectItemKindLabels: Record<ProjectItemKind, string> = { task: "Task", feature: "Feature", bug: "Bug", report: "Report" };

/** The stages every item moves through, in order. Done is the last; checking an item off moves it there. */
export const projectItemStatuses = ["todo", "in_progress", "review", "done"] as const;
export type ProjectItemStatus = (typeof projectItemStatuses)[number];
export const projectItemStatusLabels: Record<ProjectItemStatus, string> = { todo: "To do", in_progress: "In progress", review: "In review", done: "Done" };

export const projectItemPriorities = ["none", "low", "medium", "high", "urgent"] as const;
export type ProjectItemPriority = (typeof projectItemPriorities)[number];
export const projectItemPriorityLabels: Record<ProjectItemPriority, string> = { none: "No priority", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

// ─── Context ───────────────────────────────────────────────────────────────

/**
 * What a context entry holds. Notes and updates are rich text; a link or a
 * video is a web address with a note about it; a transcript is pasted text
 * (a Granola or Zoom transcript); a file entry is mostly its attachments.
 */
export const contextEntryKinds = ["update", "note", "link", "video", "transcript", "file"] as const;
export type ContextEntryKind = (typeof contextEntryKinds)[number];
export const contextEntryKindLabels: Record<ContextEntryKind, string> = { update: "Update", note: "Note", link: "Link", video: "Video", transcript: "Transcript", file: "File" };

/** History entries are kept for records and for these too, so the same live updates and audit trail cover them. */
export const historyEntityTypes = ["person", "organization", "client", "project", "project_item", "context_topic", "context_entry"] as const;
export type HistoryEntityType = (typeof historyEntityTypes)[number];
