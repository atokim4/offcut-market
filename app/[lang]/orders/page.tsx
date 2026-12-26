import Link from "next/link";
import { redirect } from "next/navigation";
import { Board, type Page, paint, Tag } from "../../../lib/parts.tsx";
import { asVisitor, visitor } from "../../../lib/server.ts";
import { type OrderState, orderTone } from "../../../lib/tones.ts";
import { day, money, words } from "../../../lib/words.ts";

export default async function Orders({ params }: Page) {
  const { lang } = await params, w = words(lang), user = (await visitor()) ?? redirect(`/${lang}/sign-in`);
  const { data } = await (await asVisitor()).from("orders").select("id, status, total_cents, created_at, seller_orders(id, total_cents, sellers(id, name))").eq("buyer_id", user).order("created_at", { ascending: false }).limit(50);
  return (
    <>
      <h1>{w.orders}</h1>
      {!data?.length && <div className="empty"><p>{w.noOrders}</p><Link className="button" href={`/${lang}`}>{w.emptyGo}</Link></div>}
      <ul className="stack" style={{ marginTop: "1.5rem" }}>{data?.map((o) => (
        <li key={o.id} className="sheet stack">
          <h2 className="row apart"><Link href={`/${lang}/orders/${o.id}`}>{w.order}, {day(lang, o.created_at, true)}</Link> <span>{money(lang, o.total_cents)}</span></h2>
          <Board bare lang={lang} cuts={o.seller_orders.map((p) => { const s = p.sellers as unknown as { id: string; name: string }; return { key: p.id, label: s.name, cents: p.total_cents, look: paint(s.id) }; })} />
          <p><Tag tone={orderTone[o.status as OrderState]}>{w[o.status as OrderState]}</Tag></p>
        </li>))}</ul>
    </>
  );
}
