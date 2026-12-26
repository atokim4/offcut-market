// The judge. Reads two things only: the payment service's own books and the database tables. It imports nothing
// from the app, recomputes every amount from prices, quantities and rates, and does not trust our ledger or our
// list of operations: those are compared with the service's books at the end.
import type pg from "pg";

interface ServiceBooks {
  now: number;
  accounts: Record<string, { id: string; state: string }>;
  intents: Record<string, { id: string; amount: number; status: string; latest_charge: string | null; metadata: Record<string, string> }>;
  charges: Record<string, { id: string; payment_intent: string; amount: number }>;
  transfers: Record<string, { id: string; amount: number; destination: string; transfer_group: string; metadata: Record<string, string>; reversals: { id: string; amount: number }[] }>;
  refunds: Record<string, { id: string; amount: number; charge: string; metadata: Record<string, string> }>;
  disputes: Record<string, { amount: number; charge: string; status: string }>;
  balance: { account: string; amount: number; what: string }[];
}
export type Fault = "seller paid twice" | "seller overpaid" | "seller underpaid" | "oversold" | "paid but not booked" | "expired but charged" | "refund wrong" | "books wrong" | "not finished";
export interface Finding { fault: Fault; detail: string }

/** holdRule false: for the simple version, which pays at once and keeps no books. */
export async function check(sql: pg.Pool, s: ServiceBooks, holdRule = true): Promise<Finding[]> {
  const out: Finding[] = [];
  const say = (fault: Fault, detail: string) => void out.push({ fault, detail });
  const q = async (text: string) => (await sql.query(text)).rows;
  const sellers = await q("select id, account_id from sellers");
  const orders = await q("select id, status, payment_id from orders");
  const parts = await q("select id, order_id, seller_id, shipped_at, received_at from seller_orders");
  const items = await q("select i.id, i.seller_order_id, i.listing_id, i.qty, i.unit_cents, c.fee_bps from order_items i join listings l on l.id = i.listing_id join categories c on c.id = l.category_id");
  const refunds = await q("select r.id, r.order_item_id, r.qty, r.status, m.processor_id from refunds r left join money_ops m on m.refund_id = r.id and m.status = 'done'");
  const listings = await q("select id, stock, listed_total from listings");
  const holdDays = (await q("select hold_days from settings"))[0].hold_days;

  const charges = Object.values(s.charges);
  const orderOf = (charge: string) => s.intents[s.charges[charge]!.payment_intent]!.metadata.order;
  const units = new Map<string, number>(); // pieces refunded per item, by the service's books

  // refunds: each one at the service belongs to exactly one of ours, with the amount the pieces cost
  const ours = new Map(refunds.filter((r) => r.processor_id).map((r) => [r.processor_id, r]));
  for (const r of Object.values(s.refunds)) {
    const mine = ours.get(r.id);
    const item = items.find((i) => i.id === mine?.order_item_id);
    if (!mine || !item) { say("refund wrong", `${r.id} is unknown to us`); continue; }
    if (r.amount !== mine.qty * item.unit_cents) say("refund wrong", `${r.id} is ${r.amount}, not ${mine.qty * item.unit_cents}`);
    if (orderOf(r.charge) !== parts.find((p) => p.id === item.seller_order_id).order_id) say("refund wrong", `${r.id} hit another order`);
    units.set(item.id, (units.get(item.id) ?? 0) + mine.qty);
  }
  for (const r of refunds) {
    if (r.status === "done" && (!r.processor_id || !s.refunds[r.processor_id])) say("refund wrong", `${r.id} says done, the buyer got nothing`);
    if (r.status === "sending") say("not finished", `refund ${r.id}`);
  }
  for (const i of items) if ((units.get(i.id) ?? 0) > i.qty) say("refund wrong", `item ${i.id}: more pieces refunded than bought`);

  // payments
  for (const o of orders) {
    const total = items.filter((i) => parts.some((p) => p.id === i.seller_order_id && p.order_id === o.id)).reduce((n, i) => n + i.qty * i.unit_cents, 0);
    const paid = charges.filter((c) => orderOf(c.id) === o.id);
    if (paid.length > 1) say("paid but not booked", `order ${o.id} charged ${paid.length} times`);
    if (paid.length && o.status === "expired") say("expired but charged", o.id);
    if (paid.length && o.status === "pending") say("paid but not booked", o.id);
    if (!paid.length && o.status === "paid") say("books wrong", `order ${o.id} is marked paid, nothing was charged`);
    if (paid[0] && paid[0].amount !== total) say("books wrong", `order ${o.id} charged ${paid[0].amount}, worth ${total}`);
  }

  // stock
  for (const l of listings) {
    const live = items.filter((i) => i.listing_id === l.id && orders.find((o) => o.id === parts.find((p) => p.id === i.seller_order_id).order_id).status !== "expired").reduce((n, i) => n + i.qty, 0);
    if (live > l.listed_total) say("oversold", `${l.id}: ${live} sold of ${l.listed_total}`);
    else if (live + l.stock !== l.listed_total) say("books wrong", `${l.id}: stock ${l.stock} + sold ${live} is not ${l.listed_total}`);
  }

  // what each seller should have by now
  const disputeOf = (order: string) => Object.values(s.disputes).find((d) => orderOf(d.charge) === order)?.status;
  const due = new Map<string, number>(sellers.map((x) => [x.id, 0]));
  let feesDue = 0, heldDue = 0;
  for (const p of parts) {
    const isPaid = charges.some((c) => orderOf(c.id) === p.order_id);
    if (!isPaid) continue;
    let share = 0, atSale = 0, fee = 0;
    for (const i of items.filter((x) => x.seller_order_id === p.id)) {
      const feePerPiece = Math.floor((i.unit_cents * i.fee_bps) / 10_000 + 0.5);
      share += (i.qty - (units.get(i.id) ?? 0)) * (i.unit_cents - feePerPiece);
      fee += (i.qty - (units.get(i.id) ?? 0)) * feePerPiece;
      atSale += i.qty * (i.unit_cents - feePerPiece);
    }
    const over = p.received_at || (p.shipped_at && p.shipped_at.getTime() / 1000 + holdDays * 86_400 <= s.now);
    const d = disputeOf(p.order_id);
    const lost = d === "lost";
    const free = (!d || d === "won") && (over || !holdRule);
    if (free) due.set(p.seller_id, due.get(p.seller_id)! + share);
    if (!lost) { feesDue += fee; if (!free) heldDue += share; }
    // one part of an order can never earn a seller more than its share at the sale
    const account = sellers.find((x) => x.id === p.seller_id).account_id;
    const sent = Object.values(s.transfers).filter((t) => t.transfer_group === p.order_id && t.destination === account);
    // Replayed in the order it happened, so a double payment that was taken back later still counts. Ids grow with time.
    const moves = sent.flatMap((t) => [{ id: t.id, n: t.amount }, ...t.reversals.map((r) => ({ id: r.id, n: -r.amount }))]).sort((a, b) => Number(/\d+$/.exec(a.id)![0]) - Number(/\d+$/.exec(b.id)![0]));
    let net = 0, most = 0;
    for (const m of moves) most = Math.max(most, (net += m.n));
    if (most > atSale) say("seller paid twice", `part ${p.id}: ${most} sent for ${atSale}`);
  }
  const balanceOf = (account: string) => s.balance.filter((l) => l.account === account).reduce((n, l) => n + l.amount, 0);
  const debts = new Map<string, number>(); // what the seller still owes us (+) or we owe a blocked seller (-)
  for (const x of sellers) {
    const net = Object.values(s.transfers).filter((t) => t.destination === x.account_id).reduce((n, t) => n + t.amount - t.reversals.reduce((m, r) => m + r.amount, 0), 0);
    const diff = net - due.get(x.id)!;
    debts.set(x.id, diff);
    // Too much is only acceptable when the money has left the seller's balance, so nothing could be taken back.
    if (diff > 0 && balanceOf(x.account_id) > 0) say("seller overpaid", `${x.id}: ${diff} too much, ${balanceOf(x.account_id)} still in the balance`);
    if (diff < 0 && s.accounts[x.account_id]!.state === "ready") say("seller underpaid", `${x.id}: ${-diff} missing`);
  }
  if (!holdRule) return out;

  // our own books must tell the same story, and add up
  const ledger = await q("select account, seller_id, sum(amount)::bigint n from ledger_entries group by 1, 2");
  const sum = (account: string) => ledger.filter((l) => l.account === account).reduce((n, l) => n + l.n, 0);
  const grand = ledger.reduce((n, l) => n + l.n, 0);
  if (grand !== 0) say("books wrong", `ledger adds up to ${grand}`);
  const uneven = await q("select journal_id from ledger_entries group by 1 having sum(amount) <> 0");
  if (uneven.length) say("books wrong", `${uneven.length} journals do not balance`);
  const real = s.balance.filter((l) => l.account === "platform" && l.what !== "topup").reduce((n, l) => n + l.amount, 0);
  if (sum("cash") !== real) say("books wrong", `cash ${sum("cash")}, at the service ${real}`);
  if (-sum("fees") !== feesDue) say("books wrong", `fees ${-sum("fees")}, should be ${feesDue}`);
  if (-sum("held") !== heldDue) say("books wrong", `held ${-sum("held")}, should be ${heldDue}`);
  const openDisputes = Object.values(s.disputes).filter((d) => d.status === "needs_response").reduce((n, d) => n + d.amount, 0);
  if (sum("disputed") !== openDisputes) say("books wrong", `disputed ${sum("disputed")}, should be ${openDisputes}`);
  for (const x of sellers) {
    const booked = ledger.find((l) => l.account === "payable" && l.seller_id === x.id)?.n ?? 0;
    if (booked !== debts.get(x.id)) say("books wrong", `seller ${x.id}: books say ${booked}, the service ${debts.get(x.id)}`);
  }
  const stuck = (await q("select count(*)::int n from money_ops where status = 'queued'"))[0].n;
  if (stuck) say("not finished", `${stuck} operations still queued`);
  return out;
}
