// How it is often written: pay the sellers inside the webhook, look before you insert, no locks, no notes of what was sent.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Deps } from "../../src/market/market.ts";
import { verify } from "../../src/standin/signature.ts";

export const simple = (sql: pg.Pool, d: Deps, step: () => Promise<void>) => {
  const q = async (text: string, v: unknown[] = []) => { await step(); const r = (await sql.query(text, v)).rows; await step(); return r; };
  const post = async (path: string, params: object) => (await d.pay({ method: "POST", path, params: params as Record<string, unknown>, key: randomUUID() }));
  const takeBack = async (order: string, account: string, amount: number) => {
    const all = (await d.pay({ method: "GET", path: "/v1/transfers", params: { transfer_group: order, limit: 100 } })).body.data;
    const t = all.find((x: any) => x.destination === account);
    if (t) await post(`/v1/transfers/${t.id}/reversals`, { amount });
  };
  return {
    async checkout(buyer: string, key: string, items: { listing: string; qty: number }[]) {
      const order = (await q("insert into orders (buyer_id, request_key, pay_until) values ($1, $2, app_now() + interval '30 minutes') returning id", [buyer, key]))[0].id;
      let total = 0;
      for (const i of items) {
        const l = (await q("select l.*, c.fee_bps from listings l join categories c on c.id = l.category_id where l.id = $1", [i.listing]))[0];
        if (l.stock < i.qty) throw new Error("sold_out");
        await q("update listings set stock = $2 where id = $1", [i.listing, l.stock - i.qty]);
        const fee = Math.round((l.price_cents * l.fee_bps) / 10_000);
        const so = (await q("insert into seller_orders (order_id, seller_id, total_cents, fee_cents) values ($1, $2, $3, $4) on conflict (order_id, seller_id) do update set total_cents = seller_orders.total_cents + excluded.total_cents, fee_cents = seller_orders.fee_cents + excluded.fee_cents returning id", [order, l.seller_id, i.qty * l.price_cents, i.qty * fee]))[0].id;
        await q("insert into order_items (seller_order_id, listing_id, title_en, title_fr, qty, unit_cents, unit_fee_cents) values ($1, $2, 'x', 'x', $3, $4, $5)", [so, l.id, i.qty, l.price_cents, fee]);
        total += i.qty * l.price_cents;
      }
      const p = (await post("/v1/payment_intents", { amount: total, transfer_group: order, metadata: { order } })).body;
      await q("update orders set total_cents = $2, payment_id = $3 where id = $1", [order, total, p.id]);
      return { order, payment: p.id as string };
    },
    async webhook(payload: string, signature: string) {
      if (!(await verify(payload, signature, d.webhookSecret, d.now()))) return 400;
      const e = JSON.parse(payload), x = e.data.object;
      if (e.type === "payment_intent.succeeded") {
        const o = (await q("select * from orders where payment_id = $1", [x.id]))[0];
        if (!o) return 404;
        if (o.status === "paid") return 200; // "already handled"
        for (const p of await q("select so.*, s.account_id from seller_orders so join sellers s on s.id = so.seller_id where so.order_id = $1", [o.id]))
          await post("/v1/transfers", { amount: p.total_cents - p.fee_cents, destination: p.account_id, source_transaction: x.latest_charge, transfer_group: o.id });
        await q("update orders set status = 'paid', charge_id = $2 where id = $1", [o.id, x.latest_charge]);
      } else if (e.type === "charge.dispute.created" || (e.type === "charge.dispute.closed" && x.status === "won")) {
        const o = (await q("select * from orders where charge_id = $1", [x.charge]))[0];
        if (!o) return 404;
        for (const p of await q("select so.*, s.account_id from seller_orders so join sellers s on s.id = so.seller_id where so.order_id = $1", [o.id]))
          if (e.type === "charge.dispute.created") await takeBack(o.id, p.account_id, p.total_cents - p.fee_cents);
          else await post("/v1/transfers", { amount: p.total_cents - p.fee_cents, destination: p.account_id, transfer_group: o.id });
      }
      return 200;
    },
    async refund(refund: string) {
      const r = (await q("select r.*, so.order_id, s.account_id, s.id as seller_id, o.charge_id from refunds r join seller_orders so on so.id = r.seller_order_id join sellers s on s.id = so.seller_id join orders o on o.id = so.order_id where r.id = $1", [refund]))[0];
      const a = await post("/v1/refunds", { charge: r.charge_id, amount: r.amount_cents });
      if (a.status !== 200) return;
      await q("update refunds set status = 'done' where id = $1", [refund]);
      await q("insert into money_ops (kind, seller_id, seller_order_id, refund_id, amount_cents, status, processor_id) values ('refund', $1, $2, $3, $4, 'done', $5)", [r.seller_id, r.seller_order_id, refund, r.amount_cents, a.body.id]);
      await takeBack(r.order_id, r.account_id, r.amount_cents - r.fee_cents);
    },
    async expire() { // gives the goods back after half an hour, without closing the payment
      for (const o of await q("select id from orders where status = 'pending' and pay_until < app_now()")) {
        await q("update orders set status = 'expired' where id = $1", [o.id]);
        for (const i of await q("select i.* from order_items i join seller_orders so on so.id = i.seller_order_id where so.order_id = $1", [o.id])) await q("update listings set stock = stock + $2 where id = $1", [i.listing_id, i.qty]);
      }
    },
  };
};
