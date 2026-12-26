// Looks at the front page against the running shop: headers as on the static host, both languages, two widths, axe-core, waking up.
// bash dev/walk.sh front/check.ts     (OUT=folder for the pictures)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const shop = process.argv[2]!, out = process.env.OUT ?? "/tmp/market-front", axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
mkdirSync(out, { recursive: true });
execFileSync("node", [new URL("build.mjs", import.meta.url).pathname, shop]);
const dist = new URL("dist/", import.meta.url).pathname, kinds: Record<string, string> = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2" };
const headers = Object.fromEntries(readFileSync(`${dist}_headers`, "utf8").split("\n").slice(1).filter(Boolean).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const site = http.createServer((q, r) => { let f = q.url!.split("?")[0]!; if (f.endsWith("/")) f += "index.html"; try { const b = readFileSync(dist + f.slice(1)); r.writeHead(200, { ...headers, "content-type": kinds[f.split(".").pop()!] ?? "text/plain" }).end(b); } catch { r.writeHead(404).end(); } });
await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
let bad = 0, bytes = 0;
const see = (what: string, ok: boolean, extra: unknown = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${JSON.stringify(extra)}`}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
await Promise.all([["en", "/"], ["fr", "/fr/"]].flatMap(([lang, path]) => [["desk", 1280, 860], ["phone", 390, 844], ["small", 320, 640]].map(async ([size, width, height]) => {
  const p = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: Number(width), height: Number(height) } })).newPage(), errors: string[] = [], name = `${lang} ${size}`;
  p.on("console", (m) => m.type() === "error" && errors.push(m.text())); p.on("pageerror", (e) => errors.push(e.message));
  if (name === "en phone") p.on("response", async (r) => { if (r.url().startsWith(base)) bytes += (await r.body().catch(() => Buffer.alloc(0))).length; });
  await p.goto(base + path, { waitUntil: "networkidle" });
  await p.waitForFunction(() => { const s = document.getElementById("shop")!; return s.textContent === s.dataset.awake; }, null, { timeout: 15_000 }).catch(() => errors.push("the shop was not seen awake"));
  await p.evaluate(async () => { for (const i of document.images) { i.loading = "eager"; await i.decode(); } });
  const r = await p.evaluate(`(async()=>{${axe};const x=await axe.run();return{n:x.passes.length,wide:document.documentElement.scrollWidth-innerWidth,faults:x.violations.map(v=>v.id+": "+v.nodes[0].target+" "+v.nodes[0].failureSummary)}})()`) as { n: number; wide: number; faults: string[] };
  see(`${name}: ${r.n} axe rules, no faults, fits, no console errors`, r.n > 15 && r.wide <= 0 && !r.faults.length && !errors.length, { ...r, errors });
  await p.screenshot({ path: `${out}/${lang}-${size}.png`, fullPage: true });
  await p.locator(".button").first().click(); await p.waitForURL(`${shop}/${lang}/sign-in`); see(`${name}: the button opens the shop`, await p.locator("form:has(input[name=demo]) button").count() === 4);
})));
// A shop that sleeps: the first two knocks fail, and the page must not say "awake" before one is answered.
const p = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage(); let knocks = 0;
await p.route(`${shop}/**`, (r) => (++knocks < 3 ? r.fulfill({ status: 200, contentType: "text/html", body: "<p>starting" }) : r.continue()));
await p.goto(base); const first = await p.locator("#shop").textContent(); await p.waitForTimeout(2500); const second = await p.locator("#shop").textContent(); await p.waitForTimeout(9500); const third = await p.locator("#shop").textContent();
see("sleeping shop: says so, then waking, then awake", /sleeps/.test(first!) && /waking/.test(second!) && /is awake/.test(third!) && knocks === 3, { first, second, third, knocks });
await p.waitForTimeout(6000); see("no more knocks once it is awake", knocks === 3, knocks);
await browser.close(); site.close();
console.log(`front page on a phone: ${(bytes / 1024).toFixed(0)} KB`, bad ? `${bad} FAILED` : "all fine");
process.exit(bad ? 1 : 0);
