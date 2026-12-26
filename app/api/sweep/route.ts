import { fromTimer, sweep } from "../../../lib/server.ts";

export async function POST(req: Request) {
  if (!(await fromTimer(req))) return new Response(null, { status: 401 });
  await sweep();
  return new Response(null, { status: 204 });
}
