"use client";

import clsx from "clsx";
import { useState, useTransition } from "react";
import { ChevronRightIcon, PlusIcon } from "@heroicons/react/20/solid";
import { saveProductDescription, setProductArchived } from "@/actions/settings";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/field";
import { toast } from "@/components/ui/toast";
import { Section } from "./nav";

export type ProductRow = { name: string; description: string | null; clients: number; inStripe: boolean; archived: boolean };

const onIt = (n: number) => (n ? `${n.toLocaleString()} ${n === 1 ? "client" : "clients"} on it now` : "No clients on it now");

/**
 * What the workspace sells is what Stripe bills for: each product in the
 * connected accounts' subscriptions, by name. Here the team says what each
 * one delivers ("ThirdPool Advanced": the benchmarks we commit to). The
 * description shows wherever the product does, behind an info icon, and the
 * agent reads it. A product no client is on can be archived: it's no longer
 * offered, so it's tucked away under the list and the agent is told so.
 */
export function ServiceSettings({ products, stripe }: { products: ProductRow[]; stripe: boolean }) {
  const [editing, setEditing] = useState<ProductRow | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // An archived product someone subscribed to again stays in sight, marked, until it's restored.
  const listed = products.filter((p) => !p.archived || p.clients > 0);
  const archived = products.filter((p) => p.archived && !p.clients);
  return (
    <>
      <Section
        title="Services"
        description="What clients have comes from their Stripe subscriptions. Say what each product delivers: the description shows when someone hovers the info icon next to it, and the agent reads it. Archive a product once no clients are on it and it's no longer offered."
        action={
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            <PlusIcon />
            Describe a product
          </Button>
        }
      >
        {listed.length ? (
          <ProductList products={listed} onOpen={setEditing} />
        ) : (
          <p className="px-4 py-6 text-center text-[13px] text-muted">
            {archived.length
              ? "Every product is archived. Show the archived ones below to restore one."
              : stripe
                ? "No products in Stripe yet. Once clients subscribe, each product shows here to describe."
                : "Stripe isn't connected, so there are no products to list. You can still describe a product by its Stripe name."}
          </p>
        )}
      </Section>
      {archived.length ? (
        <section className="-mt-5 mb-8">
          <button
            type="button"
            className="flex items-center gap-1 text-[13px] text-muted hover:text-primary"
            aria-expanded={showArchived}
            aria-controls="archived-services"
            onClick={() => setShowArchived((v) => !v)}
          >
            <ChevronRightIcon className={clsx("size-4 transition-transform", showArchived && "rotate-90")} aria-hidden />
            {showArchived ? "Hide" : "Show"} archived ({archived.length.toLocaleString()})
          </button>
          {showArchived ? (
            <div id="archived-services" className="mt-2 rounded-xl border border-line bg-surface">
              <ProductList products={archived} onOpen={setEditing} />
            </div>
          ) : null}
        </section>
      ) : null}
      {editing ? <ProductDialog product={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function status(p: ProductRow) {
  if (p.archived) return p.clients ? `Archived, but ${onIt(p.clients).replace(" now", "")} again` : "Archived. Not offered, and no clients are on it";
  return p.inStripe ? onIt(p.clients) : "Not in Stripe yet";
}

function ProductList({ products, onOpen }: { products: ProductRow[]; onOpen: (p: ProductRow) => void }) {
  return (
    <ul className="divide-y divide-line">
      {products.map((p) => (
        <li key={p.name}>
          <button type="button" className="w-full px-4 py-2.5 text-left hover:bg-sunken/60" onClick={() => onOpen(p)} aria-label={`Open ${p.name}`}>
            <span className="flex flex-wrap items-center gap-2">
              <Tag className={clsx(p.archived && "text-muted")}>{p.name}</Tag>
              <span className="text-[12px] text-muted tabular-nums">{status(p)}</span>
            </span>
            <span className={clsx("mt-1 block text-[12.5px] whitespace-pre-line", p.description ? "text-secondary" : "text-faint")}>{p.description ?? "No description yet. Add what this product delivers."}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ProductDialog({ product, onClose }: { product: ProductRow | null; onClose: () => void }) {
  // A product Stripe has keeps Stripe's name; one described ahead of time can be renamed to match.
  const fixedName = !!product?.inStripe;
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [pending, start] = useTransition();
  const [archiving, startArchive] = useTransition();
  const busy = pending || archiving;
  const archive = (to: boolean) =>
    startArchive(async () => {
      const r = await setProductArchived(product!.name, to);
      if (!r.ok) return void toast.error(r.error);
      toast.success(to ? `${r.data.name} archived. It's under Show archived if you need it back.` : `${r.data.name} restored`);
      onClose();
    });
  // A product with a saved row (a description, or only that it's archived) is saved under its current name, so a rename moves the row.
  const save = (text: string) =>
    start(async () => {
      const r = await saveProductDescription(product && (product.description || product.archived) ? product.name : null, { name, description: text });
      if (!r.ok) return void toast.error(r.error);
      toast.success(text.trim() ? `${r.data.name} described` : `${r.data.name}'s description removed`);
      onClose();
    });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={product ? product.name : "Describe a product"}
      description={product ? (product.archived ? status(product) : product.inStripe ? onIt(product.clients) : "Not in any Stripe subscription yet.") : "Use the product's name exactly as it is in Stripe. Capital letters don't matter."}
      size="md"
      footer={
        <>
          <span className="mr-auto flex flex-wrap items-center gap-1">
            {product?.description ? (
              <Button variant="ghost" className="text-error" disabled={busy} onClick={() => save("")}>
                Remove description
              </Button>
            ) : null}
            {product?.archived ? (
              <Button variant="ghost" loading={archiving} disabled={pending} onClick={() => archive(false)}>
                Restore
              </Button>
            ) : product && !product.clients ? (
              <Button variant="ghost" loading={archiving} disabled={pending} onClick={() => archive(true)}>
                Archive
              </Button>
            ) : product ? (
              <span className="px-2 text-[12px] text-muted">Archive it once no clients are on it.</span>
            ) : null}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => save(description)} disabled={archiving || !name.trim() || !description.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {fixedName ? null : (
          <Field label="Stripe product name">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={200} placeholder="ThirdPool Advanced" autoComplete="off" />}
          </Field>
        )}
        <Field label="What it delivers" hint="The benchmarks, scope and commitments that come with it. Shown behind the info icon next to the product, and read by the agent.">
          {(p) => <Textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} rows={6} maxLength={2000} autoFocus={fixedName} placeholder="Weekly shortlist of five vetted candidates. First interviews within 14 days, a hire within 45." />}
        </Field>
      </div>
    </Dialog>
  );
}
