"use client";

import clsx from "clsx";
import { useImperativeHandle, useRef, useState, useTransition, type ClipboardEvent, type ReactNode, type Ref } from "react";
import { ArrowUpTrayIcon, XMarkIcon } from "@heroicons/react/20/solid";
import { deleteFile } from "@/actions/files";
import { useApp } from "@/components/app-context";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/format";
import { FileIcon, useUploader } from "./files-panel";
import type { UploadPlace } from "./upload";

export type Attachment = { id: string; name: string; size: number; contentType: string; uploadedBy?: string | null };

export const isPicture = (type: string) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(type);
export const isVideo = (type: string) => /^video\/(mp4|webm|quicktime|ogg)$/i.test(type);

/**
 * Files attached to a project item, a comment or a context entry: pictures as
 * thumbnails, videos playable in place, everything else as a row that opens
 * it. Upload with the button, by dropping files on it, or by pasting a
 * screenshot (the handle's `upload` wires paste on a bigger area, `pick`
 * opens the file picker from a button elsewhere).
 *
 * `header={false}` leaves out the title and Attach button, for a box that
 * has its own (a description's toolbar). `max` caps how many files it holds.
 */
export type AttachmentsHandle = { upload: (files: File[]) => void; pick: () => void };

export function Attachments({
  files,
  place,
  canAdd,
  title,
  empty,
  handle,
  header = true,
  max,
}: {
  files: Attachment[];
  place: UploadPlace;
  canAdd: boolean;
  title?: ReactNode;
  empty?: string | null;
  handle?: Ref<AttachmentsHandle>;
  header?: boolean;
  max?: number;
}) {
  const { isAdmin, viewer } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const uploader = useUploader(place);
  const { uploads } = uploader;
  /** Uploads what fits under `max`, and says what didn't. */
  const run = async (list: FileList | File[]) => {
    const all = [...list];
    const room = max === undefined ? all.length : Math.max(0, max - files.length - uploads.length);
    if (all.length > room) toast.error(room ? `Only ${room} more ${room === 1 ? "file fits" : "files fit"}: ${max} at most. The rest weren't added.` : `This holds ${max} files at most. Remove one to add another.`);
    if (room) await uploader.run(all.slice(0, room));
  };
  useImperativeHandle(handle, () => ({ upload: (list: File[]) => void run(list), pick: () => input.current?.click() }));
  const [, start] = useTransition();
  const pictures = files.filter((f) => isPicture(f.contentType));
  const videos = files.filter((f) => isVideo(f.contentType));
  const others = files.filter((f) => !pictures.includes(f) && !videos.includes(f));
  const canRemove = (f: Attachment) => canAdd && (isAdmin || !f.uploadedBy || f.uploadedBy === viewer.id);
  const remove = (f: Attachment) => {
    if (!confirm(`Remove ${f.name}? It's deleted from Files too.`)) return;
    start(async () => {
      const r = await deleteFile(f.id);
      if (!r.ok) toast.error(r.error);
      else toast.success(`${f.name} removed`);
    });
  };
  const removeButton = (f: Attachment, className?: string) =>
    canRemove(f) ? (
      <button type="button" onClick={() => remove(f)} className={clsx("rounded-full p-0.5 text-faint hover:bg-sunken hover:text-error", className)} aria-label={`Remove ${f.name}`}>
        <XMarkIcon className="size-4" />
      </button>
    ) : null;

  return (
    <div
      onDragOver={(e) => {
        if (!canAdd || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!canAdd || !e.dataTransfer.files.length) return;
        e.preventDefault();
        // Taken here, so a drop area around it (a description's box) doesn't upload them twice.
        e.stopPropagation();
        void run(e.dataTransfer.files);
      }}
      className={clsx("rounded-lg", over && "bg-accent-soft ring-2 ring-accent")}
    >
      {canAdd ? <input ref={input} type="file" multiple hidden onChange={(e) => e.target.files && run(e.target.files).then(() => (e.target.value = ""))} /> : null}
      {header ? (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <h3 className="text-label">{title ?? "Attachments"}</h3>
          {canAdd ? (
            <Button size="sm" variant="ghost" className="-mr-2" onClick={() => input.current?.click()} loading={uploads.length > 0}>
              <ArrowUpTrayIcon />
              Attach
            </Button>
          ) : null}
        </div>
      ) : null}
      {uploads.map((u) => (
        <div key={u.name} className="flex items-center gap-2 py-1 text-[13px]">
          <span className="min-w-0 flex-1 truncate text-secondary">Uploading {u.name}</span>
          <span className="w-20 overflow-hidden rounded-full bg-sunken">
            <span className="block h-1.5 rounded-full bg-accent transition-[width]" style={{ width: `${Math.max(u.pct, 4)}%` }} />
          </span>
        </div>
      ))}
      {pictures.length ? (
        <ul className="mb-2 grid grid-cols-3 gap-2" aria-label="Pictures">
          {pictures.map((f) => (
            <li key={f.id} className="group relative">
              <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="block aspect-[4/3] overflow-hidden rounded-md border border-line bg-sunken hover:border-line-strong">
                {/* eslint-disable-next-line @next/next/no-img-element -- private files behind the session; the image optimizer can't fetch them */}
                <img src={`/api/files/${f.id}`} alt={f.name} loading="lazy" className="size-full object-cover" />
              </a>
              {removeButton(f, "absolute top-1 right-1 bg-surface/90 opacity-0 shadow-sm group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100")}
            </li>
          ))}
        </ul>
      ) : null}
      {videos.map((f) => (
        <div key={f.id} className="mb-2">
          <video src={`/api/files/${f.id}`} controls preload="metadata" className="max-h-72 w-full rounded-md border border-line bg-primary" />
          <p className="mt-1 flex items-center gap-1 text-[12px] text-muted">
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            {removeButton(f)}
          </p>
        </div>
      ))}
      {others.length ? (
        <ul className="flex flex-col">
          {others.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-sunken">
              <FileIcon type={f.contentType} />
              <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary hover:underline">
                {f.name}
              </a>
              <span className="shrink-0 text-[12px] text-muted tabular-nums">{formatBytes(f.size)}</span>
              {removeButton(f)}
            </li>
          ))}
        </ul>
      ) : null}
      {!files.length && !uploads.length && empty !== null ? <p className="text-[12.5px] text-muted">{empty ?? (canAdd ? "Drop files or paste a screenshot here, or use Attach." : "No attachments.")}</p> : null}
    </div>
  );
}

/** The files in a paste (a screenshot, files copied in Finder), named so a screenshot says when it was taken. */
export function pastedFiles(e: ClipboardEvent): File[] {
  const out: File[] = [];
  for (const item of e.clipboardData?.items ?? []) {
    if (item.kind !== "file") continue;
    const f = item.getAsFile();
    if (!f) continue;
    // Screenshots arrive as "image.png"; give them a name that says when.
    const named = f.name === "image.png" ? new File([f], `Screenshot ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}.png`, { type: f.type }) : f;
    out.push(named);
  }
  return out;
}
