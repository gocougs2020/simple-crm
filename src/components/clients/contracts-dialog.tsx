"use client";

import clsx from "clsx";
import { useRef, useState, useTransition } from "react";
import { ArrowTopRightOnSquareIcon, ArrowUpTrayIcon, ChevronDownIcon, DocumentIcon, LinkIcon, PlusIcon } from "@heroicons/react/20/solid";
import { addClientContract, deleteClientContract, updateClientContract } from "@/actions/clients";
import { useApp } from "@/components/app-context";
import { uploadFile } from "@/components/files/upload";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { toast } from "@/components/ui/toast";
import type { ClientContract } from "@/lib/crm/records";
import { formatBytes, formatDateOnly, formatDay } from "@/lib/format";
import { productFamilies, type ProductFamily } from "@/lib/product-rules";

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
 * Every contract a client has, grouped by product line, in one dialog. Each
 * is a row that opens in place, one at a time, so going from one product's
 * contract to another's never means closing the dialog. It opens on the
 * contract of the line that was clicked. Editors can add one (a link, usually
 * to Dropbox, or an uploaded file), change it, mark it active or inactive,
 * and remove it.
 */
export function ContractsDialog({ clientId, line, lines, contracts, onClose }: { clientId: string; /** The product line whose contract was asked for. */ line: ProductFamily; /** The client's product lines, in the order the card shows them. */ lines: ProductFamily[]; contracts: ClientContract[]; onClose: () => void }) {
  const { canEdit, workspace, member } = useApp();
  const tz = workspace.timezone;
  const of = (f: ProductFamily) => contracts.filter((c) => c.productLine === f);
  // The open one is held by id: marking it inactive reorders the list, and it must stay open.
  const [open, setOpen] = useState<string | null>(of(line)[0]?.id ?? null);
  // Straight to the form when the line that was clicked has nothing to show yet. Cancelling that closes the dialog; cancelling a form opened from the list goes back to the list.
  const [mode, setMode] = useState<{ kind: "view" } | { kind: "add"; line: ProductFamily; fromList: boolean } | { kind: "edit"; id: string }>(of(line).length || !canEdit ? { kind: "view" } : { kind: "add", line, fromList: false });
  const [pending, start] = useTransition();
  // A line taken off the client keeps its contracts, so they still show.
  const groups = [...lines, ...productFamilies.filter((f) => !lines.includes(f) && of(f).length)];

  const setActive = (c: ClientContract, active: boolean) =>
    start(async () => {
      const r = await updateClientContract(c.id, { active });
      if (!r.ok) toast.error(r.error);
    });

  const remove = (c: ClientContract) => {
    if (!confirm(`Remove ${c.name} from this client?${c.file ? " The uploaded file stays in the client's files." : ""}`)) return;
    start(async () => {
      const r = await deleteClientContract(c.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Contract removed");
      setOpen(null);
    });
  };

  const editing = mode.kind === "edit" ? contracts.find((c) => c.id === mode.id) : null;
  if (mode.kind === "add" || editing)
    return (
      <ContractForm
        clientId={clientId}
        line={editing ? editing.productLine : (mode as { line: ProductFamily }).line}
        contract={editing ?? null}
        onCancel={() => (mode.kind === "add" && !mode.fromList ? onClose() : setMode({ kind: "view" }))}
        onSaved={(id) => {
          setOpen(id);
          setMode({ kind: "view" });
        }}
      />
    );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Contracts" size="md">
      <div className="flex flex-col gap-5">
        {groups.map((f) => {
          const list = of(f);
          return (
            <section key={f} aria-label={`${f} contracts`}>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <h3 className="text-label">{f}</h3>
                {canEdit ? (
                  <Button size="sm" variant="ghost" className="-mr-2 h-7" onClick={() => setMode({ kind: "add", line: f, fromList: true })} aria-label={`Add a ${f} contract`}>
                    <PlusIcon />
                    Add contract
                  </Button>
                ) : null}
              </div>
              {list.length ? (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {list.map((c) => {
                    const on = c.id === open;
                    return (
                      <li key={c.id}>
                        <button type="button" aria-expanded={on} aria-controls={`contract-${c.id}`} onClick={() => setOpen(on ? null : c.id)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left hover:bg-sunken">
                          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-primary">{c.name}</span>
                          <StatusBadge tone={c.active ? "success" : "neutral"}>{c.active ? "Active" : "Inactive"}</StatusBadge>
                          <ChevronDownIcon className={clsx("size-4 shrink-0 text-faint transition-transform", on && "rotate-180")} aria-hidden />
                        </button>
                        {on ? (
                          <div id={`contract-${c.id}`} className="flex flex-col gap-4 px-3 pt-1 pb-3">
                            {c.url ? (
                              <a href={c.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 hover:bg-sunken">
                                <LinkIcon className="size-4 shrink-0 text-faint" aria-hidden />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[13.5px] font-medium text-primary">Open contract</span>
                                  <span className="block truncate text-[12px] text-muted">{hostOf(c.url)}</span>
                                </span>
                                <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
                              </a>
                            ) : c.file ? (
                              <a href={`/api/files/${c.file.id}`} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 hover:bg-sunken">
                                <DocumentIcon className="size-4 shrink-0 text-faint" aria-hidden />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-[13.5px] font-medium text-primary">{c.file.name}</span>
                                  <span className="block text-[12px] text-muted">Uploaded file · {formatBytes(c.file.size)}</span>
                                </span>
                                <ArrowTopRightOnSquareIcon className="size-4 shrink-0 text-faint" aria-hidden />
                              </a>
                            ) : (
                              <p className="rounded-lg border border-warning-border bg-warning-surface px-3 py-2.5 text-[13px] text-warning">The uploaded file was deleted.{canEdit ? " Edit the contract to upload it again or add a link." : ""}</p>
                            )}
                            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px] sm:grid-cols-3">
                              <div>
                                <dt className="text-muted">Signed</dt>
                                <dd className="text-primary">{c.signedOn ? formatDateOnly(c.signedOn, tz) : "Not set"}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Starts</dt>
                                <dd className="text-primary">{c.startsOn ? formatDateOnly(c.startsOn, tz) : "Not set"}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Ends</dt>
                                <dd className="text-primary">{c.endsOn ? formatDateOnly(c.endsOn, tz) : "Not set"}</dd>
                              </div>
                              {c.notes ? (
                                <div className="col-span-2 sm:col-span-3">
                                  <dt className="text-muted">Notes</dt>
                                  <dd className="whitespace-pre-line text-primary">{c.notes}</dd>
                                </div>
                              ) : null}
                            </dl>
                            <p className="text-[12px] text-faint" suppressHydrationWarning>
                              Added by {member(c.createdBy)?.name ?? "someone"} · {formatDay(c.createdAt, tz)}
                            </p>
                            {canEdit ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <Switch checked={c.active} onChange={(active) => setActive(c, active)} disabled={pending} label="Active" />
                                <Button size="sm" variant="ghost" className="ml-auto text-error hover:text-error" disabled={pending} onClick={() => remove(c)}>
                                  Remove
                                </Button>
                                <Button size="sm" onClick={() => setMode({ kind: "edit", id: c.id })}>
                                  Edit
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-[13px] text-faint">No contract yet</p>
              )}
            </section>
          );
        })}
      </div>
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
  const [signedOn, setSignedOn] = useState(contract?.signedOn ?? "");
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
      const fields = { name, ...from, active, signedOn: signedOn || null, startsOn: startsOn || null, endsOn: endsOn || null, notes: notes || null };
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
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Name" className="sm:col-span-3">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Services agreement 2026" maxLength={160} />}
        </Field>
        <div className="flex flex-col gap-1.5 sm:col-span-3">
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
        <Field label="Signed" optional>
          {(p) => <Input {...p} type="date" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />}
        </Field>
        <Field label="Starts" optional>
          {(p) => <Input {...p} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}
        </Field>
        <Field label="Ends" optional>
          {(p) => <Input {...p} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />}
        </Field>
        <Field label="Notes" optional className="sm:col-span-3">
          {(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Term, renewal, anything worth knowing at a glance" />}
        </Field>
        <div className="sm:col-span-3">
          <Switch checked={active} onChange={setActive} label={active ? "Active: this contract is in force" : "Inactive: this contract isn't in force"} />
        </div>
      </div>
    </Dialog>
  );
}
