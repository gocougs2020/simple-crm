"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { addSampleData, updateWorkspace } from "@/actions/settings";
import { useApp } from "@/components/app-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { toast } from "@/components/ui/toast";
import { Section } from "./nav";

const currencies = ["USD", "CAD", "EUR", "GBP", "AUD", "NZD", "MXN", "JPY", "INR", "CHF", "SEK", "BRL", "ZAR", "SGD"];

export function WorkspaceSettings({ canAddSample, canUpload }: { canAddSample: boolean; canUpload: boolean }) {
  const { workspace, workspaceTimezone } = useApp();
  const router = useRouter();
  const [name, setName] = useState(workspace.name);
  const [currency, setCurrency] = useState(workspace.currency);
  const [timezone, setTimezone] = useState(workspaceTimezone);
  const [pending, start] = useTransition();
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  return (
    <>
      <Section title="Workspace" description="The time zone decides what “today” and “overdue” mean for the whole team.">
        <form
          className="grid gap-4 p-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await updateWorkspace({ name, currency, timezone });
              if (r.ok) toast.success("Workspace saved");
              else toast.error(r.error);
            });
          }}
        >
          <Field label="Company name" className="sm:col-span-2">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} required />}
          </Field>
          <Field label="Currency" hint="Client values and prices use this currency.">
            {(p) => (
              <Select id={p.id} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Time zone">
            {(p) => (
              <Select id={p.id} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" variant="primary" loading={pending}>
              Save
            </Button>
          </div>
        </form>
      </Section>
      <Section title="Logo and icon" description="Brand the app for your team. Without them, it shows the company name and its first letter.">
        <div className="divide-y divide-line">
          <LookImage
            kind="logo"
            label="Logo"
            hint="Wide, on a light background: the sidebar, the phone's top bar and the sign-in page. PNG, JPEG or WebP, under 2 MB."
            url={workspace.logo}
            accept="image/png,image/jpeg,image/webp"
            canUpload={canUpload}
          />
          <LookImage
            kind="icon"
            label="App icon"
            hint="Square, at least 512 × 512: the browser tab, the Home Screen and the installed app. PNG or JPEG, under 2 MB. Browsers can take an hour to show a new one."
            url={workspace.icon}
            accept="image/png,image/jpeg"
            canUpload={canUpload}
          />
        </div>
      </Section>
      {canAddSample ? (
        <Section title="Sample data" description="Local development only. Adds a few organizations, people, clients in each category with their Stripe billing, and activities so you can try things out.">
          <div className="p-5">
            <Button
              variant="outline"
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await addSampleData();
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(`Added ${r.data.people} people with their organizations, clients and activity`);
                  router.push("/clients");
                })
              }
            >
              Add sample data
            </Button>
          </div>
        </Section>
      ) : null}
    </>
  );
}

/** One of the app's images: what it shows now, and uploading or removing it (/api/brand/app). */
function LookImage({ kind, label, hint, url, accept, canUpload }: { kind: "logo" | "icon"; label: string; hint: string; url: string | null; accept: string; canUpload: boolean }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const send = async (init: RequestInit, done: string) => {
    setBusy(true);
    try {
      const res = await fetch(init.method === "DELETE" ? `/api/brand/app?kind=${kind}` : "/api/brand/app", init);
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return void toast.error(json.error ?? `Couldn't change the ${label.toLowerCase()}. Try again.`);
      toast.success(done);
      router.refresh();
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  const upload = (f: File) => {
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", f);
    return send({ method: "POST", body: form }, `${label} updated`);
  };
  return (
    <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
      <div className={clsx("flex shrink-0 items-center justify-center rounded-md border border-line bg-canvas", kind === "logo" ? "h-14 w-full sm:w-56" : "size-14")}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- an uploaded image of unknown size, served as is
          <img src={url} alt={`Current ${label.toLowerCase()}`} className={kind === "logo" ? "h-8 max-w-[90%] object-contain" : "size-12 rounded-md object-contain"} />
        ) : (
          <span className="text-[12.5px] text-muted">None yet</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-primary">{label}</p>
        <p className="mt-0.5 text-[12.5px] text-muted">{canUpload ? hint : "Connect Vercel Blob to upload images."}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <input ref={file} type="file" accept={accept} hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        {url ? (
          <Button variant="ghost" disabled={busy} onClick={() => send({ method: "DELETE" }, `${label} removed`)}>
            Remove
          </Button>
        ) : null}
        <Button variant="outline" loading={busy} disabled={!canUpload} onClick={() => file.current?.click()}>
          {url ? "Replace" : "Upload"}
        </Button>
      </div>
    </div>
  );
}
