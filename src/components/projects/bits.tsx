"use client";

import clsx from "clsx";
import { BugAntIcon, CheckCircleIcon, DocumentChartBarIcon, LightBulbIcon } from "@heroicons/react/20/solid";
import { CheckIcon } from "@heroicons/react/16/solid";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/components/ui/menu";
import { projectItemKindLabels, projectItemPriorityLabels, projectItemStatuses, projectItemStatusLabels, type ProjectItemKind, type ProjectItemPriority, type ProjectItemStatus } from "@/lib/constants";
import type { ReactNode } from "react";

/** Each stage's color: grey to do, blue in progress, amber in review, green done. Always shown with its name. */
export const statusTone: Record<ProjectItemStatus, { dot: string; chip: string }> = {
  todo: { dot: "bg-neutral-surface ring-neutral", chip: "bg-neutral-surface text-neutral border-neutral-border" },
  in_progress: { dot: "bg-info ring-info", chip: "bg-info-surface text-info border-info-border" },
  review: { dot: "bg-warning ring-warning", chip: "bg-warning-surface text-warning border-warning-border" },
  done: { dot: "bg-success ring-success", chip: "bg-success-surface text-success border-success-border" },
};

export function StatusDot({ status, className }: { status: ProjectItemStatus; className?: string }) {
  return <span aria-hidden className={clsx("inline-block size-2.5 shrink-0 rounded-full ring-1 ring-inset", statusTone[status].dot, className)} />;
}

export function StatusChip({ status, className }: { status: ProjectItemStatus; className?: string }) {
  return (
    <span className={clsx("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] font-semibold whitespace-nowrap", statusTone[status].chip, className)}>
      <StatusDot status={status} className="size-2" />
      {projectItemStatusLabels[status]}
    </span>
  );
}

/** Picks a stage. `trigger` is the button that opens it. */
export function StatusMenu({ value, onChange, trigger, disabled }: { value: ProjectItemStatus; onChange: (s: ProjectItemStatus) => void; trigger: ReactNode; disabled?: boolean }) {
  if (disabled) return <>{trigger}</>;
  return (
    <Menu>
      <MenuTrigger asChild>{trigger}</MenuTrigger>
      <MenuContent align="start" className="w-44">
        <MenuLabel>Move to</MenuLabel>
        {projectItemStatuses.map((s) => (
          <MenuItem key={s} icon={<StatusDot status={s} />} onSelect={() => s !== value && onChange(s)}>
            <span className="flex-1">{projectItemStatusLabels[s]}</span>
            {s === value ? <CheckIcon className="size-4 text-muted" aria-hidden /> : null}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

const kindIcons: Record<ProjectItemKind, typeof CheckCircleIcon> = { task: CheckCircleIcon, feature: LightBulbIcon, bug: BugAntIcon, report: DocumentChartBarIcon };

/** Features, bugs and reports get an icon; a plain task, the default, gets none (beside the done circle it read as a second checkbox). */
export function KindIcon({ kind, className }: { kind: ProjectItemKind; className?: string }) {
  if (kind === "task") return null;
  const Icon = kindIcons[kind];
  return <Icon className={clsx("size-4 shrink-0", kind === "bug" ? "text-error" : "text-faint", className)} aria-label={projectItemKindLabels[kind]} />;
}

/** Shown only when an item has a priority. Urgent and high stand out; the rest stay quiet. */
export function PriorityBadge({ priority, className }: { priority: ProjectItemPriority; className?: string }) {
  if (priority === "none") return null;
  return (
    <span
      className={clsx(
        "inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-[11px] leading-none font-semibold",
        priority === "urgent" ? "border-error-border bg-error-surface text-error" : priority === "high" ? "border-warning-border bg-warning-surface text-warning" : "border-line bg-surface text-muted",
        className,
      )}
    >
      {projectItemPriorityLabels[priority]}
    </span>
  );
}

/** The round checkbox on a list row: checking an item moves it to Done, unchecking back to To do. */
export function DoneCheck({ done, onToggle, label, disabled }: { done: boolean; onToggle: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={clsx(
        "flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors pointer-coarse:size-6",
        done ? "border-success bg-success text-white" : "border-line-strong bg-surface hover:border-success",
        disabled && "pointer-events-none opacity-60",
      )}
    >
      {done ? <CheckIcon className="size-3" aria-hidden /> : null}
    </button>
  );
}
