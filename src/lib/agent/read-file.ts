import "server-only";
import { generateText } from "ai";
import { appConfig } from "@/app.config";
import { ActionError } from "@/lib/errors";
import { blobConfigured } from "@/lib/files";
import { imageForModel } from "@/lib/image-for-model";
import { attachmentKind } from "./attachments";
import { aiGateway } from "./gateway";
import { looksLikePdf, readFileInstructions, readingText, TEMP_PREFIX } from "./read-file-rules";

/**
 * PDFs and pictures attached in chat. The file model (`agent.fileModel`)
 * reads each once and only its text goes on, so the chat model never gets the
 * file and later messages don't pay for it again. The model has no tools.
 * The original isn't kept: it's in memory for the length of the request.
 */

const READ_TIMEOUT_MS = 200_000;
/** A temporary upload is gone seconds after it lands; one older than this was abandoned (the tab closed before it was read). */
const ABANDONED_MS = 60 * 60_000;

export async function readFileForAgent(name: string, bytes: Uint8Array, signal?: AbortSignal) {
  let file: { data: Uint8Array; mediaType: string };
  if (attachmentKind(name) === "pdf") {
    if (!looksLikePdf(bytes)) throw new ActionError(`${name} isn't a PDF inside. Save it as a PDF again and attach that.`);
    file = { data: bytes, mediaType: "application/pdf" };
  } else {
    file = await imageForModel(bytes).catch(() => {
      throw new ActionError(`${name} couldn't be opened. Save it as a JPEG or PNG and attach that.`);
    });
  }
  const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
  const { text, finishReason, usage } = await generateText({
    model: aiGateway(appConfig.agent.fileModel),
    reasoning: appConfig.agent.fileReasoning,
    system: readFileInstructions,
    messages: [{ role: "user", content: [{ type: "text", text: "Copy out this file." }, { type: "file", ...file }] }],
    // Up to 40,000 characters of text, and reasoning counts toward this too.
    maxOutputTokens: 32_000,
    maxRetries: 1,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  console.info("[agent] read file", { input: usage.inputTokens, output: usage.outputTokens, finishReason });
  const reading = finishReason === "content-filter" ? null : readingText(text, finishReason === "length");
  if (!reading) throw new ActionError(`Nothing could be read in ${name}. Try a clearer copy, or type what matters.`);
  return reading;
}

/** Takes a temporary upload out of storage: its bytes, with the stored copy deleted before anything else happens. */
export async function takeTempUpload(pathname: string): Promise<Uint8Array | null> {
  const { del, get } = await import("@vercel/blob");
  try {
    const blob = await get(pathname, { access: "private" });
    if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
    return new Uint8Array(await new Response(blob.stream).arrayBuffer());
  } finally {
    // The daily prune removes it if this fails.
    await del(pathname).catch((err) => console.error("[agent] temporary upload delete", err));
  }
}

/** Deletes temporary uploads nobody came back for. Once a day, from src/lib/daily-prune.ts. */
export async function pruneTempUploads(now = new Date()) {
  if (!blobConfigured()) return 0;
  const { del, list } = await import("@vercel/blob");
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: TEMP_PREFIX, cursor, limit: 1000 });
    old.push(...page.blobs.filter((b) => now.getTime() - b.uploadedAt.getTime() > ABANDONED_MS).map((b) => b.url));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < old.length; i += 500) await del(old.slice(i, i + 500));
  return old.length;
}
