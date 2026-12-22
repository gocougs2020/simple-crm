import { z } from "zod";
import { attachmentRefusal, isReadByModel, MAX_READ_BYTES } from "@/lib/agent/attachments";
import { aiFeatures, aiOffMessage } from "@/lib/agent/config";
import { agentError, agentRequest, readJson } from "@/lib/agent/http";
import { readFileForAgent, takeTempUpload } from "@/lib/agent/read-file";
import { isOwnTempPath } from "@/lib/agent/read-file-rules";
import { ActionError } from "@/lib/errors";
import { blobConfigured, cleanFileName } from "@/lib/files";

export const maxDuration = 240;

/** Shortened from the front, so a very long name keeps the extension that says what it is. */
const shortName = (name: string) => cleanFileName(name.slice(-180));

const uploaded = z.object({ name: z.string().min(1).max(300), pathname: z.string().max(200) });

/**
 * A PDF or picture attached in chat, in; its text out (`{ text, truncated }`).
 * The file comes in the request, or for one too big for that, as the path of
 * the teammate's own temporary upload, which is deleted before it's read.
 */
export async function POST(request: Request) {
  // Each read costs far more than a message, so it counts as several.
  const gate = await agentRequest(request, { cost: 4 });
  if (!gate.ok) return gate.response;
  if (!aiFeatures().chat) return agentError(503, aiOffMessage("chat"));

  let name = "";
  let bytes: Uint8Array | null = null;
  try {
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      if (Number(request.headers.get("content-length") || 0) > MAX_READ_BYTES + 64_000) return agentError(413, "That file is larger than 15 MB. Attach a smaller one.");
      const file = (await request.formData()).get("file");
      if (!(file instanceof File)) return agentError(400, "That file didn't arrive. Attach it again.");
      name = shortName(file.name);
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const input = uploaded.parse(await readJson(request, 4_000));
      name = shortName(input.name);
      if (!blobConfigured() || !isOwnTempPath(input.pathname, gate.user.id)) return agentError(400, "That upload isn't yours to read. Attach the file again.");
      bytes = await takeTempUpload(input.pathname);
    }
  } catch (err) {
    console.error("[agent] read file upload", err);
    return agentError(400, "That file didn't arrive. Attach it again.");
  }
  if (!bytes) return agentError(404, "That upload is gone. Attach the file again.");
  const refusal = isReadByModel(name) ? attachmentRefusal({ name, size: bytes.byteLength }) : "Only PDFs and pictures are read here.";
  if (refusal) return agentError(415, refusal);

  try {
    return Response.json(await readFileForAgent(name, bytes, request.signal), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ActionError) return agentError(422, err.message);
    if (!request.signal.aborted) console.error("[agent] read file", err);
    return agentError(502, `${name} couldn't be read. If it has a password, save a copy without one. Otherwise try again in a moment.`);
  }
}
