import type { Metadata } from "next";
import { Suspense } from "react";
import { ConversationsView } from "@/components/conversations/conversations-view";
import { PageSkeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { recordContext } from "@/lib/conversations/record-context";
import { getConversation, listConversations, parseKey, type Channel, type ConversationFilter } from "@/lib/conversations/unified";

export const metadata: Metadata = { title: "Conversations" };

const filters = ["all", "unread", "mine", "unknown", "archive", "spam", "trash", "sent"] as const satisfies readonly ConversationFilter[];
const channels = ["text", "email", "call"] as const satisfies readonly Channel[];

export default function ConversationsPage({ searchParams }: PageProps<"/conversations">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Conversations searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/**
 * Every text, email and call with each person as one conversation. `c` is the
 * open conversation, `via` the channel its composer starts on (set by New
 * conversation and by links from a record).
 */
async function Conversations({ searchParams }: Pick<PageProps<"/conversations">, "searchParams">) {
  const sp = await searchParams;
  const user = await requireUser();
  const filter = filters.find((f) => f === one(sp.filter)) ?? "all";
  const via = channels.find((c) => c === one(sp.via)) ?? null;
  const q = one(sp.q);
  const key = parseKey(one(sp.c));
  const [rows, open] = await Promise.all([listConversations(user.id, { q, filter }), key ? getConversation(key, user.id) : null]);
  const context = open ? await recordContext({ personId: open.personId, organizationId: open.organizationId }) : null;
  return <ConversationsView rows={rows} open={open} context={context} filters={{ filter, q }} via={via} />;
}
