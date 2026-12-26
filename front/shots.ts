// The three pictures of the front page, taken from the running app: bash dev/walk.sh front/shots.ts
// Also the only run in Chrome with the app's own content rules switched on, so anything they block shows up as a fault here.
import { type Browser, chromium, type Page } from "playwright-core";
const base = process.argv[2]!, out = new URL("pics/", import.meta.url).pathname;
let bad = 0;
const fault = (s: string) => { bad++; console.log(`FAIL ${s}`); };
async function clip(p: Page, name: string, from: string, to: string, pad = 0, below = pad) {
  const a = await p.locator(from).first().boundingBox(), b = await p.locator(to).first().boundingBox(), width = p.viewportSize()!.width;
  if (!a || !b) return fault(`${name}: nothing to take a picture of`);
  const x = pad ? 0 : Math.min(a.x, b.x), y = a.y - pad;
  await p.screenshot({ path: `${out}${name}.png`, fullPage: true, clip: { x, y, width: pad ? width : Math.max(a.x + a.width, b.x + b.width) - x, height: b.y + b.height - y + below } });
}
async function tour(browser: Browser, lang: "en" | "fr", size: "desk" | "phone") {
  const phone = size === "phone", page = async (role: string) => {
    const p = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: phone ? { width: 390, height: 844 } : { width: 1040, height: 900 }, deviceScaleFactor: phone ? 2 : 1.5 })).newPage();
    p.on("console", (m) => m.type() === "error" && fault(`${lang} ${size} ${role} console: ${m.text().slice(0, 300)}`));
    p.on("pageerror", (e) => fault(`${lang} ${size} ${role}: ${e.message}`));
    await p.goto(`${base}/${lang}/sign-in`); await p.locator(`form:has(input[name=demo][value=${role}]) button`).click(); await p.waitForURL((u) => !u.pathname.endsWith("sign-in"));
    return p;
  };
  await Promise.all([
    page("buyer").then(async (p) => {
      for (const pic of ["hex-clay", "battens", "tin-blue"]) { await p.goto(`${base}/${lang}`); await p.locator(`li:has(img[src$="${pic}.svg"]) button`).click(); await p.waitForURL(/basket/); }
      await p.waitForLoadState("networkidle"); await p.evaluate(() => document.fonts.ready);
      if (phone) await clip(p, `basket-${lang}-${size}`, "main aside", "main aside"); else await clip(p, `basket-${lang}-${size}`, "main h1", "main .split", 24);
    }),
    page("seller").then(async (p) => { await p.goto(`${base}/${lang}/sell`, { waitUntil: "networkidle" }); const s = "section:has(table.fold)"; await clip(p, `statement-${lang}-${size}`, `${s} h2`, phone ? `${s} tbody tr:nth-child(1)` : `${s} table`, 20, phone ? 0 : 20); }),
    page("operator").then(async (p) => { await p.goto(`${base}/${lang}/operator`, { waitUntil: "networkidle" }); await clip(p, `books-${lang}-${size}`, "main section h2", "main section .split table", 20); }),
  ]);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
await Promise.all((["en", "fr"] as const).flatMap((l) => (["desk", "phone"] as const).map((s) => tour(browser, l, s).catch((e) => fault(`${l} ${s}: ${e.message.slice(0, 300)}`)))));
await browser.close();
console.log(bad ? `${bad} faults` : "12 pictures, no faults");
process.exit(bad ? 1 : 0);
