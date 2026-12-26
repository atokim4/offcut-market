import { notFound, redirect } from "next/navigation";
import { decideRefund, dispute, review, runSweep, setTerms } from "../../actions.ts";
import { Board, Do, type Page, paint, Problem, Seller, Tag } from "../../../lib/parts.tsx";
import { admin, asVisitor, db, visitor } from "../../../lib/server.ts";
import { day, money, pick, words, type Words } from "../../../lib/words.ts";

export default async function Operator({ params, searchParams }: Page) {
  const { lang } = await params, w = words(lang), user = (await visitor()) ?? redirect(`/${lang}/sign-in`), sb = await asVisitor();
  const { data: me } = await sb.from("profiles").select("role").eq("user_id", user).maybeSingle();
  if (me?.role !== "operator") notFound();
  const [books, { data: orders }, { data: asked }, { data: failed }, { data: cats }, { data: terms }, { data: waiting }] = await Promise.all([
    db.rpc<Record<string, number>>("books_summary"),
    sb.from("orders").select("id, total_cents, paid_at, dispute_state, seller_orders(id, total_cents, fee_cents, sellers(id, name))").eq("status", "paid").order("paid_at", { ascending: false }).limit(30),
    sb.from("refunds").select("id, qty, amount_cents, reason, order_items(title_en, title_fr)").eq("status", "requested").order("created_at").limit(50),
    sb.from("money_ops").select("id, kind, amount_cents, error, created_at").eq("status", "failed").order("created_at", { ascending: false }).limit(30),
    sb.from("categories").select("id, name_en, name_fr, fee_bps").order("id"), sb.from("settings").select("hold_days").single(),
    admin().from("listings").select("id, title_en, title_fr, price_cents, sellers(id, name)").eq("reviewed", false).eq("active", true).order("id").limit(50),
  ]);
  const n = (a: string) => books[a] ?? 0; // plus: we have it, minus: we owe it
  const lines = [[w.cash, n("cash")], [w.disputed, n("disputed")], [w.heldAll, n("held")], [w.payable, n("payable")], [w.fees, n("fees")]] as const;
  const sum = lines.reduce((x, [, c]) => x + c, 0);
  return (
    <>
      <h1>{w.operator}</h1>
      <Problem w={w} e={(await searchParams).e} />
      <section>
        <h2 className="row">{w.books} <Tag tone={sum ? "bad" : "good"}>{sum ? w.unbalanced : w.balanced}</Tag></h2>
        <p className="lede">{w.booksHow}</p>
        <div className="split">
          <div className="stack">
            <Board lang={lang} cuts={[{ key: "h", label: w.heldAll, cents: -n("held"), look: "hold" }, { key: "p", label: w.payable, cents: -n("payable"), look: "send" }, { key: "f", label: w.fees, cents: -n("fees"), look: "fee" }]} />
            <table><tbody>{lines.map(([label, c]) => <tr key={label}><th scope="row">{label}</th><td>{money(lang, c)}</td></tr>)}</tbody>
              <tfoot><tr><th scope="row">{w.balances}</th><td>{money(lang, sum)}</td></tr></tfoot></table>
          </div>
          <aside className="stack"><Do action={runSweep} lang={lang} label={w.run} /><p className="small">{w.runHow}</p></aside>
        </div>
      </section>

      <section>
        <h2>{w.refunds}</h2>
        {!asked?.length && <p className="small">{w.noRefunds}</p>}
        <ul className="asks">{asked?.map((r) => { const title = pick(lang, r.order_items as unknown as object, "title"); return (
          <li key={r.id}><div><b>{r.qty} × {title}</b> {money(lang, r.amount_cents)}{r.reason && <p className="small"><q>{r.reason}</q></p>}</div>
            <div className="row"><Do action={decideRefund} lang={lang} label={w.approve} name={title} values={{ refund: r.id, yes: 1, from: "operator" }} /><Do action={decideRefund} lang={lang} label={w.decline} name={title} quiet values={{ refund: r.id, yes: 0, from: "operator" }} /></div></li>); })}</ul>
      </section>

      <section>
        <h2>{w.allOrders}</h2>
        <p className="lede">{w.disputeHow}</p>
        <ul className="stack">{orders?.map((o) => (
          <li key={o.id} className="sheet stack">
            <h3 className="row apart"><span>{day(lang, o.paid_at!, true)}</span><span>{money(lang, o.total_cents)}</span></h3>
            <Board bare lang={lang} cuts={[...o.seller_orders.map((p) => { const s = p.sellers as unknown as { id: string; name: string }; return { key: p.id, label: s.name, cents: p.total_cents - p.fee_cents, look: paint(s.id) }; }), { key: "fee", label: w.fees, cents: o.seller_orders.reduce((x, p) => x + p.fee_cents, 0), look: "fee" }]} />
            <div className="row">
              {o.dispute_state !== "none" && <Tag tone={o.dispute_state === "won" ? "good" : "bad"}>{w[`d_${o.dispute_state}` as keyof Words]}</Tag>}
              {o.dispute_state === "none" && <Do action={dispute} lang={lang} label={w.dispute} name={day(lang, o.paid_at!, true)} quiet values={{ order: o.id }} />}
              {o.dispute_state === "open" && <><Do action={dispute} lang={lang} label={w.won} quiet values={{ order: o.id, won: 1 }} /><Do action={dispute} lang={lang} label={w.lost} quiet values={{ order: o.id, won: 0 }} /></>}
            </div>
          </li>))}</ul>
      </section>

      <section>
        <h2>{w.failedOps}</h2>
        {!failed?.length ? <p className="small">{w.noFailed}</p> : <><p className="lede">{w.autoRetry}</p>
          <div className="scroll"><table><thead><tr><th scope="col">{w.when}</th><th scope="col" className="left">{w.what}</th><th scope="col" className="left">{w.why}</th><th scope="col">{w.amount}</th></tr></thead>
            <tbody>{failed.map((m) => <tr key={m.id}><td>{day(lang, m.created_at, true)}</td><td className="left">{w[`k_${m.kind}` as keyof Words]}</td><td className="left"><code>{m.error}</code></td><td>{money(lang, m.amount_cents)}</td></tr>)}</tbody></table></div></>}
      </section>

      <section>
        <h2>{w.reviewTitle}</h2>
        {!waiting?.length && <p className="small">{w.reviewNone}</p>}
        {!!waiting?.length && process.env.DEMO_MODE && <p className="lede">{w.reviewDemo}</p>}
        {/* On the public demo the words of strangers are not shown to the next visitor either. */}
        {!process.env.DEMO_MODE && <ul className="asks">{waiting?.map((g) => { const title = pick(lang, g, "title"); return (
          <li key={g.id}><div><b>{title}</b> {money(lang, g.price_cents)}<p className="small"><Seller {...(g.sellers as unknown as { id: string; name: string })} /></p></div>
            <div className="row"><Do action={review} lang={lang} label={w.publish} name={title} values={{ listing: g.id, yes: 1 }} /><Do action={review} lang={lang} label={w.reject} name={title} quiet values={{ listing: g.id, yes: 0 }} /></div></li>); })}</ul>}
      </section>

      <section>
        <h2>{w.terms}</h2>
        <Do action={setTerms} lang={lang} label={w.save} className="sheet">
          <div className="fields">
            <label>{w.holdDays}<input type="number" name="hold_days" required min={0} max={90} defaultValue={terms?.hold_days} /></label>
            {cats?.map((c) => <label key={c.id}>{w.fee}, {pick(lang, c, "name")} (%)<input type="number" step="0.01" required min={0} max={50} name={`fee_${c.id}`} defaultValue={c.fee_bps / 100} /></label>)}
          </div>
        </Do>
      </section>
    </>
  );
}
