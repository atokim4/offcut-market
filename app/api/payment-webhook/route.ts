import { deps } from "../../../lib/server.ts";
import { webhook } from "../../../src/market/market.ts";

export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > 100_000) return new Response(null, { status: 413 });
  return new Response(null, { status: await webhook(deps(), await req.text(), req.headers.get("payment-signature")) });
}
