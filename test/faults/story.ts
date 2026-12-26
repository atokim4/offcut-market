// One seed = one small market living through a few random weeks: sales from several shops at once, two buyers for the
// last piece, refunds before and after the payout, disputes, blocked sellers, while messages are lost, doubled, late and
// mixed up, answers of the payment service get lost, and processes die between any two steps.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type pg from "pg";
import * as market from "../../src/market/market.ts";
import * as service from "../../src/standin/service.ts";
import { sign } from "../../src/standin/signature.ts";
import { type Cluster, rpcOn } from "../pg.ts";
import { check, type Finding } from "./checker.ts";
import { simple } from "./simple.ts";

const SECRET = "whsec_test_only";
const DAY = 86_400;
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]! };
}

class Died extends Error {}
export interface Counts { orders: number; charged: number; transfers: number; reversals: number; refunds: number; refundsAfterPayout: number; disputes: number; lost: number; doubled: number; deaths: number; lostAnswers: number; serviceErrors: number; soldOut: number; forgottenKeys: number; debts: number; stalls: number }
export interface Result { seed: number; findings: Finding[]; counts: Counts; unexpected: string[] }
export interface Options { mode: "ours" | "simple"; faults: boolean; wrap?: (d: market.Deps) => market.Deps }

const EXPECTED = /sold_out|disputed|already_refunded/;

export async function live(cluster: Cluster, seed: number, o: Options): Promise<Result> {
  const { pool, drop } = await cluster.fresh(`s${seed}_${o.mode}_${randomUUID().slice(0, 8)}`, 6);
  try { return await story(pool, seed, o); } finally { await drop(); }
}

