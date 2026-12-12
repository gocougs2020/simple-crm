"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { ChevronLeftIcon, PaperClipIcon, PlusIcon } from "@heroicons/react/20/solid";
import { DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { deleteTemplate, saveTemplate } from "@/actions/email";
import { useApp } from "@/components/app-context";
import { PageHeader } from "@/components/shell/app-shell";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, Input } from "@/components/ui/field";
import { RichText, type RichTextHandle } from "@/components/ui/rich-text";
import { toast } from "@/components/ui/toast";
import type { EmailAttachment } from "@/db/schema";
import { AttachmentPicker } from "./attachment-picker";
import { MergeTagMenu } from "./merge-tag-menu";
import { htmlToText } from "@/lib/safe-html";
import { EmailTabs } from "./email-tabs";
import { FieldText } from "./field-text";

export type TemplateRow = { id: string; name: string; subject: string; body: string; attachments: EmailAttachment[]; shared: boolean; createdBy: string | null };

type Base = "/email/templates" | "/settings/templates";

/** Templates under Email, beside the inbox and campaigns. */
export function TemplateList({ rows }: { rows: TemplateRow[] }) {
  return (
    <>
      <PageHeader title="Email">
        <Button variant="primary" asChild>
          <Link href="/email/templates/new">
            <PlusIcon />
            Template
          </Link>
        </Button>
      </PageHeader>
      <EmailTabs />
      <div className="mx-auto max-w-5xl px-4 py-5 lg:px-6">
        <TemplateCards rows={rows} base="/email/templates" />
      </div>
    </>
  );
}

/** The same templates in Settings, where teammates look for things they set up once. */
export function TemplateSettings({ rows }: { rows: TemplateRow[] }) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-section">Email templates</h2>
          <p className="mt-0.5 max-w-xl text-[13px] text-muted">
            Emails you send often, ready to pick from the Template menu whenever you write or answer one, from the CRM or your Outlook. Fields like <code className="font-mono text-[12px]">{"{{first_name}}"}</code> fill in for whoever it goes to.
          </p>
        </div>
        {rows.length ? (
          <Button variant="primary" asChild>
            <Link href="/settings/templates/new">
              <PlusIcon />
              Template
            </Link>
          </Button>
        ) : null}
      </div>
      <TemplateCards rows={rows} base="/settings/templates" />
    </section>
  );
}

function TemplateCards({ rows, base }: { rows: TemplateRow[]; base: Base }) {
  const { member } = useApp();
  if (!rows.length)
    return (
      <EmptyState
        icon={DocumentDuplicateIcon}
        title="No templates yet"
        description="Save emails you send often. Pick one when you write or answer an email and it fills in the subject and message."
        action={
          <Button variant="primary" asChild>
            <Link href={`${base}/new`}>Create a template</Link>
          </Button>
        }
      />
    );
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {rows.map((t) => (
        <li key={t.id}>
          <Link href={`${base}/${t.id}`} className="block h-full rounded-xl border border-line bg-surface p-4 transition-shadow hover:shadow-md">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-primary">{t.name}</p>
              <StatusBadge>{t.shared ? "Shared with the team" : "Only you"}</StatusBadge>
            </div>
            <p className="mt-0.5 truncate text-[13px] text-secondary">{t.subject ? <FieldText text={t.subject} /> : "No subject"}</p>
            <p className="mt-2 line-clamp-2 text-[12.5px] text-muted">
              <FieldText text={htmlToText(t.body)} />
            </p>
            <p className="mt-2 flex items-center gap-2 text-[11.5px] text-faint">
              By {member(t.createdBy)?.name ?? "a former teammate"}
              {t.attachments.length ? (
                <span className="inline-flex items-center gap-0.5">
                  <PaperClipIcon className="size-3" aria-hidden />
                  {t.attachments.length} {t.attachments.length === 1 ? "file" : "files"}
                </span>
              ) : null}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function TemplateEditor({ template, base = "/email/templates" }: { template: TemplateRow | null; base?: Base }) {
  const router = useRouter();
  const { viewer, isAdmin } = useApp();
  const editor = useRef<RichTextHandle>(null);
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(template?.body ?? "");
  const [shared, setShared] = useState(template?.shared ?? true);
  const [attachments, setAttachments] = useState<EmailAttachment[]>(template?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const canEdit = !template || template.createdBy === viewer.id || isAdmin;
  // Next.js keeps a page it leaves, hidden and with its state, for when it's opened again. Leaving puts the form back
  // to the template as saved, or blank for a new one, so "New template" never opens with the last one written on it.
  const saved = useRef(template);
  useLayoutEffect(() => {
    saved.current = template;
  });
  useLayoutEffect(
    () => () => {
      const t = saved.current;
      setName(t?.name ?? "");
      setSubject(t?.subject ?? "");
      setBody(t?.body ?? "");
      setShared(t?.shared ?? true);
      setAttachments(t?.attachments ?? []);
    },
    [],
  );
  const save = () =>
    start(async () => {
      const r = await saveTemplate(template?.id ?? null, { name, subject, body, shared, attachmentIds: attachments.map((a) => a.fileId) });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Template saved");
      router.push(base);
    });
  return (
    <div className={base === "/settings/templates" ? "max-w-3xl" : "mx-auto max-w-3xl px-4 py-5 lg:px-6"}>
      <Link href={base} className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-primary">
        <ChevronLeftIcon className="size-4" />
        Templates
      </Link>
      <h1 className="text-page-title">{template ? template.name : "New template"}</h1>
      <div className="mt-5 flex flex-col gap-4">
        <Field label="Name" hint="Only your team sees this.">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Proposal follow-up" disabled={!canEdit} />}
        </Field>
        <Field label="Subject">{(p) => <Input {...p} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!canEdit} />}</Field>
        <div>
          <p className="mb-1.5 text-label">Message</p>
          <RichText
            handle={editor}
            value={body}
            onChange={setBody}
            minHeight={220}
            placeholder="Hi there. Type / for headings, lists and fields."
            onSubmit={save}
            fields="email"
            actions={<MergeTagMenu onInsert={(t) => editor.current?.insert(`{{${t}}}`)} disabled={!canEdit} className="h-7" />}
          />
          <p className="mt-1.5 text-fine">Fields fill in for whoever the email goes to. Click one to choose what it says when that person has no value, like “there” for a missing first name.</p>
        </div>
        <div>
          <p className="mb-1.5 text-label">Attachments</p>
          <AttachmentPicker value={attachments} onChange={setAttachments} disabled={!canEdit} onUploadingChange={setUploading} />
          <p className="mt-1.5 text-fine">Sent every time the template is used. You can take them off a single email before sending.</p>
        </div>
        <div>
          <Checkbox checked={shared} onChange={(e) => setShared(e.target.checked)} label="Share with the team" disabled={!canEdit} />
          <p className="mt-1 text-fine">{shared ? "Everyone on the team can use it. Only its author and admins can change it." : "Private: only you can see and use it."}</p>
        </div>
        <div className="flex items-center gap-2 border-t border-line pt-4">
          {template && canEdit ? (
            <Button
              variant="ghost"
              className="text-error"
              onClick={() =>
                start(async () => {
                  if (!confirm(`Delete “${template.name}”?`)) return;
                  const r = await deleteTemplate(template.id);
                  if (!r.ok) return void toast.error(r.error);
                  router.push(base);
                })
              }
            >
              Delete
            </Button>
          ) : null}
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" asChild>
              <Link href={base}>Cancel</Link>
            </Button>
            <Button variant="primary" loading={pending} onClick={save} disabled={!canEdit || uploading}>
              Save template
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
