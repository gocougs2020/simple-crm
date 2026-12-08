"use server";

import { refresh } from "next/cache";
import type { z } from "zod";
import { run, type Result } from "@/lib/action";
import { actionUser } from "@/lib/auth";
import { sessionActor } from "@/lib/crm/actor";
import * as svc from "@/lib/context/service";
import type { entryInput, entryPatch, topicInput, topicPatch } from "@/lib/context/rules";

/** The Context page. Every action acts as the signed-in teammate; the service checks their role and writes history. */

export async function createTopic(input: z.input<typeof topicInput>): Promise<Result<{ id: string }>> {
  return run(async () => {
    const row = await svc.createTopic(sessionActor(await actionUser()), input);
    refresh();
    return { id: row.id };
  });
}

export async function updateTopic(id: string, patch: z.input<typeof topicPatch>): Promise<Result> {
  return run(async () => {
    await svc.updateTopic(sessionActor(await actionUser()), id, patch);
    refresh();
  });
}

export async function deleteTopic(id: string): Promise<Result> {
  return run(async () => {
    await svc.deleteTopic(sessionActor(await actionUser()), id);
    refresh();
  });
}

/** `files` says attachments follow, so an entry that's only files can be saved first. */
export async function addEntry(input: z.input<typeof entryInput>, files = false): Promise<Result<{ id: string }>> {
  return run(async () => {
    const row = await svc.addEntry(sessionActor(await actionUser()), input, { files });
    refresh();
    return { id: row.id };
  });
}

export async function updateEntry(id: string, patch: z.input<typeof entryPatch>): Promise<Result> {
  return run(async () => {
    await svc.updateEntry(sessionActor(await actionUser()), id, patch);
    refresh();
  });
}

export async function deleteEntry(id: string): Promise<Result> {
  return run(async () => {
    await svc.deleteEntry(sessionActor(await actionUser()), id);
    refresh();
  });
}

/** An entry with its transcript, for reading or editing it in full. */
export async function getEntry(id: string): Promise<Result<Awaited<ReturnType<typeof svc.getEntry>>>> {
  return run(async () => {
    await actionUser();
    return svc.getEntry(id);
  });
}

/** The topic as Markdown, for "Copy for AI". */
export async function topicMarkdown(id: string, sinceDays?: number | null): Promise<Result<{ markdown: string; entries: number }>> {
  return run(async () => {
    await actionUser();
    const since = sinceDays ? new Date(Date.now() - sinceDays * 86_400_000) : null;
    const out = await svc.digest(id, { since });
    return { markdown: out.markdown, entries: out.entries };
  });
}
