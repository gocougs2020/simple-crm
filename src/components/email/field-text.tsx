"use client";

import { Fragment } from "react";
import { useApp } from "@/components/app-context";
import { findMergeTags, mergeFieldLabel } from "@/lib/email/merge-tags";

/**
 * Plain text with its merge fields ({{first_name}}) as small chips showing
 * the field's name, like they look in the editor: for a template's subject
 * and preview in the list of templates.
 */
export function FieldText({ text }: { text: string }) {
  const { customFields } = useApp();
  const tags = findMergeTags(text);
  if (!tags.length) return text;
  const custom = customFields.filter((f) => f.entityType === "person");
  return tags.map((t, i) => (
    <Fragment key={t.start}>
      {text.slice(i ? tags[i - 1].end : 0, t.start)}
      <span className="rounded border border-info-border bg-info-surface px-1 text-[0.9em] font-medium text-info">{mergeFieldLabel(t.tag, custom)}</span>
      {i === tags.length - 1 ? text.slice(t.end) : null}
    </Fragment>
  ));
}
