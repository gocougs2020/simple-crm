"use client";

import clsx from "clsx";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Mark, NodeType } from "@tiptap/pm/model";
import { useState } from "react";
import { useApp } from "@/components/app-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/menu";
import { campaignMergeTags, cleanFallback, defaultFallback, findMergeTags, isMergeTag, mergeTagLabels, mergeTags, mergeTagText, type MergeTag } from "@/lib/email/merge-tags";

/** Which fields an editor offers: an email's (with the sender's) or a campaign's (without). */
export type FieldSet = "email" | "campaign";

type Custom = { key: string; label: string };

/** A field's name as a teammate reads it: "First name", or a custom field's label. */
export function fieldLabel(tag: string, custom: Custom[]) {
  if (tag.startsWith("custom.")) return custom.find((f) => f.key === tag.slice(7))?.label ?? tag.slice(7).replace(/_/g, " ");
  return Object.hasOwn(mergeTagLabels, tag) ? mergeTagLabels[tag as MergeTag] : tag;
}

/** The fields an editor offers, for the "/" menu: built-in ones first, then the person's custom fields. */
export function fieldOptions(set: FieldSet, custom: Custom[]) {
  return [...(set === "campaign" ? campaignMergeTags : mergeTags).map((t) => ({ tag: t as string, label: mergeTagLabels[t] })), ...custom.map((f) => ({ tag: `custom.${f.key}`, label: f.label }))];
}

/**
 * A merge field ({{first_name}}) as a chip: one piece the cursor steps over,
 * showing the field's name. Clicking it sets the text to use when the field
 * is empty. It's saved as `<span data-merge-tag="first_name">{{first_name|there}}</span>`,
 * so the senders fill it in the same way as a typed tag (fillMergeTagsHtml),
 * and anything reading the text still sees the tag.
 *
 * Typed or pasted tags, and ones from older templates, turn into chips as
 * soon as they're complete.
 */
export const MergeField = Node.create({
  name: "mergeField",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { tag: { default: "", rendered: false }, fallback: { default: null, rendered: false } };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-merge-tag]",
        getAttrs: (el) => {
          // A marker for a field that doesn't exist stays as plain text.
          const found = findMergeTags(el.textContent ?? "")[0];
          const tag = found?.tag ?? el.getAttribute("data-merge-tag")?.toLowerCase();
          return tag && isMergeTag(tag) ? { tag, fallback: found?.fallback ?? null } : false;
        },
      },
    ];
  },
  renderHTML({ node }) {
    return ["span", { "data-merge-tag": node.attrs.tag }, mergeTagText(node.attrs.tag, node.attrs.fallback)];
  },
  renderText({ node }) {
    return mergeTagText(node.attrs.tag, node.attrs.fallback);
  },
  addNodeView() {
    return ReactNodeViewRenderer(FieldChip, { as: "span", className: "merge-field" });
  },
  addProseMirrorPlugins() {
    return [chipTags(this.type)];
  },
});

/** Turns complete {{tags}} in the text into chips, whether typed, pasted, inserted from "Insert field" or saved before chips existed. */
function chipTags(type: NodeType) {
  return new Plugin({
    key: new PluginKey("mergeFieldChips"),
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((t) => t.docChanged)) return null;
      const found: { from: number; to: number; tag: string; fallback: string | null; marks: readonly Mark[] }[] = [];
      state.doc.descendants((node, pos, parent) => {
        if (parent?.type.spec.code) return false;
        if (!node.isText || !node.text?.includes("{{") || node.marks.some((m) => m.type.spec.code)) return;
        for (const t of findMergeTags(node.text)) found.push({ from: pos + t.start, to: pos + t.end, tag: t.tag, fallback: t.fallback, marks: node.marks });
      });
      if (!found.length) return null;
      const tr = state.tr;
      // From the end, so earlier positions stay right.
      for (const f of found.reverse()) tr.replaceWith(f.from, f.to, type.create({ tag: f.tag, fallback: f.fallback }, null, f.marks));
      return tr;
    },
  });
}

function FieldChip({ node, updateAttributes, deleteNode, selected, editor }: ReactNodeViewProps) {
  const { customFields } = useApp();
  const tag = node.attrs.tag as string;
  const fallback = node.attrs.fallback as string | null;
  const label = fieldLabel(tag, customFields.filter((f) => f.entityType === "person"));
  const [open, setOpen] = useState(false);
  const editable = editor.isEditable;
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <button
            type="button"
            className={clsx("merge-chip", selected && "is-selected")}
            onClick={() => editable && setOpen(true)}
            aria-label={`${label} field${fallback ? `, or “${fallback}” when it's empty` : ""}. Set what to use when it's empty`}
            title={editable ? "Set what to use when it's empty" : undefined}
          >
            {label}
            {fallback ? <span className="merge-chip-fallback">or “{fallback}”</span> : null}
          </button>
        </PopoverAnchor>
        <PopoverContent
          className="w-72 p-3"
          onCloseAutoFocus={(e) => {
            // Back to the text, just after the chip, so typing carries on.
            e.preventDefault();
            editor.commands.focus();
          }}
        >
          <FallbackForm
            label={label}
            tag={tag}
            fallback={fallback}
            onSave={(v) => {
              updateAttributes({ fallback: v || null });
              setOpen(false);
            }}
            onRemove={() => {
              setOpen(false);
              deleteNode();
            }}
          />
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  );
}

function FallbackForm({ label, tag, fallback, onSave, onRemove }: { label: string; tag: string; fallback: string | null; onSave: (fallback: string) => void; onRemove: () => void }) {
  const [value, setValue] = useState(fallback ?? "");
  const standard = defaultFallback(tag);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        // Not the form the editor may sit in (a Context entry): React passes a submit up through portals.
        e.preventDefault();
        e.stopPropagation();
        onSave(cleanFallback(value));
      }}
    >
      <div>
        <p className="text-[13px] font-medium text-primary">{label}</p>
        <p className="text-fine">Filled in for each person when the email is sent.</p>
      </div>
      <label htmlFor="merge-fallback" className="mt-1 text-[12.5px] font-medium text-secondary">
        When it&apos;s empty, use
      </label>
      <Input id="merge-fallback" value={value} onChange={(e) => setValue(e.target.value.replace(/[{}|]/g, ""))} placeholder={standard ? `${standard} (the default)` : "Nothing (the default)"} autoFocus className="h-8 text-[13px]" maxLength={60} />
      <div className="mt-1 flex items-center gap-2">
        <Button type="button" size="sm" variant="ghost" className="-ml-2 text-error" onClick={onRemove}>
          Remove field
        </Button>
        <Button type="submit" size="sm" variant="primary" className="ml-auto">
          Save
        </Button>
      </div>
    </form>
  );
}
