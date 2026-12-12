"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowUturnLeftIcon, ArrowUturnRightIcon } from "@heroicons/react/20/solid";
import { emailResponseContext, emailResponseFieldValues, listTemplates, sendEmailResponse } from "@/actions/email";
import { useApp } from "@/components/app-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { preloadRichText, RichText, type RichTextHandle } from "@/components/ui/rich-text";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { MAX_EMAIL_RECIPIENTS } from "@/lib/constants";
import type { RespondContext, RespondTarget } from "@/lib/email/respond";
import { escapeHtml, fillMergeTags, fillMergeTagsHtml, type MergeValues } from "@/lib/email/merge-tags";
import { bareAddress, splitAddresses, type RespondMode } from "@/lib/email/respond-rules";
import { MergeTagMenu } from "./merge-tag-menu";
import { TemplateMenu, type Template } from "./template-menu";

/** The email being answered and how: what opens the dialog. */
export type Responding = { target: RespondTarget; mode: RespondMode };

const titles: Record<RespondMode, string> = { reply: "Reply", replyAll: "Reply all", forward: "Forward" };

/**
 * Reply to or forward one email, from wherever it's shown: the shared inbox,
 * My Outlook or a record's timeline. The server says where it sends from (the
 * inbox it's in, the teammate's Outlook, or the CRM's address) and who it
 * starts addressed to; the teammate can change the lines before sending.
 */
export function RespondDialog({ responding, onClose }: { responding: Responding; onClose: () => void }) {
  const { target, mode } = responding;
  const [context, setContext] = useState<RespondContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  const editor = useRef<RichTextHandle>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  /** The picked template had files, which an answer can't carry. */
  const [leftFiles, setLeftFiles] = useState(false);

  useEffect(() => {
    listTemplates().then(setTemplates, () => setTemplates([]));
  }, []);

  useEffect(() => {
    let stale = false;
    emailResponseContext(target, mode).then(
      (r) => {
        if (stale) return;
        if (!r.ok) return setError(r.error);
        setContext(r.data);
        setTo(r.data.to.join(", "));
        setCc(r.data.cc.join(", "));
        setSubject(r.data.subject);
      },
      () => !stale && setError("The email couldn't be loaded. Close this and try again."),
    );
    return () => {
      stale = true;
    };
  }, [target, mode]);

  // Fields fill in for the first address on the To line: a template put in the answer is written out for them. Loaded ahead, so picking one is instant.
  const firstTo = splitAddresses(to)[0];
  const address = firstTo ? bareAddress(firstTo) : null;
  const [fieldValues, setFieldValues] = useState<{ address: string; values: MergeValues } | null>(null);
  const values = fieldValues && fieldValues.address === address ? fieldValues.values : null;
  useEffect(() => {
    if (!context || !address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return;
    let stale = false;
    // A moment after typing stops, so each letter of an address isn't a lookup.
    const t = setTimeout(
      () =>
        emailResponseFieldValues({ target, address }).then(
          (r) => !stale && r.ok && setFieldValues({ address, values: r.data }),
          () => {},
        ),
      300,
    );
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [context, address, target]);

  /** The values for the first To address: loaded already, or now. Nothing while there's no address that could be one. */
  const valuesNow = async () => {
    if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return null;
    if (values) return values;
    const r = await emailResponseFieldValues({ target, address }).catch(() => null);
    return r?.ok ? r.data : null;
  };

  const count = splitAddresses(to).length + splitAddresses(cc).length;
  const send = () => {
    if (!context) return;
    if (!splitAddresses(to).length) return void toast.error("Add who it's to, then send.");
    if (count > MAX_EMAIL_RECIPIENTS) return void toast.error(`An email can go to ${MAX_EMAIL_RECIPIENTS} addresses at most, counting To and Cc. Take ${count - MAX_EMAIL_RECIPIENTS} off and send again.`);
    start(async () => {
      const r = await sendEmailResponse({ target, mode, to: splitAddresses(to), cc: splitAddresses(cc), subject, body });
      if (!r.ok) return void toast.error(r.error);
      toast.success(mode === "forward" ? "Email forwarded" : "Reply sent");
      onClose();
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !pending && onClose()}
      title={titles[mode]}
      description={context ? sendsFrom(context, mode) : undefined}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} disabled={!context} onClick={send}>
            {mode === "forward" ? <ArrowUturnRightIcon /> : <ArrowUturnLeftIcon />}
            {mode === "forward" ? "Forward" : "Send reply"}
          </Button>
        </>
      }
    >
      {error ? (
        <p role="alert" className="rounded-lg bg-warning-surface px-3 py-2 text-[13px] text-warning">
          {error}
        </p>
      ) : !context ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading the email">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label="To">{(p) => <Input {...p} type="text" inputMode="email" autoComplete="off" spellCheck={false} value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com, …" />}</Field>
          <Field label="Cc" optional>
            {(p) => <Input {...p} type="text" inputMode="email" autoComplete="off" spellCheck={false} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="name@company.com, …" />}
          </Field>
          <Field label="Subject">{(p) => <Input {...p} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />}</Field>
          <RichText
            handle={editor}
            value={body}
            onChange={setBody}
            onSubmit={send}
            minHeight={160}
            placeholder={mode === "forward" ? "Add a message (optional)" : "Write your reply"}
            fields="email"
            actions={
              <>
                <TemplateMenu
                  templates={templates}
                  className="h-7"
                  onPick={async (t) => {
                    // The subject stays: it's what keeps the answer in its conversation. Without an address yet, the fields fill in when it's sent.
                    const v = await valuesNow();
                    const filled = v ? fillMergeTagsHtml(t.body, v) : t.body;
                    setBody(filled);
                    editor.current?.setContent(filled);
                    setLeftFiles(t.attachments.length > 0);
                  }}
                />
                <MergeTagMenu
                  onInsert={async (tag) => {
                    const v = await valuesNow();
                    const text = v ? fillMergeTags(`{{${tag}}}`, v) : `{{${tag}}}`;
                    if (!text) return void toast.error(`That field is empty for ${address}, so nothing went in. Type it instead.`);
                    editor.current?.insert(escapeHtml(text));
                  }}
                  className="h-7"
                />
              </>
            }
          />
          {leftFiles ? <p className="text-fine">{"This template's attachments aren't included: a reply or forward can't add files. Send a new email from the record to include them."}</p> : null}
          <p className="text-fine">{goesAlong(context, mode)}</p>
        </div>
      )}
    </Dialog>
  );
}

