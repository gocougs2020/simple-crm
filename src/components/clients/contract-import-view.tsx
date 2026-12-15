"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeftIcon, ArrowPathIcon, ArrowTopRightOnSquareIcon, ArrowUpTrayIcon, CheckIcon, DocumentTextIcon, TrashIcon } from "@heroicons/react/20/solid";
import { addContractImports, contractsFolder, queueContractImports, removeContractImport, retryContractImport, updateContractImport } from "@/actions/contract-imports";
import { useApp } from "@/components/app-context";
import { ProductLineBadges } from "@/components/clients/product-tag";
import { uploadFile } from "@/components/files/upload";
import { RecordPicker, type PickerValue } from "@/components/records/record-picker";
import { PageHeader } from "@/components/shell/app-shell";
import { StatusBadge, type Tone } from "@/components/ui/badge";
import { Button, Spinner } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { IMPORT_ACCEPT, importRefusal, isReading, MAX_IMPORT_FILES, missingForAdd } from "@/lib/contract-import-rules";
import type { ContractImportRow } from "@/lib/crm/service/contract-imports";
import { formatBytes, formatDateOnly } from "@/lib/format";
import { productFamilies, type ProductFamily } from "@/lib/product-rules";

/** Uploads at once: enough to keep things moving without flooding the reader. */
const PARALLEL = 3;
/** Uploaded files are queued for reading in small groups, so reading starts while the rest upload. */
const QUEUE_EVERY = 5;

type Progress = { done: number; total: number; failed: number };

/** Ready to add without a second look: read, matched with high confidence, nothing missing. */
const sure = (r: ContractImportRow) => r.status === "ready" && r.confidence === "high" && !missingForAdd(r);

/** Order on the review list: what needs a look first, what's still being read last. */
const rank = (r: ContractImportRow) => (isReading(r.status) ? 4 : r.status === "failed" ? 0 : missingForAdd(r) || r.confidence === "low" ? 1 : r.confidence === "medium" ? 2 : 3);

/**
 * Clients → Import contracts. Drop in any number of signed contracts; each
 * is uploaded to the Contracts folder and read by a model, which suggests the
 * client, product line, name and dates. The teammate fixes what's off and
 * adds them, one at a time or every sure match at once.
 */
