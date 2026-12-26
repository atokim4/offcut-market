// Everything the server does with money. The rules live in the database (supabase/migrations/0002_money.sql); this
// file talks to the payment service and reports back. Any line here may be the last one a process runs.
import type { Answer, Call } from "../standin/service.ts";
import { verify } from "../standin/signature.ts";

export interface Deps {
  db: { rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> }; // throws on error
  pay: (call: Call) => Promise<Answer>; // throws when there is no answer
  webhookSecret: string;
  now: () => number; // seconds
}
interface Op { id: string; kind: "transfer" | "reversal" | "refund"; amount: number; claim: string; seller: string; account: string; order: string; charge: string | null; transfer: string | null; old: boolean }

const ok = (a: Answer) => {
  if (a.status !== 200) throw new Error(`payment service: ${a.status} ${a.body?.error?.code}`);
  return a.body;
};
const get = async (d: Deps, path: string, params?: Record<string, unknown>) => ok(await d.pay({ method: "GET", path, params }));

/**
 * Creates something that is harmless when made twice, because only the one noted in the database is ever used.
 * A 500 is saved under its key and would come back for a day, so the next try takes the next key.
 */
async function create(d: Deps, path: string, params: Record<string, unknown>, key: string) {
  for (let n = 1; ; n++) {
    const a = await d.pay({ method: "POST", path, params, key: `${key}_${n}` });
    if (a.status < 500 || n === 4) return ok(a);
  }
}

async function* everything(d: Deps, path: string, params: Record<string, unknown>) {
  let after: string | undefined;
  for (;;) {
    const page = await get(d, path, { ...params, limit: 100, ...(after ? { starting_after: after } : {}) });
    yield* page.data;
    if (!page.has_more) return;
    after = page.data.at(-1).id;
  }
}

// ---- sellers ----
export async function startOnboarding(d: Deps, seller: string) {
  const a = await create(d, "/v1/accounts", { metadata: { seller } }, `account_${seller}`);
  const account = await d.db.rpc<string>("set_account", { p_seller: seller, p_account: a.id });
  await syncAccount(d, account);
  return account;
}
export async function syncAccount(d: Deps, account: string) {
  const readAt = new Date(d.now() * 1000).toISOString();
  const a = await get(d, `/v1/accounts/${account}`);
  const seller = await d.db.rpc<string | null>("set_account_state", { p_account: account, p_state: a.state, p_read_at: readAt });
  if (seller) await settle(d, [seller]);
}

// ---- buying ----
export async function checkout(d: Deps, buyer: string, key: string, items: { listing: string; qty: number }[], expected: number) {
  const o = await d.db.rpc("place_order", { p_buyer: buyer, p_key: key, p_items: items, p_expected: expected });
  if (o.payment || o.status !== "pending") return o as { order: string; total: number; payment: string };
  const payment = await createPayment(d, o.order, o.total);
  return { order: o.order as string, total: o.total as number, payment };
}
async function createPayment(d: Deps, order: string, total: number) {
  const i = await create(d, "/v1/payment_intents", { amount: total, currency: "cad", transfer_group: order, metadata: { order } }, `payment_${order}`);
  return d.db.rpc<string>("set_payment", { p_order: order, p_payment: i.id });
}

/** Asks the service what became of a payment. `late`: the time to pay is over, so close it first. */
async function syncPayment(d: Deps, order: string, payment: string, late = false) {
  let i = await get(d, `/v1/payment_intents/${payment}`);
  if (late && i.status === "requires_payment_method") {
    await d.pay({ method: "POST", path: `/v1/payment_intents/${payment}/cancel` }); // no key: closing twice does no harm
    i = await get(d, `/v1/payment_intents/${payment}`); // it may have been paid a moment earlier
  }
  if (i.status === "succeeded") await d.db.rpc("mark_paid", { p_order: order, p_payment: i.id, p_charge: i.latest_charge, p_amount: i.amount });
  if (i.status === "canceled") await d.db.rpc("expire_order", { p_order: order });
}

async function syncDispute(d: Deps, dispute: string) {
  const x = await get(d, `/v1/disputes/${dispute}`);
  const order = await d.db.rpc<string | null>("order_by_payment", { p_payment: x.payment_intent });
  if (!order) throw new Error(`dispute ${dispute} belongs to no order`);
  await syncPayment(d, order, x.payment_intent); // the message about the payment may still be on its way
  await d.db.rpc("apply_dispute", { p_order: order, p_dispute: x.id, p_amount: x.amount, p_state: x.status === "needs_response" ? "open" : x.status });
}

