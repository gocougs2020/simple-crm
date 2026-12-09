"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

/** A small set of choices where one is always on: board or table, desktop or phone. On its own so a page that only needs this doesn't load the composer. */
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-md border border-line bg-sunken p-0.5" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            "flex h-7 items-center gap-1 rounded-[5px] px-2.5 text-[12.5px] font-medium transition-colors",
            value === o.value ? "bg-surface text-primary shadow-sm" : "text-muted hover:text-secondary",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
