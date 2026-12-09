import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import type { schema } from "@/db";
import { inlineTypes, LOCAL_UPLOAD_DIR } from "@/lib/files";

/**
 * A stored file's bytes as a response. Files live in a private store, so a
 * route has to read them; this is the one way to. Responses are sandboxed so
 * an uploaded document can never run script on this site. `cache` is how long
 * a browser may keep it (always private: the same URL can stop working).
 *
 * A stored file never changes (one row per stored file, `url` unique), so it
 * carries an ETag. Once the browser's copy is past `cache` it asks again with
 * `ifNoneMatch`; the caller has checked access by then, and the answer is a
 * 304 with no bytes instead of the whole photo again.
 */
export async function fileResponse(f: Pick<typeof schema.files.$inferSelect, "contentType" | "name" | "url" | "pathname">, o: { download: boolean; cache?: string; ifNoneMatch?: string | null }) {
  const download = o.download || !inlineTypes.test(f.contentType);
  // A hash, so the header doesn't give away where the file is stored.
  const etag = `"${createHash("sha256").update(f.url).digest("base64url").slice(0, 27)}"`;
  const cache = o.cache ?? "private, max-age=300";
  if (o.ifNoneMatch?.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": cache } });
  const headers = new Headers({
    ETag: etag,
    "Content-Type": f.contentType,
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
  });

  if (f.url.startsWith("local:")) {
    const file = await readFile(path.join(LOCAL_UPLOAD_DIR, path.basename(f.pathname))).catch(() => null);
    if (!file) return new NextResponse("This file is missing from local storage.", { status: 404 });
    return new NextResponse(file, { headers });
  }
  const { get } = await import("@vercel/blob");
  const blob = await get(f.url, { access: "private" });
  if (!blob || blob.statusCode !== 200 || !blob.stream) return new NextResponse("This file is missing from storage.", { status: 404 });
  headers.set("Content-Length", String(blob.blob.size));
  return new NextResponse(blob.stream, { headers });
}
