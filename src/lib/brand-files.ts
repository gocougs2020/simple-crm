import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ActionError } from "@/lib/errors";
import { blobConfigured, LOCAL_UPLOAD_DIR } from "@/lib/files";

/**
 * Images the workspace brands itself with: the email logo (Settings → Email
 * and brand) and the app's logo and icon (Settings → Workspace). Each upload
 * gets a new name under brand/ in the private Blob store, or on the dev
 * server's disk locally, and is served publicly from /brand/logo/[name].
 * Raster images only: SVG can carry script.
 */

const types: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const typeOf: Record<string, string> = Object.fromEntries(Object.entries(types).map(([t, ext]) => [ext, t]));
/** A name this module made: a uuid and an image extension. Nothing else can be read through it. */
const namePattern = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
export const MAX_BRAND_IMAGE = 2 * 1024 * 1024;

export const isBrandImageName = (name: string) => namePattern.test(name);

/** Where a stored brand image is served from, for pages and emails. */
export const brandImagePath = (name: string) => `/brand/logo/${name}`;

/** What's wrong with an upload, or null. */
export function brandImageProblem(file: { type: string; size: number }, accept: readonly string[] = Object.keys(types)) {
  if (!accept.includes(file.type)) return accept.includes("image/gif") ? "Use a PNG, JPEG, WebP or GIF image." : "Use a PNG, JPEG or WebP image.";
  if (file.size > MAX_BRAND_IMAGE) return "Use an image under 2 MB.";
  return null;
}

const localPath = (name: string) => path.join(LOCAL_UPLOAD_DIR, "brand", name);

/** Stores an upload under a new name and returns the name. */
export async function storeBrandImage(file: File): Promise<string> {
  const ext = types[file.type];
  if (!ext) throw new ActionError("Use a PNG, JPEG, WebP or GIF image.");
  const name = `${crypto.randomUUID()}.${ext}`;
  if (blobConfigured()) {
    const { put } = await import("@vercel/blob");
    await put(`brand/${name}`, file, { access: "private", contentType: file.type });
    return name;
  }
  if (process.env.VERCEL) throw new ActionError("Connect Vercel Blob to upload images.");
  await mkdir(path.dirname(localPath(name)), { recursive: true });
  await writeFile(localPath(name), Buffer.from(await file.arrayBuffer()));
  return name;
}

/** A stored image's bytes and type, or null when there's no such image. */
export async function readBrandImage(name: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  if (!isBrandImageName(name)) return null;
  if (blobConfigured()) {
    const { get } = await import("@vercel/blob");
    const blob = await get(`brand/${name}`, { access: "private" });
    if (!blob || blob.statusCode !== 200 || !blob.stream) return null;
    return { bytes: await new Response(blob.stream).arrayBuffer(), contentType: blob.blob.contentType };
  }
  if (process.env.VERCEL) return null;
  try {
    const buf = await readFile(localPath(name));
    return { bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, contentType: typeOf[name.split(".").pop()!] };
  } catch {
    return null;
  }
}

/** Removes a stored image no setting uses anymore. Best effort: a leftover file is only unused bytes. */
export async function removeBrandImage(name: string | null | undefined) {
  if (!name || !isBrandImageName(name)) return;
  try {
    if (blobConfigured()) {
      const { del } = await import("@vercel/blob");
      await del(`brand/${name}`);
    } else if (!process.env.VERCEL) await unlink(localPath(name));
  } catch (err) {
    console.warn("[brand] remove", (err as Error).message);
  }
}
