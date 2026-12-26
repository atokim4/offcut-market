import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cache } from "react";
import * as market from "../src/market/market.ts";
import { hostedPay, withBooks } from "../src/standin/hosted.ts";
import type { Books } from "../src/standin/service.ts";
import { sign } from "../src/standin/signature.ts";

export const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const now = () => Math.floor(Date.now() / 1000);

/** Reads as the person who is signed in: the database rules decide what comes back. */
export const asVisitor = cache(async () => {
  const jar = await cookies();
  return createServerClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(all) { try { for (const c of all) jar.set(c.name, c.value, c.options); } catch { /* pages cannot set cookies, actions can */ } },
    },
  });
});
export const visitor = cache(async () => (await (await asVisitor()).auth.getUser()).data.user?.id ?? null);

/** Passes every database rule. Only for the calls below, never for a query built from a request. */
export const admin = cache(() => createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), { auth: { persistSession: false, autoRefreshToken: false } }));

export const db: market.Deps["db"] = {
  async rpc(name, args) {
    const { data, error } = await admin().rpc(name, args);
    if (error) throw new Error(error.message);
    return data;
  },
};
export const deps = (): market.Deps => ({ db, pay: hostedPay(db, now), webhookSecret: env("WEBHOOK_SECRET"), now });

/** Something happens at the payment stand-in (a buyer pays, a bank opens a dispute), then its messages reach our webhook. */
export async function atService(f: (b: Books) => void) {
  const messages = await withBooks(db, now(), (b) => { f(b); return b.outbox.splice(0); });
  for (const m of messages) {
    const body = JSON.stringify(m);
    await market.webhook(deps(), body, await sign(body, env("WEBHOOK_SECRET"), now()));
  }
}
export const sweep = () => market.sweep(deps(), (e) => console.error("sweep:", e instanceof Error ? e.message : e));

const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
/** The timer (or whoever holds SWEEP_SECRET) is calling. Compared without giving away how much of it was right. */
export async function fromTimer(req: Request) {
  const [a, b] = await Promise.all([digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${env("SWEEP_SECRET")}`)]);
  return a.reduce((n, x, i) => n | (x ^ b[i]!), 0) === 0;
}

/** Where a listing's picture can be loaded from. Pictures of sellers are private and get a link for ten minutes. */
export async function photos(paths: (string | null)[]) {
  const mine = [...new Set(paths.filter((p): p is string => !!p && !p.startsWith("/goods/")))];
  const { data } = mine.length ? await admin().storage.from("photos").createSignedUrls(mine, 600) : { data: [] };
  const links = new Map(data?.map((x) => [x.path, x.signedUrl]));
  return (path: string | null) => (path?.startsWith("/goods/") ? path : (path && links.get(path)) || null);
}

export type Basket = Record<string, number>;
/** The basket lives in a cookie, so anything can be in it. Only listing ids with 1 to 1000 pieces come out. */
export async function readBasket(): Promise<Basket> {
  let raw: unknown;
  try { raw = JSON.parse((await cookies()).get("basket")?.value ?? "{}"); } catch { return {}; }
  return Object.fromEntries(Object.entries(raw ?? {}).filter(([k, n]) => /^[0-9a-f-]{36}$/.test(k) && Number.isSafeInteger(n) && n >= 1 && n <= 1000).slice(0, 30));
}
