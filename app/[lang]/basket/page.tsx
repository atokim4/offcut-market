import Link from "next/link";
import { checkout, setBasket } from "../../actions.ts";
import { Board, Do, type Page, paint, Picture, Problem, Seller } from "../../../lib/parts.tsx";
import { asVisitor, photos, readBasket } from "../../../lib/server.ts";
import { money, pick, words } from "../../../lib/words.ts";

interface Goods { id: string; title_en: string; title_fr: string; price_cents: number; photo_path: string | null; sellers: unknown }

export default async function BasketPage({ params, searchParams }: Page) {
  const { lang } = await params, w = words(lang), b = await readBasket(), ids = Object.keys(b);
  const { data } = ids.length ? await (await asVisitor()).from("listings").select("id, title_en, title_fr, price_cents, photo_path, sellers(id, name)").eq("reviewed", true).in("id", ids).order("id") : { data: [] };
  const photo = await photos(data?.map((g: Goods) => g.photo_path) ?? []);
  const shops = new Map<string, { id: string; name: string; goods: Goods[]; cents: number }>();
  for (const g of (data ?? []) as Goods[]) {
    const s = g.sellers as unknown as { id: string; name: string }, shop = shops.get(s.id) ?? { ...s, goods: [], cents: 0 };
    shop.goods.push(g); shop.cents += g.price_cents * b[g.id]!; shops.set(s.id, shop);
  }
  const total = [...shops.values()].reduce((n, s) => n + s.cents, 0);
  return (
    <>
      <h1>{w.basket}</h1>
      <Problem w={w} e={(await searchParams).e} />
      {!shops.size ? <div className="empty"><p>{w.empty}</p><Link className="button" href={`/${lang}`}>{w.emptyGo}</Link></div> : (
        <div className="split">
          <div className="stack">{[...shops.values()].map((s) => (
            <div key={s.id} className="sheet">
              <h2 className="row apart"><Seller id={s.id} name={s.name} /> <span>{money(lang, s.cents)}</span></h2>
              <ul style={{ marginTop: ".8rem" }}>{s.goods.map((g) => {
                const title = pick(lang, g, "title");
                return (
                  <li key={g.id} className="item">
                    <Picture src={photo(g.photo_path)} />
                    <p>{title}<br /><span className="small">{money(lang, g.price_cents)} {w.each}</span></p>
                    <b>{money(lang, g.price_cents * b[g.id]!)}</b>
                    <div className="grow row">
                      <Do action={setBasket} lang={lang} label={w.update} name={title} quiet values={{ listing: g.id }}><label>{w.pieces}<input type="number" name="qty" min={1} max={1000} defaultValue={b[g.id]} aria-label={`${w.pieces}: ${title}`} /></label></Do>
                      <Do action={setBasket} lang={lang} label={w.remove} name={title} quiet values={{ listing: g.id, qty: 0 }} className="end" />
                    </div>
                  </li>);
              })}</ul>
            </div>))}
          </div>
          <aside className="sheet stack">
            <h2 className="row apart">{w.total} <span className="price">{money(lang, total)}</span></h2>
            <p>{shops.size > 1 ? `${w.onePayment} ${shops.size} ${w.nSellers}` : `${w.oneSeller} ${[...shops.values()][0]!.name}`}</p>
            <Board lang={lang} cuts={[...shops.values()].map((s) => ({ key: s.id, label: s.name, cents: s.cents, look: paint(s.id) }))} />
            <p className="small">{w.basketRule}</p>
            <Do action={checkout} lang={lang} label={w.checkout} values={{ key: crypto.randomUUID(), expected: total }} />
          </aside>
        </div>
      )}
    </>
  );
}
