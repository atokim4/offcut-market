// The seed with the demo password in it: DEMO_PASSWORD=… node dev/fill-seed.ts > /somewhere/outside/the/repo.sql
import { readFileSync } from "node:fs";
import { hashSync } from "bcryptjs";
export const filledSeed = (password: string) => readFileSync(new URL("../supabase/seed.sql", import.meta.url), "utf8").replaceAll("__DEMO_HASH__", hashSync(password, 10));
if (process.argv[1] === import.meta.filename) {
  if (!process.env.DEMO_PASSWORD) throw new Error("DEMO_PASSWORD is not set");
  process.stdout.write(filledSeed(process.env.DEMO_PASSWORD));
}
