// Is a small server enough? Pages signed out and in, actions, photos close to the limit, ten visitors at once.
// SLOW=1 bash dev/walk.sh test/small.ts      Prints the time per request and the most memory the app ever used.
import { readFileSync } from "node:fs";
import { Person, person } from "./person.ts";
const pid = process.env.APP_PID!, codes = new Map<number, number>();
const cpu = () => { const s = readFileSync(`/proc/${pid}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "); return (Number(f[11]) + Number(f[12])) * 10; };
const go = Person.prototype.go;
Person.prototype.go = async function (...a) { const r = await go.apply(this, a); codes.set(r.status, (codes.get(r.status) ?? 0) + 1); return r; };
const began = Date.now(), cpu0 = cpu();
const time = async (what: string, n: number, f: () => Promise<unknown>) => {
  const each: number[] = [], c = cpu();
  for (let i = 0; i < n; i++) { const t = Date.now(); await f(); each.push(Date.now() - t); }
  each.sort((a, b) => a - b);
  console.log(`${what}: middle ${each[n >> 1]} ms, longest ${each.at(-1)} ms, CPU ${((cpu() - c) / n).toFixed(0)} ms`);
};
let failed = 0;
const must = (what: string, ok: boolean) => { if (!ok) { failed++; console.log(`FAIL ${what}`); } };

const nobody = new Person();
await time("shop, signed out", 10, () => nobody.go("/en"));
let buyer!: Person, seller!: Person, operator!: Person;
await time("sign in", 1, async () => { buyer = await person("buyer"); });
seller = await person("seller"); operator = await person("operator");
await time("shop, signed in", 10, () => buyer.go("/en"));
await time("my orders", 10, () => buyer.go("/fr/orders"));
await time("sell", 10, () => seller.go("/en/sell"));
await time("operator", 10, () => operator.go("/en/operator"));
await time("add to basket (action and page after it)", 6, async () => { await buyer.go("/en"); await buyer.press("Add to basket"); });
must("the basket is filled", /Go to payment/.test(buyer.text));
await time("pay (checkout, payment, messages)", 1, async () => { await buyer.press("Go to payment"); await buyer.press("Pay (simulated)"); });
must("the order is paid", /Paid/.test(buyer.text));

// A JPEG file close to 1 MB: real headers, noise as picture data.
const noise = Buffer.alloc(1_040_000, 0); for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919 + (i >> 8) * 104729) % 255;
const jpeg = Buffer.concat([Buffer.from("ffd8" + "ffe000104a46494600010100000100010000" + "ffc0000b080010001001011100" + "ffda0008010100003f00", "hex"), noise, Buffer.from("ffd9", "hex")]);
await time(`list goods with a photo of ${jpeg.length} bytes`, 8, async () => {
  await seller.press("Put up for sale", { title_en: "Big photo", title_fr: "Grande photo", price: "5", stock: "1", photo: new Blob([jpeg], { type: "image/jpeg" }) });
  must(`photo taken: ${seller.url}`, !/could not be used|did not work/.test(seller.text));
});
must("the photos are listed", (seller.text.match(/Big photo/g)?.length ?? 0) >= 8);
await time("ten visitors at once, a page each", 3, () => Promise.all(Array.from({ length: 10 }, (_, i) => Object.assign(new Person(), { jar: new Map((i % 2 ? buyer : seller).jar) }).go(i % 2 ? "/en/orders" : "/en/sell"))));
await time("four photos at once", 1, async () => { await seller.go("/en/sell"); const f = seller.form("Put up for sale"); await Promise.all([1, 2, 3, 4].map((n) => Object.assign(new Person(), { jar: new Map(seller.jar), url: seller.url }).send(f, { title_en: `Four ${n}`, title_fr: "x", price: "5", stock: "1", photo: new Blob([jpeg], { type: "image/jpeg" }) }))); });

const used = Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]) / 1024;
console.log(`answers: ${[...codes].map(([k, n]) => `${n} × ${k}`).join(", ")}; the app had ${((cpu() - cpu0) / (Date.now() - began) * 100).toFixed(0)}% of one CPU; most memory ${used.toFixed(0)} MB`);
must("no server error", [...codes.keys()].every((c) => c < 500));
must("under 400 MB", used < 400);
process.exit(failed ? 1 : 0);
