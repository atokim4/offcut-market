// CPU time of the Worker per request: the first request after the start, then the average of many. bash dev/walk.sh test/cpu.ts
// Measured in local workerd from /proc, in steps of 10 ms, so only the averages mean something.
import { readdirSync, readFileSync } from "node:fs";
const base = process.argv[2]!, group = process.env.WORKER_GROUP!;
const stat = (p: string) => { try { const s = readFileSync(`/proc/${p}/stat`, "utf8"); return { name: /\((.*)\)/.exec(s)![1]!, f: s.slice(s.lastIndexOf(")") + 2).split(" ") }; } catch { return undefined; } };
const pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => { const s = stat(p); return s?.f[2] === group && s.name === "workerd"; });
if (!pids.length) throw new Error("no workerd found");
// wrangler runs two: one with the app, one that only passes requests on. The app is the one that does more.
const each = () => pids.map((p) => { const x = stat(p); return x ? (Number(x.f[11]) + Number(x.f[12])) * 10 : 0; });
const since = (from: number[]) => each().map((n, i) => n - from[i]!).sort((x, y) => y - x);
const cookies = async (demo: string) => {
  const html = await (await fetch(`${base}/en/sign-in`)).text(), form = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(`value="${demo}"`))!;
  const body = new FormData();
  for (const [tag] of form.matchAll(/<input[^>]*>/g)) { const at = (n: string) => new RegExp(`\\s${n}="([^"]*)"`).exec(tag)?.[1]; if (at("name")) body.append(at("name")!, (at("value") ?? "").replaceAll("&quot;", '"')); }
  const r = await fetch(`${base}/en/sign-in`, { method: "POST", body, redirect: "manual", headers: { origin: base } });
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};
let start = each();
await (await fetch(`${base}/en`)).text();
console.log(`shop, first request after the start: ${since(start)[0]} ms`);
const who = { nobody: "", buyer: await cookies("buyer"), seller: await cookies("seller"), operator: await cookies("operator") };
const measure = async (what: string, n: number, f: () => Promise<Response>) => {
  for (let i = 0; i < 25; i++) await (await f()).text();
  start = each();
  for (let i = 0; i < n; i++) { const r = await f(); if (r.status >= 400) throw new Error(`${what}: ${r.status}`); await r.text(); }
  console.log(`${what}: ${since(start).map((x) => (x / n).toFixed(1)).join(" ms, proxy ")} ms`);
};
for (const [name, path, as] of [["nothing but an address (/)", "/", "nobody"], ["sign-in page", "/en/sign-in", "nobody"], ["shop", "/en", "nobody"], ["shop, signed in", "/en", "buyer"], ["search", "/fr?q=a", "nobody"], ["my orders", "/en/orders", "buyer"], ["sell", "/en/sell", "seller"], ["operator", "/en/operator", "operator"]] as const)
  await measure(name, 50, () => fetch(base + path, { redirect: "manual", headers: { cookie: who[as] } }));
const act = async (page: string, cookie: string, button: string, n: number) => {
  const html = await (await fetch(base + page, { headers: { cookie } })).text(), form = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(`>${button}<`))!;
  await measure(`action: ${button}`, n, () => {
    const body = new FormData();
    for (const [tag] of form.matchAll(/<input[^>]*>/g)) { const at = (k: string) => new RegExp(`\\s${k}="([^"]*)"`).exec(tag)?.[1]; if (at("name")) body.append(at("name")!, (at("value") ?? "").replaceAll("&quot;", '"')); }
    return fetch(base + page, { method: "POST", body, redirect: "manual", headers: { origin: base, cookie } });
  });
};
await act("/en", who.buyer, "Add to basket", 40);
await act("/en/operator", who.operator, "Check and send now", 40);
await act("/en/operator", who.operator, "Save", 40);
