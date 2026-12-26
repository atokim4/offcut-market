// Goes through the app without a browser and without JavaScript, by filling in its forms.
// node test/walk.ts http://127.0.0.1:PORT SWEEP_SECRET
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { base, Person, person } from "./person.ts";
const sweepSecret = process.argv[3] ?? "";
let failed = 0;
const see = (what: string, ok: boolean, extra = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${extra}`}`); };

const anyone = await new Person().go("/en");
see("the shop shows goods of three sellers", /Tile Shed/.test(anyone.text) && /Timber Loft/.test(anyone.text) && /Paint Corner/.test(anyone.text), anyone.text.slice(0, 300));
await anyone.go("/fr"); see("French page, French money", /lang="fr"/.test(anyone.html) && /24,99 \$/.test(anyone.text), anyone.text.slice(0, 200));
await anyone.go("/en?q=oak&cat=timber"); see("search finds the oak board only", /Oak board/.test(anyone.text) && !/Spruce/.test(anyone.text));
await anyone.go("/en/orders"); see("orders need a sign-in", /\/sign-in$/.test(anyone.url));
await anyone.go("/de"); see("unknown language is 404", anyone.status === 404, String(anyone.status));

const buyer = await person("buyer");
see("buyer signed in", /Sign out/.test(buyer.text), buyer.text.slice(0, 200));
await buyer.go("/en"); await buyer.press("Add to basket", {}, 0);
await buyer.go("/en?q=oak"); await buyer.press("Add to basket");
await buyer.go("/en?q=chalk"); await buyer.press("Add to basket");
see("basket with several sellers", (buyer.text.match(/Demo (Tile|Timber|Paint)/g)?.length ?? 0) >= 2, buyer.text);
await buyer.press("Go to payment", { expected: "1" }); see("a changed total is refused", /A price has changed/.test(buyer.text), buyer.text.slice(0, 300));
await buyer.go("/en/basket"); await buyer.press("Go to payment"); see("order waits for payment", /Waiting for payment/.test(buyer.text), buyer.text.slice(0, 300));
const order = buyer.url;
await buyer.press("Pay (simulated)"); see("paid", /Paid/.test(buyer.text) && !/Waiting/.test(buyer.text), buyer.text.slice(0, 300));
await buyer.press("I have received it"); see("one part received", /Seller’s money released, /.test(buyer.text) && /I have received it/.test(buyer.text), buyer.text.slice(0, 900));
while (/I have received it/.test(buyer.text)) await buyer.press("I have received it");
await buyer.press("Ask for a refund", { qty: "1", reason: "two boards cracked" }); see("refund asked", /Requested/.test(buyer.text), buyer.text.slice(0, 400));

