"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { run, type Result } from "@/lib/action";
import { actionUser } from "@/lib/auth";
import { projectItemStatuses } from "@/lib/constants";
import { sessionActor } from "@/lib/crm/actor";
import * as svc from "@/lib/projects/service";
import type { itemInput, itemPatch, projectInput, projectPatch } from "@/lib/projects/rules";

/** The Projects page. Every action acts as the signed-in teammate; the service checks their role and writes history. */

export async function createProject(input: z.input<typeof projectInput>): Promise<Result<{ id: string }>> {
  return run(async () => {
    const row = await svc.createProject(sessionActor(await actionUser()), input);
    refresh();
    return { id: row.id };
  });
}

export async function updateProject(id: string, patch: z.input<typeof projectPatch> & { after?: string | null; before?: string | null }): Promise<Result> {
  return run(async () => {
    await svc.updateProject(sessionActor(await actionUser()), id, patch);
    refresh();
  });
}

export async function deleteProject(id: string): Promise<Result> {
  return run(async () => {
    await svc.deleteProject(sessionActor(await actionUser()), id);
    refresh();
  });
}

export async function createItem(input: z.input<typeof itemInput> & { after?: string | null }): Promise<Result<{ id: string }>> {
  return run(async () => {
    const row = await svc.createItem(sessionActor(await actionUser()), input);
    refresh();
    return { id: row.id };
  });
}

export async function updateItem(id: string, patch: z.input<typeof itemPatch>): Promise<Result> {
  return run(async () => {
    await svc.updateItem(sessionActor(await actionUser()), id, patch);
    refresh();
  });
}

export async function setItemsStatus(ids: string[], status: string): Promise<Result<{ count: number }>> {
  return run(async () => {
    const out = await svc.setItemsStatus(sessionActor(await actionUser()), ids, z.enum(projectItemStatuses).parse(status));
    refresh();
    return out;
  });
}

export async function deleteItem(id: string): Promise<Result> {
  return run(async () => {
    await svc.deleteItem(sessionActor(await actionUser()), id);
    refresh();
  });
}

/** One item in full, for the detail panel. */
export async function getItem(id: string): Promise<Result<svc.ItemDetail>> {
  return run(async () => {
    await actionUser();
    return svc.getItem(id);
  });
}

/** `withFiles`: the browser uploads files with the new comment's id next, so it may have no text. */
export async function addComment(itemId: string, body: string, withFiles = false): Promise<Result<{ id: string }>> {
  return run(async () => {
    const row = await svc.addComment(sessionActor(await actionUser()), itemId, { body, withFiles });
    refresh();
    return { id: row.id };
  });
}

export async function deleteComment(id: string): Promise<Result> {
  return run(async () => {
    await svc.deleteComment(sessionActor(await actionUser()), id);
    refresh();
  });
}
