import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import * as market from "../src/market/market.ts";
import { hostedPay, withBooks } from "../src/standin/hosted.ts";
import * as service from "../src/standin/service.ts";
import { sign, verify } from "../src/standin/signature.ts";
import { type Cluster, rpcOn, startCluster } from "./pg.ts";
import { check } from "./faults/checker.ts";

const DAY = 86_400, SECRET = "whsec_test_only";
let cluster: Cluster;
before(async () => { cluster = await startCluster(); });
after(() => cluster.stop());

async function shop(name: string, stock = 5) {
  const { pool: sql, drop } = await cluster.fresh(name, 12);
  const b = service.newBooks(Math.floor(Date.now() / 1000), 1_000_000);
  const d: market.Deps = { db: rpcOn(sql), pay: async (c) => service.handle(b, structuredClone(c)), webhookSecret: SECRET, now: () => b.now };
  const age = async (s: number) => { b.now += s; await sql.query("update test_clock set at = to_timestamp($1)", [b.now]); };
  await age(0);
  await sql.query("insert into categories values ('tiles', 'Tiles', 'Carreaux', 875)");
  const buyer = randomUUID(), operator = randomUUID();
  await sql.query("insert into profiles (user_id, role) values ($1, 'operator'), ($2, 'member')", [operator, buyer]);
  const sellers: { id: string; owner: string; account: string; listing: string }[] = [];
  for (const price of [1999, 333]) {
    const owner = randomUUID();
    const id = (await sql.query("insert into sellers (owner_id, name) values ($1, 'S') returning id", [owner])).rows[0].id;
    const account = await market.startOnboarding(d, id);
    service.setAccount(b, account, "ready");
    await market.syncAccount(d, account);
    const listing = (await sql.query("insert into listings (seller_id, category_id, title_en, title_fr, price_cents, stock, listed_total, reviewed) values ($1, 'tiles', 'x', 'x', $2, $3, $3, true) returning id", [id, price, stock])).rows[0].id;
    sellers.push({ id, owner, account, listing });
  }
  const errors: unknown[] = [];
  const sweep = () => market.sweep(d, (e) => errors.push(e));
  const tell = async (secret = SECRET) => { const codes = []; for (const m of b.outbox.splice(0)) { const body = JSON.stringify(m); codes.push(await market.webhook(d, body, await sign(body, secret, b.now))); } return codes; };
  const bought = async (qty = 2) => {
    const items = sellers.map((s) => ({ listing: s.listing, qty }));
    const o = await market.checkout(d, buyer, randomUUID(), items, qty * (1999 + 333));
    service.pay(b, o.payment);
    await tell();
    return { ...o, parts: (await sql.query("select so.*, i.id item from seller_orders so join order_items i on i.seller_order_id = so.id where order_id = $1 order by total_cents desc", [o.order])).rows };
  };
  const got = (n: number) => Object.values(b.transfers).filter((t) => t.destination === sellers[n]!.account).reduce((x, t) => x + t.amount - t.amount_reversed, 0);
  const right = async () => { assert.deepEqual(errors, []); assert.deepEqual(await check(sql, structuredClone(b)), []); };
  return { sql, b, d, age, buyer, operator, sellers, sweep, tell, bought, got, right, drop, errors };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const receive = (s: Shop, part: string) => s.d.db.rpc("mark_received", { p_user: s.buyer, p_seller_order: part });
const refund = async (s: Shop, item: string, qty: number, who: string = s.operator) => {
  const r = await s.d.db.rpc("request_refund", { p_user: s.buyer, p_item: item, p_qty: qty, p_reason: "", p_key: randomUUID() });
  return market.decideRefund(s.d, who, r.refund, true);
};

test("one payment, two sellers, each paid their share only after the goods arrived", async () => {
  const s = await shop("t_split");
  const o = await s.bought();
  await s.sweep();
  assert.equal(s.got(0) + s.got(1), 0);
  await receive(s, o.parts[0].id);
  await s.sweep();
  assert.equal(s.got(0), 2 * (1999 - 175)); // 8.75 % of 19.99 = 1.749 -> 1.75 per piece
  assert.equal(s.got(1), 0);
  await s.d.db.rpc("mark_shipped", { p_user: s.sellers[1]!.owner, p_seller_order: o.parts[1].id });
  await s.age(6.9 * DAY); await s.sweep();
  assert.equal(s.got(1), 0);
  await s.age(0.2 * DAY); await s.sweep();
  assert.equal(s.got(1), 2 * (333 - 29));
  await s.right(); await s.drop();
});

test("a refund after the payout takes the seller's part back in a separate step", async () => {
  const s = await shop("t_after");
  const o = await s.bought();
  await receive(s, o.parts[0].id); await s.sweep(); await s.age(3 * DAY);
  await refund(s, o.parts[0].item, 1); await s.sweep(); await s.sweep();
  assert.equal(s.got(0), 1999 - 175);
  await s.right(); await s.drop();
});

test("when the seller has already emptied the balance, the debt comes off the next payout", async () => {
  const s = await shop("t_debt");
  const o = await s.bought();
  await receive(s, o.parts[0].id); await s.sweep(); await s.age(3 * DAY);
  service.bankPayout(s.b, s.sellers[0]!.account);
  await refund(s, o.parts[0].item, 2); await s.sweep();
  assert.equal(s.got(0), 2 * 1824); // nothing there to take
  const next = await s.bought();
  await receive(s, next.parts[0].id); await s.sweep();
  assert.equal(s.got(0), 2 * 1824); // two pieces sold, two refunded: nothing more to send
  await s.right(); await s.drop();
});

test("dispute after the payout: taken back while open, paid again when won, gone when lost", async () => {
  for (const won of [true, false]) {
    const s = await shop(`t_dispute_${won}`);
    const o = await s.bought();
    for (const p of o.parts) await receive(s, p.id);
    await s.sweep(); await s.age(3 * DAY);
    service.openDispute(s.b, Object.keys(s.b.charges)[0]!); await s.tell(); await s.sweep(); await s.sweep();
    assert.equal(s.got(0) + s.got(1), 0);
    await assert.rejects(refund(s, o.parts[0].item, 1), /disputed/);
    service.closeDispute(s.b, Object.keys(s.b.disputes)[0]!, won); await s.tell(); await s.sweep();
    assert.equal(s.got(0), won ? 2 * 1824 : 0);
    await s.right(); await s.drop();
  }
});

test("a seller blocked after the sale is not paid until unblocked", async () => {
  const s = await shop("t_blocked");
  const o = await s.bought();
  service.setAccount(s.b, s.sellers[0]!.account, "restricted"); s.b.outbox.length = 0; // and we never hear of it
  await receive(s, o.parts[0].id); await s.sweep();
  assert.equal(s.got(0), 0);
  assert.equal((await s.sql.query("select account_state from sellers where id = $1", [s.sellers[0]!.id])).rows[0].account_state, "restricted");
  service.setAccount(s.b, s.sellers[0]!.account, "ready"); await s.tell(); await s.sweep();
  assert.equal(s.got(0), 2 * 1824);
  await s.right(); await s.drop();
});

test("a transfer whose answer was lost is found again after the service forgot its key", async () => {
  const s = await shop("t_forgot");
  const o = await s.bought();
  await receive(s, o.parts[0].id);
  await s.d.db.rpc("release_order", { p_order: o.order }); await market.settle(s.d, [s.sellers[0]!.id]);
  const mute = { ...s.d, pay: async (c: service.Call) => { service.handle(s.b, c); throw new Error("no answer"); } };
  await assert.rejects(market.work(mute), /no answer/);
  assert.equal(Object.keys(s.b.transfers).length, 1);
  await s.age(3 * DAY); await s.sweep();
  assert.equal(Object.keys(s.b.transfers).length, 1);
  assert.equal(s.got(0), 2 * 1824);
  await s.right(); await s.drop();
});

test("many sweeps at once over orders that share sellers block nobody", async () => {
  const s = await shop("t_locks", 60);
  for (let n = 0; n < 12; n++) for (const p of (await s.bought()).parts) await receive(s, p.id);
  await Promise.all(Array.from({ length: 6 }, s.sweep));
  await s.sweep();
  assert.equal(s.got(0), 24 * 1824);
  await s.right(); await s.drop();
});

test("twenty buyers, three pieces", async () => {
  const s = await shop("t_last", 3);
  const all = await Promise.allSettled(Array.from({ length: 20 }, () => market.checkout(s.d, randomUUID(), randomUUID(), [{ listing: s.sellers[0]!.listing, qty: 1 }], 1999)));
  assert.equal(all.filter((x) => x.status === "fulfilled").length, 3);
  assert.ok(all.every((x) => x.status === "fulfilled" || /sold_out/.test(String(x.reason))));
  await s.drop();
});

test("the basket cannot change prices, buy from itself, or order nothing", async () => {
  const s = await shop("t_price");
  const listing = s.sellers[0]!.listing;
  const buy = (who: string, qty: number, total: number) => market.checkout(s.d, who, randomUUID(), [{ listing, qty }], total);
  await assert.rejects(buy(s.buyer, 1, 1), /price_changed/);
  await assert.rejects(buy(s.sellers[0]!.owner, 1, 1999), /sold_out/);
  await assert.rejects(buy(s.buyer, 0, 0), /bad_basket/);
  await assert.rejects(buy(s.buyer, -1, -1999), /bad_basket/);
  assert.equal((await s.sql.query("select stock from listings where id = $1", [listing])).rows[0].stock, 5);
  assert.equal((await s.sql.query("select count(*)::int n from orders")).rows[0].n, 0);
  await s.drop();
});

test("only the parties act: strangers cannot ship, receive, ask for or approve a refund", async () => {
  const s = await shop("t_roles");
  const o = await s.bought(), p = o.parts[0], stranger: string = randomUUID(), other: string = s.sellers[1]!.owner;
  for (const who of [stranger, other, s.buyer]) await s.d.db.rpc("mark_shipped", { p_user: who, p_seller_order: p.id });
  for (const who of [stranger, other, s.sellers[0]!.owner, s.operator]) await s.d.db.rpc("mark_received", { p_user: who, p_seller_order: p.id });
  const row = (await s.sql.query("select shipped_at, received_at from seller_orders where id = $1", [p.id])).rows[0];
  assert.deepEqual(row, { shipped_at: null, received_at: null });
  await assert.rejects(s.d.db.rpc("request_refund", { p_user: stranger, p_item: p.item, p_qty: 1, p_reason: "", p_key: randomUUID() }), /not_found/);
  for (const who of [stranger, other, s.buyer]) await assert.rejects(refund(s, p.item, 1, who), /not_found/);
  assert.equal(await refund(s, p.item, 2, s.sellers[0]!.owner), "sending");
  await assert.rejects(refund(s, p.item, 1), /already_refunded/);
  await s.drop();
});

test("forged, old and altered messages change nothing", async () => {
  const s = await shop("t_forged");
  const o = await market.checkout(s.d, s.buyer, randomUUID(), [{ listing: s.sellers[0]!.listing, qty: 1 }], 1999);
  const body = JSON.stringify({ id: "evt_x", type: "payment_intent.succeeded", data: { object: { id: o.payment, status: "succeeded" } } });
  assert.equal(await market.webhook(s.d, body, await sign(body, "whsec_other", s.b.now)), 400);
  assert.equal(await market.webhook(s.d, body, await sign(body, SECRET, s.b.now - 301)), 400);
  assert.equal(await market.webhook(s.d, `${body} `, await sign(body, SECRET, s.b.now)), 400);
  assert.equal(await market.webhook(s.d, body, null), 400);
  // Even a rightly signed message is only a reason to look: this payment was never made.
  assert.equal(await market.webhook(s.d, body, await sign(body, SECRET, s.b.now)), 200);
  assert.equal((await s.sql.query("select status from orders")).rows[0].status, "pending");
  assert.ok(await verify("a", `x=1, v1=${"0".repeat(64)},${(await sign("a", SECRET, 5)).split(",").reverse().join(",")}`, SECRET, 5));
  await s.drop();
});

test("the books cannot be changed or left uneven, not even by the server", async () => {
  const s = await shop("t_books");
  await s.bought();
  await assert.rejects(s.sql.query("update ledger_entries set amount = amount + 1"), /append-only/);
  await assert.rejects(s.sql.query("delete from journals"), /append-only/);
  await assert.rejects(s.sql.query("insert into ledger_entries (journal_id, account, amount) select min(id), 'cash', 5 from journals"), /does not balance/);
  await s.drop();
});

test("the stand-in's books in one row lose nothing when thirty requests write at once", async () => {
  const s = await shop("t_hosted");
  const pay = hostedPay(s.d.db, s.d.now);
  const all = await Promise.all(Array.from({ length: 30 }, (_, i) => pay({ method: "POST", path: "/v1/payment_intents", params: { amount: 100 + i }, key: `k${i % 25}` })));
  assert.equal(all.filter((a) => a.status === 200).length, 25); // the last 5 reuse a key with another amount
  assert.equal(await withBooks(s.d.db, 0, (b) => Object.keys(b.intents).length), 25);
  await s.drop();
});

// ---- what browsers can reach ----
const as = async (sql: pg.Pool, role: string, user: string | null, text: string) => {
  const c = await sql.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [user ? JSON.stringify({ sub: user }) : ""]);
    return (await c.query(text)).rows;
  } finally { await c.query("rollback"); c.release(); }
};
test("browsers call no function, write no table, and read only their own rows", async () => {
  const s = await shop("t_access");
  const o = await s.bought();
  await receive(s, o.parts[0].id); await s.sweep(); await refund(s, o.parts[1].item, 1);
  const open = (await s.sql.query(`select p.proname from pg_proc p, unnest(array['anon','authenticated']) r where p.pronamespace = 'public'::regnamespace and has_function_privilege(r, p.oid, 'execute')`)).rows.map((x) => x.proname).filter((n) => n !== "app_now");
  assert.deepEqual(open, []);
  const writable = (await s.sql.query(`select c.relname from pg_class c, unnest(array['anon','authenticated']) r, unnest(array['insert','update','delete','truncate']) w where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') and c.relname <> 'test_clock' and has_table_privilege(r, c.oid, w)`)).rows;
  assert.deepEqual(writable, []);
  const noRules = (await s.sql.query("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity and relname <> 'test_clock'")).rows;
  assert.deepEqual(noRules, []);
  const n = async (who: string | null, table: string, role = "authenticated") => (await as(s.sql, role, who, `select count(*)::int n from ${table}`))[0].n;
  const [first, second] = s.sellers as [Shop["sellers"][0], Shop["sellers"][0]];
  assert.deepEqual([await n(s.buyer, "orders"), await n(s.buyer, "seller_orders"), await n(s.buyer, "order_items"), await n(s.buyer, "refunds"), await n(s.buyer, "money_ops"), await n(s.buyer, "ledger_entries")], [1, 2, 2, 1, 0, 0]);
  assert.deepEqual([await n(first.owner, "orders"), await n(first.owner, "seller_orders"), await n(first.owner, "order_items"), await n(first.owner, "refunds"), await n(first.owner, "money_ops")], [0, 1, 1, 0, 1]);
  assert.deepEqual([await n(second.owner, "refunds"), await n(second.owner, "money_ops")], [1, 1]);
  assert.ok((await as(s.sql, "authenticated", first.owner, "select seller_id from ledger_entries")).every((r) => r.seller_id === first.id));
  for (const t of ["orders", "seller_orders", "order_items", "refunds", "money_ops", "ledger_entries", "journals", "profiles"]) assert.equal(await n(randomUUID(), t), 0, t);
  assert.equal(await n(s.operator, "orders"), 1);
  assert.equal(await n(null, "listings", "anon"), 2);
  assert.equal((await as(s.sql, "anon", null, "select id, name from sellers")).length, 2);
  await assert.rejects(as(s.sql, "anon", null, "select account_id from sellers"), /permission denied/);
  await assert.rejects(as(s.sql, "authenticated", first.owner, "select * from sellers"), /permission denied/);
  for (const t of ["orders", "refunds", "ledger_entries", "standin_books", "payment_events"]) await assert.rejects(n(null, t, "anon"), /permission denied/, t);
  await assert.rejects(n(s.buyer, "standin_books"), /permission denied/);
  await s.drop();
});
