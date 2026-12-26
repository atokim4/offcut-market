// Sellers' pictures. The first bytes decide what a file is, not its name or the type the browser claims.
// Phones write the place a picture was taken into the file, so everything that is not picture data is left out.
export const MAX_PHOTO = 1_048_576;
const starts = (b: Uint8Array, ...x: number[]) => x.every((v, i) => b[i] === v);

export function cleanPhoto(b: Uint8Array): { bytes: Uint8Array; type: "image/jpeg" | "image/png" } | null {
  if (b.length > MAX_PHOTO) return null;
  if (starts(b, 0xff, 0xd8, 0xff)) return wrap(jpeg(b), "image/jpeg");
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return wrap(png(b), "image/png");
  return null;
}
const wrap = <T extends string>(parts: Uint8Array[] | null, type: T) => {
  if (!parts) return null;
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  return { bytes, type };
};

/** Drops comments and every APPn block except JFIF (0) and Adobe's colour note (14). */
function jpeg(b: Uint8Array): Uint8Array[] | null {
  const keep = [b.subarray(0, 2)];
  let at = 2, sized = false;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1]!;
    if (mark === 0xff) { at++; continue; }
    const end = at + 2 + (b[at + 2]! << 8 | b[at + 3]!);
    if (end > b.length || end < at + 4) return null;
    if (mark >= 0xc0 && mark <= 0xc3) sized = true;
    if (mark === 0xda) { // from here on picture data, up to the end mark; whatever hangs behind it goes
      let stop = b.length - 2;
      while (stop > end && !(b[stop] === 0xff && b[stop + 1] === 0xd9)) stop--;
      if (!sized || stop <= end) return null;
      return [...keep, b.subarray(at, stop + 2)];
    }
    if (!(mark === 0xfe || (mark >= 0xe1 && mark <= 0xef && mark !== 0xee))) keep.push(b.subarray(at, end));
    at = end;
  }
  return null;
}
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "sRGB", "cHRM", "sBIT"]);
function png(b: Uint8Array): Uint8Array[] | null {
  const keep = [b.subarray(0, 8)], v = new DataView(b.buffer, b.byteOffset, b.length);
  for (let at = 8; at + 12 <= b.length;) {
    const end = at + 12 + v.getUint32(at), kind = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (end > b.length || (at === 8 && kind !== "IHDR")) return null;
    if (PNG_KEEP.has(kind)) keep.push(b.subarray(at, end));
    if (kind === "IEND") return keep;
    at = end;
  }
  return null;
}
