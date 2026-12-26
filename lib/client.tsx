"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useFormStatus } from "react-dom";
import { isLang, words } from "./words.ts";

/** Cannot be pressed twice while the server is at work. */
export function Submit({ label, quiet, name }: { label: string; quiet?: boolean; name?: string }) {
  const { pending } = useFormStatus();
  return <button className={quiet ? "quiet" : undefined} disabled={pending} aria-busy={pending || undefined} aria-label={name ? `${label}: ${name}` : undefined}>{label}</button>;
}
export function NavLink({ href, exact, children }: { href: string; exact?: boolean; children: React.ReactNode }) {
  const at = usePathname();
  return <Link href={href} aria-current={at === href || (!exact && at.startsWith(`${href}/`)) ? "page" : undefined}>{children}</Link>;
}
/** The same page in the other language. */
export function OtherLang({ to, label }: { to: string; label: string }) {
  return <a href={`/${to}${usePathname().replace(/^\/[a-z]{2}(?=\/|$)/, "")}`} hrefLang={to} lang={to}>{label}</a>;
}
export function Sorry({ kind, again }: { kind: "notFound" | "broken"; again?: () => void }) {
  const l = String(useParams().lang), lang = isLang(l) ? l : "en", w = words(lang);
  return <div className="empty"><h1>{w[kind]}</h1><p>{w[`${kind}Why`]}</p><p className="row">{again && <button onClick={again}>{w.again}</button>}<Link href={`/${lang}`}>{w.home}</Link></p></div>;
}
