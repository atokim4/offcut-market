// A stand-in for the payment service. It is NOT Stripe and moves no money.
// Request and answer shapes and the rules below follow Stripe's public docs (read 2026-12-26):
//  - refunding a charge does not touch its transfers; a reversal is its own call         docs.stripe.com/connect/separate-charges-and-transfers
//  - transfers tied to a charge (source_transaction) may not exceed it in total, succeed before it settles
//    and become available to the seller when it does; other transfers need available balance    (same page)
//  - a reversal needs that amount in the seller's available balance                             (same page)
//  - a key replays the first answer, 500s too; other parameters with the same key are an error;
//    keys are forgotten after 24 hours; failed validation is not saved                       docs.stripe.com/api/idempotent_requests
//  - messages may come twice, late and in any order; signed "t=…,v1=…"                       docs.stripe.com/webhooks
//  - disputed amounts are taken from the platform                                           docs.stripe.com/connect/disputes
// Not copied: fees of the service, currencies, asynchronous payment methods, refunds that fail later, second
// disputes, partial disputes, negative seller balances, reserves, rate limits, API v2 accounts.
//
// The whole state is plain JSON, so a hosted demo can keep it in one row.

export interface Account { id: string; state: "pending" | "ready" | "restricted"; metadata: Record<string, string> }
export interface Intent { id: string; amount: number; status: "requires_payment_method" | "succeeded" | "canceled"; transfer_group: string; metadata: Record<string, string>; latest_charge: string | null }
export interface Charge { id: string; payment_intent: string; amount: number; amount_refunded: number; disputed: boolean; available_on: number }
export interface Transfer { id: string; amount: number; amount_reversed: number; destination: string; source_transaction: string | null; transfer_group: string; metadata: Record<string, string>; reversals: Reversal[] }
export interface Reversal { id: string; amount: number; transfer: string; metadata: Record<string, string> }
export interface Refund { id: string; amount: number; charge: string; payment_intent: string; status: "succeeded"; metadata: Record<string, string> }
export interface Dispute { id: string; amount: number; charge: string; payment_intent: string; status: "needs_response" | "won" | "lost" }
export interface BalanceLine { account: string; amount: number; available_on: number; what: string }
export interface Message { id: string; type: string; created: number; data: { object: { id: string } & Record<string, unknown> } }

export interface Books {
  now: number; // seconds
  seq: number;
  keys: Record<string, { at: number; params: string; status: number; body: unknown }>;
  accounts: Record<string, Account>;
  intents: Record<string, Intent>;
  charges: Record<string, Charge>;
  transfers: Record<string, Transfer>;
  refunds: Record<string, Refund>;
  disputes: Record<string, Dispute>;
  balance: BalanceLine[];
  bank: { account: string; amount: number }[];
  outbox: Message[];
}
export interface Call { method: "GET" | "POST"; path: string; params?: Record<string, unknown>; key?: string; account?: string }
export interface Answer { status: number; body: any }

export const PLATFORM = "platform";
const DAY = 86_400;
export const newBooks = (now: number, float = 0): Books => ({
  now, seq: 0, keys: {}, accounts: {}, intents: {}, charges: {}, transfers: {}, refunds: {}, disputes: {}, bank: [], outbox: [],
  balance: float ? [{ account: PLATFORM, amount: float, available_on: 0, what: "topup" }] : [],
});

class Refusal extends Error {
  status: number; code: string; saved: boolean;
  constructor(status: number, code: string, saved = true) { super(code); this.status = status; this.code = code; this.saved = saved; }
}
const invalid = (what: string) => new Refusal(400, what, false);

const id = (b: Books, prefix: string) => `${prefix}_sim${String(++b.seq).padStart(8, "0")}`;
const tell = (b: Books, type: string, object: object) =>
  void b.outbox.push({ id: id(b, "evt"), type, created: b.now, data: { object: structuredClone(object) as Message["data"]["object"] } });
const book = (b: Books, account: string, amount: number, available_on: number, what: string) => void b.balance.push({ account, amount, available_on, what });
export const available = (b: Books, account: string) => b.balance.reduce((n, l) => (l.account === account && l.available_on <= b.now ? n + l.amount : n), 0);
export const pending = (b: Books, account: string) => b.balance.reduce((n, l) => (l.account === account && l.available_on > b.now ? n + l.amount : n), 0);

