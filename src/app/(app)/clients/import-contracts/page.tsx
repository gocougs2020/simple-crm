import type { Metadata } from "next";
import { Suspense } from "react";
import { ContractImportView } from "@/components/clients/contract-import-view";
import { PageSkeleton } from "@/components/ui/skeleton";
import { aiFeatures } from "@/lib/agent/config";
import { requireUser } from "@/lib/auth";
import { listContractImports } from "@/lib/crm/service/contract-imports";

export const metadata: Metadata = { title: "Import contracts" };

export default function ImportContractsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ImportContracts />
    </Suspense>
  );
}

async function ImportContracts() {
  await requireUser();
  const rows = await listContractImports();
  return <ContractImportView rows={rows} reading={aiFeatures().files} />;
}
