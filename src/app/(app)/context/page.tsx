import type { Metadata } from "next";
import { Suspense } from "react";
import { ContextView } from "@/components/context/context-view";
import { PageSkeleton } from "@/components/ui/skeleton";
import { contextEntryKinds, type ContextEntryKind } from "@/lib/constants";
import { requireUser } from "@/lib/auth";
import { listEntries, listTopics } from "@/lib/context/service";

export const metadata: Metadata = { title: "Context" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const PAGE = 50;

export default function ContextPage({ searchParams }: PageProps<"/context">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Context searchParams={searchParams} />
    </Suspense>
  );
}

/** `?topic=` is a topic's id or "all"; `kind` and `q` filter the feed; `n` is how many entries are showing (Load more). */
async function Context({ searchParams }: Pick<PageProps<"/context">, "searchParams">) {
  const sp = await searchParams;
  // Its own sign-in check: the layout renders alongside the page, not before it.
  await requireUser();
  const topics = await listTopics();
  const wanted = one(sp.topic);
  const topic = wanted === "all" ? "all" : (topics.find((t) => t.id === wanted)?.id ?? topics[0]?.id ?? "all");
  const kind = contextEntryKinds.find((k) => k === one(sp.kind)) as ContextEntryKind | undefined;
  const q = one(sp.q)?.slice(0, 200) ?? "";
  const n = Math.min(500, Math.max(PAGE, Number(one(sp.n)) || PAGE));
  const entries = await listEntries({ topicId: topic === "all" ? undefined : topic, kind, q: q || undefined, limit: n + 1 });
  return <ContextView key={topic} topics={topics} topic={topic} kind={kind ?? null} q={q} entries={entries.slice(0, n)} more={entries.length > n} shown={n} />;
}
