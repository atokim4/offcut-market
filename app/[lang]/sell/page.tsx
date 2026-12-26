import { redirect } from "next/navigation";
import { addListing, decideRefund, finishCheck, markShipped, openShop } from "../../actions.ts";
import { Board, Do, type Page, Picture, Problem, Tag } from "../../../lib/parts.tsx";
import { admin, photos, visitor } from "../../../lib/server.ts";
import { addUp, statementLine } from "../../../lib/statement.ts";
import { day, money, percent, pick, words, type Words } from "../../../lib/words.ts";

export default async function Sell({ params, searchParams }: Page) {
  const { lang } = await params, w = words(lang), user = (await visitor()) ?? redirect(`/${lang}/sign-in`), db = admin(), { e } = await searchParams;
  // Sellers may not read orders in the browser (who bought is not their business), so this page picks the columns for them.
  const { data: s } = await db.from("sellers").select("id, name, account_state").eq("owner_id", user).maybeSingle();
  if (!s) return (
    <div className="stack" style={{ maxWidth: "34rem" }}>
      <h1>{w.openTitle}</h1><p>{w.openIntro}</p><Problem w={w} e={e} />
      <Do action={openShop} lang={lang} label={w.openShop} className="stack"><label>{w.shopName}<input name="name" required maxLength={80} autoComplete="off" /></label></Do>
    </div>);
  const [{ data: parts, error }, { data: goods }, { data: cats }] = await Promise.all([
    db.from("seller_orders").select("id, total_cents, fee_cents, shipped_at, received_at, released_at, release_after, orders!inner(status, paid_at, dispute_state), order_items(id, title_en, title_fr, qty, refunds(id, qty, amount_cents, fee_cents, status, reason)), money_ops(id, kind, amount_cents, status)").eq("seller_id", s.id).eq("orders.status", "paid").order("paid_at", { referencedTable: "orders", ascending: false }).limit(100),
    db.from("listings").select("id, title_en, title_fr, price_cents, stock, photo_path, reviewed").eq("seller_id", s.id).eq("active", true).order("id"),
    db.from("categories").select("id, name_en, name_fr, fee_bps").order("id"),
  ]);
  if (error) throw new Error(error.message);
  const photo = await photos(goods?.map((g) => g.photo_path) ?? []);
  const rows = (parts ?? []).map((p) => {
    const o = p.orders as unknown as { paid_at: string; dispute_state: string };
    return { ...p, ...o, asked: p.order_items.flatMap((i) => i.refunds.map((r) => ({ ...r, title: pick(lang, i, "title") }))),
      line: statementLine({ ...p, dispute: o.dispute_state, refunds: p.order_items.flatMap((i) => i.refunds), ops: p.money_ops }) };
  }).sort((a, b) => b.paid_at.localeCompare(a.paid_at));
  const all = addUp(rows.map((r) => r.line)), state = s.account_state as "none" | "pending" | "ready" | "restricted";
  const asked = rows.flatMap((r) => r.asked), toShip = rows.filter((r) => !r.shipped_at && !r.received_at && r.dispute_state !== "lost");
  const cells = (l: typeof all) => ([[w.sold, l.sold], [w.refunds, -l.refunded], [w.fee, -l.fee], ...(all.lost ? [[w.d_lost, -l.lost]] : []), [w.yours, l.share, 1], [w.sent, l.sent], [w.backs, -l.back], [w.held, l.held], [w.owed, l.owed]] as [string, number, 1?][])
    .map(([label, n, key]) => <td key={label} data-is={label} className={key ? "key" : n ? undefined : "zero"}>{money(lang, n)}</td>);
  return (
    <>
      <h1>{s.name}</h1>
      <Problem w={w} e={e} />
      <div className="row" style={{ marginTop: ".7rem" }}>
        <span>{w.payoutAccount}:</span> <Tag tone={state === "ready" ? "good" : state === "restricted" ? "bad" : "wait"}>{w[`st_${state}`]}</Tag> <span className="small">{w[`sth_${state}`]}</span>
        {state === "none" && <Do action={openShop} lang={lang} label={w.startCheck} values={{ name: s.name }} />}
        {state === "pending" && <Do action={finishCheck} lang={lang} label={w.finishCheck} />}
      </div>

      <section>
        <h2>{w.toShip}</h2>
        {!toShip.length && <p className="small">{rows.length ? w.allShipped : w.noSales}</p>}
        <ul className="asks">{toShip.map((r) => (
          <li key={r.id}><div><b>{r.order_items.map((i) => `${i.qty} × ${pick(lang, i, "title")}`).join(" + ")}</b><p className="small">{w.paid} {day(lang, r.paid_at, true)}</p></div>
            <Do action={markShipped} lang={lang} label={w.markShipped} name={day(lang, r.paid_at, true)} values={{ part: r.id }} /></li>))}</ul>
      </section>

      <section>
        <h2>{w.refunds}</h2>
        {!asked.length && <p className="small">{w.noRefunds}</p>}
        <ul className="asks">{asked.sort((a, b) => Number(b.status === "requested") - Number(a.status === "requested")).map((r) => (
          <li key={r.id}>
            <div><b>{r.qty} × {r.title}</b> {money(lang, r.amount_cents)}{r.reason && <p className="small"><q>{r.reason}</q></p>}</div>
            {r.status !== "requested" ? <Tag tone={r.status === "done" ? "good" : r.status === "sending" ? "wait" : "bad"}>{w[`rf_${r.status}` as keyof Words]}</Tag>
              : <div className="row"><Do action={decideRefund} lang={lang} label={w.approve} name={r.title} values={{ refund: r.id, yes: 1 }} /><Do action={decideRefund} lang={lang} label={w.decline} name={r.title} quiet values={{ refund: r.id, yes: 0 }} /></div>}
          </li>))}</ul>
      </section>

      <section>
        <h2>{w.statement}</h2>
        {!rows.length ? <p className="small">{w.noSales}</p> : <>
          <p className="lede">{w.statementHow}</p>
          <Board lang={lang} cuts={[{ key: "out", label: `${w.sent} − ${w.backs.toLowerCase()}`, cents: all.sent - all.back, look: "out" }, { key: "held", label: w.held, cents: all.held, look: "hold" }, { key: "owed", label: w.owed, cents: all.owed, look: "send" }]} />
          <div className="scroll" style={{ marginTop: "1.2rem" }} tabIndex={0} role="region" aria-label={w.statement}>
            <table className="fold">
              <thead><tr>{[w.order, w.sold, w.refunds, w.fee, ...(all.lost ? [w.d_lost] : []), w.yours, w.sent, w.backs, w.held, w.owed].map((h) => <th key={h} scope="col" className={h === w.yours ? "key" : undefined}>{h}</th>)}</tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}><th scope="row">{day(lang, r.paid_at)}{r.dispute_state !== "none" && <> <Tag tone="bad">{w[`d_${r.dispute_state}` as keyof Words]}</Tag></>}<br /><span className="small">{r.received_at ? w.receivedDone : r.shipped_at ? w.shipped : w.notShipped}</span></th>{cells(r.line)}</tr>))}</tbody>
              <tfoot><tr><th scope="row">{w.total}</th>{cells(all)}</tr></tfoot>
            </table>
          </div></>}
      </section>

      <section>
        <h2>{w.listings}</h2>
        {!goods?.length && <p className="small">{w.none}</p>}
        <ul>{goods?.map((g) => (
          <li key={g.id} className="item"><Picture src={photo(g.photo_path)} /><p>{pick(lang, g, "title")}<br /><span className="small">{g.stock ? `${g.stock} ${w.inStock}` : w.soldOutLabel}</span></p><b>{money(lang, g.price_cents)}</b>{!g.reviewed && <p className="grow"><Tag tone="wait">{w.waiting}</Tag></p>}</li>))}</ul>
      </section>

      <section>
        <h2>{w.listTitle}</h2>
        <Do action={addListing} lang={lang} label={w.list} className="sheet">
          <div className="fields">
            <label>{w.title_en}<input name="title_en" required maxLength={120} /></label>
            <label>{w.title_fr}<input name="title_fr" required maxLength={120} /></label>
            <label>{w.price}<input name="price" required inputMode="decimal" pattern="\d{1,5}([.,]\d{1,2})?" placeholder={lang === "fr" ? "24,99" : "24.99"} /></label>
            <label>{w.stock}<input name="stock" type="number" min={1} max={1000} defaultValue={1} /></label>
            <label>{w.category}<select name="category">{cats?.map((c) => <option key={c.id} value={c.id}>{pick(lang, c, "name")} ({w.fee.toLowerCase()} {percent(lang, c.fee_bps)})</option>)}</select></label>
            <label>{w.photo}<input name="photo" type="file" accept="image/jpeg,image/png" aria-describedby="photo-hint" /><span id="photo-hint" className="small" style={{ fontWeight: 400 }}>{w.photoHint}</span></label>
          </div>
        </Do>
      </section>
    </>
  );
}
