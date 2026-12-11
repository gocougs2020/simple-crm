import { NextResponse } from "next/server";
import { getUser, isAdmin } from "@/lib/auth";
import { brandImagePath, brandImageProblem, storeBrandImage } from "@/lib/brand-files";
import { blobConfigured } from "@/lib/files";
import { siteOrigin } from "@/lib/origin";

/**
 * The brand kit logo. It's stored with the other brand images
 * (src/lib/brand-files.ts) and served publicly from /brand/logo/[name],
 * because email clients must be able to load it. Admins only; raster images
 * only (no SVG, which can carry script); 2 MB.
 */
export async function POST(request: Request) {
  const user = await getUser();
  if (!user || !isAdmin(user)) return NextResponse.json({ error: "Only admins can change the logo." }, { status: 403 });
  if (!blobConfigured()) return NextResponse.json({ error: "Connect Vercel Blob to upload a logo, or paste an image URL." }, { status: 400 });
  const file = (await request.formData()).get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file." }, { status: 400 });
  const problem = brandImageProblem(file);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const name = await storeBrandImage(file);
  return NextResponse.json({ url: `${await siteOrigin()}${brandImagePath(name)}` });
}
