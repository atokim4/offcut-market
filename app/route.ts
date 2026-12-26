export function GET(req: Request) {
  const fr = /^\s*fr\b/i.test(req.headers.get("accept-language") ?? "");
  return new Response(null, { status: 307, headers: { location: fr ? "/fr" : "/en", vary: "accept-language" } });
}
