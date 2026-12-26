// Real Postgres, PostgREST and Supabase Auth on this machine, with the demo's seed. Writes the settings the app needs as JSON.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { filledSeed } from "./fill-seed.ts";
import { startStack } from "./stack.ts";

const s = await startStack();
const secret = () => randomBytes(20).toString("hex");
const env = { SUPABASE_URL: s.url, SUPABASE_PUBLISHABLE_KEY: s.anonKey, SUPABASE_SECRET_KEY: s.serviceKey, WEBHOOK_SECRET: secret(), SWEEP_SECRET: secret(), DEMO_PASSWORD: secret(), DEMO_MODE: process.env.DEMO_MODE ?? "1" };
await s.sql.query(filledSeed(env.DEMO_PASSWORD));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(env), { mode: 0o600 });
else console.log(JSON.stringify(env));
setInterval(() => {}, 1e6);
