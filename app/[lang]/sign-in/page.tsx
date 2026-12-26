import { signIn } from "../../actions.ts";
import { Do, type Page, Problem } from "../../../lib/parts.tsx";
import { words } from "../../../lib/words.ts";

export default async function SignIn({ params, searchParams }: Page) {
  const { lang } = await params, w = words(lang);
  const roles = [["buyer", w.buyerCan, w.asBuyer, "paint0"], ["seller", w.sellerCan, w.asSeller, "paint1"], ["operator", w.operatorCan, w.asOperator, "paint3"], ["new", w.newCan, w.asNew, "paint2"]] as const;
  return (
    <>
      <h1>{w.demoTitle}</h1>
      <p className="lede">{w.demoIntro}</p>
      <Problem w={w} e={(await searchParams).e} />
      <div className="roles">{roles.map(([demo, can, label, look]) => (
        <div key={demo} className={look}><p>{can}</p><Do action={signIn} lang={lang} label={label} values={{ demo }} quiet={demo === "new"} /></div>))}
      </div>
      <details><summary>{w.haveAccount}</summary>
        <Do action={signIn} lang={lang} label={w.signIn} quiet><label>{w.email}<input type="email" name="email" required autoComplete="email" /></label><label>{w.password}<input type="password" name="password" required autoComplete="current-password" /></label></Do>
      </details>
    </>
  );
}
