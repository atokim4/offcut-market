// Builds the app for Cloudflare Pages as one folder that can be uploaded in the dashboard: dist/ with _worker.js inside.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
const run = (...a) => execFileSync("npx", a, { stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false" } });
run("opennextjs-cloudflare", "build");
rmSync("dist", { recursive: true, force: true });
run("wrangler", "deploy", "--dry-run", "--outdir", ".open-next/bundle");
cpSync(".open-next/assets", "dist", { recursive: true });
mkdirSync("dist", { recursive: true });
cpSync(".open-next/bundle/worker.js", "dist/_worker.js");