export function ContractImportView({ rows, reading }: { rows: ContractImportRow[]; /** Whether a model reads uploads on this deployment. */ reading: boolean }) {
  const { canEdit, services } = useApp();
  const router = useRouter();
  const [tab, setTab] = useState<"review" | "added">("review");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [dragging, setDragging] = useState(false);
  const [adding, startAdding] = useTransition();
  const picker = useRef<HTMLInputElement>(null);

  const review = useMemo(() => rows.filter((r) => r.status !== "added").sort((a, b) => rank(a) - rank(b) || a.file.name.localeCompare(b.file.name)), [rows]);
  const added = useMemo(() => rows.filter((r) => r.status === "added"), [rows]);
  const readingNow = review.filter((r) => isReading(r.status)).length;
  const ready = review.filter(sure);

  // While contracts are being read, check back for their suggestions.
  useEffect(() => {
    if (!readingNow) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [readingNow, router]);

  const upload = async (list: File[]) => {
    if (!list.length || progress) return;
    const known = new Set(rows.map((r) => r.file.name.toLowerCase()));
    const refused = list.map((f) => importRefusal(f.name)).filter(Boolean);
    const fresh = list.filter((f) => !importRefusal(f.name) && !known.has(f.name.toLowerCase()));
    const repeats = list.filter((f) => !importRefusal(f.name) && known.has(f.name.toLowerCase())).length;
    if (refused.length) toast.error(refused.length === 1 ? refused[0]! : `${refused.length} files aren't PDFs, Word files or pictures, so they were left out.`);
    if (repeats) toast.success(`${repeats} ${repeats === 1 ? "file was" : "files were"} already imported under the same name, so ${repeats === 1 ? "it was" : "they were"} skipped.`);
    if (fresh.length > MAX_IMPORT_FILES) return void toast.error(`Import ${MAX_IMPORT_FILES} contracts at a time at most. Pick fewer and add the rest after.`);
    if (!fresh.length) return;
    const folder = await contractsFolder();
    if (!folder.ok) return void toast.error(folder.error);
    setTab("review");
    const state: Progress = { done: 0, total: fresh.length, failed: 0 };
    setProgress({ ...state });
    const waiting: string[] = [];
    const errors: string[] = [];
    const flush = async () => {
      const ids = waiting.splice(0);
      if (!ids.length) return;
      const r = await queueContractImports(ids);
      if (!r.ok) errors.push(r.error);
    };
    let next = 0;
    const worker = async () => {
      while (next < fresh.length) {
        const file = fresh[next++]!;
        try {
          waiting.push(await uploadFile(file, { folderId: folder.data.id }, services.blob));
        } catch (err) {
          state.failed++;
          errors.push((err as Error).message);
        }
        state.done++;
        setProgress({ ...state });
        if (waiting.length >= QUEUE_EVERY) await flush();
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, fresh.length) }, worker));
    await flush();
    setProgress(null);
    router.refresh();
    const ok = state.total - state.failed;
    if (errors.length) toast.error(`${ok} of ${state.total} uploaded. ${errors[0]}`);
    else toast.success(reading ? `${ok} ${ok === 1 ? "contract" : "contracts"} uploaded. They're being read now.` : `${ok} ${ok === 1 ? "contract" : "contracts"} uploaded. Fill in each one's client and product line, then add it.`);
  };

  const addAll = () => {
    if (!ready.length) return;
    if (!confirm(`Add ${ready.length} ${ready.length === 1 ? "contract" : "contracts"} to the clients they were matched to?`)) return;
    startAdding(async () => {
      const r = await addContractImports(ready.map((x) => x.id));
      if (!r.ok) return void toast.error(r.error);
      if (r.data.failed.length) toast.error(`${r.data.added} added. ${r.data.failed.length} couldn't be: ${r.data.failed[0]!.error}`);
      else toast.success(`${r.data.added} ${r.data.added === 1 ? "contract" : "contracts"} added`);
    });
  };

  const summary = [
    `${review.length - readingNow} to review`,
    readingNow ? `${readingNow} being read` : null,
    ready.length ? `${ready.length} sure ${ready.length === 1 ? "match" : "matches"}` : null,
    `${added.length} added`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Link href="/clients" className="-ml-1 rounded p-1 text-faint hover:bg-sunken hover:text-primary" aria-label="Back to clients">
              <ArrowLeftIcon className="size-4" />
            </Link>
            Import contracts
          </span>
        }
        sub={<p className="mt-0.5 text-[12.5px] text-muted tabular-nums">{summary}</p>}
      >
        {canEdit && ready.length ? (
          <Button variant="outline" loading={adding} onClick={addAll}>
            <CheckIcon />
            Add {ready.length} sure {ready.length === 1 ? "match" : "matches"}
          </Button>
        ) : null}
        {canEdit ? (
          <Button variant="primary" onClick={() => picker.current?.click()} disabled={!!progress}>
            <ArrowUpTrayIcon />
            Upload contracts
          </Button>
        ) : null}
      </PageHeader>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept={IMPORT_ACCEPT}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          void upload(list);
        }}
      />

      <div className="flex flex-col gap-4 px-4 py-4 lg:px-6">
        {canEdit ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void upload([...e.dataTransfer.files]);
            }}
            className={clsx("flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-6 text-center transition-colors", dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-sunken/40")}
          >
            {progress ? (
              <>
                <p className="flex items-center gap-2 text-[14px] font-medium text-primary tabular-nums" role="status">
                  <Spinner className="size-4" />
                  Uploading {progress.done} of {progress.total}
                  {progress.failed ? <span className="text-error">· {progress.failed} failed</span> : null}
                </p>
                <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-line">
                  <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
                </div>
                <p className="text-fine">Keep this page open until the upload finishes. Reading carries on if you leave.</p>
              </>
            ) : (
              <>
                <p className="text-[14px] font-medium text-primary">Drop signed contracts here, as many as you have</p>
                <p className="max-w-xl text-[13px] text-muted">
                  {reading
                    ? "Each one is read for who it's with, the product, when it was signed and its terms. You check the match before it's added to the client. PDFs, Word files and pictures of pages."
                    : "AI reading isn't set up on this deployment, so you'll fill in each contract's client and product line yourself. PDFs, Word files and pictures of pages."}
                </p>
                <Button size="sm" onClick={() => picker.current?.click()}>
                  Choose files
                </Button>
              </>
            )}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "review", label: `To review ${review.length}` },
              { value: "added", label: `Added ${added.length}` },
            ]}
          />
        </div>

        {tab === "review" ? (
          review.length ? (
            <ul className="flex flex-col gap-3">
              {review.map((r) => (
                // Remounted when its read finishes, so the form starts from the suggestion.
                <ImportRow key={`${r.id}:${isReading(r.status) ? "reading" : r.status}`} row={r} canEdit={canEdit} />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={DocumentTextIcon}
              title="Nothing to review"
              description={added.length ? "Every imported contract has been added to its client. Upload more above." : "Upload signed contracts above. Each one waits here until you add it to a client."}
            />
          )
        ) : added.length ? (
          <AddedList rows={added} />
        ) : (
          <EmptyState icon={DocumentTextIcon} title="None added yet" description="Contracts you add from the review list show here, with the client each went to." />
        )}
      </div>
    </div>
  );
}

const confidenceTone: Record<string, Tone> = { high: "success", medium: "warning", low: "error" };
const confidenceLabel: Record<string, string> = { high: "Sure match", medium: "Likely match", low: "Needs a client" };

/** One imported contract: the suggestion as a form that saves as it changes, and what to do with it. */
function ImportRow({ row, canEdit }: { row: ContractImportRow; canEdit: boolean }) {
  const [client, setClient] = useState<PickerValue>(row.clientId ? { record: { id: row.clientId, label: row.clientName ?? "Client" } } : null);
  const [productLine, setProductLine] = useState<ProductFamily | "">(row.productLine ?? "");
  const [name, setName] = useState(row.name ?? "");
  const [signedOn, setSignedOn] = useState(row.signedOn ?? "");
  const [startsOn, setStartsOn] = useState(row.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(row.endsOn ?? "");
  const [notes, setNotes] = useState(row.notes ?? "");
  const [active, setActive] = useState(row.active);
  const [pending, start] = useTransition();
  const readingNow = isReading(row.status);
  const locked = !canEdit || readingNow;
  const missing = missingForAdd({ clientId: client && "record" in client ? client.record.id : null, productLine: productLine || null, name });

  const save = (patch: Parameters<typeof updateContractImport>[1]) =>
    start(async () => {
      const r = await updateContractImport(row.id, patch);
      if (!r.ok) toast.error(r.error);
    });

  const add = () =>
    start(async () => {
      if (missing) return void toast.error(missing);
      const r = await addContractImports([row.id]);
      if (!r.ok) return void toast.error(r.error);
      if (r.data.failed.length) return void toast.error(r.data.failed[0]!.error);
      toast.success(`Added to ${client && "record" in client ? client.record.label : "the client"}`);
    });

  const retry = () =>
    start(async () => {
      const r = await retryContractImport(row.id);
      if (!r.ok) toast.error(r.error);
    });

  const remove = () => {
    if (!confirm(`Remove ${row.file.name} from the import? The uploaded file is deleted too.`)) return;
    start(async () => {
      const r = await removeContractImport(row.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data.fileDeleted ? "Removed" : "Removed from the import. The file stays in the Contracts folder.");
    });
  };

  return (
    <li className="rounded-lg border border-line bg-surface p-4" aria-busy={readingNow || pending}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <a href={`/api/files/${row.file.id}`} target="_blank" rel="noopener" className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-medium text-primary hover:underline">
          <DocumentTextIcon className="size-4 shrink-0 text-faint" aria-hidden />
          <span className="truncate">{row.file.name}</span>
          <ArrowTopRightOnSquareIcon className="size-3.5 shrink-0 text-faint" aria-hidden />
        </a>
        <span className="text-[12px] text-muted">{formatBytes(row.file.size)}</span>
        {readingNow ? (
          <StatusBadge tone="info" icon={<Spinner className="size-3" />}>
            Reading
          </StatusBadge>
        ) : row.status === "failed" ? (
          <StatusBadge tone="error">Couldn&apos;t read</StatusBadge>
        ) : row.confidence ? (
          <StatusBadge tone={confidenceTone[row.confidence] ?? "neutral"}>{row.clientId ? confidenceLabel[row.confidence] : "Needs a client"}</StatusBadge>
        ) : null}
        {canEdit ? (
          <div className="ml-auto flex items-center gap-1">
            {!readingNow ? (
              <Button size="icon-sm" variant="ghost" onClick={retry} disabled={pending} aria-label={`Read ${row.file.name} again`} title="Read again">
                <ArrowPathIcon />
              </Button>
            ) : null}
            <Button size="icon-sm" variant="ghost" className="text-error hover:text-error" onClick={remove} disabled={pending} aria-label={`Remove ${row.file.name}`} title="Remove">
              <TrashIcon />
            </Button>
            <Button size="sm" variant="primary" onClick={add} disabled={locked || pending || !!missing} title={missing ?? undefined}>
              Add to client
            </Button>
          </div>
        ) : null}
      </div>
      {row.status === "failed" && row.error ? <p className="mb-3 text-[13px] text-error">{row.error}</p> : null}
      {row.reason && !readingNow ? <p className="mb-3 text-[13px] text-secondary">{row.reason}</p> : null}
      <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="Client" className="lg:col-span-2">
          {(p) =>
            locked ? (
              <Input {...p} value={client && "record" in client ? client.record.label : ""} readOnly placeholder={readingNow ? "Reading…" : "None"} />
            ) : (
              <RecordPicker
                id={p.id}
                kind="client"
                allowCreate={false}
                value={client}
                onChange={(v) => {
                  setClient(v);
                  save({ clientId: v && "record" in v ? v.record.id : null });
                }}
              />
            )
          }
        </Field>
        <Field label="Product line">
          {(p) => (
            <Select
              {...p}
              value={productLine}
              onChange={(e) => {
                const v = e.target.value as ProductFamily | "";
                setProductLine(v);
                save({ productLine: v || null });
              }}
            >
              <option value="">Pick one</option>
              {productFamilies.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Contract name" className="lg:col-span-3">
          {(p) => <Input {...p} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} onBlur={() => name !== (row.name ?? "") && save({ name })} placeholder="CoRecruit group coaching agreement" />}
        </Field>
        <Field label="Signed">
          {(p) => (
            <Input
              {...p}
              type="date"
              value={signedOn}
              onChange={(e) => {
                setSignedOn(e.target.value);
                save({ signedOn: e.target.value || null });
              }}
            />
          )}
        </Field>
        <Field label="Starts" optional>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={startsOn}
              onChange={(e) => {
                setStartsOn(e.target.value);
                save({ startsOn: e.target.value || null });
              }}
            />
          )}
        </Field>
        <Field label="Ends" optional>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={endsOn}
              onChange={(e) => {
                setEndsOn(e.target.value);
                save({ endsOn: e.target.value || null });
              }}
            />
          )}
        </Field>
        <Field label="Terms" optional className="sm:col-span-2 lg:col-span-3">
          {(p) => <Textarea {...p} rows={2} className="min-h-9" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (row.notes ?? "") && save({ notes: notes || null })} placeholder="Price, term, renewal" />}
        </Field>
        <div className="flex items-end pb-2 sm:col-span-2 lg:col-span-6">
          <Checkbox
            label="Active: this contract is in force"
            checked={active}
            onChange={(e) => {
              setActive(e.target.checked);
              save({ active: e.target.checked });
            }}
          />
        </div>
      </fieldset>
    </li>
  );
}

/** What's been added, with the client each went to. */
function AddedList({ rows }: { rows: ContractImportRow[] }) {
  const { workspace } = useApp();
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13.5px]">
          <span className="min-w-0 flex-1 basis-56">
            <span className="block truncate font-medium text-primary">{r.name}</span>
            <span className="block truncate text-[12px] text-muted">{r.file.name}</span>
          </span>
          {r.productLine ? <ProductLineBadges lines={[r.productLine]} /> : null}
          <span className="w-36 text-[12.5px] whitespace-nowrap text-secondary tabular-nums">{r.signedOn ? `Signed ${formatDateOnly(r.signedOn, workspace.timezone)}` : "No signed date"}</span>
          {r.clientId ? (
            <Link href={`/clients/${r.clientId}`} className="w-48 truncate font-medium text-accent hover:underline">
              {r.clientName}
            </Link>
          ) : (
            <span className="w-48 text-muted">Client deleted</span>
          )}
        </li>
      ))}
    </ul>
  );
}
