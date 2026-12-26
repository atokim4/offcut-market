// Is the checker any good? Eight bugs, put in one at a time. Each must be found, and named as what it is.
// node test/faults/planted.ts [seeds per bug] [first seed] [only this bug, 1-8]
import { randomUUID } from "node:crypto";
import type { Deps } from "../../src/market/market.ts";
import { type Patch, startCluster } from "../pg.ts";
import type { Fault } from "./checker.ts";
import { live, type Result } from "./story.ts";

const M = "0002_money.sql";
const bugs: { name: string; expect: Fault[]; patches?: Patch[]; wrap?: (d: Deps) => Deps }[] = [
  { name: "a new idempotency key for every try", expect: ["seller paid twice", "refund wrong"], wrap: (d) => ({ ...d, pay: (c) => d.pay({ ...c, ...(c.key ? { key: randomUUID() } : {}) }) }) },
  { name: "transfers on their way are not counted when planning", expect: ["seller paid twice"], patches: [{ file: M, from: "where seller_order_id = v.id and status in ('queued', 'done')) m on true;", to: "where seller_order_id = v.id and status = 'done') m on true;" }] },
  { name: "a refund does not lower what the seller gets", expect: ["seller overpaid"], patches: [{ file: M, from: "and o.dispute_state in ('none', 'won') then v.share_cents else 0 end as entitled", to: "and o.dispute_state in ('none', 'won') then v.share_at_sale else 0 end as entitled" }] },
  { name: "stock is read and written without a lock", expect: ["oversold"], patches: [
    { file: M, from: "order by id for no key update;\n  select count(*) into wanted from pg_temp.basket;", to: ";\n  create temp table if not exists seen (id uuid, stock integer) on commit delete rows; delete from pg_temp.seen; insert into pg_temp.seen select id, stock from public.listings;\n  perform pg_sleep(0.003);\n  select count(*) into wanted from pg_temp.basket;" },
    { file: M, from: "update public.listings l set stock = l.stock - b.qty\n  from pg_temp.basket b, public.sellers s\n  where l.id = b.listing and l.stock >= b.qty", to: "update public.listings l set stock = z.stock - b.qty\n  from pg_temp.basket b, public.sellers s, pg_temp.seen z\n  where z.id = l.id and l.id = b.listing and z.stock >= b.qty" }] },
  { name: "the fee is rounded down", expect: ["seller overpaid", "books wrong"], patches: [
    { file: M, from: "sum(b.qty::bigint * ((l.price_cents::bigint * c.fee_bps + 5000) / 10000))", to: "sum(b.qty::bigint * ((l.price_cents::bigint * c.fee_bps) / 10000))" },
    { file: M, from: "b.qty, l.price_cents, (l.price_cents::bigint * c.fee_bps + 5000) / 10000", to: "b.qty, l.price_cents, (l.price_cents::bigint * c.fee_bps) / 10000" }] },
  { name: "goods go back on sale without closing the payment", expect: ["expired but charged"], wrap: (d) => ({ ...d, pay: async (c) => (c.path.endsWith("/cancel") ? { status: 200, body: {} } : c.path.startsWith("/v1/payment_intents/") ? d.pay(c).then((a) => (a.body.status === "requires_payment_method" ? { status: 200, body: { ...a.body, status: "canceled" } } : a)) : d.pay(c)) }) },
  { name: "a dispute does not stop the payout", expect: ["seller overpaid"], patches: [{ file: M, from: "case when v.released_at is not null and o.dispute_state in ('none', 'won') then", to: "case when v.released_at is not null then" }] },
  { name: "a finished operation is booked again", expect: ["books wrong"], patches: [
    { file: M, from: "if m.status = 'done' then return; end if;\n  if p_outcome = 'done' then\n    if m.status <> 'queued' then", to: "if p_outcome = 'done' then\n    if m.status not in ('queued', 'done') then" },
    ...["transfer', p_op", "reversal', p_op", "refund', r.id"].map((x) => ({ file: M, from: `perform public.post('${x}::text,`, to: `perform public.post('${x}::text || gen_random_uuid(),` }))] },
];

const [seeds = "24", first = "5001", only] = process.argv.slice(2);
let missed = 0;
for (const [n, bug] of bugs.entries()) {
  if (only && Number(only) !== n + 1) continue;
  const cluster = await startCluster(bug.patches);
  const todo = Array.from({ length: Number(seeds) }, (_, i) => Number(first) + i);
  const results: Result[] = [];
  await Promise.all(Array.from({ length: 5 }, async () => { for (let s = todo.shift(); s !== undefined; s = todo.shift()) results.push(await live(cluster, s, { mode: "ours", faults: true, ...(bug.wrap ? { wrap: bug.wrap } : {}) })); }));
  await cluster.stop();
  const hit = results.filter((r) => r.findings.some((f) => bug.expect.includes(f.fault)));
  const kinds = [...new Set(results.flatMap((r) => r.findings.map((f) => f.fault)))].join(", ");
  if (!hit.length) missed++;
  console.log(`${hit.length ? "caught" : "MISSED"}  ${n + 1}. ${bug.name}: ${hit.length} of ${seeds} seeds (${kinds || "nothing"}${results.some((r) => r.unexpected.length) ? `; errors: ${[...new Set(results.flatMap((r) => r.unexpected))][0]}` : ""})`);
}
process.exit(missed ? 1 : 0);
