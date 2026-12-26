// Writes supabase/seed.sql: the demo accounts and the state the demo goes back to every night. node dev/make-seed.ts
import { writeFileSync } from "node:fs";
import { rpcOn, startCluster } from "../test/pg.ts";
import { check } from "../test/faults/checker.ts";
import { hostedPay } from "../src/standin/hosted.ts";
import type { Books } from "../src/standin/service.ts";
import { addSample, demoMail, WHO } from "./sample.ts";

const cluster = await startCluster();
const { pool, drop } = await cluster.fresh("seed");
let at = 0;
const read = async () => { at = Math.floor(new Date((await pool.query("select at from test_clock")).rows[0].at).getTime() / 1000); };
await pool.query("update test_clock set at = at - interval '20 days' - interval '2 hours'"); // the story below takes 20 days and an hour
await read();
const db = rpcOn(pool), now = () => at;
await addSample(pool, { db, pay: hostedPay(db, now), webhookSecret: "only while making the seed", now }, {
  async move(days) { await pool.query("update test_clock set at = at + $1 * interval '1 day'", [days]); await read(); },
});
const books = (await db.rpc<{ books: Books }>("standin_read")).books;
const problems = await check(pool, books);
if (problems.length) { console.error("the checker of the fault runs does not accept the sample:", problems); process.exit(1); }
await pool.query("select private.save_demo()");
if (at > Date.now() / 1000) throw new Error("the sample ends in the future");
const state = (await pool.query("select taken_at, rows from private.demo_state")).rows[0];
await drop(); await cluster.stop();

const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
const people = Object.entries(WHO).filter(([who]) => who !== "buyer2");
writeFileSync(new URL("../supabase/seed.sql", import.meta.url), `-- Made by dev/make-seed.ts. Only for a demo: made-up shops, goods and orders, and accounts everybody may use.
-- __DEMO_HASH__ is the bcrypt hash of DEMO_PASSWORD; dev/fill-seed.ts puts it in.
insert into private.demo_people (id, email, password_hash) values
${people.map(([who, id]) => `  ('${id}', '${demoMail(who)}', '__DEMO_HASH__')`).join(",\n")};
insert into private.demo_state (taken_at, rows) values (${quote(new Date(state.taken_at).toISOString())}, ${quote(JSON.stringify(state.rows))});
select public.reset_demo();
`);
console.log("supabase/seed.sql written, accepted by the checker");
