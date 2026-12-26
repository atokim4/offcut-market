"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isLang, type Lang } from "../lib/words.ts";
import { admin, asVisitor, atService, db, deps, env, readBasket, sweep, visitor } from "../lib/server.ts";
import { cleanPhoto, MAX_PHOTO } from "../lib/photo.ts";
import * as market from "../src/market/market.ts";
import * as service from "../src/standin/service.ts";

const lang = (f: FormData): Lang => { const l = String(f.get("lang")); return isLang(l) ? l : "en"; };
const id = (f: FormData, name: string) => { const v = String(f.get(name) ?? ""); if (!/^[0-9a-f-]{36}$/.test(v)) throw new Error("bad id"); return v; };
const whole = (f: FormData, name: string) => { const v = String(f.get(name) ?? ""); if (!/^\d{1,9}$/.test(v)) throw new Error("not a whole number"); return Number(v); };
async function me(f: FormData) { return (await visitor()) ?? redirect(`/${lang(f)}/sign-in`); }
const known = ["sold_out", "price_changed", "disputed", "already_refunded", "bad_photo", "too_many"];
/** Runs the work, then shows the page again, with a plain sentence if it was refused. */
async function then(to: string, f: () => Promise<unknown>): Promise<never> {
  let error = "";
  try { await f(); } catch (e) {
    const m = (e as Error).message;
    error = known.find((k) => m.includes(k)) ?? "other";
    if (error === "other") console.error(m);
  }
  redirect(error ? `${to}?e=${error}` : to);
}

