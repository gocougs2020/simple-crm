"use client";

import clsx from "clsx";
import { getMarkRange, posToDOMRect, type ChainedCommands, type Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { NodeSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import {
  ArrowTopRightOnSquareIcon,
  Bars3BottomLeftIcon,
  BoldIcon,
  CheckIcon,
  ChevronDownIcon,
  H2Icon,
  H3Icon,
  ItalicIcon,
  LinkIcon,
  LinkSlashIcon,
  ListBulletIcon,
  NumberedListIcon,
  PencilIcon,
  StrikethroughIcon,
  UnderlineIcon,
} from "@heroicons/react/20/solid";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/** A quotation mark, for "Quote": Heroicons has none. */
export function QuoteIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden {...props}>
      <path d="M4.5 5A2.5 2.5 0 0 0 2 7.5v2A2.5 2.5 0 0 0 4.5 12H6v.5c0 .83-.67 1.5-1.5 1.5H4a1 1 0 1 0 0 2h.5A3.5 3.5 0 0 0 8 12.5v-5A2.5 2.5 0 0 0 5.5 5h-1Zm8 0A2.5 2.5 0 0 0 10 7.5v2a2.5 2.5 0 0 0 2.5 2.5H14v.5c0 .83-.67 1.5-1.5 1.5H12a1 1 0 1 0 0 2h.5a3.5 3.5 0 0 0 3.5-3.5v-5A2.5 2.5 0 0 0 13.5 5h-1Z" />
    </svg>
  );
}

/** What a paragraph can be turned into, from the toolbar, the menu over selected text and "/". */
export type BlockStyle = { id: string; label: string; hint: string; icon: Icon; keywords: string; isActive: (e: Editor) => boolean; apply: (c: ChainedCommands) => ChainedCommands };

export const blockStyles: BlockStyle[] = [
  {
    id: "text",
    label: "Text",
    hint: "A plain paragraph",
    icon: Bars3BottomLeftIcon,
    keywords: "paragraph plain normal body",
    isActive: (e) => e.isActive("paragraph") && !e.isActive("bulletList") && !e.isActive("orderedList") && !e.isActive("blockquote"),
    apply: (c) => c.clearNodes(),
  },
  { id: "heading", label: "Heading", hint: "A section title", icon: H2Icon, keywords: "title h2 large", isActive: (e) => e.isActive("heading", { level: 2 }), apply: (c) => c.clearNodes().setNode("heading", { level: 2 }) },
  { id: "subheading", label: "Subheading", hint: "A smaller title", icon: H3Icon, keywords: "h3 small title", isActive: (e) => e.isActive("heading", { level: 3 }), apply: (c) => c.clearNodes().setNode("heading", { level: 3 }) },
  { id: "bullets", label: "Bulleted list", hint: "Points in any order", icon: ListBulletIcon, keywords: "bullets unordered ul points", isActive: (e) => e.isActive("bulletList"), apply: (c) => c.clearNodes().toggleBulletList() },
  { id: "numbers", label: "Numbered list", hint: "Steps in order", icon: NumberedListIcon, keywords: "ordered ol steps 1.", isActive: (e) => e.isActive("orderedList"), apply: (c) => c.clearNodes().toggleOrderedList() },
  { id: "quote", label: "Quote", hint: "Set off a quotation", icon: QuoteIcon, keywords: "blockquote citation callout", isActive: (e) => e.isActive("blockquote"), apply: (c) => c.clearNodes().toggleBlockquote() },
];

export const currentBlock = (e: Editor) => [...blockStyles].reverse().find((b) => b.isActive(e)) ?? blockStyles[0];

