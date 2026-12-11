import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { TemplateEditor } from "@/components/email/templates";
import { PageSkeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { visibleTemplate } from "@/lib/email/templates";

export const metadata: Metadata = { title: "Email template" };

export default function TemplateSettingsPage({ params }: PageProps<"/settings/templates/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton rows={4} />}>
      <Template params={params} />
    </Suspense>
  );
}

async function Template({ params }: Pick<PageProps<"/settings/templates/[id]">, "params">) {
  const { id } = await params;
  if (id === "new") return <TemplateEditor template={null} base="/settings/templates" />;
  if (!z.uuid().safeParse(id).success) notFound();
  const user = await requireUser();
  const row = await visibleTemplate(user.id, id);
  if (!row) notFound();
  return <TemplateEditor template={row} base="/settings/templates" />;
}
