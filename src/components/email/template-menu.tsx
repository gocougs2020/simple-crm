"use client";

import Link from "next/link";
import { Cog6ToothIcon, DocumentDuplicateIcon } from "@heroicons/react/20/solid";
import type { listTemplates } from "@/actions/email";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";

export type Template = Awaited<ReturnType<typeof listTemplates>>[number];

/**
 * "Template": the shared templates and the teammate's own, for wherever an
 * email is written. Always opens, so there's a way to the templates in
 * Settings even before the first one exists.
 */
export function TemplateMenu({ templates, onPick, className }: { templates: Template[] | null; onPick: (t: Template) => void; className?: string }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm" variant="ghost" className={className} disabled={!templates}>
          <DocumentDuplicateIcon />
          Template
        </Button>
      </MenuTrigger>
      <MenuContent className="max-h-72 w-64 overflow-auto">
        <MenuLabel>{templates?.length ? "Use a template" : "No templates yet"}</MenuLabel>
        {templates?.map((t) => (
          <MenuItem key={t.id} onSelect={() => onPick(t)}>
            <span className="truncate">{t.name}</span>
            {!t.shared ? <span className="ml-auto shrink-0 text-[11px] text-faint">Only you</span> : null}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem asChild icon={<Cog6ToothIcon />}>
          <Link href="/settings/templates">{templates?.length ? "Manage templates" : "Create a template"}</Link>
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
