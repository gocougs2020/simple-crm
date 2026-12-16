"use client";

import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { SparklesIcon } from "@heroicons/react/20/solid";
import { appConfig } from "@/app.config";
import { useApp } from "@/components/app-context";
import { Avatar } from "@/components/ui/avatar";
import { AGENT_MENTION_ID, agentMentionNames, EVERYONE_MENTION, EVERYONE_MENTION_ID, highlightMentionsHtml, mentionAliases, mentionOptions } from "@/lib/crm/mentions";
import type { TeamMember } from "@/lib/crm/context";

/** Someone "@" can offer: what picking them puts in, and the names that mention them. `agent` marks the agent itself, `everyone` the whole team. */
export type MentionOption = TeamMember & { insert: string; aliases: string[]; agent?: boolean; everyone?: boolean };

/** The agent, as the @ list offers it: its handle ("Agent"), with its full name beside it when that's different. */
function agentOption(): MentionOption {
  const names = agentMentionNames();
  const full = appConfig.agent.name.trim();
  return {
    id: AGENT_MENTION_ID,
    name: names[0],
    email: "",
    role: "agent",
    title: full && full.toLowerCase() !== names[0].toLowerCase() ? full : "Hand it something to do",
    active: true,
    insert: `@${names[0]}`,
    aliases: names,
    agent: true,
  };
}

/** "@Everyone", as the @ list offers it: the whole team, shown with the workspace's initials. */
function everyoneOption(workspace: string): MentionOption {
  return { id: EVERYONE_MENTION_ID, name: EVERYONE_MENTION, email: "", role: "everyone", title: workspace, active: true, insert: `@${EVERYONE_MENTION}`, aliases: [EVERYONE_MENTION], everyone: true };
}

/**
 * Who an "@" can mention: the agent first, where it can take work from this teammate (background work is
 * on and they can edit), then "@Everyone" when there's anyone else to tell, then the active teammates
 * other than the viewer, alphabetically.
 */
export function useMentionOptions(): MentionOption[] {
  const { team, viewer, services, canEdit, workspace } = useApp();
  const withAgent = services.ai.background && canEdit;
  return useMemo(() => {
    const teammates = mentionOptions(team, viewer.id);
    return [...(withAgent ? [agentOption()] : []), ...(teammates.length ? [everyoneOption(workspace.name)] : []), ...teammates];
  }, [team, viewer.id, withAgent, workspace.name]);
}

/**
 * Shades the "@" mentions in a saved note or reply, as the team chat does:
 * teammates and the agent in light blue, the viewer (and "@Everyone" in
 * something someone else wrote) in yellow. Takes the note's sanitized HTML
 * and who wrote it.
 */
export function useMentionHighlight(): (html: string, authorId?: string | null) => string {
  const { team, viewer } = useApp();
  const people = useMemo(
    () => [...[...mentionAliases(team)].map(([id, aliases]) => ({ id, aliases })), { id: AGENT_MENTION_ID, aliases: agentMentionNames() }, { id: EVERYONE_MENTION_ID, aliases: [EVERYONE_MENTION] }],
    [team],
  );
  return useCallback((html: string, authorId?: string | null) => highlightMentionsHtml(html, people, viewer.id, authorId), [people, viewer.id]);
}

/**
 * The list an "@" opens: teammates by name, the highlighted one kept in view
 * as the arrow keys move through it. Clicking picks without taking focus
 * from the text.
 */
export function MentionMenu({
  people,
  active,
  onPick,
  onHover,
  className,
  style,
}: {
  people: MentionOption[];
  active: number;
  onPick: (m: MentionOption) => void;
  onHover: (i: number) => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <ul ref={list} role="listbox" aria-label="Mention a teammate or the agent" style={style} className={clsx("absolute z-30 max-h-64 w-64 animate-pop-in overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-md scroll-thin", className)}>
      {people.map((m, i) => (
        <li
          key={m.id}
          role="option"
          aria-selected={i === active}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(m)}
          onMouseMove={() => onHover(i)}
          className={clsx("flex h-9 shrink-0 cursor-default items-center gap-2 rounded-md px-2 text-[13.5px]", i === active ? "bg-sunken text-primary" : "text-secondary")}
        >
          {m.agent ? (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent" aria-hidden>
              <SparklesIcon className="size-3" />
            </span>
          ) : (
            <Avatar name={m.everyone ? m.title || m.name : m.name} size="xs" />
          )}
          <span className="truncate">{m.everyone ? m.insert : m.name}</span>
          {m.title && !m.everyone ? <span className="truncate text-[12px] text-muted">{m.title}</span> : null}
        </li>
      ))}
    </ul>
  );
}
