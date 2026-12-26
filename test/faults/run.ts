// node test/faults/run.ts ours|simple faults|calm FIRST COUNT [json file]
import { writeFileSync } from "node:fs";
import { startCluster } from "../pg.ts";
import { live, type Result } from "./story.ts";

const [mode = "ours", weather = "faults", first = "1", count = "20", file] = process.argv.slice(2);
const cluster = await startCluster();
const todo = Array.from({ length: Number(count) }, (_, i) => Number(first) + i);
const results: Result[] = [];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let s = todo.shift(); s !== undefined; s = todo.shift()) results.push(await live(cluster, s, { mode: mode as "ours", faults: weather === "faults" }));
}));
await cluster.stop();
results.sort((a, b) => a.seed - b.seed);
if (file) writeFileSync(file, JSON.stringify(results));
else {
  for (const r of results) for (const f of [...r.findings.map((x) => `${x.fault}: ${x.detail}`), ...new Set(r.unexpected)]) console.log(r.seed, f);
  const total: Record<string, number> = {};
  for (const r of results) for (const [k, v] of Object.entries(r.counts)) total[k] = (total[k] ?? 0) + v;
  console.log(`${results.filter((r) => r.findings.length || r.unexpected.length).length} of ${results.length} seeds with findings`, JSON.stringify(total));
}
