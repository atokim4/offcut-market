import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { rpcOn, startCluster } from "./pg.ts";
import { addUp, statementLine } from "../lib/statement.ts";
import { check } from "./faults/checker.ts";

const cluster = await startCluster();
after(() => cluster.stop());
const state = /insert into private\.demo_state[\s\S]*?;\n/.exec(readFileSync(new URL("../supabase/seed.sql", import.meta.url), "utf8"))![0];

test("a shop without a saved demo state cannot be reset", async () => {
  const { pool, drop } = await cluster.fresh("real");
  await assert.rejects(rpcOn(pool).rpc("reset_demo"), /this is not a demo/);
  await drop();
});
test("the reset brings everything back, books included, with dates moved along", async () => {
  const { pool, drop } = await cluster.fresh("demo");
  const db = rpcOn(pool), one = async (q: string) => (await pool.query(q)).rows[0];
  await pool.query(state);
  await db.rpc("reset_demo");
  const picture = async () => JSON.stringify((await pool.query("select (select count(*) from orders) o, (select count(*) from money_ops) m, (select md5(string_agg(amount::text || account, ',' order by id)) from ledger_entries) l, (select string_agg(stock::text, ',' order by id) from listings) s")).rows);
  const before = await picture(), books = await db.rpc("standin_read");
  assert.deepEqual(await check(pool, books.books), []);
  await pool.query("update listings set stock = 0; update settings set hold_days = 80; update sellers set account_state = 'restricted'");
  await db.rpc("post", { p_kind: "test", p_ref: "x", p_lines: [{ account: "cash", amount: 5 }, { account: "fees", amount: -5 }] });
  await pool.query("update test_clock set at = at + interval '40 days'");
  await db.rpc("reset_demo");
  assert.equal(await picture(), before);
  assert.equal((await one("select hold_days from settings")).hold_days, 7);
  assert.ok((await one("select app_now() - max(paid_at) < interval '2 hours' as x from orders")).x);
  await db.rpc("post", { p_kind: "test", p_ref: "x", p_lines: [{ account: "cash", amount: 5 }, { account: "fees", amount: -5 }] }); // numbering goes on
  assert.equal(await db.rpc("standin_write", { p_version: books.version, p_books: books.books }), false); // somebody still writing the old books
  await drop();
});
test("the server's own role can neither change the books nor see a listing past its review", async () => {
  const { pool, drop } = await cluster.fresh("rights");
  const c = await pool.connect();
  await c.query("set role service_role");
  for (const q of ["truncate ledger_entries", "delete from journals", "update ledger_entries set amount = 1"]) await assert.rejects(c.query(q), /permission denied/);
  await c.query("reset role"); c.release();
  await pool.query(state); await rpcOn(pool).rpc("reset_demo");
  const l = (await pool.query("update listings set reviewed = false where stock > 0 and price_cents = 2499 returning id, price_cents")).rows[0];
  await assert.rejects(rpcOn(pool).rpc("place_order", { p_buyer: "d0000000-0000-4000-8000-000000000001", p_key: "d9000000-0000-4000-8000-000000000001", p_items: [{ listing: l.id, qty: 1 }], p_expected: l.price_cents }), /sold_out/);
  await drop();
});
test("every line of the payout statement adds up, and its totals are what the ledger says", async () => {
  const { pool, drop } = await cluster.fresh("statement");
  await pool.query(state); await rpcOn(pool).rpc("reset_demo");
  const parts = (await pool.query(`select so.seller_id, so.total_cents, so.fee_cents, so.released_at, o.dispute_state as dispute,
    (select coalesce(json_agg(r), '[]') from refunds r where r.seller_order_id = so.id) refunds, (select coalesce(json_agg(m), '[]') from money_ops m where m.seller_order_id = so.id) ops
    from seller_orders so join orders o on o.id = so.order_id where o.status = 'paid'`)).rows;
  let seen = 0;
  for (const seller of new Set(parts.map((p) => p.seller_id))) {
    const lines = parts.filter((p) => p.seller_id === seller).map(statementLine), all = addUp(lines);
    for (const l of [...lines, all]) {
      assert.equal(l.sold - l.refunded - l.fee - l.lost, l.share);
      assert.equal(l.sent - l.back + l.held + l.owed, l.share);
    }
    const books = Object.fromEntries((await pool.query("select account, -sum(amount)::int n from ledger_entries where seller_id = $1 group by 1", [seller])).rows.map((r) => [r.account, r.n]));
    assert.deepEqual([all.held, all.owed], [books.held ?? 0, books.payable ?? 0]);
    if (all.back && all.sent) seen++;
  }
  assert.ok(seen, "the sample has a payout that was partly taken back");
  await drop();
});
test("no delete or update without a where: hosted Supabase refuses those in calls through its API", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const sql = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n").replace(/--[^\n]*/g, "");
  const all = [...sql.matchAll(/\b(?:delete\s+from|update\s+[\w.]+(?:\s+\w+)?\s+set)\b[^;]*;/gi)].map((m) => m[0]);
  assert.ok(all.length > 20, `only ${all.length} statements found`);
  assert.deepEqual(all.filter((s) => !/\bwhere\b/i.test(s)), []);
});
