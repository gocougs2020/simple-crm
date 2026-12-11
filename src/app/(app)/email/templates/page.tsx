import type { Metadata } from "next";
import { Suspense } from "react";
import { TemplateList } from "@/components/email/templates";
import { PageSkeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { visibleTemplates } from "@/lib/email/templates";

export const metadata: Metadata = { title: "Email templates" };

export default function TemplatesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Templates />
    </Suspense>
  );
}

async function Templates() {
  const user = await requireUser();
  return <TemplateList rows={await visibleTemplates(user.id)} />;
}
