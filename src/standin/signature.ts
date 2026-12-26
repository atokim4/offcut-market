// "t=…,v1=…" signatures with WebCrypto, so the same code runs in Node and in Workers.
const enc = new TextEncoder();
const keyOf = (secret: string, use: "sign" | "verify") => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [use]);
const fromHex = (s: string) => (/^[0-9a-f]{64}$/.test(s) ? Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16)) : null);

export async function sign(payload: string, secret: string, at: number) {
  const mac = await crypto.subtle.sign("HMAC", await keyOf(secret, "sign"), enc.encode(`${at}.${payload}`));
  return `t=${at},v1=${[...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** Any entry order, unknown entries allowed, several v1 allowed, at most 5 minutes old. */
export async function verify(payload: string, header: string | null, secret: string, now: number) {
  const parts = (header ?? "").split(",").map((x) => x.trim().split("=", 2) as [string, string | undefined]);
  const at = Number(parts.find(([k]) => k === "t")?.[1]);
  if (!Number.isInteger(at) || Math.abs(now - at) > 300) return false;
  const key = await keyOf(secret, "verify");
  for (const [k, v] of parts) {
    const mac = k === "v1" ? fromHex(v ?? "") : null;
    if (mac && (await crypto.subtle.verify("HMAC", key, mac, enc.encode(`${at}.${payload}`)))) return true;
  }
  return false;
}