function sendsFrom(c: RespondContext, mode: RespondMode) {
  const where = c.channel === "inbox" ? `Sends from ${c.from}, the inbox it's in.` : c.channel === "mailbox" ? `Sends from your Outlook, ${c.from}.` : `Sends from ${c.from}. Replies come to ${c.replyTo}.`;
  if (c.private) return `${where} The email is private, so what you send stays private to you too.`;
  return `${where} ${mode === "forward" ? "It's saved to the linked timelines." : "Your reply is saved to the linked timelines."}`;
}

function goesAlong(c: RespondContext, mode: RespondMode) {
  if (mode === "forward") return c.carriesAttachments ? "The original email and its attachments are included below your message." : "The original email is included below your message. Its attachments aren't: attach them to a new email if they're needed.";
  return c.channel === "inbox" ? "Your reply joins the conversation in the inbox." : "The original email is quoted below your reply.";
}

const actions: { mode: RespondMode; label: string; icon: typeof ArrowUturnLeftIcon }[] = [
  { mode: "reply", label: "Reply", icon: ArrowUturnLeftIcon },
  { mode: "replyAll", label: "Reply all", icon: ArrowUturnLeftIcon },
  { mode: "forward", label: "Forward", icon: ArrowUturnRightIcon },
];

/**
 * Reply, Reply all and Forward for one email, with the dialog they open:
 * quiet links under an email in a list or timeline, or buttons in a reading
 * pane's header. Shown only to teammates who can change records.
 */
export function RespondActions({ target, variant = "links" }: { target: RespondTarget; variant?: "links" | "buttons" }) {
  const { canEdit } = useApp();
  const [responding, setResponding] = useState<Responding | null>(null);
  if (!canEdit) return null;
  const warm = () => void preloadRichText().catch(() => {});
  return (
    <>
      {actions.map((a) =>
        variant === "buttons" ? (
          <Button key={a.mode} size="sm" variant="outline" onClick={() => setResponding({ target, mode: a.mode })} onPointerEnter={warm} onFocus={warm}>
            <a.icon />
            {a.label}
          </Button>
        ) : (
          <button key={a.mode} type="button" onClick={() => setResponding({ target, mode: a.mode })} onPointerEnter={warm} onFocus={warm} className="inline-flex items-center gap-1 rounded-sm font-medium text-secondary hover:text-primary">
            <a.icon className="size-3.5" aria-hidden />
            {a.label}
          </button>
        ),
      )}
      {responding ? <RespondDialog responding={responding} onClose={() => setResponding(null)} /> : null}
    </>
  );
}
