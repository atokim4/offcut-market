// Draws the pictures of the sample goods, one SVG each, with the measure of the real piece beside it. node scripts/draw.mjs
import { writeFileSync } from "node:fs";
const W = 480, H = 360;
let seed = 1;
const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
const mix = (hex, by) => "#" + hex.match(/\w\w/g).map((h) => Math.max(0, Math.min(255, Math.round(parseInt(h, 16) * (1 + by)))).toString(16).padStart(2, "0")).join("");
const f = (n) => n.toFixed(1);
const INK = "#16241d";
const rule = (x1, y1, x2, y2, text) => { // a measure line with end ticks
  const up = x1 === x2, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const t = up ? `M${x1 - 5} ${y1}h10M${x2 - 5} ${y2}h10` : `M${x1} ${y1 - 5}v10M${x2} ${y2 - 5}v10`;
  return `<path d="M${x1} ${y1}L${x2} ${y2}${t}" stroke="${INK}" stroke-width="1.5" fill="none"/><text x="${up ? mx + 10 : mx}" y="${up ? my + 6 : my + 20}" text-anchor="${up ? "start" : "middle"}" font-family="'Sofia Sans Extra Condensed','Arial Narrow',sans-serif" font-size="19" font-weight="600" fill="${INK}">${text}</text>`;
};
const shade = (body) => `<g filter="url(#s)">${body}</g>`;
/** A board lying flat: grain follows a few knots, the far end carries the yard's end paint. */
function board(x, y, w, h, base, { knots = 1, end = "", grain = 9 } = {}) {
  const id = `c${Math.round(x)}_${Math.round(y)}`, k = Array.from({ length: knots }, () => [rnd(x + w * 0.15, x + w * 0.85), rnd(y + h * 0.25, y + h * 0.75), rnd(5, 9)]);
  let lines = "";
  for (let i = 0; i <= grain; i++) {
    const y0 = y + (h * (i + rnd(-0.3, 0.3))) / grain;
    let d = "";
    for (let px = x; px <= x + w; px += 8) {
      let py = y0 + Math.sin(px / 60 + i) * 1.2;
      for (const [kx, ky, r] of k) { const dx = (px - kx) / (r * 2.4), push = Math.exp(-dx * dx) * r * 1.5; py += (y0 < ky ? -1 : 1) * push * Math.exp(-Math.abs(y0 - ky) / (h * 0.35)); }
      d += `${d ? "L" : "M"}${f(px)} ${f(py)}`;
    }
    lines += `<path d="${d}" stroke="${mix(base, rnd(-0.32, -0.12))}" stroke-width="${f(rnd(0.7, 2))}" fill="none" opacity=".75"/>`;
  }
  for (const [kx, ky, r] of k) lines += `<ellipse cx="${f(kx)}" cy="${f(ky)}" rx="${f(r * 1.5)}" ry="${f(r * 0.8)}" fill="${mix(base, -0.45)}"/><ellipse cx="${f(kx)}" cy="${f(ky)}" rx="${f(r * 0.7)}" ry="${f(r * 0.35)}" fill="${mix(base, -0.62)}"/>`;
  return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5"/></clipPath><g clip-path="url(#${id})"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${base}"/>${lines}${end ? `<rect x="${x + w - 12}" y="${y}" width="12" height="${h}" fill="${end}"/>` : ""}<rect x="${x}" y="${y + h - 4}" width="${w}" height="4" fill="${INK}" opacity=".14"/></g>`;
}
function tiles(x, y, cols, rows, w, h, colour, gap = 3) {
  let s = "";
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const base = mix(colour(c, r), rnd(-0.05, 0.05)), tx = x + c * (w + gap), ty = y + r * (h + gap);
    s += `<rect x="${tx}" y="${ty}" width="${w}" height="${h}" rx="1.5" fill="${base}"/><path d="M${tx + 2} ${ty + h - 2}V${ty + 2}H${tx + w - 2}" stroke="#fff" stroke-opacity=".35" stroke-width="1.5" fill="none"/>`;
    for (let i = 0; i < 5; i++) s += `<circle cx="${f(rnd(tx + 3, tx + w - 3))}" cy="${f(rnd(ty + 3, ty + h - 3))}" r="${f(rnd(0.5, 1.3))}" fill="${mix(base, rnd(-0.18, 0.14))}"/>`;
  }
  return s;
}
/** A tin with its lid off, standing beside a brushed-out sample. */
function tin(colour, w, h, size) {
  const x = 250 - w, y = 285 - h, cx = x + w / 2, ry = w * 0.13;
  let brush = "";
  for (let i = 0; i < 15; i++) brush += `<path d="M${f(285 + rnd(-6, 8))} ${f(112 + i * 9)}H${f(420 + rnd(-26, 12))}" stroke="${mix(colour, rnd(-0.1, 0.12))}" stroke-width="10.5" stroke-linecap="round"/>`;
  return shade(brush) + shade(`<path d="M${x} ${y}V${285}A${w / 2} ${ry} 0 0 0 ${x + w} 285V${y}Z" fill="#c3cbc7"/><path d="M${x} ${y}V${285}A${w / 2} ${ry} 0 0 0 ${x + w * 0.22} ${f(285 + ry * 0.75)}V${y}Z" fill="#fff" opacity=".45"/>
    <path d="M${x} ${y + h * 0.3}V${y + h * 0.8}A${w / 2} ${ry} 0 0 0 ${x + w} ${y + h * 0.8}V${y + h * 0.3}A${w / 2} ${ry} 0 0 1 ${x} ${y + h * 0.3}Z" fill="${colour}"/><ellipse cx="${cx}" cy="${y}" rx="${w / 2}" ry="${ry}" fill="#dfe5e2"/><ellipse cx="${cx}" cy="${y + 1}" rx="${w / 2 - 7}" ry="${ry - 4}" fill="${mix(colour, -0.12)}"/><path d="M${x + 14} ${y - 1}A${w / 2 - 12} ${ry - 6} 0 0 1 ${cx + 8} ${y - ry + 8}" stroke="#fff" stroke-opacity=".5" stroke-width="3" fill="none"/>`)
    + `<text x="${cx}" y="${y + h * 0.66}" text-anchor="middle" font-family="'Sofia Sans Extra Condensed','Arial Narrow',sans-serif" font-size="34" font-weight="700" fill="${colour === "#93a888" ? INK : "#fff"}">${size}</text>`;
}
const hex = (cx, cy, r) => Array.from({ length: 6 }, (_, i) => `${f(cx + r * Math.sin((i * Math.PI) / 3))},${f(cy - r * Math.cos((i * Math.PI) / 3))}`).join(" ");

