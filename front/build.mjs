// The page people see first: static, in English and French, with a button to the shop. The shop sleeps when nobody is there.
// node front/build.mjs https://ADDRESS-OF-THE-SHOP     writes front/dist, a folder any static host takes. Pictures: front/shots.ts
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const at = new URL(import.meta.url.replace("build.mjs", "")), here = (p) => new URL(p, at);
const shop = process.argv[2] ?? "";
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(shop)) { console.error("The address of the shop is missing, for example https://name.onrender.com (no slash at the end)"); process.exit(1); }
const run = JSON.parse(readFileSync(here("../results/final.json"), "utf8"));
const count = { all: run.seeds, ours: run.ours.clean, simple: run.simple.clean };
const source = "https://github.com/atokim4/offcut-market";

const T = {
  en: {
    name: "Offcut Market", other: ["fr", "/fr/", "Français"], skip: "Skip to the content",
    notice: "A personal project with made-up shops. Payments and payouts are simulated: no money moves.",
    title: "One payment, split over three sellers",
    lede: "A marketplace for leftover building materials, built with Next.js and Supabase. The buyer pays once. Each seller gets their part after the goods have arrived.",
    open: "Open the live shop", wait: "It sleeps when nobody is there and can take a minute to wake up.",
    waking: "The shop is waking up. That can take a minute, so read on meanwhile.", awake: "The shop is awake.", slow: "The shop needs longer than usual. The button works all the same.",
    noSignUp: "No sign-up: enter as the buyer, a seller or the operator with one click.",
    board: "Where one payment of $70.55 goes", cuts: ["Demo Tile Shed", "$28.74", "Demo Timber Loft", "$12.02", "Demo Paint Corner", "$23.10", "The marketplace’s fee", "$6.69"],
    steps: [
      ["The buyer fills one basket", "Goods of three sellers, one total, one payment. Each part stays on hold until the buyer says the goods are here, or until a set number of days after shipping.", "The basket: goods of three sellers and a total of $70.55 with each seller’s part"],
      ["The seller reads a statement that adds up", "Every order shows what was sold, refunded, kept as a fee, paid out and still on hold. If a buyer gets money back after the payout, the seller’s part of it is taken back and has its own column.", "A seller’s payout statement with one line per order and the totals"],
      ["The operator checks the books", "Whatever buyers paid sits at the payment service, with a bank in a dispute, on hold for a seller, or in the fees. All of it together has to come to zero.", "The operator’s books: five balances that add up to $0.00"],
    ],
    realTitle: "What is real and what is simulated",
    real: ["Real", "The app, the sign-ins, the database with its access rules, and the logic for orders, holds, payouts, refunds and disputes. You can try all of it."],
    fake: ["Simulated", "The payment service: cards, payouts to banks, the check of a new seller’s account and the banks’ disputes. They run against a stand-in I wrote. It has never been connected to a real one."],
    demo: ["Shared", "Everybody uses the same demo accounts, so you may see what somebody else clicked. Every night the shop goes back to its starting state."],
    testTitle: "How the money part was tested",
    test: `A script played ${count.all} made-up market stories with simulated payments: messages lost or sent twice, the server stopped halfway, refunds after the payout. A separate checker then compared the books.`,
    head: ["Stories with nothing wrong", `of ${count.all}`], ours: "This app", simple: "A simple version that pays out as soon as the payment message arrives",
    limit: "These are made-up stories. They say nothing about how a real payment service behaves.",
    code: "Read the code on GitHub", by: "Made by Sunnatulla E.",
  },
  fr: {
    name: "Marché des chutes", other: ["en", "/", "English"], skip: "Aller au contenu",
    notice: "Projet personnel avec des boutiques inventées. Les paiements et les versements sont simulés : aucun argent ne circule.",
    title: "Un seul paiement, réparti entre trois vendeurs",
    lede: "Un marché en ligne pour des restes de matériaux de construction, fait avec Next.js et Supabase. L’acheteur paie une fois. Chaque vendeur reçoit sa part une fois la marchandise arrivée.",
    open: "Ouvrir la boutique", wait: "Elle dort quand personne n’est là et peut mettre une minute à se réveiller.",
    waking: "La boutique se réveille. Cela peut prendre une minute, continuez à lire en attendant.", awake: "La boutique est réveillée.", slow: "La boutique met plus de temps que d’habitude. Le bouton fonctionne quand même.",
    noSignUp: "Sans inscription : entrez comme acheteur, vendeur ou exploitant en un clic.",
    board: "Où va un paiement de 70,55 $", cuts: ["Demo Tile Shed", "28,74 $", "Demo Timber Loft", "12,02 $", "Demo Paint Corner", "23,10 $", "Les frais du marché", "6,69 $"],
    steps: [
      ["L’acheteur remplit un seul panier", "Des articles de trois vendeurs, un total, un paiement. Chaque part est retenue jusqu’à ce que l’acheteur confirme la réception, ou jusqu’à un nombre de jours fixé après l’expédition.", "Le panier : des articles de trois vendeurs et un total de 70,55 $ avec la part de chacun"],
      ["Le vendeur lit un relevé qui tombe juste", "Pour chaque commande : ce qui a été vendu, remboursé, gardé comme frais, versé et encore retenu. Si un acheteur est remboursé après le versement, la part du vendeur est reprise et figure dans sa propre colonne.", "Le relevé de versements d’un vendeur, une ligne par commande et les totaux"],
      ["L’exploitant contrôle les comptes", "Ce que les acheteurs ont payé se trouve au service de paiement, à la banque en cas de litige, en retenue pour un vendeur ou dans les frais. Le tout doit donner zéro.", "Les comptes de l’exploitant : cinq soldes dont la somme est 0,00 $"],
    ],
    realTitle: "Ce qui est réel, ce qui est simulé",
    real: ["Réel", "L’application, les connexions, la base de données avec ses règles d’accès, et la logique des commandes, retenues, versements, remboursements et litiges. Vous pouvez tout essayer."],
    fake: ["Simulé", "Le service de paiement : les cartes, les virements aux banques, la vérification du compte d’un nouveau vendeur et les litiges des banques. Tout passe par un remplaçant que j’ai écrit. Il n’a jamais été relié à un vrai service."],
    demo: ["Partagé", "Tout le monde utilise les mêmes comptes de démonstration : vous verrez peut-être les clics de quelqu’un d’autre. Chaque nuit, la boutique revient à son état de départ."],
    testTitle: "Comment la partie argent a été testée",
    test: `Un script a joué ${count.all} histoires inventées avec des paiements simulés : messages perdus ou envoyés deux fois, serveur arrêté en route, remboursements après le versement. Un contrôleur séparé a ensuite comparé les comptes.`,
    head: ["Histoires sans aucune erreur", `sur ${count.all}`], ours: "Cette application", simple: "Une version simple qui verse l’argent dès l’arrivée du message de paiement",
    limit: "Ce sont des histoires inventées. Elles ne disent rien du comportement d’un vrai service de paiement.",
    code: "Lire le code sur GitHub (en anglais)", by: "Fait par Sunnatulla E.",
  },
};
// The basket on the picture after the fees of its categories: 8.75% on 31.50, 5% on 12.65, 12.5% on 26.40, each rounded half up.
const cents = [2874, 1202, 2310, 669], hue = ["p0", "p1", "p2", "fee"];
const size = (f) => { const b = readFileSync(here(`pics/${f}.png`)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const picture = (name, l, alt, first) => {
  const [w, h] = size(`${name}-${l}-desk`), [pw, ph] = size(`${name}-${l}-phone`);
  return `<picture><source media="(max-width: 44rem)" srcset="/pics/${name}-${l}-phone.png" width="${pw}" height="${ph}"><img src="/pics/${name}-${l}-desk.png" width="${w}" height="${h}" alt="${alt}"${first ? "" : ' loading="lazy"'}></picture>`;
};
const page = (l) => {
  const t = T[l], link = `${shop}/${l}`;
  return `<!doctype html>
<html lang="${l}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.name}: ${t.title}</title><meta name="description" content="${t.lede}">
<link rel="icon" href="/icon.svg"><link rel="alternate" hreflang="${t.other[0]}" href="${t.other[1]}">
<link rel="preload" href="/fonts/sofia-sans-xc.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/front.css"><script src="/front.js" defer></script>
</head>
<body>
<a class="skip" href="#content">${t.skip}</a>
<header>
  <p class="notice">${t.notice}</p>
  <div class="wide bar"><span class="brand"><svg viewBox="0 0 46 20" aria-hidden="true"><path fill="#e0b06b" d="M0 3h17v14H0z"/><path fill="#ffc629" d="M20 3h12v14H20z"/><path fill="#9fc3b2" d="M35 3h11v14H35z"/></svg>${t.name}</span><a href="${t.other[1]}" hreflang="${t.other[0]}" lang="${t.other[0]}">${t.other[2]}</a></div>
</header>
<main id="content" tabindex="-1">
  <div class="hero"><div class="wide">
    <h1>${t.title}</h1>
    <p class="lede">${t.lede}</p>
    <p class="go"><a class="button" href="${link}/sign-in">${t.open}</a> <span id="shop" role="status" data-icon="${shop}/icon.svg" data-waking="${t.waking}" data-awake="${t.awake}" data-slow="${t.slow}">${t.wait}</span></p>
    <p>${t.noSignUp}</p>
  </div></div>
  <div class="wide">
    <section class="board" aria-labelledby="board"><h2 id="board">${t.board}</h2>
      <div class="saw" aria-hidden="true">${cents.map((c, i) => `<span class="${hue[i]}" style="flex-grow:${c}"></span>`).join("")}</div>
      <ul>${cents.map((_, i) => `<li class="${hue[i]}">${t.cuts[2 * i]} <b>${t.cuts[2 * i + 1]}</b></li>`).join("")}</ul>
    </section>
${t.steps.map(([h, text, alt], i) => `    <section class="step"><div><h2>${h}</h2><p>${text}</p></div>${picture(["basket", "statement", "books"][i], l, alt, !i)}</section>`).join("\n")}
    <section><h2>${t.realTitle}</h2><dl>${[t.real, t.fake, t.demo].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl></section>
    <section class="test"><div><h2>${t.testTitle}</h2><p>${t.test}</p></div>
      <div><table><thead><tr><th scope="col">${t.head[0]}</th><th scope="col">${t.head[1]}</th></tr></thead><tbody><tr><th scope="row">${t.ours}</th><td>${count.ours}</td></tr><tr><th scope="row">${t.simple}</th><td>${count.simple}</td></tr></tbody></table><p class="small">${t.limit}</p></div></section>
    <p class="go last"><a class="button" href="${link}/sign-in">${t.open}</a> <a href="${source}">${t.code}</a></p>
  </div>
</main>
<footer class="wide small">${t.by}</footer>
</body>
</html>
`;
};
const css = `@font-face { font-family: "Sofia Sans"; src: url("/fonts/sofia-sans.woff2") format("woff2"); font-weight: 1 1000; font-display: swap; }
@font-face { font-family: "Sofia Sans XC"; src: url("/fonts/sofia-sans-xc.woff2") format("woff2"); font-weight: 1 1000; font-display: swap; }
:root { --pine: #143d2f; --ink: #16241d; --soft: #4a5b52; --ground: #eef2ee; --line: #c9d4cd; --chalk: #ffc629; color-scheme: light; }
* { box-sizing: border-box; margin: 0; }
body { background: var(--ground); color: var(--ink); font: 400 1.0625rem/1.55 "Sofia Sans", system-ui, sans-serif; font-variant-numeric: tabular-nums; }
::selection { background: var(--chalk); color: var(--ink); }
a { color: var(--pine); text-underline-offset: .2em; }
:focus-visible { outline: 3px solid #1d4fd8; outline-offset: 2px; border-radius: 3px; } main:focus { outline: 0; }
.wide { max-width: 76rem; margin-inline: auto; padding-inline: 1.25rem; }
.skip { position: absolute; left: -99rem; background: var(--chalk); color: var(--ink); padding: .6rem 1rem; z-index: 2; } .skip:focus { left: 1rem; top: .5rem; }
header, .hero { background: var(--pine); color: #fff; } header a { color: #fff; } header :focus-visible, .hero :focus-visible { outline-color: #fff; }
.notice { background: #0d2c21; font-size: .9375rem; line-height: 1.35; padding: .45rem 1.25rem; text-align: center; }
.bar { display: flex; justify-content: space-between; align-items: center; padding-block: 1rem; }
h1, h2, dt, .brand { font-family: "Sofia Sans XC", "Arial Narrow", sans-serif; font-weight: 800; line-height: 1.05; text-wrap: balance; }
.brand { font-size: 1.7rem; line-height: 1; display: flex; gap: .55rem; align-items: center; } .brand svg { height: 1.35rem; width: 3.1rem; }
.hero { padding-block: 2.6rem 3rem; }
h1 { font-size: clamp(2.7rem, 1.6rem + 5vw, 5.2rem); letter-spacing: -.01em; line-height: .98; max-width: 14ch; }
.lede { font-size: 1.25rem; max-width: 56ch; margin-top: 1.1rem; }
.go { display: flex; flex-wrap: wrap; align-items: center; gap: .8rem 1.2rem; margin-block: 1.6rem .8rem; } .go span { max-width: 44ch; }
.button { font-weight: 650; background: var(--chalk); color: var(--ink); border-radius: 5px; padding: .75rem 1.2rem; text-decoration: none; min-height: 2.75rem; } .button:hover { background: #f0b400; }
h2 { font-size: 2rem; } h2 + p { margin-top: .6rem; }
section { margin-top: 4.5rem; }
.board { margin-top: 2.4rem; } .board h2 { font-size: 1.5rem; }
.p0 { --c: #2a4fb0; } .p1 { --c: #b23a24; } .p2 { --c: #8a5a00; } .fee { --c: #5b6b63; }
.saw { display: flex; gap: 6px; height: 4.5rem; margin-block: .8rem .7rem; } .saw span { flex-basis: 0; background: linear-gradient(rgb(255 255 255 / .16), transparent 30%, transparent 78%, rgb(0 0 0 / .2)), var(--c); } .saw span:first-child { border-radius: 4px 0 0 4px; } .saw span:last-child { border-radius: 0 4px 4px 0; }
ul { padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: .3rem 1.6rem; } li::before { content: ""; display: inline-block; width: .7rem; height: .7rem; background: var(--c); margin-right: .45rem; border-radius: 1px; }
.step { display: grid; grid-template-columns: minmax(16rem, 1fr) 2.4fr; gap: 1.2rem 2.5rem; align-items: start; }
.step img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 6px; }
dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 1.5rem 2.5rem; margin-top: 1.1rem; } dl div { border-top: 2px solid var(--ink); padding-top: .7rem; } dt { font-size: 1.35rem; } dd { margin-top: .4rem; }
.test { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: 1.4rem 2.5rem; align-items: start; }
table { border-collapse: collapse; width: 100%; background: #fff; } th, td { text-align: left; font-weight: 400; padding: .7rem .8rem; border-bottom: 1px solid var(--line); } thead th { color: var(--soft); font-size: .9375rem; } td, th:last-child { text-align: right; white-space: nowrap; } td { font-weight: 700; font-size: 1.25rem; }
.small { font-size: .9375rem; color: var(--soft); margin-top: .7rem; } .last { margin-block: 3.5rem; }
footer { border-top: 1px solid var(--line); padding-block: 1.2rem 2rem; margin-top: 0 !important; }
@media (max-width: 44rem) { .step { grid-template-columns: 1fr; } section { margin-top: 3.2rem; } .saw { height: 3.4rem; } }
`;
const js = `// One picture of the shop is loaded: that wakes it, and it only arrives once the shop answers. Not repeated once it has.
const line = document.getElementById("shop"), say = (k) => { if (line.textContent !== line.dataset[k]) line.textContent = line.dataset[k]; }, began = Date.now();
const knock = () => {
  const p = new Image();
  p.onload = () => say("awake");
  p.onerror = () => { if (Date.now() - began > 150000) say("slow"); else setTimeout(knock, 5000); };
  p.src = line.dataset.icon + "?" + Date.now();
};
setTimeout(() => { if (line.textContent !== line.dataset.awake) say("waking"); }, 1500);
knock();
`;
const headers = `/*
  Content-Security-Policy: default-src 'none'; img-src 'self' ${shop}; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
`;
const out = here("dist/");
rmSync(out, { recursive: true, force: true });
mkdirSync(here("dist/fr/"), { recursive: true });
cpSync(here("pics/"), here("dist/pics/"), { recursive: true });
cpSync(here("../public/fonts/"), here("dist/fonts/"), { recursive: true });
cpSync(here("../public/icon.svg"), here("dist/icon.svg"));
for (const [f, text] of [["index.html", page("en")], ["fr/index.html", page("fr")], ["front.css", css], ["front.js", js], ["_headers", headers]]) writeFileSync(here(`dist/${f}`), text);
console.log(`front/dist is ready, its button goes to ${shop}`);
