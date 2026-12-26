// Made-up shops, goods and three weeks of orders, made by the real money code on a moved clock.
// Nothing here is a real person or business. dev/make-seed.ts turns it into supabase/seed.sql.
import type { Pool } from "pg";
import * as market from "../src/market/market.ts";
import { withBooks } from "../src/standin/hosted.ts";
import * as service from "../src/standin/service.ts";
import { sign } from "../src/standin/signature.ts";

export const WHO = { buyer: "d0000000-0000-4000-8000-000000000001", operator: "d0000000-0000-4000-8000-000000000002", seller: "d0000000-0000-4000-8000-000000000003", seller2: "d0000000-0000-4000-8000-000000000004", seller3: "d0000000-0000-4000-8000-000000000005", buyer2: "d0000000-0000-4000-8000-000000000006" } as const;
export const demoMail = (who: string) => `${who}@demo.example.com`;

const cats = [["paint", "Paint", "Peinture", 1250], ["tiles", "Tiles", "Carreaux", 875], ["timber", "Timber", "Bois", 500]];
// category, picture, English, French, price in cents, pieces
type Good = [string, string, string, string, number, number];
const shops: { owner: keyof typeof WHO; name: string; goods: Good[] }[] = [
  { owner: "seller", name: "Demo Tile Shed", goods: [
    ["tiles", "floor-grey", "Grey floor tiles, 30 × 60 cm, box of 6", "Carreaux de sol gris, 30 × 60 cm, boîte de 6", 2499, 14],
    ["tiles", "wall-white", "White wall tiles, 10 × 20 cm, box of 25", "Carreaux muraux blancs, 10 × 20 cm, boîte de 25", 1799, 8],
    ["tiles", "hex-clay", "Clay hexagon tiles, 15 cm, box of 20", "Carreaux hexagonaux en terre cuite, 15 cm, boîte de 20", 3150, 5],
    ["tiles", "checker", "Black and ivory floor tiles, 20 cm, box of 12", "Carreaux de sol noirs et ivoire, 20 cm, boîte de 12", 2875, 7],
    ["paint", "tin-black", "Tile paint, matte black, 1 L", "Peinture pour carreaux, noir mat, 1 L", 1999, 3]] },
  { owner: "seller2", name: "Demo Timber Loft", goods: [
    ["timber", "oak", "Oak board, planed, 2 m", "Planche de chêne rabotée, 2 m", 3875, 6],
    ["timber", "battens", "Spruce battens, 1.2 m, bundle of 10", "Lattes d’épinette, 1,2 m, paquet de 10", 1265, 20],
    ["timber", "walnut", "Last walnut offcut, 80 cm", "Dernière chute de noyer, 80 cm", 5490, 1],
    ["timber", "ply", "Birch plywood, half sheet, 122 cm", "Contreplaqué de bouleau, demi-feuille, 122 cm", 2980, 4],
    ["timber", "skirting", "Pine skirting, primed, 2.4 m", "Plinthe en pin apprêtée, 2,4 m", 890, 0]] },
  { owner: "seller3", name: "Demo Paint Corner", goods: [
    ["paint", "tin-stain", "Outdoor wood stain, chestnut, 2.5 L", "Teinture extérieure pour bois, châtaigne, 2,5 L", 4333, 5],
    ["paint", "tin-sage", "Chalk paint, sage green, 750 ml", "Peinture à la craie, vert sauge, 750 ml", 2217, 9],
    ["paint", "tin-blue", "Door and trim paint, harbour blue, 1 L", "Peinture pour portes et moulures, bleu port, 1 L", 2640, 6]] },
];

