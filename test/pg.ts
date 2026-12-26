// A throwaway Postgres with our migrations as a template; every seed gets its own copy.
// TOOLS points at a folder with pg/bin (initdb, postgres).
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";

pg.types.setTypeParser(20, Number); // bigint: our amounts are far below 2^53
pg.types.setTypeParser(1700, Number);
const TOOLS = process.env.TOOLS ?? path.resolve(import.meta.dirname, "../.tools");
const MIGRATIONS = path.resolve(import.meta.dirname, "../supabase/migrations");

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });

// What a hosted Supabase project has before our migrations run, broad default grants included.
const AUTH = `
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create function auth.uid() returns uuid language sql stable as $f$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $f$;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`;

export interface Patch { file: string; from: string; to: string }
export interface Cluster { fresh(name: string, max?: number): Promise<{ pool: pg.Pool; drop(): Promise<void> }>; stop(): Promise<void> }

export async function startCluster(patches: Patch[] = [], clock = true): Promise<Cluster> {
  const dir = mkdtempSync(path.join(existsSync("/dev/shm") ? "/dev/shm" : tmpdir(), "mpp-pg-"));
  const port = await freePort();
  execFileSync(path.join(TOOLS, "pg/bin/initdb"), ["-D", `${dir}/data`, "-U", "postgres", "-A", "trust", "--no-sync", "-E", "UTF8", "--locale=C"], { stdio: "ignore" });
  // fsync off: a throwaway database. Locking and isolation are the same as in production.
  const child: ChildProcess = spawn(path.join(TOOLS, "pg/bin/postgres"), ["-D", `${dir}/data`, "-p", String(port), "-h", "127.0.0.1", "-k", dir, "-c", "fsync=off", "-c", "max_connections=150", "-c", "shared_buffers=64MB", "-c", "max_wal_size=128MB", "-c", "min_wal_size=32MB", "-c", "log_min_messages=fatal", "-c", "client_min_messages=warning"], { stdio: "ignore" });
  const clean = () => { child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); };
  process.once("exit", clean);
  for (const s of ["SIGTERM", "SIGINT"] as const) process.once(s, () => process.exit(1));
  const url = (db: string) => `postgres://postgres@127.0.0.1:${port}/${db}`;
  const admin = new pg.Pool({ connectionString: url("postgres"), max: 2 });
  admin.on("error", () => {});
  for (let i = 0; ; i++) try { await admin.query("select 1"); break; } catch (e) { if (i > 200) throw e; await sleep(50); }
  await admin.query("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls");
  await admin.query("create database template_market");
  const t = new pg.Client(url("template_market"));
  await t.connect();
  await t.query(AUTH);
  for (const f of readdirSync(MIGRATIONS).sort()) {
    let text = readFileSync(path.join(MIGRATIONS, f), "utf8");
    for (const p of patches.filter((x) => x.file === f)) {
      if (text.split(p.from).length !== 2) throw new Error(`patch does not fit exactly once: ${p.from}`);
      text = text.replace(p.from, () => p.to);
    }
    try { await t.query(text); } catch (e) {
      const at = Number((e as { position?: string }).position ?? 0);
      throw new Error(`${f}: ${(e as Error).message} near “${text.slice(Math.max(0, at - 80), at + 60)}”`);
    }
  }
  // Seeds live through weeks in a second, so the clock is a table here.
  if (clock) await t.query(`create table public.test_clock (at timestamptz not null); insert into public.test_clock values (now());
    create or replace function public.app_now() returns timestamptz language sql stable as $$ select at from public.test_clock $$; grant select on public.test_clock to public`);
  await t.end();
  return {
    async fresh(name, max = 5) {
      await admin.query(`create database ${name} template template_market`);
      const pool = new pg.Pool({ connectionString: url(name), max });
      pool.on("error", () => {});
      return { pool, async drop() { await pool.end(); await admin.query(`drop database ${name} with (force)`); } };
    },
    async stop() { await admin.end().catch(() => {}); process.off("exit", clean); const gone = new Promise((r) => child.once("exit", r)); child.kill("SIGINT"); await gone; rmSync(dir, { recursive: true, force: true }); },
  };
}

/** The same call shape as supabase-js rpc: named arguments, one JSON-like answer. */
export const rpcOn = (pool: pg.Pool) => ({
  async rpc<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!/^[a-z_]+$/.test(name)) throw new Error("bad function name");
    const keys = Object.keys(args);
    const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
    const { rows } = await pool.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as x`, values);
    return rows[0]?.x as T;
  },
});
