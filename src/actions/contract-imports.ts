"use server";

import { refresh } from "next/cache";
import { run, type Result } from "@/lib/action";
import { actionUser } from "@/lib/auth";
import { sessionActor } from "@/lib/crm/actor";
import * as svc from "@/lib/crm/service/contract-imports";

/** Contract imports (Clients → Import contracts). Viewers are refused by the service (`records:write`). */

const actor = async () => sessionActor(await actionUser());

/** The Files folder imported contracts are uploaded into. */
export async function contractsFolder(): Promise<Result<{ id: string }>> {
  return run(async () => ({ id: await svc.contractsFolder(await actor()) }));
}

/** Queues files the browser just uploaded to be read as contracts. */
export async function queueContractImports(fileIds: string[]): Promise<Result<{ queued: number }>> {
  return run(async () => {
    const out = await svc.queueContractImports(await actor(), fileIds);
    refresh();
    return out;
  });
}

export async function updateContractImport(importId: string, patch: svc.ContractImportPatch): Promise<Result> {
  return run(async () => {
    await svc.updateContractImport(await actor(), importId, patch);
    refresh();
  });
}

export async function addContractImports(importIds: string[]): Promise<Result<{ added: number; failed: { id: string; error: string }[] }>> {
  return run(async () => {
    const out = await svc.addContractImports(await actor(), importIds);
    refresh();
    return out;
  });
}

export async function retryContractImport(importId: string): Promise<Result> {
  return run(async () => {
    await svc.retryContractImport(await actor(), importId);
    refresh();
  });
}

export async function removeContractImport(importId: string): Promise<Result<{ fileDeleted: boolean }>> {
  return run(async () => {
    const out = await svc.removeContractImport(await actor(), importId);
    refresh();
    return out;
  });
}