export async function setBasket(f: FormData) {
  const b = await readBasket(), listing = id(f, "listing"), typed = Number(f.get("qty"));
  const qty = (Number.isSafeInteger(typed) ? typed : 0) + (f.get("add") ? (b[listing] ?? 0) : 0);
  if (qty > 0 && qty <= 1000 && (listing in b || Object.keys(b).length < 30)) b[listing] = qty; else if (qty <= 0) delete b[listing];
  (await cookies()).set("basket", JSON.stringify(b), { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 604_800 });
  redirect(`/${lang(f)}/basket`);
}
export async function checkout(f: FormData) {
  const user = await me(f), jar = await cookies();
  let order = "";
  try {
    // Only what the basket page showed: something taken off the shop since then must not block the rest.
    const b = await readBasket(), { data } = await (await asVisitor()).from("listings").select("id").eq("reviewed", true).in("id", Object.keys(b));
    const items = (data ?? []).map((g) => ({ listing: g.id as string, qty: b[g.id]! }));
    order = (await market.checkout(deps(), user, id(f, "key"), items, whole(f, "expected"))).order;
  } catch (e) { return then(`/${lang(f)}/basket`, () => Promise.reject(e)); }
  jar.delete("basket");
  redirect(`/${lang(f)}/orders/${order}`);
}
export async function pay(f: FormData) {
  await me(f);
  const order = id(f, "order");
  const { data } = await (await asVisitor()).from("orders").select("payment_id").eq("id", order).single(); // the visitor's own order or nothing
  await then(`/${lang(f)}/orders/${order}`, () => atService((b) => void service.pay(b, data?.payment_id ?? "")));
}
export async function received(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/orders/${id(f, "order")}`, async () => { await db.rpc("mark_received", { p_user: user, p_seller_order: id(f, "part") }); await sweep(); });
}
export async function askRefund(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/orders/${id(f, "order")}`, () => db.rpc("request_refund", { p_user: user, p_item: id(f, "item"), p_qty: whole(f, "qty"), p_reason: String(f.get("reason") ?? "").slice(0, 500), p_key: id(f, "key") }));
}
export async function decideRefund(f: FormData) {
  const user = await me(f), back = f.get("from") === "operator" ? "operator" : "sell";
  await then(`/${lang(f)}/${back}`, async () => { await market.decideRefund(deps(), user, id(f, "refund"), f.get("yes") === "1"); await market.work(deps()); await sweep(); });
}
export async function markShipped(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/sell`, () => db.rpc("mark_shipped", { p_user: user, p_seller_order: id(f, "part") }));
}

const mySeller = async (user: string) => (await admin().from("sellers").select("id, account_id").eq("owner_id", user).maybeSingle()).data;
export async function openShop(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/sell`, async () => {
    const name = String(f.get("name") ?? "").trim().slice(0, 80);
    const { error } = await admin().from("sellers").upsert({ owner_id: user, name }, { onConflict: "owner_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    await market.startOnboarding(deps(), (await mySeller(user))!.id);
  });
}
export async function finishCheck(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/sell`, async () => {
    const s = await mySeller(user);
    await atService((b) => { if (s?.account_id && b.accounts[s.account_id]?.state === "pending") service.setAccount(b, s.account_id, "ready"); });
  });
}
export async function addListing(f: FormData) {
  const user = await me(f);
  await then(`/${lang(f)}/sell`, async () => {
    const s = await mySeller(user), text = (n: string) => String(f.get(n) ?? "").trim().slice(0, 120);
    if (!s) throw new Error("no shop");
    const cents = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(text("price")); // no floating point on the way in either
    if (!cents) throw new Error("bad price");
    const stock = whole(f, "stock");
    if (stock < 1 || stock > 1000) throw new Error("bad stock");
    const { count } = await admin().from("listings").select("id", { count: "exact", head: true }).eq("seller_id", s.id);
    if ((count ?? 0) >= 40) throw new Error("too_many");
    const file = f.get("photo");
    let photo_path: string | null = null;
    if (file instanceof File && file.size) {
      const photo = file.size > MAX_PHOTO ? null : cleanPhoto(new Uint8Array(await file.arrayBuffer()));
      if (!photo) throw new Error("bad_photo");
      photo_path = `${s.id}/${crypto.randomUUID()}.${photo.type === "image/png" ? "png" : "jpg"}`;
      const up = await admin().storage.from("photos").upload(photo_path, photo.bytes, { contentType: photo.type });
      if (up.error) throw new Error(up.error.message);
    }
    const { error } = await admin().from("listings").insert({ photo_path, seller_id: s.id, category_id: text("category"), title_en: text("title_en"), title_fr: text("title_fr"), price_cents: Number(cents[1]) * 100 + Number((cents[2] ?? "").padEnd(2, "0")), stock, listed_total: stock });
    if (error) throw new Error(error.message);
  });
}

async function operator(f: FormData) {
  const user = await me(f);
  const { data } = await admin().from("profiles").select("role").eq("user_id", user).maybeSingle();
  if (data?.role !== "operator") redirect(`/${lang(f)}`);
}
export async function runSweep(f: FormData) { await operator(f); await then(`/${lang(f)}/operator`, sweep); }
/** Somebody has to look at a listing before the public sees it. On the public demo nobody can do that from the browser. */
export async function review(f: FormData) {
  await operator(f);
  await then(`/${lang(f)}/operator`, async () => {
    if (process.env.DEMO_MODE) throw new Error("not on the demo");
    const { error } = await admin().from("listings").update(f.get("yes") === "1" ? { reviewed: true } : { active: false }).eq("id", id(f, "listing"));
    if (error) throw new Error(error.message);
  });
}
export async function dispute(f: FormData) {
  await operator(f);
  await then(`/${lang(f)}/operator`, async () => {
    const { data: o } = await admin().from("orders").select("charge_id, dispute_id").eq("id", id(f, "order")).single();
    await atService((b) => { if (o?.dispute_id) service.closeDispute(b, o.dispute_id, f.get("won") === "1"); else service.openDispute(b, o?.charge_id ?? ""); });
    await sweep();
  });
}
export async function setTerms(f: FormData) {
  await operator(f);
  await then(`/${lang(f)}/operator`, async () => {
    const days = whole(f, "hold_days");
    const a = await admin().from("settings").update({ hold_days: days }).eq("one", true);
    if (a.error) throw new Error(a.error.message);
    for (const [k, v] of f.entries()) if (k.startsWith("fee_")) {
      const r = await admin().from("categories").update({ fee_bps: Math.round(Number(v) * 100) }).eq("id", k.slice(4));
      if (r.error) throw new Error(r.error.message);
    }
  });
}

export async function signIn(f: FormData) {
  const demo = String(f.get("demo") ?? ""), auth = (await asVisitor()).auth;
  if (demo === "new") { // an account of one's own without an email address; gone with the next nightly reset
    const { error } = await auth.signInAnonymously();
    redirect(`/${lang(f)}/${error ? "sign-in?e=busy" : "sell"}`);
  }
  const who = ["buyer", "seller", "operator"].includes(demo) ? { email: `${demo}@demo.example.com`, password: env("DEMO_PASSWORD") } : { email: String(f.get("email")), password: String(f.get("password")) };
  let { error } = await auth.signInWithPassword(who);
  if (error?.code === "invalid_credentials" && process.env.DEMO_MODE && demo) { // a visitor changed the shared password
    await db.rpc("restore_demo_people");
    ({ error } = await auth.signInWithPassword(who));
  }
  redirect(error ? `/${lang(f)}/sign-in?e=sign_in` : `/${lang(f)}${demo === "operator" ? "/operator" : demo === "seller" ? "/sell" : ""}`);
}
export async function signOut(f: FormData) { await (await asVisitor()).auth.signOut({ scope: "local" }); redirect(`/${lang(f)}`); }