const cents = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw invalid("parameter_invalid_integer");
  return n;
};
const need = <T>(from: Record<string, T>, key: unknown): T => {
  const x = typeof key === "string" && Object.hasOwn(from, key) ? from[key] : undefined;
  if (!x) throw new Refusal(404, "resource_missing", false);
  return x;
};
const meta = (p: Record<string, unknown>) => ({ ...((p.metadata as Record<string, string>) ?? {}) });

function list<T extends { id: string }>(all: T[], p: Record<string, unknown>) {
  const newest = [...all].reverse();
  const from = p.starting_after ? newest.findIndex((x) => x.id === p.starting_after) + 1 : 0;
  const limit = Math.min(Number(p.limit ?? 10), 100);
  return { object: "list", data: newest.slice(from, from + limit), has_more: newest.length > from + limit };
}

function run(b: Books, c: Call): unknown {
  const p = c.params ?? {};
  const [, , kind, one, sub] = c.path.split("/");
  const route = `${c.method} ${kind}${one ? "/:id" : ""}${sub ? `/${sub}` : ""}`;
  switch (route) {
    case "POST accounts": {
      const a: Account = { id: id(b, "acct"), state: "pending", metadata: meta(p) };
      return (b.accounts[a.id] = a);
    }
    case "GET accounts/:id": return need(b.accounts, one);
    case "GET balance": {
      const who = c.account ? need(b.accounts, c.account).id : PLATFORM;
      return { object: "balance", available: [{ amount: available(b, who), currency: "cad" }], pending: [{ amount: pending(b, who), currency: "cad" }] };
    }
    case "POST payment_intents": {
      const i: Intent = { id: "", amount: cents(p.amount), status: "requires_payment_method", transfer_group: String(p.transfer_group ?? ""), metadata: meta(p), latest_charge: null };
      i.id = id(b, "pi");
      return (b.intents[i.id] = i);
    }
    case "GET payment_intents/:id": return need(b.intents, one);
    case "POST payment_intents/:id/cancel": {
      const i = need(b.intents, one);
      if (i.status !== "requires_payment_method") throw new Refusal(400, "payment_intent_unexpected_state");
      i.status = "canceled";
      tell(b, "payment_intent.canceled", i);
      return i;
    }
    case "POST transfers": {
      const amount = cents(p.amount);
      const to = need(b.accounts, p.destination);
      if (to.state !== "ready") throw new Refusal(400, "insufficient_capabilities_for_transfer");
      let on = b.now;
      let group = String(p.transfer_group ?? "");
      if (p.source_transaction) {
        const ch = need(b.charges, p.source_transaction);
        const used = Object.values(b.transfers).reduce((n, t) => (t.source_transaction === ch.id ? n + t.amount : n), 0);
        if (used + amount > ch.amount) throw new Refusal(400, "source_transaction_exceeded");
        on = Math.max(b.now, ch.available_on);
        group = b.intents[ch.payment_intent]!.transfer_group;
      } else if (available(b, PLATFORM) < amount) throw new Refusal(400, "balance_insufficient");
      const t: Transfer = { id: id(b, "tr"), amount, amount_reversed: 0, destination: to.id, source_transaction: (p.source_transaction as string) ?? null, transfer_group: group, metadata: meta(p), reversals: [] };
      book(b, PLATFORM, -amount, on, t.id);
      book(b, to.id, amount, on, t.id);
      return (b.transfers[t.id] = t);
    }
    case "GET transfers": return list(Object.values(b.transfers).filter((t) => !p.transfer_group || t.transfer_group === p.transfer_group), p);
    case "GET transfers/:id/reversals": return list(need(b.transfers, one).reversals, p);
    case "POST transfers/:id/reversals": {
      const t = need(b.transfers, one);
      const amount = cents(p.amount ?? t.amount - t.amount_reversed);
      if (amount > t.amount - t.amount_reversed) throw new Refusal(400, "reversal_exceeds_transfer");
      if (available(b, t.destination) < amount) throw new Refusal(400, "balance_insufficient");
      const r: Reversal = { id: id(b, "trr"), amount, transfer: t.id, metadata: meta(p) };
      t.reversals.push(r);
      t.amount_reversed += amount;
      book(b, t.destination, -amount, b.now, r.id);
      book(b, PLATFORM, amount, b.now, r.id);
      return r;
    }
    case "POST refunds": {
      const ch = need(b.charges, p.charge);
      const amount = cents(p.amount ?? ch.amount - ch.amount_refunded);
      if (ch.disputed) throw new Refusal(400, "charge_disputed");
      if (amount > ch.amount - ch.amount_refunded) throw new Refusal(400, "charge_already_refunded");
      const r: Refund = { id: id(b, "re"), amount, charge: ch.id, payment_intent: ch.payment_intent, status: "succeeded", metadata: meta(p) };
      ch.amount_refunded += amount;
      book(b, PLATFORM, -amount, b.now, r.id);
      tell(b, "charge.refunded", { ...ch });
      return (b.refunds[r.id] = r);
    }
    case "GET refunds": return list(Object.values(b.refunds).filter((r) => !p.charge || r.charge === p.charge), p);
    case "GET disputes": return list(Object.values(b.disputes), p);
    case "GET disputes/:id": return need(b.disputes, one);
  }
  throw new Refusal(404, "unknown_route", false);
}

