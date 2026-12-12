"use client";

import clsx from "clsx";
import type { Editor, Range } from "@tiptap/core";
import { useEffect, useRef, type ComponentType, type SVGProps } from "react";
import { MinusIcon, VariableIcon } from "@heroicons/react/20/solid";
import { blockStyles } from "./rich-text-menus";

/** Something "/" offers: a paragraph style, a divider or a field. `run` replaces the typed "/…" with it. */
export type SlashItem = { id: string; group: "Blocks" | "Fields"; label: string; hint?: string; icon: ComponentType<SVGProps<SVGSVGElement>>; keywords: string; run: (editor: Editor, range: Range) => void };

/** What "/" offers: paragraph styles and a divider, then the merge fields when the text is an email. */
export function slashItems(fields: { tag: string; label: string }[] | null): SlashItem[] {
  return [
    ...blockStyles.map(
      (b): SlashItem => ({
        id: b.id,
        group: "Blocks",
        label: b.label,
        hint: b.hint,
        icon: b.icon,
        keywords: b.keywords,
        run: (editor, range) => void b.apply(editor.chain().focus().deleteRange(range)).run(),
      }),
    ),
    {
      id: "divider",
      group: "Blocks",
      label: "Divider",
      hint: "A line between sections",
      icon: MinusIcon,
      keywords: "hr rule line separator",
      run: (editor, range) => void editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
    },
    ...(fields ?? []).map(
      (f): SlashItem => ({
        id: `field:${f.tag}`,
        group: "Fields",
        label: f.label,
        icon: VariableIcon,
        keywords: `field merge ${f.tag.replace(/[._]/g, " ")}`,
        run: (editor, range) => void editor.chain().focus().deleteRange(range).insertContent({ type: "mergeField", attrs: { tag: f.tag } }).run(),
      }),
    ),
  ];
}

/** The items whose name or keywords start a word with what's typed after "/". Names that start with it come first. */
export function matchSlash(items: SlashItem[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const words = (s: string) => s.toLowerCase().split(/[\s._-]+/);
  const starts = items.filter((i) => i.label.toLowerCase().startsWith(q));
  const rest = items.filter((i) => !starts.includes(i) && [...words(i.label), ...words(i.keywords)].some((w) => w.startsWith(q)));
  return [...starts, ...rest];
}

/** "/" typed at the start of a paragraph or after a space, and what follows it, in the text before the cursor. */
export function slashQuery(before: string) {
  const m = /(^|\s)\/([^\s/]{0,24})$/.exec(before);
  return m ? { start: m.index + m[1].length, query: m[2] } : null;
}

/** The list "/" opens, grouped, the highlighted item kept in view as the arrow keys move. Clicking picks without taking focus from the text. */
export function SlashMenu({ items, active, onPick, onHover, style }: { items: SlashItem[]; active: number; onPick: (i: number) => void; onHover: (i: number) => void; style?: React.CSSProperties }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div ref={list} role="listbox" aria-label="Insert" style={style} className="absolute z-30 max-h-72 w-64 animate-pop-in overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-md scroll-thin">
      {items.map((item, i) => (
        <div key={item.id}>
          {i === 0 || items[i - 1].group !== item.group ? <p className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">{item.group}</p> : null}
          <div
            role="option"
            data-index={i}
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(i)}
            onMouseMove={() => onHover(i)}
            className={clsx("flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]", i === active ? "bg-sunken text-primary" : "text-secondary")}
          >
            <span className={clsx("flex size-7 shrink-0 items-center justify-center rounded-md border", item.group === "Fields" ? "border-info-border bg-info-surface text-info" : "border-line bg-surface text-muted")} aria-hidden>
              <item.icon className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate">{item.label}</span>
              {item.hint ? <span className="block truncate text-[11.5px] text-muted">{item.hint}</span> : null}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