export async function addSample(sql: Pool, d: market.Deps, clock: { move(days: number): Promise<void> }) {
  const one = async (q: string, v: unknown[] = []) => (await sql.query(q, v)).rows[0];
  const at = async (f: (b: service.Books) => void) => {
    for (const m of await withBooks(d.db, d.now(), (b) => { f(b); return b.outbox.splice(0); })) {
      const body = JSON.stringify(m), status = await market.webhook(d, body, await sign(body, d.webhookSecret, d.now()));
      if (status !== 200) throw new Error(`message ${m.type}: ${status}`);
    }
  };
  const sweep = () => market.sweep(d, (e) => { throw e; });
  for (const c of cats) await sql.query("insert into categories (id, name_en, name_fr, fee_bps) values ($1, $2, $3, $4)", c);
  await sql.query("insert into profiles (user_id, role, name) values ($1, 'operator', 'Demo operator')", [WHO.operator]);
  const listing: Record<string, { id: string; price: number }> = {};
  for (const [s, { owner, name, goods }] of shops.entries()) {
    const seller = `d1000000-0000-4000-8000-00000000000${s + 1}`;
    await sql.query("insert into sellers (id, owner_id, name) values ($1, $2, $3)", [seller, WHO[owner], name]);
    const account = await market.startOnboarding(d, seller);
    await at((b) => service.setAccount(b, account, "ready"));
    for (const [n, [cat, pic, en, fr, price, left]] of goods.entries()) {
      const id = `d2000000-0000-4000-8000-0000000000${s + 1}${n}`;
      listing[pic] = { id, price };
      await sql.query("insert into listings (id, seller_id, category_id, title_en, title_fr, price_cents, stock, listed_total, photo_path, reviewed) values ($1,$2,$3,$4,$5,$6,$7 + 20,$7 + 20,$8,true)", [id, seller, cat, en, fr, price, left, `/goods/${pic}.svg`]);
    }
  }

  let n = 0;
  const key = () => `d3000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const buy = async (who: "buyer" | "buyer2", wants: Record<string, number>, paid = true) => {
    const items = Object.entries(wants).map(([p, qty]) => ({ listing: listing[p]!.id, qty }));
    const o = await market.checkout(d, WHO[who], key(), items, Object.entries(wants).reduce((x, [p, q]) => x + listing[p]!.price * q, 0));
    if (paid) await at((b) => service.pay(b, o.payment));
    return o.order;
  };
  const part = (order: string, shop: string) => one("select so.id, s.owner_id, o.buyer_id, o.charge_id from seller_orders so join sellers s on s.id = so.seller_id join orders o on o.id = so.order_id where o.id = $1 and s.name like $2", [order, `%${shop}%`]);
  const ship = async (order: string, shop: string) => { const p = await part(order, shop); await d.db.rpc("mark_shipped", { p_user: p.owner_id, p_seller_order: p.id }); };
  const receive = async (order: string, shop: string) => { const p = await part(order, shop); await d.db.rpc("mark_received", { p_user: p.buyer_id, p_seller_order: p.id }); await sweep(); };
  const ask = async (order: string, pic: string, qty: number, reason: string) => {
    const i = await one("select i.id, o.buyer_id from order_items i join seller_orders so on so.id = i.seller_order_id join orders o on o.id = so.order_id where o.id = $1 and i.listing_id = $2", [order, listing[pic]!.id]);
    return (await d.db.rpc("request_refund", { p_user: i.buyer_id, p_item: i.id, p_qty: qty, p_reason: reason, p_key: key() })).refund as string;
  };
  const decide = async (refund: string, yes: boolean) => { await market.decideRefund(d, WHO.operator, refund, yes); await sweep(); };

  // 1: three sellers, all received and paid out. Later one tile is refunded, after the payout.
  const a = await buy("buyer", { "floor-grey": 4, oak: 2, "tin-sage": 1 });
  await clock.move(1); for (const s of ["Tile", "Timber", "Paint"]) await ship(a, s);
  await clock.move(3); for (const s of ["Tile", "Timber", "Paint"]) await receive(a, s);
  // 2: somebody else, hold period runs out by itself
  const b = await buy("buyer2", { "wall-white": 6, "tin-black": 2 });
  await ship(b, "Tile");
  await clock.move(4);
  await decide(await ask(a, "floor-grey", 1, "One box arrived cracked."), true); // the seller was paid already: taken back
  await clock.move(4); await sweep();
  // 3: refund before the payout
  const c = await buy("buyer2", { "hex-clay": 2, battens: 3 });
  await decide(await ask(c, "hex-clay", 1, "Ordered one box too many."), true);
  await ship(c, "Tile"); await ship(c, "Timber");
  await clock.move(2); await receive(c, "Timber");
  // 4: the bank opened a dispute, nobody has decided it yet
  const e = await buy("buyer2", { "tin-stain": 1, walnut: 1 });
  await ship(e, "Paint"); await clock.move(2); await receive(e, "Paint");
  const charge = (await one("select charge_id from orders where id = $1", [e])).charge_id;
  await at((x) => service.openDispute(x, charge)); await sweep();
  // 5: on its way to the demo buyer, one part received, one refund waiting for an answer
  await clock.move(2);
  const f = await buy("buyer", { checker: 3, ply: 1, "tin-blue": 1 });
  await ship(f, "Tile"); await ship(f, "Paint"); await clock.move(1); await receive(f, "Paint");
  await ask(f, "checker", 1, "Two tiles in one box have chipped corners.");
  // 6: paid an hour ago, nothing sent yet
  await clock.move(1);
  await buy("buyer2", { "floor-grey": 2, battens: 1 });
  await clock.move(1 / 24); await sweep();
  // The shelves show the numbers written above, whatever the orders took.
  for (const { goods } of shops) for (const [, pic, , , , left] of goods)
    await sql.query("update listings set listed_total = listed_total - (stock - $2), stock = $2 where id = $1", [listing[pic]!.id, left]);
}
