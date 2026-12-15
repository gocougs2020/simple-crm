"use client";

import clsx from "clsx";
import { Fragment, useState, useTransition } from "react";
import { ClockIcon, ExclamationCircleIcon, InformationCircleIcon } from "@heroicons/react/16/solid";
import { useApp } from "@/components/app-context";
import { Tag } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/menu";
import { updateClient } from "@/actions/clients";
import { SideCard } from "@/components/records/inline-field";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { productFamilies, type ProductFamily } from "@/lib/product-rules";
import type { ClientContract } from "@/lib/crm/records";
import type { UpcomingCharge } from "@/lib/stripe/rules";
import { money, shortDay } from "./billing-shared";
import { ContractsDialog } from "./contracts-dialog";

/**
 * The info icon beside a Stripe product's name: what the team says it
 * delivers (Settings → Services), on hover or keyboard focus. Nothing when
 * nobody described it.
 */
export function ProductInfo({ name, className }: { name: string; className?: string }) {
  const { productDescription } = useApp();
  const description = productDescription(name);
  if (!description) return null;
  return (
    <Tooltip content={<span className="block whitespace-pre-line">{description}</span>}>
      <button
        type="button"
        // Inside a clickable row: showing the description doesn't open the record.
        onClick={(e) => e.stopPropagation()}
        className={clsx("inline-flex shrink-0 rounded-full p-0.5 align-[-3px] text-faint hover:text-primary focus-visible:text-primary", className)}
        aria-label={`What ${name} delivers: ${description}`}
      >
        <InformationCircleIcon className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}

/** A Stripe product a client is billed for, as a chip, with its info icon. */
export function ProductTag({ name, className }: { name: string; className?: string }) {
  const { productDescription } = useApp();
  return (
    <Tag className={clsx(productDescription(name) && "pr-1", className)}>
      {name}
      <ProductInfo name={name} className="-my-1" />
    </Tag>
  );
}

/** Products as running text ("ThirdPool Advanced, CoRecruit"), each with its info icon. */
export function ProductNames({ names }: { names: string[] }) {
  return (
    <>
      {names.map((n, i) => (
        <Fragment key={`${n}-${i}`}>
          {i ? ", " : null}
          {n}
          <ProductInfo name={n.replace(/ × \d+$/, "")} className="ml-0.5" />
        </Fragment>
      ))}
    </>
  );
}

// Written out in full so Tailwind finds every class.
const lineTones: Record<ProductFamily, string> = {
  TalentScout: "bg-product-talentscout-surface text-product-talentscout border-product-talentscout-border",
  CoRecruit: "bg-product-corecruit-surface text-product-corecruit border-product-corecruit-border",
  ThirdPool: "bg-product-thirdpool-surface text-product-thirdpool border-product-thirdpool-border",
  HiringCenter: "bg-product-hiringcenter-surface text-product-hiringcenter border-product-hiringcenter-border",
  VRA: "bg-product-vra-surface text-product-vra border-product-vra-border",
};

const badge = "inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-[11.5px] leading-none font-semibold whitespace-nowrap";

/** A client's product lines (TalentScout, CoRecruit…) as badges in each line's color, in a row that wraps. Nothing when there are none. */
export function ProductLineBadges({ lines, className }: { lines: readonly ProductFamily[]; className?: string }) {
  if (!lines.length) return null;
  return (
    <span className={clsx("flex flex-wrap gap-1", className)}>
      {lines.map((f) => (
        <span key={f} className={clsx(badge, lineTones[f])}>
          {f}
        </span>
      ))}
    </span>
  );
}

const contractLink = "ml-auto shrink-0 font-medium text-accent underline underline-offset-2 hover:decoration-2";

/** What a product line's row says Stripe bills next: "Dec 15 · $1,200", with what kind of charge it is. */
function NextCharge({ charge, unread }: { charge: UpcomingCharge | undefined; unread?: boolean }) {
  if (!charge) return <span className="text-faint">{unread ? "Couldn't check Stripe" : "Nothing scheduled"}</span>;
  const { overdue } = charge;
  const amount = charge.amount == null ? "usage based" : `${money(charge.amount, charge.currency)}${charge.partial ? " + usage" : ""}`;
  const lead = charge.kind === "invoice" ? (overdue ? "Invoice overdue " : charge.undated ? "Invoice from " : "Invoice due ") : charge.kind === "scheduled" ? "Starts " : "";
  const about =
    charge.kind === "invoice"
      ? "An invoice from Stripe that hasn't been paid yet."
      : charge.kind === "scheduled"
        ? "A subscription scheduled in Stripe that hasn't started yet."
        : "The next charge of their subscription in Stripe. An estimate: tax, proration and credits aren't counted.";
  return (
    <Tooltip content={about}>
      <span tabIndex={0} className={clsx("inline-flex items-start gap-1 rounded-sm tabular-nums", overdue ? "text-error" : "text-secondary")} suppressHydrationWarning>
        {/* The words say it too: red for an overdue invoice, a gray clock for what's coming. */}
        {overdue ? <ExclamationCircleIcon className="mt-px size-4 shrink-0 text-error" aria-hidden /> : <ClockIcon className="mt-px size-4 shrink-0 text-faint" aria-hidden />}
        <span>
          {lead}
          {shortDay(charge.at)} · {amount}
        </span>
      </span>
    </Tooltip>
  );
}

/**
 * The Products card on a client: one row per product line, with what Stripe
 * bills next for it (a subscription's next charge, one scheduled to start, or
 * an unpaid invoice) and its contract: "View contract" when it has one, "Add a contract" when
 * it doesn't. Either opens every contract the client has, on that line's. Editors can change the
 * lines. When what they're subscribed to in Stripe belongs to a line, the
 * daily sync sets them again.
 *
 * `upcoming` is undefined while Stripe is being read, and null when Stripe
 * isn't connected (the rows then show no charge at all).
 */
export function ProductLinesCard({ clientId, lines, contracts, upcoming, unread }: { clientId: string; lines: ProductFamily[]; contracts: ClientContract[]; upcoming?: Partial<Record<ProductFamily, UpcomingCharge>> | null; /** Some of the client's Stripe customers couldn't be read, so a line with no charge may still have one. */ unread?: boolean }) {
  const { canEdit } = useApp();
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(lines);
  const [pending, start] = useTransition();
  const [viewing, setViewing] = useState<ProductFamily | null>(null);
  // Lines the client isn't on any more still show while they have contracts (an imported past contract, a line taken off).
  const rows = [...shown, ...productFamilies.filter((f) => !shown.includes(f) && contracts.some((c) => c.productLine === f))];
  // Fresh server data (after a save, a sync or a teammate's edit) wins.
  const [prev, setPrev] = useState(lines);
  if (prev !== lines) {
    setPrev(lines);
    setShown(lines);
  }

  const toggle = (f: ProductFamily) => {
    const before = shown;
    const next = productFamilies.filter((x) => (x === f ? !before.includes(f) : before.includes(x)));
    setShown(next);
    start(async () => {
      const r = await updateClient(clientId, { productLines: next });
      if (!r.ok) {
        setShown(before);
        toast.error(r.error);
      }
    });
  };

  return (
    <SideCard
      title="Products"
      action={
        canEdit ? (
          <Button size="sm" variant="ghost" className="-mr-2 h-7" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
            {editing ? "Done" : "Edit"}
          </Button>
        ) : null
      }
    >
      {editing ? (
        <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Product lines">
          {productFamilies.map((f) => {
            const on = shown.includes(f);
            return (
              <button
                key={f}
                type="button"
                aria-pressed={on}
                disabled={pending}
                onClick={() => toggle(f)}
                className={clsx(badge, "h-7 cursor-pointer px-2.5 text-[12.5px] transition-colors", on ? lineTones[f] : "border-dashed border-line-strong bg-surface text-muted hover:text-secondary")}
              >
                {f}
              </button>
            );
          })}
        </div>
      ) : rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((f) => {
            const count = contracts.filter((c) => c.productLine === f).length;
            const current = shown.includes(f);
            return (
              <li key={f} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[12.5px] first:pt-1 last:pb-0">
                <span className={clsx(badge, lineTones[f])}>{f}</span>
                {!current ? (
                  <span className="min-w-0 flex-1 text-faint">Not a current product</span>
                ) : upcoming === null ? null : (
                  <span className="flex min-w-0 flex-1 items-center">{upcoming === undefined ? <span className="inline-block h-3.5 w-28 animate-pulse rounded bg-sunken align-middle" role="status" aria-label="Checking Stripe" /> : <NextCharge charge={upcoming[f]} unread={unread} />}</span>
                )}
                {count ? (
                  <button type="button" onClick={() => setViewing(f)} className={contractLink} aria-label={`View ${f} contract${count > 1 ? `s (${count})` : ""}`}>
                    {count > 1 ? `View ${count} contracts` : "View contract"}
                  </button>
                ) : canEdit ? (
                  <button type="button" onClick={() => setViewing(f)} className={contractLink} aria-label={`Add a ${f} contract`}>
                    Add a contract
                  </button>
                ) : (
                  <span className="ml-auto shrink-0 text-faint">No contract</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="pt-1 text-[13px] text-faint">No products yet</p>
      )}
      {viewing ? <ContractsDialog key={viewing} clientId={clientId} line={viewing} lines={shown} contracts={contracts} onClose={() => setViewing(null)} /> : null}
    </SideCard>
  );
}
