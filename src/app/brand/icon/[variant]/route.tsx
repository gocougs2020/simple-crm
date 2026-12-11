import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { readBrandImage } from "@/lib/brand-files";
import { pwa } from "@/lib/pwa";
import { getWorkspace } from "@/lib/workspace";

/**
 * Public: the favicon, the Home Screen icon and the installed app's icons, at
 * the size each asks for. The icon uploaded in Settings → Workspace when there
 * is one, drawn as it is; otherwise the brand's first letter on its color, as
 * a fresh deployment shows. Read per request, so a new upload shows within the
 * hour browsers keep it, without a deploy.
 */

const variants: Record<string, { size: number; round: boolean; letter: number }> = {
  "32": { size: 32, round: true, letter: 0.58 },
  "192": { size: 192, round: true, letter: 0.58 },
  "512": { size: 512, round: true, letter: 0.58 },
  // Android crops it to its own shape: the whole square is filled, and the letter stays in the safe zone.
  maskable: { size: 512, round: false, letter: 0.42 },
  // iOS rounds the corners itself.
  apple: { size: 180, round: false, letter: 0.58 },
};

export async function GET(_: Request, { params }: RouteContext<"/brand/icon/[variant]">) {
  const v = variants[(await params).variant];
  if (!v) return new NextResponse("Not found", { status: 404 });
  const name = (await getWorkspace()).look?.icon;
  const image = name ? await readBrandImage(name) : null;
  const headers = { "Cache-Control": "public, max-age=3600" };
  if (image) {
    const src = `data:${image.contentType};base64,${Buffer.from(image.bytes).toString("base64")}`;
    return new ImageResponse(
      (
        <div style={{ width: "100%", height: "100%", display: "flex" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn into a PNG, not a page */}
          <img src={src} width={v.size} height={v.size} alt="" style={{ objectFit: "contain" }} />
        </div>
      ),
      { width: v.size, height: v.size, headers },
    );
  }
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: pwa.background,
          color: pwa.foreground,
          borderRadius: v.round ? v.size * 0.22 : 0,
          fontSize: v.size * v.letter,
          fontWeight: 700,
          fontFamily: "sans-serif",
        }}
      >
        {pwa.letter}
      </div>
    ),
    { width: v.size, height: v.size, headers },
  );
}
