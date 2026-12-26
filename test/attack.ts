// Forms of one person sent with the session of another, the same press five times at once, sessions that ran out, broken cookies.
// bash dev/walk.sh test/attack.ts, and for the sessions JWT_EXP=100 bash dev/walk.sh test/attack.ts
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { base, Person, person } from "./person.ts";
const stack = JSON.parse(readFileSync(process.env.STACK!, "utf8")) as Record<string, string>;
const db = createClient(stack.SUPABASE_URL!, stack.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
let failed = 0;
const see = (what: string, ok: boolean, extra: unknown = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${JSON.stringify(extra)?.slice(0, 700)}`}`); };
const rows = async (table: string) => { const { data, error } = await db.from(table).select("*"); if (error) throw error; return data as Record<string, any>[]; };
const TABLES = ["settings", "categories", "listings", "orders", "seller_orders", "refunds", "money_ops", "ledger_entries"];
const everything = async () => JSON.stringify(await Promise.all(TABLES.map(async (t) => (await rows(t)).map((r) => JSON.stringify(r)).sort())));
const forms = (p: Person) => [...(p.html.split("<main")[1] ?? "").matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => f.includes("$ACTION"));
const again = (p: Person) => { const q = new Person(); q.jar = new Map(p.jar); q.url = p.url; return q; };

if (process.env.JWT_EXP) { // supabase-js renews 90 s before the end, so 100 s means: fresh for 10
  const p = await person("buyer"), old = [...p.jar.values()].join();
  await new Promise((r) => setTimeout(r, 12_000));
  const tabs = await Promise.all([1, 2, 3, 4].map(() => again(p).go("/en/orders")));
  see("sign-in ran out, four tabs at once: all still signed in", tabs.every((t) => /My orders/.test(t.text) && !t.url.endsWith("sign-in")), tabs.map((t) => t.url));
  see("and the new sign-in is stored", tabs.some((t) => [...t.jar.values()].join() !== old));
  const last = tabs.at(-1)!; await new Promise((r) => setTimeout(r, 12_000)); await last.go("/en/orders");
  see("still signed in after it ran out again", !last.url.endsWith("sign-in"), last.url);
  process.exit(failed ? 1 : 0);
}
const [buyer, seller, operator, stranger] = await Promise.all((["buyer", "seller", "operator", "new"] as const).map((w) => person(w)));
await buyer!.go("/en/orders"); const paid = /href="(\/en\/orders\/[^"]+)"/.exec(buyer!.html)![1]!; await buyer!.go(paid);
const theirs = { buyer: forms(buyer!), seller: forms(seller!), operator: forms(operator!) };
const before = await everything();
const nobody = new Person(); nobody.url = `${base}/en`;
const fill = { hold_days: "0", fee_tiles: "0", fee_paint: "0", fee_timber: "0", title_en: "x", title_fr: "x", price: "1", stock: "1", qty: "1" };
let sent = 0;
for (const f of theirs.operator) for (const p of [buyer!, stranger!, nobody]) { sent++; await again(p).send(f, fill, `${base}/en/operator`); }
for (const f of theirs.seller.filter((x) => !x.includes('name="title_en"'))) for (const p of [buyer!, stranger!, nobody]) { sent++; await again(p).send(f, fill, `${base}/en/sell`); }
for (const f of theirs.buyer) for (const p of [stranger!, seller!, nobody]) { sent++; await again(p).send(f, fill, base + paid); }
const now = JSON.parse(await everything()) as string[][], was = JSON.parse(before) as string[][];
see(`${sent} forms sent by the wrong person change nothing`, sent > 50 && JSON.stringify(now) === before, TABLES.filter((_, i) => JSON.stringify(now[i]) !== JSON.stringify(was[i])));

const five = <T>(f: () => Promise<T>) => Promise.all(Array.from({ length: 5 }, f));
await buyer!.go("/en?q=hexagon"); await buyer!.press("Add to basket"); await buyer!.go("/en?q=sage"); await buyer!.press("Add to basket");
const n = (await rows("orders")).length, checkout = buyer!.form("Go to payment"), at = buyer!.url;
const tries = await five(() => again(buyer!).send(checkout, {}, at));
see("checkout pressed five times at once: one order", (await rows("orders")).length === n + 1, tries.map((t) => t.url));
await buyer!.go(tries[0]!.url); const mine = buyer!.url.split("/").pop()!.split("?")[0]!, there = buyer!.url;
await buyer!.press("Pay (simulated)");
const got = buyer!.form("I have received it"); await five(() => again(buyer!).send(got, {}, there)); await buyer!.go(there); await buyer!.press("I have received it");
const parts = (await rows("seller_orders")).filter((p) => p.order_id === mine);
const ops = async () => (await rows("money_ops")).filter((m) => parts.some((p) => p.id === m.seller_order_id));
see("received five times at once: each seller paid once, the right amount", parts.length === 2 && await ops().then((o) => o.length === 2 && parts.every((p) => o.some((m) => m.kind === "transfer" && m.status === "done" && m.seller_order_id === p.id && m.amount_cents === p.total_cents - p.fee_cents))), await ops());
await buyer!.go(there);
const tile = parts.findIndex((p) => p.seller_id === "d1000000-0000-4000-8000-000000000001"), k = buyer!.html.indexOf("Clay hexagon") < buyer!.html.indexOf("Chalk paint") ? 0 : 1;
await buyer!.press("Ask for a refund", { qty: "1", reason: "race" }, k);
await Promise.all([seller!.go("/en/sell"), operator!.go("/en/operator")]);
const id = (await rows("refunds")).find((r) => r.reason === "race")!.id as string, of = (p: Person) => forms(p).find((f) => f.includes(id) && f.includes("Pay back"))!;
await Promise.all([...Array.from({ length: 3 }, () => again(seller!).send(of(seller!), {}, `${base}/en/sell`)), ...Array.from({ length: 3 }, () => again(operator!).send(of(operator!), {}, `${base}/en/operator`))]);
const after = (await ops()).filter((m) => m.seller_order_id === parts[tile]!.id && m.status === "done"), sum = (kind: string) => after.filter((m) => m.kind === kind).reduce((x, m) => x + m.amount_cents, 0);
see("refund approved six times at once by two people: money back once, seller's part taken back once", after.length === 3 && sum("refund") === 3150 && sum("transfer") === sum("reversal"), after);
await operator!.go("/en/operator"); see("the books balance", /The books balance/.test(operator!.text) && /Adds up to \$0\.00/.test(operator!.text));

const name = [...buyer!.jar.keys()].find((x) => x.startsWith("sb-"))!;
for (const [what, key, value] of [["broken session", name, "base64-%%%"], ["session that is no session", name, "base64-eyJhIjoxfQ"], ["long junk session", name, "x".repeat(6000)], ["basket that is a list", "basket", "[1,2]"], ["basket null", "basket", "null"], ["basket no JSON", "basket", "{"]] as const) {
  const p = new Person(); p.jar.set(key, value);
  for (const path of ["/en", "/en/basket", "/en/orders"]) { await p.go(path); if (p.status !== 200) see(`${what} on ${path}`, false, p.status); }
}
see("broken cookies break no page", true);
for (const path of ["/en?p=99", "/en?p=-1&cat=%00", "/en?q=%25_%5C'", "/en/orders/00000000-0000-0000-0000-000000000000", "/en?e=__proto__", "/en/sign-in?e=constructor"]) { const p = again(buyer!); await p.go(path); if (p.status >= 500) see(path, false, p.status); }
console.log(failed ? `${failed} FAILED` : "all fine");
process.exit(failed ? 1 : 0);