// ---- messages from the payment service: only a hint to go and look ----
export async function webhook(d: Deps, payload: string, signature: string | null): Promise<number> {
  if (!(await verify(payload, signature, d.webhookSecret, d.now()))) return 400;
  const e = JSON.parse(payload);
  const about = String(e.data?.object?.id ?? "");
  if (!(await d.db.rpc<boolean>("event_new", { p_id: e.id, p_type: e.type, p_object: about }))) return 200;
  if (e.type.startsWith("payment_intent.")) {
    const order = await d.db.rpc<string | null>("order_by_payment", { p_payment: about });
    if (!order) return 503; // our own note of this payment is not written yet: ask to send it again
    await syncPayment(d, order, about);
  } else if (e.type.startsWith("charge.dispute.")) await syncDispute(d, about);
  else if (e.type === "account.updated") await syncAccount(d, about);
  await d.db.rpc("event_done", { p_id: e.id });
  return 200;
}

// ---- moving money ----
/** Writes down what each seller is owed, or owes. Sends nothing. */
export async function settle(d: Deps, sellers: string[]) {
  for (const seller of new Set(sellers)) {
    const first = await d.db.rpc("plan_seller", { p_seller: seller });
    if (!first.need_balance) continue;
    const b = ok(await d.pay({ method: "GET", path: "/v1/balance", account: first.account }));
    await d.db.rpc("plan_seller", { p_seller: seller, p_available: b.available[0].amount });
  }
}

function send(d: Deps, op: Op) {
  const metadata = { op: op.id };
  if (op.kind === "transfer") return d.pay({ method: "POST", path: "/v1/transfers", params: { amount: op.amount, currency: "cad", destination: op.account, transfer_group: op.order, ...(op.charge ? { source_transaction: op.charge } : {}), metadata }, key: op.id });
  if (op.kind === "reversal") return d.pay({ method: "POST", path: `/v1/transfers/${op.transfer}/reversals`, params: { amount: op.amount, metadata }, key: op.id });
  return d.pay({ method: "POST", path: "/v1/refunds", params: { charge: op.charge, amount: op.amount, metadata }, key: op.id });
}
async function lookUp(d: Deps, op: Op): Promise<string | null> {
  const [path, params] = op.kind === "transfer" ? ["/v1/transfers", { transfer_group: op.order }] : op.kind === "reversal" ? [`/v1/transfers/${op.transfer}/reversals`, {}] : ["/v1/refunds", { charge: op.charge }];
  for await (const x of everything(d, path as string, params as Record<string, unknown>)) if (x.metadata.op === op.id) return x.id;
  return null;
}

async function carryOut(d: Deps, op: Op) {
  const finish = (outcome: "done" | "again" | "failed" | "refused", id: string | null = null, error: string | null = null) =>
    d.db.rpc("finish_op", { p_op: op.id, p_claim: op.claim, p_outcome: outcome, p_processor_id: id, p_error: error });
  if (op.old) { // the service forgets keys after a day: look before sending again
    const found = await lookUp(d, op);
    if (found) return finish("done", found);
  }
  const a = await send(d, op);
  const code = a.body?.error?.code ?? null;
  if (a.status === 200) return finish("done", a.body.id);
  if (a.status === 409 || a.status === 429) return finish("again", null, code);
  if (a.status >= 500) { // says nothing about whether it happened, and the key would repeat it for ever
    const found = await lookUp(d, op);
    return found ? finish("done", found) : finish("failed", null, code);
  }
  if (a.body?.error?.type === "idempotency_error") throw new Error(`operation ${op.id} was sent with other parameters`);
  if (op.kind === "refund") return finish(code === "charge_disputed" ? "refused" : "failed", null, code);
  await finish("failed", null, code);
  if (code === "insufficient_capabilities_for_transfer") await syncAccount(d, op.account);
}

/** Sends what was written down. Several of these may run at once. */
export async function work(d: Deps, limit = 10) {
  const ops = await d.db.rpc<Op[]>("claim_ops", { p_limit: limit });
  for (const op of ops) await carryOut(d, op);
  return ops.length;
}

export async function decideRefund(d: Deps, user: string, refund: string, approve: boolean) {
  const r = await d.db.rpc("decide_refund", { p_user: user, p_refund: refund, p_approve: approve });
  await settle(d, [r.seller]);
  return r.status as string;
}

/** Runs every few minutes and repairs whatever a lost message or a dead process left behind. */
export async function sweep(d: Deps, onError: (e: unknown) => void) {
  const each = async <T>(xs: T[], f: (x: T) => Promise<unknown>) => {
    for (const x of xs) try { await f(x); } catch (e) { onError(e); }
  };
  const todo = await d.db.rpc("sweep_list");
  await each(todo.orders as { order: string; payment: string | null; total: number; late: boolean }[], async (o) =>
    syncPayment(d, o.order, o.payment ?? (await createPayment(d, o.order, o.total)), o.late));
  await each(todo.accounts as string[], (a) => syncAccount(d, a));
  const seen = new Set<string>(todo.disputes);
  for await (const x of everything(d, "/v1/disputes", {})) seen.add(x.id);
  await each([...seen], (x) => syncDispute(d, x));
  await each((await d.db.rpc("sweep_list")).release as string[], (o) => d.db.rpc("release_order", { p_order: o }));
  await each((await d.db.rpc("sweep_list")).sellers as string[], (s) => settle(d, [s]));
  await work(d, 50);
}
