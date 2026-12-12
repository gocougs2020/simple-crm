"use client";

import { Extension } from "@tiptap/core";
import { useEditor, useEditorState, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Plugin, PluginKey, Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { LinkIcon, ListBulletIcon, MinusIcon, NumberedListIcon } from "@heroicons/react/20/solid";
import { useApp, useDictationOn } from "@/components/app-context";
import { Dictation } from "@/components/dictation/dictation";
import { findMentions, matchMentions } from "@/lib/crm/mentions";
import { mentionQuery } from "@/lib/chat/format";
import { Popover, PopoverAnchor, PopoverContent } from "./menu";
import { MentionMenu, type MentionOption } from "./mention-menu";
import { RichTextFrame, type RichTextHandle, type RichTextProps } from "./rich-text";
import { FieldValues, fieldOptions, MergeField } from "./rich-text-fields";
import { applyLink, BlockStylePicker, LinkForm, LinkMenu, MarkTools, QuoteIcon, removeLink, SelectionMenu, Tool, ToolDivider } from "./rich-text-menus";
import { matchSlash, SlashMenu, slashItems, slashQuery } from "./rich-text-slash";

/** Who the highlighter shades: sent to it in a transaction, since the plugin is set up once. */
const mentionPeople = new PluginKey<readonly MentionOption[]>("mentionPeople");

/**
 * Shades each "@Name" that mentions a teammate, from the "@" to the end of
 * their name. Only a look: the note's text stays plain, so the server reads
 * mentions the same way (src/lib/crm/mentions.ts).
 */
const MentionHighlight = Extension.create({
  name: "mentionHighlight",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: mentionPeople,
      state: {
        init: () => [],
        apply: (tr, people) => tr.getMeta(mentionPeople) ?? people,
      },
      props: {
        decorations(state) {
          const who = mentionPeople.getState(state);
          if (!who?.length) return null;
          const marks: Decoration[] = [];
          state.doc.descendants((node, pos) => {
            if (!node.isTextblock) return true;
            // Line breaks count as one character each, so offsets match the document.
            const text = node.textBetween(0, node.content.size, undefined, "\n");
            for (const m of findMentions(text, who)) marks.push(Decoration.inline(pos + 1 + m.start, pos + 1 + m.end, { class: "mention" }));
            return false;
          });
          return DecorationSet.create(state.doc, marks);
        },
      },
    }),
  ],
});

/** A list being typed at the cursor: "@name" for a teammate or "/style" for a block. What it says, where it starts and ends in the document, and where to show the list. */
type Typing = { kind: "mention" | "slash"; query: string; from: number; to: number; top: number; left: number };

/** Mentions and "/" lists, wide as they are, so they stay inside the box. */
const MENU_WIDTH = 256;

/**
 * The editor itself: Tiptap and ProseMirror. Loaded on demand through
 * `RichText` (./rich-text.tsx), so pages that never show a text box don't
 * download it.
 *
 * Paragraph styles (headings, lists, quotes), bold to strikethrough and links
 * from the toolbar; the same in a menu under selected text; "/" at the start of
 * a line for styles, a divider and, in an email, fields; and a menu under a link
 * the cursor is in to open, change or remove it. ⌘/Ctrl+Enter submits.
 */
