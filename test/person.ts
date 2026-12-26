// A visitor without a browser and without JavaScript: follows links and fills in forms.
export const base = process.argv[2] ?? "";
export const plain = (h: string) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/[\s\u00a0\u202f]+/g, " ");
export class Person {
  jar = new Map<string, string>(); url = ""; html = ""; status = 0;
  async go(path: string, init: RequestInit = {}): Promise<this> {
    let to = new URL(path, base).href, options: RequestInit = init;
    for (let n = 0; n < 6; n++) {
      const r = await fetch(to, { ...options, redirect: "manual", headers: { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "), origin: base } });
      for (const c of r.headers.getSetCookie()) { const [kv = ""] = c.split(";"); const i = kv.indexOf("="); if (/max-age=0|1970/i.test(c)) this.jar.delete(kv.slice(0, i)); else this.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
      this.status = r.status; this.url = to; this.html = await r.text();
      const next = r.headers.get("location");
      if (!next) return this;
      to = new URL(next, to).href; options = {};
    }
    throw new Error("too many redirects");
  }
  get text() { return plain(this.html); }
  /** Presses the nth button with this label. */
  async press(label: string, fill: Record<string, string | Blob> = {}, nth = 0) {
    return this.send(this.form(label, nth), fill);
  }
  /** The nth form whose button has this label, as HTML. */
  form(label: string, nth = 0) {
    const forms = [...this.html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => plain(/<button[^>]*>([\s\S]*?)<\/button>/.exec(f)?.[1] ?? "").trim() === label);
    const form = forms[nth];
    if (!form) throw new Error(`no button “${label}” (${nth}) on ${this.url}`);
    return form;
  }
  /** Sends a form, also one that was found on somebody else's page. */
  async send(form: string, fill: Record<string, string | Blob> = {}, to = this.url) {
    const body = new FormData();
    for (const [tag] of form.matchAll(/<input[^>]*>/g)) { const at = (n: string) => new RegExp(`\\s${n}="([^"]*)"`).exec(tag)?.[1]; const name = at("name"); if (name) body.append(name.replaceAll("&quot;", '"'), (at("value") ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&")); }
    for (const [, name, inner] of form.matchAll(/<select[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) body.append(name!, /<option value="([^"]*)"/.exec(inner!)?.[1] ?? "");
    for (const [k, v] of Object.entries(fill)) body.set(k, v as string);
    return this.go(to, { method: "POST", body });
  }
}
export const person = async (demo?: string, l = "en") => { const p = await new Person().go(`/${l}/sign-in`); if (demo) await p.press({ buyer: "Enter as the buyer", seller: "Enter as a seller", operator: "Enter as the operator", new: "Start a shop of my own" }[demo]!); return p; };
