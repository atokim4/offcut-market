// Opens every page in Chrome, in both languages, at phone and desk width: axe-core, overflow, console errors, pictures.
// bash dev/walk.sh test/look.ts   (OUT=folder for the pictures)
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { type Browser, chromium, type Page } from "playwright-core";

const base = process.argv[2]!, out = process.env.OUT ?? "/tmp/market-look", axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
mkdirSync(out, { recursive: true });
let bad = 0, seen = 0, passed = 0;
async function look(page: Page, name: string, path?: string) {
  if (path) await page.goto(base + path, { waitUntil: "networkidle" });
  for (const [size, width, height] of [["desk", 1280, 860], ["phone", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.addScriptTag({ path: axe }).catch(() => page.evaluate(`0`));
    const r = await page.evaluate(async () => {
      const x = await (globalThis as any).axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] });
      return { passes: x.passes.length as number, wide: document.documentElement.scrollWidth - innerWidth, faults: x.violations.map((v: any) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target} ${v.nodes[0].failureSummary?.split("\n")[1] ?? ""}`) as string[] };
    });
    if (r.wide > 0) r.faults.push(`${r.wide} px too wide`);
    seen++; passed += r.passes; if (r.passes < 15) r.faults.push(`only ${r.passes} axe rules had something to check`); bad += r.faults.length;
    for (const f of r.faults) console.log(`FAIL ${name} ${size}: ${f}`);
    await page.screenshot({ path: `${out}/${name}-${size}.png`, fullPage: true });
  }
}
async function visit(browser: Browser, lang: "en" | "fr", role: string, tour: (p: Page, l: string) => Promise<void>) {
  const page = await (await browser.newContext({ bypassCSP: true, ignoreHTTPSErrors: true, locale: lang === "fr" ? "fr-CA" : "en-CA" })).newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/404/.test(m.text())) { bad++; console.log(`FAIL ${lang} ${role} console: ${m.text().slice(0, 300)}`); } });
  page.on("pageerror", (e) => { bad++; console.log(`FAIL ${lang} ${role} page error: ${e.message.slice(0, 300)}`); });
  try {
    if (role) { await page.goto(`${base}/${lang}/sign-in`); await page.locator(`form:has(input[name=demo][value=${role}]) button`).click(); await page.waitForURL((u) => !u.pathname.endsWith("sign-in")); }
    await tour(page, lang);
  } catch (e) { bad++; console.log(`FAIL ${lang} ${role}: ${(e as Error).message.slice(0, 400)}`); }
  await page.context().close();
}
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
await Promise.all((["en", "fr"] as const).flatMap((lang) => [
  visit(browser, lang, "", async (p, l) => {
    await look(p, `${l}-shop`, `/${l}`); await look(p, `${l}-nothing`, `/${l}?q=zzz`); await look(p, `${l}-signin`, `/${l}/sign-in?e=sign_in`); await look(p, `${l}-empty`, `/${l}/basket`); await look(p, `${l}-missing`, `/${l}/nothing-here`);
  }),
  visit(browser, lang, "buyer", async (p, l) => {
    await look(p, `${l}-orders`, `/${l}/orders`);
    await p.locator("main li h2 a").first().click(); await p.waitForURL(/orders\/./); await p.locator("details summary").first().click(); await look(p, `${l}-order`);
    for (const pic of ["hex-clay", "battens", "tin-blue"]) { await p.goto(`${base}/${l}`); await p.locator(`li:has(img[src$="${pic}.svg"]) button`).click(); await p.waitForURL(/basket/); }
    await look(p, `${l}-basket`);
    await p.locator("aside button").click(); await p.waitForURL(/orders\/./); await look(p, `${l}-topay`);
  }),
  visit(browser, lang, "seller", (p, l) => look(p, `${l}-sell`, `/${l}/sell`)),
  visit(browser, lang, "new", async (p, l) => { await look(p, `${l}-open`, `/${l}/sell`); await p.fill("input[name=name]", "Corner of things"); await p.locator("main form button").click(); await p.waitForSelector("section"); await look(p, `${l}-newshop`); }),
  visit(browser, lang, "operator", (p, l) => look(p, `${l}-operator`, `/${l}/operator`)),
]));
await browser.close();
console.log(`${seen} views, ${passed} axe rules passed on them, ${bad} faults`);
process.exit(bad ? 1 : 0);
