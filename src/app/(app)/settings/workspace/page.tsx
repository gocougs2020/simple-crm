import type { Metadata } from "next";
import { count } from "drizzle-orm";
import { Suspense } from "react";
import { WorkspaceSettings } from "@/components/settings/workspace";
import { PageSkeleton } from "@/components/ui/skeleton";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/auth";
import { blobConfigured } from "@/lib/files";

export const metadata: Metadata = { title: "Workspace" };

export default function WorkspacePage() {
  return (
    <Suspense fallback={<PageSkeleton rows={3} />}>
      <Workspace />
    </Suspense>
  );
}

async function Workspace() {
  await requireAdminPage();
  const db = await getDb();
  const [{ n }] = await db.select({ n: count() }).from(schema.people);
  // Locally, images go to the dev server's disk when Blob isn't connected.
  return <WorkspaceSettings canAddSample={!process.env.VERCEL && n === 0} canUpload={blobConfigured() || !process.env.VERCEL} />;
}
