// The whole measurement: node test/faults/all.ts [seeds] [first seed] [report file]. Three shards side by side.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Result } from "./story.ts";

const [seeds = "300", first = "1", report] = process.argv.slice(2);
const dir = mkdtempSync(path.join(tmpdir(), "mpp-run-"));
const run = promisify(execFile);
const out: Record<string, unknown> = { seeds: Number(seeds), first: Number(first), payments: "simulated" };
let bad = 0;
for (const mode of ["ours", "simple"]) {
  const per = Math.ceil(Number(seeds) / 3);
  const files = await Promise.all([0, 1, 2].map(async (n) => {
    const file = path.join(dir, `${mode}-${n}.json`), from = Number(first) + n * per;
    await run(process.execPath, [path.join(import.meta.dirname, "run.ts"), mode, "faults", String(from), String(Math.min(per, Number(first) + Number(seeds) - from)), file], { maxBuffer: 1e8 });
    return file;
  }));
  const all = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Result[]);
  const seedsWith: Record<string, number> = {};
  for (const r of all) for (const f of new Set(r.findings.map((x) => x.fault))) seedsWith[f] = (seedsWith[f] ?? 0) + 1;
  const counts: Record<string, number> = {};
  for (const r of all) for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + v;
  const wrong = all.filter((r) => r.findings.length).map((r) => r.seed);
  const errors = [...new Set(all.flatMap((r) => r.unexpected))];
  out[mode] = { runs: all.length, clean: all.length - wrong.length, seedsWith, counts, ...(mode === "ours" ? { wrong, errors } : {}) };
  if (mode === "ours") bad = wrong.length + errors.length + (all.length === Number(seeds) ? 0 : 1);
}
rmSync(dir, { recursive: true, force: true });
if (report) writeFileSync(report, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
process.exit(bad ? 1 : 0);
