import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ActionError, getUser } from "@/lib/auth";
import { sessionActor } from "@/lib/crm/actor";
import { saveUpload } from "@/lib/crm/service/files";
import { forbiddenMessage, roleCan } from "@/lib/permissions";
import { blobConfigured, cleanFileName, fileProblem, LOCAL_UPLOAD_DIR } from "@/lib/files";

/** Local development without Vercel Blob: files are saved under .data/uploads. Never used on Vercel. */
export async function POST(request: Request) {
  if (process.env.VERCEL || blobConfigured()) return NextResponse.json({ error: "Not available." }, { status: 404 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in to upload files." }, { status: 401 });
  const form = await request.formData();
  const sentOrigin = form.get("origin");
  const origin = sentOrigin === "chat" || sentOrigin === "project" || sentOrigin === "context" ? sentOrigin : null;
  // Viewers can't add files anywhere, the team chat included.
  if (!roleCan(user.role, "records:write")) return NextResponse.json({ error: forbiddenMessage["records:write"] }, { status: 403 });
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file." }, { status: 400 });
  const problem = fileProblem(file.name, file.size, file.type);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const id = z.uuid().nullable();
  const sent = id.array().safeParse(["personId", "organizationId", "clientId", "activityId", "folderId", "projectItemId", "projectCommentId", "contextEntryId"].map((k) => form.get(k) || null));
  if (!sent.success) return NextResponse.json({ error: "That record link isn't valid." }, { status: 400 });
  const [personId, organizationId, clientId, activityId, folderId, projectItemId, projectCommentId, contextEntryId] = sent.data;
  const name = cleanFileName(file.name);
  const pathname = `${crypto.randomUUID()}${path.extname(name).slice(0, 12)}`;
  try {
    await mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(LOCAL_UPLOAD_DIR, pathname), Buffer.from(await file.arrayBuffer()));
    const row = await saveUpload(sessionActor(user), {
      name,
      url: `local:${pathname}`,
      pathname,
      size: file.size,
      contentType: file.type || "application/octet-stream",
      personId,
      organizationId,
      clientId,
      activityId,
      folderId,
      origin,
      projectItemId,
      projectCommentId,
      contextEntryId,
    });
    return NextResponse.json({ id: row.id });
  } catch (err) {
    if (err instanceof ActionError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
