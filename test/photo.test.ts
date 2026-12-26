import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPhoto, MAX_PHOTO } from "../lib/photo.ts";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (mark: number, body: number[]) => [0xff, mark, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const jpeg = (...middle: number[][]) => Uint8Array.from([0xff, 0xd8, ...seg(0xe0, ascii("JFIF\0")), ...middle.flat(), ...seg(0xc0, [8, 0, 1, 0, 1, 1]), ...seg(0xda, [1]), 1, 2, 3, 0xff, 0xd9]);
const chunk = (kind: string, body: number[]) => [0, 0, 0, body.length, ...ascii(kind), ...body, 0, 0, 0, 0];
const png = (...middle: number[][]) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk("IHDR", [1]), ...middle.flat(), ...chunk("IDAT", [1]), ...chunk("IEND", [])]);
const text = (b?: Uint8Array) => Buffer.from(b ?? []).toString("latin1");

test("the place a picture was taken is left out, the picture stays", () => {
  const j = cleanPhoto(jpeg(seg(0xe1, ascii("Exif GPS here")), seg(0xfe, ascii("a comment"))));
  assert.equal(j?.type, "image/jpeg");
  assert.deepEqual([...j!.bytes], [...jpeg()]);
  const p = cleanPhoto(png(chunk("eXIf", ascii("GPS")), chunk("tEXt", ascii("who"))));
  assert.deepEqual([...p!.bytes], [...png()]);
});
test("things hidden behind the picture go", () => {
  assert.ok(!text(cleanPhoto(Uint8Array.from([...jpeg(), ...ascii("<script>")]))?.bytes).includes("script"));
  assert.ok(!text(cleanPhoto(Uint8Array.from([...png(), ...ascii("<script>")]))?.bytes).includes("script"));
});
test("everything that is not a whole picture is refused", () => {
  for (const b of [ascii("<svg onload=x>"), ascii("GIF89a"), [], [...jpeg()].slice(0, 12), [...jpeg()].slice(0, -2), [...png()].slice(0, -10), [0xff, 0xd8, 0xff, 0xe1, 0, 0]])
    assert.equal(cleanPhoto(Uint8Array.from(b)), null);
  assert.equal(cleanPhoto(new Uint8Array(MAX_PHOTO + 1)), null);
});
