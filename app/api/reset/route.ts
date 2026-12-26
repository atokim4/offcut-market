import { admin, db, fromTimer } from "../../../lib/server.ts";

/** Every night, demo only: back to the saved state. The database refuses where no such state was saved. */
export async function POST(req: Request) {
  if (!(await fromTimer(req))) return new Response(null, { status: 401 });
  await db.rpc("reset_demo");
  const { error } = await admin().storage.emptyBucket("photos");
  if (error) console.error("reset:", error.message);
  return new Response(null, { status: 204 });
}
