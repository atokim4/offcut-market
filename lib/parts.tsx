import { Submit } from "./client.tsx";
import { type Lang, money, type Words } from "./words.ts";

/** A one-button form. Every value in it is checked again on the server. `name`: what the button is about, for screen readers. */
export function Do({ action, lang, label, values = {}, children, quiet, name, className }: { action: (f: FormData) => Promise<unknown>; lang: Lang; label: string; values?: Record<string, string | number>; children?: React.ReactNode; quiet?: boolean; name?: string; className?: string }) {
  return (
    <form action={action as (f: FormData) => Promise<void>} className={className}>
      <input type="hidden" name="lang" value={lang} />
      {Object.entries(values).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <Submit label={label} quiet={quiet} name={name} />
    </form>
  );
}
export function Problem({ w, e }: { w: Words; e?: string | string[] }) {
  if (typeof e !== "string") return null;
  const key = `e_${e}`;
  return <p role="alert" className="problem">{key in w ? w[key as keyof Words] : w.e_other}</p>;
}
export type Page<P = object> = { params: Promise<{ lang: Lang } & P>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Yards paint the ends of their boards to tell them apart. Here every seller has such a colour, everywhere. */
export const paint = (seller: string) => `paint${[...seller].reduce((n, c) => (n * 7 + c.charCodeAt(0)) % 6, 0)}`;
export const Seller = ({ id, name }: { id: string; name: string }) => <span className={`seller ${paint(id)}`}>{name}</span>;

export interface Cut { key: string; label: string; cents: number; look: string }
/** One sum of money as a board, sawn into the parts it goes to. The list below it says the same in words. */
export function Board({ lang, cuts, bare }: { lang: Lang; cuts: Cut[]; bare?: boolean }) {
  const shown = cuts.filter((c) => c.cents > 0);
  return (
    <div className={bare ? "board bare" : "board"}>
      <div className="saw" aria-hidden="true">{shown.map((c) => <span key={c.key} className={c.look} style={{ flexGrow: c.cents }} />)}</div>
      <ul>{shown.map((c) => <li key={c.key} className={c.look}><span>{c.label}</span> <b>{money(lang, c.cents)}</b></li>)}</ul>
    </div>
  );
}
/** Empty alt text: the title stands right beside every picture. */
export const Picture = ({ src }: { src: string | null }) => (src ? <img className="picture" src={src} alt="" width={480} height={360} loading="lazy" /> : <span className="picture none" aria-hidden="true" />);
export const Tag = ({ tone = "", children }: { tone?: "good" | "wait" | "bad" | ""; children: React.ReactNode }) => <span className={`tag ${tone}`}>{children}</span>;
