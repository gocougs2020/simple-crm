"use client";

import { useRouter } from "next/navigation";
import {
  Bars3BottomLeftIcon,
  ChatBubbleLeftRightIcon,
} from "@heroicons/react/20/solid";
import { useListParams } from "@/components/table/use-params";
import { Segmented } from "@/components/ui/segmented";
import type { OpenConversation } from "@/lib/conversations/unified";
import { ConversationThread } from "./conversation-thread";

export type RecordView = "activity" | "conversation";

/** A record's two ways of reading its history: the activity timeline (the default), or just the conversation. Kept in the URL. */
export function RecordViewSwitch({ view }: { view: RecordView }) {
  const { set } = useListParams();
  return (
    <div className="self-start">
      <Segmented
        value={view}
        onChange={(v) => set({ view: v === "activity" ? null : v })}
        options={[
          {
            value: "activity",
            label: "Activity",
            icon: <Bars3BottomLeftIcon className="size-3.5" aria-hidden />,
          },
          {
            value: "conversation",
            label: "Conversation",
            icon: <ChatBubbleLeftRightIcon className="size-3.5" aria-hidden />,
          },
        ]}
      />
    </div>
  );
}

/** The conversation inside a record page: a box of its own that scrolls, with the composer at its foot. */
export function RecordConversation({
  conversation,
}: {
  conversation: OpenConversation;
}) {
  const router = useRouter();
  return (
    <section
      aria-label="Conversation"
      className="flex h-[min(46rem,calc(100dvh-7rem))] min-h-[28rem] flex-col overflow-hidden rounded-xl border border-line bg-surface"
    >
      <ConversationThread
        conversation={conversation}
        embedded
        onClose={() => router.refresh()}
      />
    </section>
  );
}
