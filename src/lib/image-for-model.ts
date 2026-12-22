import sharp from "sharp";

/**
 * Claude refuses a picture over 5 MB once base64-encoded on Amazon Bedrock
 * (10 MB elsewhere), or over 8,000 pixels on a side. AI Gateway can route to
 * any of them, so the smallest limit applies: 3.7 million bytes before encoding.
 */
export const IMAGE_BYTES_MAX = 3_700_000;
const IMAGE_SIDE_MAX = 8_000;
/** Models scale pictures down to about this before reading them, so a smaller copy loses nothing they'd see. */
const RESIZED_SIDE = 2_576;

const FORMATS = new Set(["jpeg", "png", "gif", "webp"]);

/**
 * A picture as the model gets it: as uploaded when it fits the limits,
 * otherwise a smaller JPEG copy. Its type comes from the bytes, not the
 * upload's label, because Claude refuses a picture whose type doesn't match.
 * The stored file isn't touched.
 */
export async function imageForModel(bytes: Uint8Array): Promise<{ data: Uint8Array; mediaType: string }> {
  const { format, width = 0, height = 0 } = await sharp(bytes).metadata();
  if (!FORMATS.has(format)) throw new Error(`This picture is really ${format}, which the model can't read.`);
  if (bytes.byteLength <= IMAGE_BYTES_MAX && Math.max(width, height) <= IMAGE_SIDE_MAX) return { data: bytes, mediaType: `image/${format}` };
  const copy = (quality: number) =>
    sharp(bytes)
      // Phone photos store which way up they are beside the pixels; the copy drops that, so turn it first.
      .rotate()
      .resize({ width: RESIZED_SIDE, height: RESIZED_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality })
      .toBuffer();
  let data = await copy(85);
  // A very detailed picture can still be over. At 60 even pure noise at this size fits (2.7 million bytes).
  if (data.byteLength > IMAGE_BYTES_MAX) data = await copy(60);
  return { data, mediaType: "image/jpeg" };
}
