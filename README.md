# Offcut Market

A two-sided marketplace in Next.js (App Router) and Supabase, in English and French. One basket can hold goods of several
sellers. The buyer pays once, the payment is split, and each seller's part is held until the goods have arrived.

This is a personal project. The shops are made up, and **payments and payouts are simulated**: they run against a stand-in
in `src/standin`, not against Stripe or any other real service.

![One payment, sawn into the parts of three sellers](images/basket.png)

## What it does
- **Buyer**: search, a basket across sellers, one payment, "I have received it" per seller, a refund for some of the pieces.
- **Seller**: opens a shop, passes a (simulated) account check, lists goods with a photo, ships, answers refund requests, and
  reads a payout statement in which every line adds up.
- **Operator**: fees per category, hold period, disputes, refused calls, and the books, which must add up to zero.

![A seller's payout statement](images/statement.png)

## The money rules
All of them live in Postgres (`supabase/migrations/0002_money.sql`), so two servers cannot disagree.
- Double-entry ledger, whole cents, append-only, also for the server's own role. A journal that does not add up to zero is refused.
- The fee is rounded half up once per piece, never on a sum. Refunding pieces one by one gives back the same cents as all at once.
- A seller's part is released when the buyer confirms, or some days after shipping. Not while a dispute is open.
- A refund after the payout does not take the seller's money back by itself. That is a second call (a reversal), and it can only
  take what the seller still has there. The rest stays as a debt and is kept from the next payouts.
- Every call that moves money is written down before it is sent. The row's id is the idempotency key. After a lost answer the
  service is asked what happened instead of guessing.
- Messages from the payment service are only a hint to go and look. They may come twice, late, in any order, or never: a sweep
  every few minutes finds what was missed.

## How it is tested
`npm run faults 300 1` plays 300 random market stories: messages repeated, swapped, late or lost, processes killed between any two
steps, answers that never arrive, two buyers for the last piece, refunds racing payouts, disputes, blocked sellers. A checker that
shares no code with the app then compares the service's books with the database.

| 300 stories, simulated payments ([results/final.json](results/final.json)) | this app | simple version |
|---|---|---|
| stories with nothing wrong | 300 | 1 |

The simple version pays out inside the webhook, without locks or a sweep. In the 300 stories of this app: 2,513 orders, 2,527 killed
processes, 526 lost and 1,208 repeated messages, 569 refunds after the seller had been paid. That is a test on made-up stories, no promise
about a real payment service.

Is the checker any good? `npm run faults:planted` puts eight bugs into the code, one at a time. It finds all eight
([results/planted.txt](results/planted.txt)); some show up in only a few of 24 stories, so small runs prove little.

Besides that: `npm test` (rules, access rights, photos, statement, reset), `dev/walk.sh` (39 steps through the packed Worker without
a browser, forged messages and a hijacked demo account included), `dev/walk.sh test/attack.ts` (57 forms sent with somebody else's session,
checkout, receipt and refund pressed several times at once) and `dev/walk.sh test/look.ts` (every page in Chrome, both languages,
390 and 1280 px, with axe-core).

## Run it
Needs Node 22.18 or newer, a Supabase project and a few minutes.
```bash
npm ci && cp .env.example .env.local      # fill it in; WEBHOOK_SECRET and SWEEP_SECRET are long random words of your own
```
In Supabase: run the files of `supabase/migrations` in order. For the demo data also `DEMO_PASSWORD=… node dev/fill-seed.ts > seed-filled.sql`
and run that; switch on anonymous sign-ins (Authentication → Sign In). Then `npm run dev`, or `npm run build:cloudflare` for a folder that
Cloudflare Pages takes.

Something has to `POST /api/sweep` with `Authorization: Bearer $SWEEP_SECRET` every few minutes; on a demo also `/api/reset` at night.
`DEMO_MODE=1` keeps visitors' listings and shop names out of public view.

The tests bring their own database. They look for `pg/bin`, `bin/postgrest` and `auth/auth` (Postgres 16 or newer, PostgREST and Supabase Auth
as plain programs) in `.tools` or the folder `TOOLS` points to; `npm test` and the fault runs need only Postgres.

## Not in it
A real payment service (its fees, currencies, bank payouts, partial and second disputes), shipping costs, taxes, messages between buyer
and seller, e-mail. Storage is imitated in the local tests. The stand-in keeps its books in one row, which is fine for a demo and
nothing else.

Fonts: Sofia Sans, SIL Open Font License (`public/fonts/OFL.txt`). Pictures are drawn by `scripts/draw.mjs`. Code: MIT.
