import { notFound, redirect } from "next/navigation";
import { askRefund, pay, received } from "../../../actions.ts";
import { Board, Do, type Page, paint, Problem, Seller, Tag } from "../../../../lib/parts.tsx";
import { asVisitor, visitor } from "../../../../lib/server.ts";
import { day, money, pick, words, type Words } from "../../../../lib/words.ts";
import { type OrderState, orderTone } from "../../../../lib/tones.ts";

export default async function Order({ params, searchParams }: Page<{ id: string }>) {
  const { lang, id } = await params, w = words(lang), user = (await visitor()) ?? redirect(`/${lang}/sign-in`);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: o } = await (await asVisitor()).from("orders")
    .select("id, status, total_cents, created_at, pay_until, dispute_state, seller_orders(id, total_cents, shipped_at, release_after, received_at, released_at, sellers(id, name), order_items(id, title_en, title_fr, qty, unit_cents, refunds(id, qty, amount_cents, status)))").eq("id", id).eq("buyer_id", user).maybeSingle();
  if (!o) notFound();
  const parts = o.seller_orders.map((p) => ({ ...p, seller: p.sellers as unknown as { id: string; name: string } }));
  return (
    <>
      <h1 className="row apart">{w.order}, {day(lang, o.created_at, true)} <span>{money(lang, o.total_cents)}</span></h1>
      <p className="row" style={{ margin: ".6rem 0 1.2rem" }}><Tag tone={orderTone[o.status as OrderState]}>{w[o.status as OrderState]}</Tag>{o.dispute_state !== "none" && <Tag tone="bad">{w[`d_${o.dispute_state}` as keyof Words]}</Tag>}{o.status === "expired" && <span>{w.expiredWhy}</span>}</p>
      <Problem w={w} e={(await searchParams).e} />
      <Board lang={lang} cuts={parts.map((p) => ({ key: p.id, label: p.seller.name, cents: p.total_cents, look: paint(p.seller.id) }))} />
      {o.status === "pending" && <div className="row" style={{ marginTop: "1.4rem" }}><Do action={pay} lang={lang} label={w.pay} values={{ order: o.id }} /><span>{w.payBefore} {day(lang, o.pay_until, true)}.</span></div>}
      <div className="stack" style={{ marginTop: "2rem" }}>{parts.map((p) => (
        <section key={p.id} className="sheet" style={{ margin: 0 }}>
          <h2 className="row apart"><Seller {...p.seller} /> <span>{money(lang, p.total_cents)}</span></h2>
          {o.status === "paid" && <>
            <ol className="steps">
              <li className={p.shipped_at ? "done" : undefined}>{p.shipped_at ? `${w.shipped}, ${day(lang, p.shipped_at)}` : w.notShipped}</li>
              <li className={p.received_at ? "done" : undefined}>{w.receivedDone}{p.received_at && `, ${day(lang, p.received_at)}`}</li>
              <li className={p.released_at ? "done" : undefined}>{p.released_at ? `${w.released}, ${day(lang, p.released_at)}` : p.release_after ? `${w.latest} ${day(lang, p.release_after)}` : w.released}</li>
            </ol>
            {!p.received_at && !p.released_at && <Do action={received} lang={lang} label={w.received} quiet={!p.shipped_at} name={p.seller.name} values={{ order: o.id, part: p.id }} />}
          </>}
          <ul style={{ marginTop: "1rem" }}>{p.order_items.map((i) => {
            const refunds = i.refunds as { id: string; qty: number; amount_cents: number; status: string }[];
            const left = i.qty - refunds.filter((r) => r.status !== "declined" && r.status !== "failed").reduce((n, r) => n + r.qty, 0), title = pick(lang, i, "title");
            return (
              <li key={i.id} style={{ borderTop: "1px solid var(--line)", padding: ".8rem 0" }}>
                <p className="row apart"><span>{i.qty} × {title}</span> <b>{money(lang, i.qty * i.unit_cents)}</b></p>
                {refunds.map((r) => <p key={r.id} className="row small"><Tag tone={r.status === "done" ? "good" : r.status === "requested" || r.status === "sending" ? "wait" : "bad"}>{w[`rf_${r.status}` as keyof Words]}</Tag>{w.refund}: {r.qty} × {money(lang, r.amount_cents / r.qty)} = {money(lang, r.amount_cents)}</p>)}
                {o.status === "paid" && left > 0 && (o.dispute_state === "none" || o.dispute_state === "won") && (
                  <details><summary>{w.askRefund}<span className="hide">: {title}</span></summary>
                    <Do action={askRefund} lang={lang} label={w.askRefund} name={title} quiet values={{ order: o.id, item: i.id, key: crypto.randomUUID() }}>
                      <label>{w.pieces}<input type="number" name="qty" min={1} max={left} defaultValue={1} /></label><label style={{ flex: "1 1 14rem" }}>{w.reason}<input name="reason" maxLength={500} /></label>
                    </Do>
                  </details>)}
              </li>);
          })}</ul>
        </section>))}
      </div>
    </>
  );
}
