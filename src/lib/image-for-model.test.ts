import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import { IMAGE_BYTES_MAX, imageForModel } from "./image-for-model";

test("imageForModel leaves a picture within the limits alone", async () => {
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "red" } }).png().toBuffer();
  const out = await imageForModel(png);
  assert.equal(out.data, png);
  assert.equal(out.mediaType, "image/png");
});

test("imageForModel shrinks a picture with too many bytes", async () => {
  const png = await sharp(randomBytes(3000 * 1500 * 3), { raw: { width: 3000, height: 1500, channels: 3 } }).png().toBuffer();
  assert.ok(png.byteLength > IMAGE_BYTES_MAX);
  const out = await imageForModel(png);
  const meta = await sharp(out.data).metadata();
  assert.ok(out.data.byteLength <= IMAGE_BYTES_MAX);
  assert.equal(out.mediaType, "image/jpeg");
  assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 2576, 1288]);
});

test("imageForModel shrinks a small file with too many pixels on a side", async () => {
  const png = await sharp({ create: { width: 9000, height: 100, channels: 3, background: "white" } }).png().toBuffer();
  const out = await imageForModel(png);
  assert.equal((await sharp(out.data).metadata()).width, 2576);
});

test("imageForModel refuses a picture that isn't what its label says it can be", async () => {
  await assert.rejects(imageForModel(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')), /svg/);
});

test("imageForModel fits the limit even for the most detailed picture", async () => {
  const side = 2576;
  const jpeg = await sharp(randomBytes(side * side * 3), { raw: { width: side, height: side, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  assert.ok(jpeg.byteLength > IMAGE_BYTES_MAX);
  assert.ok((await imageForModel(jpeg)).data.byteLength <= IMAGE_BYTES_MAX);
});