/** What a typed link goes to: "acme.com" is the website, "ana@acme.com" an email address, and anything with a scheme stays as it is. */
export function toHref(typed: string) {
  const v = typed.trim();
  if (/^([a-z][\w+.-]*:|\/|#)/i.test(v)) return v;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return `mailto:${v}`;
  return `https://${v}`;
}

/** A link's address as it reads: without "https://", "www." or "mailto:". */
export const hrefLabel = (href: string) => href.replace(/^(https?:\/\/(www\.)?|mailto:)/i, "").replace(/\/$/, "");

/** Puts a link on the selection, or on the whole link the cursor is in; with nothing selected, adds the address as linked text. */
export function applyLink(editor: Editor, typed: string) {
  const href = toHref(typed);
  if (editor.state.selection.empty && !editor.isActive("link")) {
    editor
      .chain()
      .focus()
      .insertContent([
        { type: "text", text: hrefLabel(href), marks: [{ type: "link", attrs: { href } }] },
        { type: "text", text: " " },
      ])
      .run();
  } else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
}

export const removeLink = (editor: Editor) => editor.chain().focus().extendMarkRange("link").unsetLink().run();

const toolClass = (active?: boolean) => clsx("inline-flex h-7 min-w-7 items-center justify-center rounded px-1 transition-colors disabled:opacity-40", active ? "bg-sunken text-primary" : "text-faint hover:bg-sunken hover:text-secondary");

/** A formatting button. Pressing it keeps the cursor and selection in the text. */
export function Tool({ label, active, onClick, children, className }: { label: string; active?: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={clsx(toolClass(active), className)} onMouseDown={(e) => e.preventDefault()} onClick={onClick} aria-label={label} title={label} aria-pressed={active}>
      {children}
    </button>
  );
}

export const ToolDivider = () => <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />;

/** The text marks, bold to strikethrough, with whether each is on where the cursor is. */
function useMarks(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
      block: currentBlock(e).id,
    }),
  });
}

