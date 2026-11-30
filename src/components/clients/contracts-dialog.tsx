"use client";

import clsx from "clsx";
import { useRef, useState, useTransition } from "react";
import { ArrowTopRightOnSquareIcon, ArrowUpTrayIcon, DocumentIcon, LinkIcon, PlusIcon } from "@heroicons/react/20/solid";
import { addClientContract, deleteClientContract, updateClientContract } from "@/actions/clients";
import { useApp } from "@/components/app-context";
import { uploadFile } from "@/components/files/upload";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { toast } from "@/components/ui/toast";
import type { ClientContract } from "@/lib/crm/records";
import { formatBytes, formatDateOnly, formatDay } from "@/lib/format";
import type { ProductFamily } from "@/lib/product-rules";

/** On or off, with its label beside it. */
function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={clsx("inline-flex items-center gap-2 text-[13px] text-secondary select-none", disabled ? "opacity-60" : "cursor-pointer")}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx("relative h-5 w-9 shrink-0 rounded-full border transition-colors", checked ? "border-accent bg-accent" : "border-line-strong bg-sunken")}
      >
        <span className={clsx("absolute top-0.5 size-3.5 rounded-full bg-surface shadow-sm transition-[left]", checked ? "left-[1.125rem]" : "left-0.5")} />
      </button>
      {label}
    </label>
  );
}

/** "dropbox.com" from a contract's link, for showing where it goes. */
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/**
 * The contracts for one of a client's product lines. Shows one at a time,
 * with a picker to switch between them when there are several. Editors can
 * add one (a link, usually to Dropbox, or an uploaded file), change it, mark
 * it active or inactive, and remove it.
 */
