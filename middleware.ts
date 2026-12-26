import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

/** Pages cannot store cookies. So a sign-in that ran out is renewed here, before the page reads it. */
export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  if (!req.cookies.getAll().some((c) => c.name.startsWith("sb-"))) return res;
  const sb = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll(all) {
        for (const c of all) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: req });
        for (const c of all) res.cookies.set(c.name, c.value, c.options);
      },
    },
  });
  await sb.auth.getSession(); // renews when needed; who it is gets checked by getUser in the page
  return res;
}
export const config = { matcher: ["/(en|fr)/:path*"] };