async function story(sql: pg.Pool, seed: number, o: Options): Promise<Result> {
  const r = rng(seed * 7919), net = rng(seed * 104_729); // people; network and servers
  const c: Counts = { orders: 0, charged: 0, transfers: 0, reversals: 0, refunds: 0, refundsAfterPayout: 0, disputes: 0, lost: 0, doubled: 0, deaths: 0, lostAnswers: 0, serviceErrors: 0, soldOut: 0, forgottenKeys: 0, debts: 0, stalls: 0 };
  const unexpected: string[] = [];
  const start = Math.floor(Date.now() / 1000);
  const books = service.newBooks(start, r.chance(0.5) ? 500_000 : 0); // half of the platforms start without a cushion
  const setClock = () => sql.query("update test_clock set at = to_timestamp($1)", [books.now]);
  await setClock();
  let calm = !o.faults, atRest = false;

  // ---- a process that may die before or after any call ----
  const process_ = (p = 0.12) => {
    const q = rng(net.int(2 ** 31));
    const dies = !calm && q.chance(p) ? q.int(14) : -1;
    let n = 0;
    const step = async () => { if (n++ === dies) { c.deaths++; throw new Died("process died"); } };
    const raw = rpcOn(sql);
    const base: market.Deps = {
      webhookSecret: SECRET, now: () => books.now,
      db: { async rpc(name, args) { await step(); const x = await raw.rpc(name, args); await step(); return x as any; } },
      async pay(call) {
        await step();
        await sleep(q.int(3));
        const broken = !calm && call.method === "POST" && q.chance(0.06) ? (q.chance(0.5) ? "before" : "after") : undefined;
        if (broken) c.serviceErrors++;
        const a = service.handle(books, structuredClone(call), broken);
        await sleep(q.int(3));
        if (!calm && q.chance(0.04)) { c.lostAnswers++; throw new Died("no answer from the payment service"); }
        await step();
        return a;
      },
    };
    const d = o.wrap ? o.wrap(base) : base;
    return { d, s: simple(sql, d, step) };
  };
  /** A process dying is part of the story; anything else that was not foreseen is reported. */
  const attempt = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
    try { return await f(); } catch (e) {
      if (!(e instanceof Died) && !EXPECTED.test((e as Error).message) && !/payment service: 500/.test((e as Error).message)) unexpected.push((e as Error).message);
      if (/sold_out/.test((e as Error).message)) c.soldOut++;
      return undefined;
    }
  };

  // ---- the market ----
  const bps = [500, 875, 1250];
  await sql.query("insert into categories values ('tiles','Tiles','Carreaux',$1), ('timber','Timber','Bois',$2), ('paint','Paint','Peinture',$3)", bps);
  const buyers = [randomUUID(), randomUUID(), randomUUID()], operator = randomUUID();
  await sql.query("insert into profiles (user_id, role) values ($1, 'operator')", [operator]);
  const shops: { id: string; owner: string; account: string }[] = [];
  const goods: { id: string; price: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const owner = randomUUID();
    const id = (await sql.query("insert into sellers (owner_id, name) values ($1, $2) returning id", [owner, `Shop ${i}`])).rows[0].id;
    let account: string | undefined;
    for (let n = 0; !account && n < 30; n++) account = await attempt(() => market.startOnboarding(process_().d, id));
    if (!account) throw new Error("onboarding never got through");
    shops.push({ id, owner, account });
    for (let g = 0; g < 2; g++) {
      const price = 1 + r.int(r.chance(0.2) ? 60 : 24_000), stock = 1 + r.int(r.chance(0.5) ? 2 : 20);
      goods.push({ price, id: (await sql.query("insert into listings (seller_id, category_id, title_en, title_fr, price_cents, stock, listed_total, reviewed) values ($1, $2, 'x', 'x', $3, $4, $4, true) returning id", [id, r.pick(["tiles", "timber", "paint"]), price, stock])).rows[0].id });
    }
  }
  for (const s of shops) service.setAccount(books, s.account, "ready");
  await sql.query("update sellers set account_state = 'ready'");

  // ---- messages ----
  const queue: { m: service.Message; tries: number }[] = [];
  const deliver = async (all = false) => {
    for (const m of books.outbox.splice(0)) {
      if (!calm && net.chance(0.12)) { c.lost++; continue; }
      queue.push({ m, tries: 0 });
      if (!calm && net.chance(0.3)) { c.doubled++; queue.push({ m, tries: 0 }); }
    }
    if (!calm) for (let i = queue.length - 1; i > 0; i--) { const j = net.int(i + 1); [queue[i], queue[j]] = [queue[j]!, queue[i]!]; }
    const now = queue.splice(0, all || calm ? queue.length : net.int(queue.length + 1));
    await Promise.all(now.map(async (x) => {
      await sleep(net.int(4));
      const body = JSON.stringify(x.m), p = process_();
      const signature = await sign(body, SECRET, books.now);
      const status = await attempt(() => (o.mode === "ours" ? market.webhook(p.d, body, signature) : p.s.webhook(body, signature)));
      if (status !== 200 && ++x.tries < 5) queue.push(x);
    }));
  };
  const sweep = () => { const p = process_(0.3).d; return attempt(() => market.sweep(p, (e) => { if (e instanceof Died) throw e; if (!EXPECTED.test((e as Error).message) && !/payment service: 500/.test((e as Error).message)) unexpected.push((e as Error).message); })); };
  const background = async () => {
    if (o.mode === "ours") {
      const stalled = !calm && net.chance(0.4); // some processes hang so long that others take over their work, then go on
      await Promise.all([sweep(), attempt(() => market.work(process_().d)), ...(net.chance(0.4) ? [sweep()] : []),
        ...(stalled ? [1, 2, 3].map(async (n) => { await sleep(n * 12); c.stalls++; await age(150); await attempt(() => market.work(process_().d)); }) : [])]);
    }
    else await attempt(() => process_().s.expire());
  };

  // ---- people ----
  const paysLater: (() => void)[] = [];
  const buy = async (buyer: string, basket: { id: string; price: number; qty: number }[], pays: boolean) => {
    const key = randomUUID(), items = basket.map((g) => ({ listing: g.id, qty: g.qty }));
    const total = basket.reduce((n, g) => n + g.price * g.qty, 0);
    let got: { payment: string } | undefined;
    const before = c.soldOut;
    for (let n = 0; n < 3 && !got; n++) {
      const once = () => { const p = process_(); return attempt(() => (o.mode === "ours" ? market.checkout(p.d, buyer, key, items, total) : p.s.checkout(buyer, n ? randomUUID() : key, items))); };
      got = net.chance(0.15) && o.mode === "ours" ? (await Promise.all([once(), once()])).find(Boolean) : await once(); // a double click
      if (o.mode === "simple" || c.soldOut > before) break;
    }
    if (got) { c.orders++; if (pays) {
        const payment = got.payment, payNow = () => { if (service.pay(books, payment)) c.charged++; };
        if (r.chance(0.3)) paysLater.push(payNow); // leaves the page open and pays minutes, hours or days later
        else { await sleep(r.int(4)); payNow(); }
      } }
  };
  const basket = () => { const n = 1 + r.int(3), chosen = new Map<string, { id: string; price: number; qty: number }>(); for (let i = 0; i < n; i++) { const g = r.pick(goods); chosen.set(g.id, { ...g, qty: 1 + r.int(2) }); } return [...chosen.values()]; };
  const parts = async (where: string) => (await sql.query(`select so.*, o.buyer_id, s.owner_id from seller_orders so join orders o on o.id = so.order_id join sellers s on s.id = so.seller_id where o.status = 'paid' and ${where} order by so.id`)).rows;
  const refund = async () => {
    const list = (await sql.query("select i.id, i.qty, i.unit_cents, i.unit_fee_cents, so.id so, so.released_at, o.buyer_id, s.owner_id from order_items i join seller_orders so on so.id = i.seller_order_id join orders o on o.id = so.order_id join sellers s on s.id = so.seller_id where o.status = 'paid' order by so.released_at nulls last, i.id")).rows;
    if (!list.length) return;
    const i = r.chance(0.5) ? list[0] : r.pick(list), qty = 1 + r.int(i.qty), key = randomUUID();
    const id = (await attempt(() => rpcOn(sql).rpc("request_refund", { p_user: i.buyer_id, p_item: i.id, p_qty: qty, p_reason: "", p_key: key })))?.refund;
    if (!id) return;
    c.refunds++;
    if (i.released_at) c.refundsAfterPayout++;
    if (o.mode === "simple") return void (await attempt(() => process_().s.refund(id)));
    const decide = () => attempt(() => market.decideRefund(process_().d, r.chance(0.5) ? i.owner_id : operator, id, true));
    await Promise.all([decide(), ...(net.chance(0.3) ? [decide()] : []), ...(net.chance(0.6) ? [background()] : [])]); // racing the payout
  };
  const age = async (seconds: number) => {
    books.now += seconds;
    await setClock();
    if (!atRest && r.chance(0.35)) service.bankPayout(books, r.pick(shops).account); // the seller's balance goes to their bank by itself
  };

  for (let n = 0; n < 30; n++) {
    if (paysLater.length && r.chance(0.4)) paysLater.shift()!();
    const roll = r.next();
    if (roll < 0.26) await buy(r.pick(buyers), basket(), r.chance(0.85));
    else if (roll < 0.36) { // several buyers want the last piece at the same moment
      const g = r.pick(goods);
      await Promise.all(buyers.map((b) => buy(b, [{ ...g, qty: 1 }], r.chance(0.9))));
    } else if (roll < 0.5) for (const p of (await parts("so.shipped_at is null")).slice(0, 2)) await attempt(() => rpcOn(sql).rpc("mark_shipped", { p_user: p.owner_id, p_seller_order: p.id }));
    else if (roll < 0.64) { const p = (await parts("so.received_at is null")).at(0); if (p) { await attempt(() => rpcOn(sql).rpc("mark_received", { p_user: p.buyer_id, p_seller_order: p.id })); await background(); } }
    else if (roll < 0.8) await refund();
    else if (roll < 0.86) { const ch = Object.values(books.charges); if (ch.length && service.openDispute(books, r.pick(ch).id)) c.disputes++; }
    else if (roll < 0.9) { const d = Object.values(books.disputes); if (d.length) service.closeDispute(books, r.pick(d).id, r.chance(0.5)); }
    else if (roll < 0.94) service.setAccount(books, r.pick(shops).account, r.chance(0.6) ? "restricted" : "ready");
    else service.bankPayout(books, r.pick(shops).account);
    if (net.chance(0.7)) await deliver();
    if (net.chance(0.35)) await background();
    await age(net.chance(0.12) ? DAY * (1 + net.int(4)) : 60 + net.int(4 * 3600));
  }

  for (const f of paysLater) f();
  // ---- everything comes to rest: sellers are unblocked (a few are not), most disputes end, nothing breaks any more ----
  for (const s of shops) if (!r.chance(0.1)) service.setAccount(books, s.account, "ready");
  for (const d of Object.keys(books.disputes)) if (r.chance(0.8)) service.closeDispute(books, d, r.chance(0.5));
  calm = atRest = true;
  books.balance.push({ account: service.PLATFORM, amount: 5_000_000, available_on: 0, what: "topup" });
  // Mostly the sellers have other income in the end, so every debt can be collected and must be: no excuse left.
  if (r.chance(0.7)) for (const s of shops) books.balance.push({ account: s.account, amount: 5_000_000, available_on: 0, what: "other" });
  for (let n = 0; n < 7; n++) { await deliver(true); await background(); await background(); await age(n < 5 ? 1.3 * DAY : 600); }
  await background();

  c.transfers = Object.keys(books.transfers).length;
  c.reversals = Object.values(books.transfers).reduce((n, t) => n + t.reversals.length, 0);
  if (o.mode === "ours") {
    c.forgottenKeys = (await sql.query("select count(*)::int n from money_ops where done_at > first_sent_at + interval '12 hours'")).rows[0].n;
    c.debts = (await sql.query("select count(*)::int n from (select seller_id from ledger_entries where account = 'payable' group by 1 having sum(amount) > 0) x")).rows[0].n;
  }
  return { seed, findings: await check(sql, structuredClone(books), o.mode === "ours"), counts: c, unexpected };
}