export function MarkTools({ editor }: { editor: Editor }) {
  const s = useMarks(editor);
  return (
    <>
      <Tool label="Bold" active={s.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
        <BoldIcon className="size-4" />
      </Tool>
      <Tool label="Italic" active={s.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <ItalicIcon className="size-4" />
      </Tool>
      <Tool label="Underline" active={s.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
        <UnderlineIcon className="size-4" />
      </Tool>
      <Tool label="Strikethrough" active={s.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <StrikethroughIcon className="size-4" />
      </Tool>
    </>
  );
}

/**
 * "Text ▾": what the paragraph is (text, heading, list, quote), and a list to
 * change it. Built in place rather than as a pop-up layer, so it works inside
 * the menu over selected text without taking the selection away.
 */
export function BlockStylePicker({ editor }: { editor: Editor }) {
  const { block } = useMarks(editor);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = blockStyles.find((b) => b.id === block) ?? blockStyles[0];
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className={clsx(toolClass(open), "gap-1 px-1.5 text-[12.5px] font-medium text-secondary")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Paragraph style: ${current.label}`}
        title="Paragraph style"
      >
        <current.icon className="size-4 text-faint" aria-hidden />
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronDownIcon className="size-3.5 text-faint" aria-hidden />
      </button>
      {open ? (
        <ul role="listbox" aria-label="Paragraph style" className="absolute top-full left-0 z-40 mt-1 w-52 animate-pop-in rounded-lg border border-line bg-surface p-1 shadow-md">
          {blockStyles.map((b) => (
            <li
              key={b.id}
              role="option"
              aria-selected={b.id === current.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                b.apply(editor.chain().focus()).run();
                setOpen(false);
              }}
              className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-secondary hover:bg-sunken hover:text-primary"
            >
              <b.icon className="size-4 text-faint" aria-hidden />
              {b.label}
              {b.id === current.id ? <CheckIcon className="ml-auto size-4 text-primary" aria-hidden /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Asks for a link's address. Escape or Cancel goes back without changing anything. */
export function LinkForm({ initial, onSubmit, onCancel, onRemove, id = "rich-text-link" }: { initial?: string; onSubmit: (typed: string) => void; onCancel: () => void; onRemove?: () => void; id?: string }) {
  const [url, setUrl] = useState(initial ?? "");
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        // The editor can sit inside a form (a Context entry): React passes a submit up through portals, so keep it here.
        e.preventDefault();
        e.stopPropagation();
        if (url.trim()) onSubmit(url);
      }}
    >
      <label htmlFor={id} className="sr-only">
        Link to
      </label>
      <input
        id={id}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        placeholder="Paste a link or email address"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        className="h-7 w-60 min-w-0 rounded-md border border-line bg-surface px-2 text-[13px] text-primary placeholder:text-faint focus:border-ring focus:outline-none"
      />
      <button type="submit" disabled={!url.trim()} className="inline-flex h-7 items-center rounded-md bg-accent px-2 text-[12.5px] font-medium text-accent-foreground hover:bg-accent-hover disabled:opacity-40">
        {initial ? "Save" : "Add"}
      </button>
      {onRemove ? (
        <button type="button" onClick={onRemove} className={toolClass()} aria-label="Remove link" title="Remove link">
          <LinkSlashIcon className="size-4" />
        </button>
      ) : null}
    </form>
  );
}

const bubbleClass = "z-30 flex items-center gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-md";

/**
 * The menu that opens under selected text: change what the paragraph is,
 * bold to strikethrough, and add or change a link, without going up to the toolbar.
 */
export function SelectionMenu({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const { link, href } = useMarks(editor);
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="selectionMenu"
      updateDelay={100}
      shouldShow={({ editor: e, view, state, from, to, element }) => {
        if (!e.isEditable || state.selection.empty || state.selection instanceof NodeSelection) return false;
        if (!view.hasFocus() && !element.contains(document.activeElement)) return false;
        return state.doc.textBetween(from, to, " ", " ").trim().length > 0;
      }}
      options={{ placement: "bottom", offset: 8, flip: true, shift: { padding: 8 }, onHide: () => setLinking(false) }}
      className="z-30"
    >
      <div className={bubbleClass}>
        {linking ? (
          <LinkForm
            id="rich-text-selection-link"
            initial={link ? href : ""}
            onSubmit={(typed) => {
              applyLink(editor, typed);
              setLinking(false);
            }}
            onCancel={() => {
              setLinking(false);
              editor.commands.focus();
            }}
            onRemove={
              link
                ? () => {
                    removeLink(editor);
                    setLinking(false);
                  }
                : undefined
            }
          />
        ) : (
          <>
            <BlockStylePicker editor={editor} />
            <ToolDivider />
            <MarkTools editor={editor} />
            <ToolDivider />
            <Tool label={link ? "Change link" : "Add link"} active={link} onClick={() => setLinking(true)}>
              <LinkIcon className="size-4" />
            </Tool>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}

/**
 * Opens under a link when the cursor is in it, without selecting the whole
 * link: where it goes (click to open it), change it, or remove it and keep the text.
 */
export function LinkMenu({ editor }: { editor: Editor }) {
  const [editing, setEditing] = useState(false);
  const { href } = useMarks(editor);
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="linkMenu"
      updateDelay={100}
      shouldShow={({ editor: e, view, state, element }) => {
        if (!e.isEditable || !state.selection.empty || !e.isActive("link")) return false;
        return view.hasFocus() || element.contains(document.activeElement);
      }}
      // Under the whole link, wherever in it the cursor is.
      getReferencedVirtualElement={() => {
        const { state, view } = editor;
        const range = getMarkRange(state.selection.$from, state.schema.marks.link);
        if (!range) return null;
        const rect = posToDOMRect(view, range.from, range.to);
        return { getBoundingClientRect: () => rect, getClientRects: () => [rect] };
      }}
      options={{ placement: "bottom-start", offset: 6, flip: true, shift: { padding: 8 }, onHide: () => setEditing(false) }}
      className="z-30"
    >
      <div className={bubbleClass}>
        {editing ? (
          <LinkForm
            key={href}
            id="rich-text-edit-link"
            initial={href}
            onSubmit={(typed) => {
              applyLink(editor, typed);
              setEditing(false);
            }}
            onCancel={() => {
              setEditing(false);
              editor.commands.focus();
            }}
          />
        ) : (
          <>
            <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 max-w-64 min-w-0 items-center gap-1.5 rounded px-1.5 text-[12.5px] text-secondary hover:bg-sunken hover:text-primary" title={`Open ${href}`}>
              <span className="truncate">{hrefLabel(href)}</span>
              <ArrowTopRightOnSquareIcon className="size-3.5 shrink-0 text-faint" aria-hidden />
            </a>
            <ToolDivider />
            <Tool label="Change link" onClick={() => setEditing(true)}>
              <PencilIcon className="size-3.5" />
            </Tool>
            <Tool label="Remove link" onClick={() => removeLink(editor)}>
              <LinkSlashIcon className="size-4" />
            </Tool>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}