const goods = {
  "floor-grey": ["#dfe6e2", () => shade(tiles(60, 62, 3, 2, 116, 100, () => "#8d9694")) + rule(60, 292, 176, 292, "60 cm")],
  "wall-white": ["#a9bfb6", () => shade(`<rect x="58" y="52" width="364" height="226" fill="#7d958b"/>` + Array.from({ length: 5 }, (_, r) => tiles(r % 2 ? 18 : 60, 54 + r * 45, 5, 1, 81, 42, () => "#f4f5f0")).join("")) + `<path d="M0 40H58V290H0ZM422 40H480V290H422Z" fill="#a9bfb6"/>` + rule(60, 296, 141, 296, "20 cm")],
  "hex-clay": ["#e4ddd3", () => { let s = ""; for (let r = 0; r < 4; r++) for (let c = 0; c < 4 - (r % 2); c++) { const b = mix("#b9613f", rnd(-0.14, 0.14)); s += `<polygon points="${hex(114 + c * 84 + (r % 2) * 42, 88 + r * 73, 45)}" fill="${b}"/><polygon points="${hex(114 + c * 84 + (r % 2) * 42, 88 + r * 73, 41)}" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2"/>`; } return `<g transform="translate(0 -12)">${shade(s)}</g>`; }],
  checker: ["#cfd8d3", () => shade(tiles(100, 40, 4, 4, 68, 60, (c, r) => ((c + r) % 2 ? "#2b2f2e" : "#ece6d3"))) + rule(100, 304, 168, 304, "20 cm")],
  "tin-black": ["#d9dfd4", () => tin("#23262a", 132, 150, "1 L")],
  "tin-stain": ["#dde3dc", () => tin("#8a4b2a", 172, 196, "2½ L")],
  "tin-sage": ["#e6e3da", () => tin("#93a888", 122, 134, "750 ml")],
  "tin-blue": ["#dbe2e4", () => tin("#2c5a80", 132, 150, "1 L")],
  oak: ["#d5ded8", () => shade(`<g transform="rotate(-7 240 170)">${board(26, 126, 428, 84, "#c99a5b", { knots: 2, end: "#b23a24", grain: 12 })}</g>`) + rule(40, 296, 440, 296, "200 cm")],
  battens: ["#dce2da", () => shade(Array.from({ length: 10 }, (_, i) => board(72 + rnd(-7, 7), 52 + i * 21, 336, 17, mix("#e2bf85", rnd(-0.08, 0.05)), { knots: i % 3 ? 0 : 1, end: "#b23a24", grain: 3 })).join("") + `<path d="M150 46V268M330 46V268" stroke="#30463b" stroke-width="7"/>`) + rule(72, 294, 408, 294, "120 cm")],
  walnut: ["#dde0d7", () => shade(`<g transform="rotate(4 240 170)">${board(92, 96, 296, 134, "#6e472f", { knots: 2, end: "#b23a24", grain: 15 })}</g>`) + rule(96, 294, 384, 294, "80 cm")],
  ply: ["#d2dbd5", () => shade(board(108, 44, 250, 218, "#e3c896", { knots: 1, grain: 17 }) + `<path d="M108 262h250l12 12H120Z" fill="#a07d4c"/><path d="M112 266h250M116 270h250" stroke="#e9d3a8" stroke-width="1.6"/>`) + rule(108, 298, 358, 298, "122 cm")],
  skirting: ["#c4d1ca", () => shade(Array.from({ length: 3 }, (_, i) => `<g transform="translate(${i * 9} ${i * 62})"><rect x="38" y="66" width="386" height="46" fill="#f3f2ec"/><path d="M38 74H424M38 79H424" stroke="#b9beb6" stroke-width="2"/><rect x="38" y="106" width="386" height="6" fill="#cfd2ca"/><rect x="412" y="66" width="12" height="46" fill="#b23a24"/></g>`).join("")) + rule(38, 298, 442, 298, "240 cm")],
};
for (const [name, [ground, draw]] of Object.entries(goods)) {
  seed = [...name].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) % 2147483647;
  writeFileSync(new URL(`../public/goods/${name}.svg`, import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="${INK}" flood-opacity=".28"/></filter><rect width="${W}" height="${H}" fill="${ground}"/>${draw()}</svg>\n`);
}