export function RichTextEditor({
  value,
  onChange,
  onSubmit,
  placeholder,
  minHeight = 88,
  autoFocus,
  handle,
  className,
  toolbar = true,
  actions,
  dictation = toolbar,
  mentions,
  fields,
  fieldValues = null,
  footer,
}: RichTextProps) {
  /** Whether the teammate has put the cursor somewhere in the text (clicked, tabbed in, or typed). */
  const placed = useRef(false);
  const frame = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [active, setActive] = useState(0);
  /** Where the list was closed with Escape: it stays closed until another "@" or "/" is typed. */
  const [dismissed, setDismissed] = useState<number | null>(null);
  const lastTyped = useRef<string | null>(null);
  // Off on the deployment: no microphone, and no empty toolbar row kept for one.
  const speak = useDictationOn() && !!dictation;
  const { customFields } = useApp();
  const fieldList = useMemo(() => (fields ? fieldOptions(fields, customFields.filter((f) => f.entityType === "person")) : null), [fields, customFields]);
  // "/" goes with the toolbar: a box without one (a comment, a reply) stays plain.
  const slash = useMemo(() => (toolbar ? slashItems(fieldList) : []), [toolbar, fieldList]);
  const people = useMemo(() => (typing?.kind === "mention" && mentions ? matchMentions(mentions, typing.query) : []), [typing, mentions]);
  const commands = useMemo(() => (typing?.kind === "slash" ? matchSlash(slash, typing.query) : []), [typing, slash]);
  const count = typing?.kind === "mention" ? people.length : commands.length;
  const open = !!typing && count > 0 && dismissed !== typing.from;

  // The editor's handlers are set up once, so they read what can change through this.
  const live = useRef({ mentions, slash });
  useEffect(() => {
    live.current = { mentions, slash };
  });

  /** Finds an "@name" or "/style" right before the cursor, in the paragraph it's in. */
  const detect = (ed: Editor) => {
    const { selection } = ed.state;
    const { $from } = selection;
    const reset = () => {
      // The "@" or "/" closed with Escape is gone (deleted, picked past, or the note was sent): the next one opens the list again.
      setDismissed(null);
      setTyping(null);
    };
    if (!selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return reset();
    // Line breaks and other inline nodes (field chips) count as one character each, so offsets match the document.
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\n");
    const { mentions: who, slash: blocks } = live.current;
    const m = who?.length ? mentionQuery(before, before.length) : null;
    const s = !m && blocks.length ? slashQuery(before) : null;
    const q = m ? { kind: "mention" as const, ...m } : s ? { kind: "slash" as const, ...s } : null;
    if (!q) return reset();
    const from = $from.start() + q.start;
    const at = ed.view.coordsAtPos(from);
    const box = frame.current?.getBoundingClientRect();
    const top = box ? at.bottom - box.top + 4 : 0;
    const left = box ? Math.max(0, Math.min(at.left - box.left, box.width - MENU_WIDTH)) : 0;
    // A new "@" or "/", or more letters, start the list from the top again.
    const key = `${q.kind}:${from}:${q.query}`;
    if (lastTyped.current !== key) setActive(0);
    lastTyped.current = key;
    setTyping({ kind: q.kind, query: q.query, from, to: selection.from, top, left });
  };

  // ProseMirror's key handler is set once, so it reads the open list through this.
  const menu = useRef<{ open: boolean; count: number; active: number; pick: (i: number) => void; typing: Typing | null }>({ open: false, count: 0, active: 0, pick: () => {}, typing: null });

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } },
      }),
      Placeholder.configure({ placeholder: placeholder ?? "Write something…" }),
      MentionHighlight,
      ...(fields ? [MergeField] : []),
    ],
    content: value ?? "",
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { class: "prose-crm px-3 py-2.5 focus:outline-none", style: `min-height:${minHeight}px` },
      handleKeyDown: (_view, e) => {
        const m = menu.current;
        if (m.open && m.count) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => (a + (e.key === "ArrowDown" ? 1 : m.count - 1)) % m.count);
            return true;
          }
          if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") {
            e.preventDefault();
            m.pick(m.active < m.count ? m.active : 0);
            return true;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setDismissed(m.typing!.from);
            return true;
          }
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) {
          e.preventDefault();
          onSubmit();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      onChange?.(editor.isEmpty ? "" : editor.getHTML());
      detect(editor);
    },
    onSelectionUpdate: ({ editor }) => detect(editor),
    onFocus: () => {
      placed.current = true;
    },
    onBlur: () => setTyping(null),
  });

  const pick = (i: number) => {
    if (!editor || !typing) return;
    const range = { from: typing.from, to: typing.to };
    if (typing.kind === "mention") {
      const who = people[i];
      if (who) editor.chain().focus().insertContentAt(range, { type: "text", text: `${who.insert} ` }).run();
    } else commands[i]?.run(editor, range);
    setTyping(null);
  };
  useEffect(() => {
    menu.current = { open, count, active, pick, typing };
  });
  // Shade the mentions again once the team is known (or changes).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(mentionPeople, mentions ?? []).setMeta("addToHistory", false));
  }, [mentions, editor]);

  /** Puts dictated text at the cursor (replacing a selection), or at the end, with spaces so it never runs into the words around it. */
  const insertSpoken = (text: string) => {
    if (!editor) return;
    const { doc, selection } = editor.state;
    const end = Selection.atEnd(doc).from;
    const from = placed.current ? selection.from : end;
    const to = placed.current ? selection.to : end;
    const before = doc.textBetween(Math.max(0, from - 1), from, "\n", "\n");
    const after = doc.textBetween(to, Math.min(doc.content.size, to + 1), "\n", "\n");
    const spaced = `${before && !/\s$/.test(before) ? " " : ""}${text}${after && !/^[\s.,;:!?)]/.test(after) ? " " : ""}`;
    editor.chain().focus().insertContentAt({ from, to }, { type: "text", text: spaced }).run();
    placed.current = true;
  };

  // No handle until the editor exists: until then RichText applies changes through `onChange`.
  useImperativeHandle(
    handle,
    () =>
      (editor
        ? {
            clear: () => {
              editor.commands.clearContent(true);
              placed.current = false;
            },
            focus: () => editor.commands.focus("end"),
            insert: (html: string) => editor.chain().focus().insertContent(html).run(),
            setContent: (html: string) => editor.commands.setContent(html, { emitUpdate: true }),
            isEmpty: () => editor.isEmpty,
            dictate: insertSpoken,
          }
        : null) as RichTextHandle,
    // insertSpoken reads only `editor` and the `placed` ref, so a handle made for this editor stays right.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor],
  );

  // Keep in step when the parent swaps the content (picking an email template).
  useEffect(() => {
    if (editor && value !== undefined && value !== (editor.isEmpty ? "" : editor.getHTML())) editor.commands.setContent(value, { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only external changes
  }, [value === "" ? "empty" : null, editor]);

  return (
    <RichTextFrame
      className={className}
      toolbar={toolbar}
      tools={editor ? <Toolbar editor={editor} /> : null}
      actions={actions}
      dictation={speak ? <Dictation onText={insertSpoken} disabled={!editor} /> : null}
      placeholder={placeholder}
      minHeight={minHeight}
      footer={footer}
    >
      {editor ? (
        <FieldValues.Provider value={fieldValues}>
          <EditorContent editor={editor} />
        </FieldValues.Provider>
      ) : null}
      {editor ? <SelectionMenu editor={editor} /> : null}
      {editor ? <LinkMenu editor={editor} /> : null}
      <div ref={frame} className="pointer-events-none absolute inset-0" aria-hidden />
      {open && typing?.kind === "mention" ? <MentionMenu people={people} active={active} onPick={(m) => pick(people.indexOf(m))} onHover={setActive} style={{ top: typing.top, left: typing.left }} /> : null}
      {open && typing?.kind === "slash" ? <SlashMenu items={commands} active={active} onPick={pick} onHover={setActive} style={{ top: typing.top, left: typing.left }} /> : null}
    </RichTextFrame>
  );
}

/** The row above the text: paragraph style, bold to strikethrough, lists and quote, link and divider. */
function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
    }),
  });
  const [linking, setLinking] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-0.5">
      <BlockStylePicker editor={editor} />
      <ToolDivider />
      <MarkTools editor={editor} />
      <ToolDivider />
      <Tool label="Bulleted list" active={s.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <ListBulletIcon className="size-4" />
      </Tool>
      <Tool label="Numbered list" active={s.numbers} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <NumberedListIcon className="size-4" />
      </Tool>
      <Tool label="Quote" active={s.quote} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <QuoteIcon className="size-4" />
      </Tool>
      <ToolDivider />
      <Popover open={linking} onOpenChange={setLinking}>
        <PopoverAnchor asChild>
          <span className="inline-flex">
            <Tool label={s.link ? "Change link" : "Add link"} active={s.link || linking} onClick={() => setLinking(true)}>
              <LinkIcon className="size-4" />
            </Tool>
          </span>
        </PopoverAnchor>
        <PopoverContent
          className="p-1.5"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor.commands.focus();
          }}
        >
          <LinkForm
            key={s.href}
            id="rich-text-toolbar-link"
            initial={s.href}
            onSubmit={(typed) => {
              setLinking(false);
              applyLink(editor, typed);
            }}
            onCancel={() => setLinking(false)}
            onRemove={
              s.link
                ? () => {
                    setLinking(false);
                    removeLink(editor);
                  }
                : undefined
            }
          />
        </PopoverContent>
      </Popover>
      <Tool label="Divider" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
        <MinusIcon className="size-4" />
      </Tool>
    </div>
  );
}
