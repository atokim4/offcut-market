import "../globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { signOut } from "../actions.ts";
import { NavLink, OtherLang } from "../../lib/client.tsx";
import { Do } from "../../lib/parts.tsx";
import { visitor } from "../../lib/server.ts";
import { isLang, words } from "../../lib/words.ts";

type Props = { children: React.ReactNode; params: Promise<{ lang: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params, w = words(isLang(lang) ? lang : "en");
  return { title: w.shop, description: `${w.tagline}. ${w.simulated}`, icons: "/icon.svg" };
}
export default async function Layout({ children, params }: Props) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const w = words(lang), user = await visitor(), to = `/${lang}`;
  return (
    <html lang={lang}>
      <body>
        <a className="skip" href="#content">{w.skip}</a>
        <header className="top">
          <p className="notice">{w.simulated}</p>
          <div className="bar">
            <Link className="brand" href={to}>
              <svg viewBox="0 0 46 20" aria-hidden="true"><path fill="#e0b06b" d="M0 3h17v14H0z" /><path fill="#ffc629" d="M20 3h12v14H20z" /><path fill="#9fc3b2" d="M35 3h11v14H35z" /></svg>
              {w.shop}
            </Link>
            <nav aria-label={w.menu}>
              <NavLink href={to} exact>{w.browse}</NavLink>
              <NavLink href={`${to}/basket`}>{w.basket}</NavLink>
              <NavLink href={`${to}/orders`}>{w.orders}</NavLink>
              <NavLink href={`${to}/sell`}>{w.sell}</NavLink>
              <NavLink href={`${to}/operator`}>{w.operator}</NavLink>
            </nav>
            <div className="side">
              <OtherLang to={lang === "en" ? "fr" : "en"} label={w.language} />
              {user ? <Do action={signOut} lang={lang} label={w.signOut} /> : <Link href={`${to}/sign-in`}>{w.signIn}</Link>}
            </div>
          </div>
        </header>
        <main id="content" tabIndex={-1}>{children}</main>
        <footer className="small">{w.source}</footer>
      </body>
    </html>
  );
}
