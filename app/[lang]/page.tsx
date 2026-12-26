import Link from "next/link";
import { setBasket } from "../actions.ts";
import { Do, type Page, Picture, Seller } from "../../lib/parts.tsx";
import { asVisitor, photos } from "../../lib/server.ts";
import { money, pick, words } from "../../lib/words.ts";

const PER_PAGE = 24;
export default async function Shop({ params, searchParams }: Page) {
  const { lang } = await params, s = await searchParams, w = words(lang), sb = await asVisitor();
  const q = String(s.q ?? "").slice(0, 60), cat = String(s.cat ?? "").slice(0, 40), at = /^\d{1,3}$/.test(String(s.p)) ? Number(s.p) : 0;
  let list = sb.from("listings").select("id, title_en, title_fr, price_cents, stock, photo_path, sellers(id, name)").eq("reviewed", true).order("id").range(at * PER_PAGE, (at + 1) * PER_PAGE); // one more than shown
  if (q) list = list.ilike(`title_${lang}`, `%${q.replace(/[\\%_]/g, "\\$&")}%`);
  if (cat) list = list.eq("category_id", cat);
  const [{ data: found, error }, { data: cats }] = await Promise.all([list, sb.from("categories").select("id, name_en, name_fr").order("id")]);
  if (error && error.code !== "PGRST103") throw new Error(error.message); // 103: a page after the last one
  const goods = found?.slice(0, PER_PAGE), photo = await photos(goods?.map((g) => g.photo_path) ?? []);
  const link = (c: string, p = 0) => { const x = new URLSearchParams({ ...(q && { q }), ...(c && { cat: c }), ...(p && { p: String(p) }) }).toString(); return `/${lang}${x && `?${x}`}`; };
  return (
    <>
      <h1>{w.tagline}</h1>
      <div className="find">
        <nav className="cats" aria-label={w.category}>
          <Link href={link("")} aria-current={!cat || undefined}>{w.all}</Link>
          {cats?.map((c) => <Link key={c.id} href={link(c.id)} aria-current={cat === c.id || undefined}>{pick(lang, c, "name")}</Link>)}
        </nav>
        <form role="search">
          <input type="search" name="q" defaultValue={q} aria-label={w.search} placeholder={w.searchHint} />
          {cat && <input type="hidden" name="cat" value={cat} />}
          <button className="quiet">{w.search}</button>
        </form>
      </div>
      {!goods?.length && <div className="empty"><p>{w.nothingFound}</p><Link className="button" href={`/${lang}`}>{w.showAll}</Link></div>}
      <ul className="goods">
        {goods?.map((g) => {
          const shop = g.sellers as unknown as { id: string; name: string }, title = pick(lang, g, "title");
          return (
            <li key={g.id} className={g.stock ? undefined : "gone"}>
              <Picture src={photo(g.photo_path)} />
              <h2>{title}</h2>
              <p className="small"><Seller {...shop} /></p>
              <div className="foot">
                <div><p className="price">{money(lang, g.price_cents)}</p><p className="small">{g.stock ? `${g.stock} ${w.inStock}` : w.soldOutLabel}</p></div>
                {g.stock > 0 && <Do action={setBasket} lang={lang} label={w.add} name={title} values={{ listing: g.id, qty: 1, add: 1 }} />}
              </div>
            </li>);
        })}
      </ul>
      {(at > 0 || (found?.length ?? 0) > PER_PAGE) && <p className="row apart" style={{ marginTop: "2rem" }}>
        {at > 0 ? <Link href={link(cat, at - 1)}>{w.previous}</Link> : <span />}{(found?.length ?? 0) > PER_PAGE && <Link href={link(cat, at + 1)}>{w.next}</Link>}</p>}
    </>
  );
}
