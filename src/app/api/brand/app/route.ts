import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { AppLook } from "@/db/schema";
import { getUser, isAdmin } from "@/lib/auth";
import { brandImagePath, brandImageProblem, removeBrandImage, storeBrandImage } from "@/lib/brand-files";
import { ActionError } from "@/lib/errors";
import { getWorkspace } from "@/lib/workspace";

/**
 * The app's own logo and icon (Settings → Workspace): POST a file as `file`
 * with `kind` (logo or icon) to set one, DELETE with ?kind= to go back to the
 * workspace name and letter. Admins only; PNG, JPEG or WebP (the icon PNG or
 * JPEG, which the icon renderer reads); 2 MB. The image it replaces is removed.
 */

const kinds = z.enum(["logo", "icon"]);
const accept: Record<z.infer<typeof kinds>, string[]> = { logo: ["image/png", "image/jpeg", "image/webp"], icon: ["image/png", "image/jpeg"] };

async function admin() {
  const user = await getUser();
  return !!user && isAdmin(user);
}

async function setLook(kind: keyof AppLook, name: string | null) {
  const before = (await getWorkspace()).look ?? {};
  const look: AppLook = { ...before };
  if (name) look[kind] = name;
  else delete look[kind];
  const db = await getDb();
  await db.insert(schema.workspace).values({ id: 1, look }).onConflictDoUpdate({ target: schema.workspace.id, set: { look, updatedAt: new Date() } });
  if (before[kind] !== name) await removeBrandImage(before[kind]);
}

export async function POST(request: Request) {
  if (!(await admin())) return NextResponse.json({ error: "Only admins can change the logo and icon." }, { status: 403 });
  const form = await request.formData();
  const kind = kinds.safeParse(form.get("kind"));
  const file = form.get("file");
  if (!kind.success || !(file instanceof File)) return NextResponse.json({ error: "Pick an image to upload." }, { status: 400 });
  const problem = brandImageProblem(file, accept[kind.data]);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  try {
    const name = await storeBrandImage(file);
    await setLook(kind.data, name);
    return NextResponse.json({ url: brandImagePath(name) });
  } catch (err) {
    if (err instanceof ActionError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}

export async function DELETE(request: Request) {
  if (!(await admin())) return NextResponse.json({ error: "Only admins can change the logo and icon." }, { status: 403 });
  const kind = kinds.safeParse(new URL(request.url).searchParams.get("kind"));
  if (!kind.success) return NextResponse.json({ error: "Say which image to remove." }, { status: 400 });
  await setLook(kind.data, null);
  return NextResponse.json({ ok: true });
}
