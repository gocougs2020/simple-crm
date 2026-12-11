import { NextResponse } from "next/server";
import { readBrandImage } from "@/lib/brand-files";

/** Public: the email logo and the app's logo and icon, for email clients and the signed-out pages. Only brand images can be read here (src/lib/brand-files.ts). */
export async function GET(_: Request, { params }: RouteContext<"/brand/logo/[name]">) {
  const image = await readBrandImage((await params).name);
  if (!image) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(image.bytes, {
    headers: {
      "Content-Type": image.contentType,
      // Each upload gets a new name, so the file at a URL never changes.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
