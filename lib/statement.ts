// One line of a seller's payout statement. Every amount in whole cents; both sums below must hold on every line:
// sold - refunded - fee = share   and   share = sent - back + held + owed
export interface Part {
  total_cents: number; fee_cents: number; released_at: string | null; dispute: string;
  refunds: { amount_cents: number; fee_cents: number; status: string }[]; ops: { kind: string; amount_cents: number; status: string }[];
}
export const LINES = ["sold", "refunded", "fee", "lost", "share", "sent", "back", "held", "owed"] as const;
export type Line = Record<(typeof LINES)[number], number>;

export function statementLine(p: Part): Line {
  const given = p.refunds.filter((r) => r.status === "sending" || r.status === "done");
  const refunded = given.reduce((n, r) => n + r.amount_cents, 0), fee = p.fee_cents - given.reduce((n, r) => n + r.fee_cents, 0);
  const lost = p.dispute === "lost" ? p.total_cents - refunded - fee : 0; // the bank gave the buyer the rest back
  const share = p.total_cents - refunded - fee - lost;
  const sum = (kind: string) => p.ops.filter((m) => m.kind === kind && m.status === "done").reduce((n, m) => n + m.amount_cents, 0);
  const sent = sum("transfer"), back = sum("reversal"), free = !!p.released_at && p.dispute !== "open";
  const held = free || p.dispute === "lost" ? 0 : share;
  return { sold: p.total_cents, refunded, fee, lost, share, sent, back, held, owed: share - sent + back - held };
}
export const addUp = (lines: Line[]) => Object.fromEntries(LINES.map((k) => [k, lines.reduce((n, l) => n + l[k], 0)])) as Line;
