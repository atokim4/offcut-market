// The stand-in with its books in one database row, for hosts that keep nothing in memory between requests.
// Whoever finds that somebody else wrote first starts over from the new books.
import { type Books, type Call, handle, newBooks } from "./service.ts";

interface Db { rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> }

export async function withBooks<T>(db: Db, now: number, f: (b: Books) => T): Promise<T> {
  for (let n = 0; n < 40; n++) {
    const row = await db.rpc<{ version: number; books: Books } | null>("standin_read");
    const books = row?.books ?? newBooks(now, 500_000);
    const before = JSON.stringify(books);
    books.now = Math.max(books.now, now);
    const answer = f(books);
    if (row && JSON.stringify({ ...books, now: 0 }) === JSON.stringify({ ...JSON.parse(before), now: 0 })) return answer; // only read
    if (await db.rpc<boolean>("standin_write", { p_version: row?.version ?? 0, p_books: books })) return answer;
    await new Promise((r) => setTimeout(r, Math.random() * 15 * (n + 1)));
  }
  throw new Error("payment stand-in is too busy");
}
export const hostedPay = (db: Db, now: () => number) => (call: Call) => withBooks(db, now(), (b) => handle(b, call));