/** One request. `broken`: the service answers 500, having done the work or not. That answer is saved under the key as well. */
export function handle(b: Books, c: Call, broken?: "before" | "after"): Answer {
  const params = JSON.stringify([c.path, c.params ?? {}, c.account ?? null]);
  for (const [k, v] of Object.entries(b.keys)) if (v.at < b.now - DAY) delete b.keys[k];
  const seen = c.method === "POST" && c.key ? b.keys[c.key] : undefined;
  if (seen) {
    if (seen.params !== params) return { status: 400, body: { error: { code: "idempotency_key_in_use", type: "idempotency_error" } } };
    return { status: seen.status, body: structuredClone(seen.body) };
  }
  let answer: Answer;
  let save = true;
  try {
    if (broken !== "before") answer = { status: 200, body: structuredClone(run(b, c)) };
    if (broken) answer = { status: 500, body: { error: { code: "api_error", type: "api_error" } } };
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    save = e.saved;
    answer = { status: e.status, body: { error: { code: e.code, type: "invalid_request_error" } } };
  }
  if (c.method === "POST" && c.key && save) b.keys[c.key] = { at: b.now, params, status: answer!.status, body: structuredClone(answer!.body) };
  return answer!;
}

// ---- what buyers, banks and the service itself do: no API calls ----
export function pay(b: Books, intent: string): boolean {
  const i = b.intents[intent];
  if (!i || i.status !== "requires_payment_method") return false;
  const ch: Charge = { id: id(b, "ch"), payment_intent: i.id, amount: i.amount, amount_refunded: 0, disputed: false, available_on: b.now + 2 * DAY };
  b.charges[ch.id] = ch;
  i.status = "succeeded";
  i.latest_charge = ch.id;
  book(b, PLATFORM, ch.amount, ch.available_on, ch.id);
  tell(b, "payment_intent.succeeded", i);
  return true;
}
export function openDispute(b: Books, charge: string): boolean {
  const ch = b.charges[charge];
  if (!ch || ch.disputed || ch.amount_refunded === ch.amount) return false;
  ch.disputed = true;
  const d: Dispute = { id: id(b, "dp"), amount: ch.amount - ch.amount_refunded, charge, payment_intent: ch.payment_intent, status: "needs_response" };
  b.disputes[d.id] = d;
  book(b, PLATFORM, -d.amount, b.now, d.id);
  tell(b, "charge.dispute.created", d);
  return true;
}
export function closeDispute(b: Books, dispute: string, won: boolean): boolean {
  const d = b.disputes[dispute];
  if (!d || d.status !== "needs_response") return false;
  d.status = won ? "won" : "lost";
  if (won) book(b, PLATFORM, d.amount, b.now, `${d.id}:won`);
  tell(b, "charge.dispute.closed", d);
  return true;
}
export function setAccount(b: Books, account: string, state: Account["state"]) {
  const a = b.accounts[account];
  if (!a || a.state === state) return;
  a.state = state;
  tell(b, "account.updated", a);
}
export function bankPayout(b: Books, account: string) {
  const amount = available(b, account);
  if (amount <= 0) return;
  book(b, account, -amount, b.now, "bank");
  b.bank.push({ account, amount });
}