export function ContractsDialog({ clientId, line, contracts, onClose }: { clientId: string; line: ProductFamily; contracts: ClientContract[]; onClose: () => void }) {
  const { canEdit, workspace, member } = useApp();
  const tz = workspace.timezone;
  // The one shown is held by id from the start: marking it inactive reorders the list, and the dialog must stay on it.
  const [picked, setPicked] = useState<string | null>(contracts[0]?.id ?? null);
  // Straight to the form when there's nothing to show yet.
  const [mode, setMode] = useState<"view" | "add" | "edit">(contracts.length || !canEdit ? "view" : "add");
  const [pending, start] = useTransition();
  const current = contracts.find((c) => c.id === picked) ?? contracts[0] ?? null;

  const setActive = (active: boolean) =>
    current &&
    start(async () => {
      const r = await updateClientContract(current.id, { active });
      if (!r.ok) toast.error(r.error);
    });

  const remove = () => {
    if (!current || !confirm(`Remove ${current.name} from this client?${current.file ? " The uploaded file stays in the client's files." : ""}`)) return;
    start(async () => {
      const r = await deleteClientContract(current.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Contract removed");
      setPicked(null);
    });
  };

  if (mode !== "view")
    return (
      <ContractForm
        clientId={clientId}
        line={line}
        contract={mode === "edit" ? current : null}
        onCancel={() => (contracts.length ? setMode("view") : onClose())}
        onSaved={(id) => {
          setPicked(id);
          setMode("view");
        }}
      />
    );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${line} contract`}
      size="md"
      footer={
        canEdit ? (
          <>
            {current ? (
              <Button variant="ghost" className="mr-auto text-error hover:text-error" disabled={pending} onClick={remove}>
                Remove
              </Button>
            ) : null}
            <Button onClick={() => setMode("add")}>
              <PlusIcon />
              Add contract
            </Button>
            {current ? (
              <Button variant="primary" onClick={() => setMode("edit")}>
                Edit
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {!current ? (
        <p className="py-2 text-[13.5px] text-muted">No contract is attached to {line} yet.{canEdit ? " Add one as a link or an uploaded file." : ""}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {contracts.length > 1 ? (
            <Field label="Contract" hint={`${contracts.length} contracts for ${line}. Pick one to see it.`}>
              {(p) => (
                <Select {...p} value={current.id} onChange={(e) => setPicked(e.target.value)}>
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.active ? "" : " (inactive)"}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[15px] font-semibold text-primary">{current.name}</span>
              <StatusBadge tone={current.active ? "success" : "neutral"}>{current.active ? "Active" : "Inactive"}</StatusBadge>
            </span>
            {canEdit ? <Switch checked={current.active} onChange={setActive} disabled={pending} label="Active" /> : null}
          </div>
          {current.url ? (
            <a href={current.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 hover:bg-sunken">
              <LinkIcon className="size-4 shrink-0 text-faint" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium text-primary">Open contract</span>
                <span className="block truncate text-[12px] text-muted">{hostOf(current.url)}</span>
              </span>
              <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
            </a>
          ) : current.file ? (
            <a href={`/api/files/${current.file.id}`} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 hover:bg-sunken">
              <DocumentIcon className="size-4 shrink-0 text-faint" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-primary">{current.file.name}</span>
                <span className="block text-[12px] text-muted">Uploaded file · {formatBytes(current.file.size)}</span>
              </span>
              <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
            </a>
          ) : (
            <p className="rounded-lg border border-warning-border bg-warning-surface px-3 py-2.5 text-[13px] text-warning">The uploaded file was deleted.{canEdit ? " Edit the contract to upload it again or add a link." : ""}</p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
            <div>
              <dt className="text-muted">Starts</dt>
              <dd className="text-primary">{current.startsOn ? formatDateOnly(current.startsOn, tz) : "Not set"}</dd>
            </div>
            <div>
              <dt className="text-muted">Ends</dt>
              <dd className="text-primary">{current.endsOn ? formatDateOnly(current.endsOn, tz) : "Not set"}</dd>
            </div>
            {current.notes ? (
              <div className="col-span-2">
                <dt className="text-muted">Notes</dt>
                <dd className="whitespace-pre-line text-primary">{current.notes}</dd>
              </div>
            ) : null}
          </dl>
          <p className="text-[12px] text-faint" suppressHydrationWarning>
            Added by {member(current.createdBy)?.name ?? "someone"} · {formatDay(current.createdAt, tz)}
          </p>
        </div>
      )}
    </Dialog>
  );
}

function ContractForm({ clientId, line, contract, onCancel, onSaved }: { clientId: string; line: ProductFamily; contract: ClientContract | null; onCancel: () => void; onSaved: (id: string) => void }) {
  const { services } = useApp();
  const [name, setName] = useState(contract?.name ?? "");
  const [source, setSource] = useState<"link" | "file">(contract && !contract.url ? "file" : "link");
  const [url, setUrl] = useState(contract?.url ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [active, setActive] = useState(contract?.active ?? true);
  const [startsOn, setStartsOn] = useState(contract?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(contract?.endsOn ?? "");
  const [notes, setNotes] = useState(contract?.notes ?? "");
  const [pending, start] = useTransition();
  const picker = useRef<HTMLInputElement>(null);
  const kept = contract?.file ?? null;

  const save = () =>
    start(async () => {
      if (!name.trim()) return void toast.error("Enter a name for the contract.");
      let from: { url: string; fileId: null } | { url: null; fileId: string };
      if (source === "link") {
        if (!url.trim()) return void toast.error("Paste the contract's link.");
        from = { url: url.trim(), fileId: null };
      } else if (file) {
        try {
          // The upload goes on the client, so it's in its files too.
          from = { url: null, fileId: await uploadFile(file, { clientId }, services.blob, setPct) };
        } catch (err) {
          setPct(null);
          return void toast.error((err as Error).message);
        }
        setPct(null);
      } else if (kept) from = { url: null, fileId: kept.id };
      else return void toast.error("Choose the contract to upload.");
      const fields = { name, ...from, active, startsOn: startsOn || null, endsOn: endsOn || null, notes: notes || null };
      if (contract) {
        const r = await updateClientContract(contract.id, fields);
        if (!r.ok) return void toast.error(r.error);
        toast.success("Contract saved");
        return onSaved(contract.id);
      }
      const r = await addClientContract(clientId, { productLine: line, ...fields });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Contract added");
      onSaved(r.data.id);
    });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onCancel()}
      title={contract ? `Edit ${line} contract` : `Add a ${line} contract`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={save}>
            {pct !== null ? `Uploading ${pct}%` : contract ? "Save" : "Add contract"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Services agreement 2026" maxLength={160} />}
        </Field>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-label" id="contract-source">
            Contract
          </span>
          <div role="radiogroup" aria-labelledby="contract-source" className="inline-flex self-start rounded-md border border-line bg-sunken p-0.5">
            {(["link", "file"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={source === s}
                onClick={() => setSource(s)}
                className={clsx("inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] font-medium transition-colors", source === s ? "bg-surface text-primary shadow-sm" : "text-muted hover:text-secondary")}
              >
                {s === "link" ? <LinkIcon className="size-3.5" aria-hidden /> : <ArrowUpTrayIcon className="size-3.5" aria-hidden />}
                {s === "link" ? "Link" : "Upload"}
              </button>
            ))}
          </div>
          {source === "link" ? (
            <Input type="url" inputMode="url" aria-label="Link to the contract" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.dropbox.com/…" />
          ) : (
            <div className="flex items-center gap-2">
              <input ref={picker} type="file" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Button size="sm" onClick={() => picker.current?.click()} disabled={pending}>
                <ArrowUpTrayIcon />
                {file || kept ? "Replace file" : "Choose file"}
              </Button>
              <span className="min-w-0 truncate text-[13px] text-secondary">{file ? `${file.name} · ${formatBytes(file.size)}` : kept ? kept.name : "PDF, Word or any other file"}</span>
            </div>
          )}
          <p className="text-fine">{source === "link" ? "Paste the link to the contract, like a Dropbox share link." : "The file is also added to this client's files."}</p>
        </div>
        <Field label="Starts" optional>
          {(p) => <Input {...p} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}
        </Field>
        <Field label="Ends" optional>
          {(p) => <Input {...p} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />}
        </Field>
        <Field label="Notes" optional className="sm:col-span-2">
          {(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Term, renewal, anything worth knowing at a glance" />}
        </Field>
        <div className="sm:col-span-2">
          <Switch checked={active} onChange={setActive} label={active ? "Active: this contract is in force" : "Inactive: this contract isn't in force"} />
        </div>
      </div>
    </Dialog>
  );
}