const operator = await person("operator");
see("operator sees the books at zero", /The books balance/.test(operator.text) && /Adds up to \$0\.00/.test(operator.text), operator.text.slice(0, 900));
see("operator sees the refund request", /two boards cracked/.test(operator.text));
await operator.press("Pay back", {}, 1); see("operator approved", !/two boards cracked/.test(operator.text) && /Adds up to \$0\.00/.test(operator.text), operator.text.slice(0, 500));
await buyer.go(order); see("buyer got the money back", /Refunded/.test(buyer.text), buyer.text.slice(0, 500));
const seller = await person("seller");
see("seller has a statement", /Payout statement/.test(seller.text) && /Demo Tile Shed/.test(seller.text), seller.text.slice(0, 300));
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const goods = { title_en: "Test slab", title_fr: "Dalle test", price: "12,5", stock: "2" };
await seller.press("Put up for sale", { ...goods, photo: new Blob(["<svg onload=alert(1)>"], { type: "image/png" }) }); see("a picture that is none is refused", /That picture could not be used/.test(seller.text), seller.text.slice(0, 300));
await seller.press("Put up for sale", { ...goods, photo: new Blob([pixel], { type: "image/png" }) }); see("seller lists goods, waiting for review", /Test slab 2 in stock \$12\.50 Waiting for review/.test(seller.text), seller.text.slice(-900));
const link = /src="(http[^"]+token=[^"]+)"/.exec(seller.html)?.[1]?.replaceAll("&amp;", "&"); see("its picture loads", !!link && (await fetch(link)).headers.get("content-type") === "image/png", String(link));
await anyone.go("/en?q=slab"); see("nobody else sees it", !/Test slab/.test(anyone.text));
await seller.press("Mark as shipped"); see("seller ships", !/That did not work/.test(seller.text));
await seller.go("/en/operator"); see("seller cannot open the operator page", seller.status === 404, String(seller.status));
const stranger = await person("seller"); await stranger.go(new URL(order).pathname); see("another person cannot open the order", stranger.status === 404, String(stranger.status));
await operator.go("/en/operator"); await operator.press("Open a dispute"); await operator.press("We lost"); see("dispute lost, books still at zero", /Dispute lost/.test(operator.text) && /Adds up to \$0\.00/.test(operator.text), operator.text.slice(0, 500));

const fresh = await person("new"); await fresh.press("Open the shop", { name: "Corner of things" }); see("a new shop waits for its account check", /Being checked/.test(fresh.text), fresh.text.slice(0, 600));
await fresh.press("Finish the check (simulated)"); see("and is ready after it", /Payout account: Ready/.test(fresh.text), fresh.text.slice(0, 600));

// Two people press at the same moment for the last piece; one person presses twice.
const [a, b] = await Promise.all([person("buyer"), person("buyer")]);
for (const p of [a, b]) { await p.go("/en?q=birch"); await p.press("Add to basket"); await p.press("Update", { qty: "3" }); }
await Promise.all([a.press("Go to payment"), b.press("Go to payment")]);
see("4 in stock, two orders of 3: one gets them", [a, b].filter((p) => /Waiting for payment/.test(p.text)).length === 1 && [a, b].filter((p) => /Somebody was faster/.test(p.text)).length === 1, `${a.text.slice(0, 200)} | ${b.text.slice(0, 200)}`);
const winner = /Waiting for payment/.test(a.text) ? a : b, there = winner.url;
await Promise.all([1, 2, 3].map(async () => { const p = Object.assign(new Person(), { jar: new Map(winner.jar) }); await p.go(there); await p.press("Pay (simulated)"); }));
await winner.go(there); see("paid three times at once, booked once", /Paid/.test(winner.text) && !/Waiting for payment/.test(winner.text));
await operator.go("/en/operator"); see("books still at zero", /Adds up to \$0\.00/.test(operator.text));
const odd = await person("buyer"); odd.jar.set("basket", encodeURIComponent('{"__proto__":{"x":1},"x":5,"d2000000-0000-4000-8000-000000000010":-4,"d2000000-0000-4000-8000-000000000011":1e99}'));
await odd.go("/en/basket"); see("a made-up basket cookie is an empty basket", odd.status === 200 && /Your basket is empty/.test(odd.text), odd.text.slice(0, 300));
for (const p of ["/en", "/en/sign-in", "/fr/sell"]) for (const [, js] of (await seller.go(p)).html.matchAll(/src="(\/_next\/[^"]+\.js)"/g)) if (/service_role|SUPABASE_SECRET|WEBHOOK_SECRET|DEMO_PASSWORD/.test(await (await fetch(base + js)).text())) see(`no secrets in ${js}`, false);

const stack = JSON.parse(readFileSync(process.env.STACK!, "utf8")) as Record<string, string>;
const sb = createClient(stack.SUPABASE_URL!, stack.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
await sb.auth.signInWithPassword({ email: "buyer@demo.example.com", password: stack.DEMO_PASSWORD! });
const { error: taken } = await sb.auth.updateUser({ password: "somebody else's now" });
const after = await person("buyer"); see("a changed demo password does not lock the next visitor out", !taken && /Sign out/.test(after.text), String(taken));

const send = (path: string, headers: Record<string, string>) => fetch(base + path, { method: "POST", headers, body: "{}" }).then((r) => r.status);
see("forged message refused", (await send("/api/payment-webhook", { "payment-signature": "t=1,v1=00" })) === 400);
see("sweep without the secret refused", (await send("/api/sweep", {})) === 401);
see("sweep with the secret runs", (await send("/api/sweep", { authorization: `Bearer ${sweepSecret}` })) === 204);
see("reset without the secret refused", (await send("/api/reset", {})) === 401);
see("reset with the secret", (await send("/api/reset", { authorization: `Bearer ${sweepSecret}` })) === 204);
const next = await person("operator"); see("everything is as at the start", /The books balance/.test(next.text) && /Two tiles in one box/.test(next.text), next.text.slice(0, 600));
await anyone.go("/en?q=birch"); see("the shelves are full again", /4 in stock/.test(anyone.text));
console.log(failed ? `${failed} FAILED` : "all fine");
process.exit(failed ? 1 : 0);
