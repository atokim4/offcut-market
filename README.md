# Offcut Market

A two-sided marketplace in Next.js (App Router) and Supabase, in English and French. One basket can hold goods of several
sellers. The buyer pays once, the payment is split, and each seller's part is held until the goods have arrived.

This is a personal project. The shops are made up, and **payments and payouts are simulated**: they run against a stand-in
in `src/standin`, not against Stripe or any other real service.

**Try it: https://offcut-market.pages.dev** (the shop behind it sleeps when nobody is there and needs a moment to wake up).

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
  on a timer finds what was missed.

## How it is tested
`npm run faults 300 1` plays 300 random market stories: messages repeated, swapped, late or lost, processes killed between any two
steps, answers that never arrive, two buyers for the last piece, refunds racing payouts, disputes, blocked sellers. A checker that
shares no code with the app then compares the service's books with the database.

| 300 stories, simulated payments ([results/final.json](results/final.json)) | this app | simple version |
|---|---|---|
| stories with nothing wrong | 300 | 1 |

The simple version pays out inside the webhook, without locks or a sweep. In the 300 stories of this app: 2,463 orders, 2,675 killed
processes, 552 lost and 1,198 repeated messages, 535 refunds after the seller had been paid. That is a test on made-up stories, no promise
about a real payment service.

Is the checker any good? `npm run faults:planted` puts eight bugs into the code, one at a time. It finds all eight
([results/planted.txt](results/planted.txt)); some show up in only a few of 24 stories, so small runs prove little.

Besides that: `npm test` (rules, access rights, photos, statement, reset), `dev/walk.sh` (39 steps through the built app without
a browser, behind an HTTPS proxy like a host's; forged messages and a hijacked demo account included), `dev/walk.sh test/attack.ts` (57 forms sent with somebody else's session,
checkout, receipt and refund pressed several times at once) and `dev/walk.sh test/look.ts` (every page in Chrome, both languages,
390 and 1280 px, with axe-core). `SLOW=1 bash dev/walk.sh test/small.ts` lets the app run about a tenth of the time, sends pages, actions and 1 MB
photos, and fails above 400 MB of memory (203 MB in the last run).

## Run it
Needs Node 22.18 or newer, a Supabase project and a few minutes.
```bash
npm ci && cp .env.example .env.local      # fill it in; WEBHOOK_SECRET and SWEEP_SECRET are long random words of your own
```
In Supabase: run the files of `supabase/migrations` in order. For the demo data also `DEMO_PASSWORD=… node dev/fill-seed.ts > seed-filled.sql`
and run that; switch on anonymous sign-ins (Authentication → Sign In). Then `npm run dev`, or as on a server:
```bash
npm ci --omit=dev && npm run build && PORT=10000 npm start
```
It is a plain Node server that reads its settings from the environment. `npm run build:cloudflare` packs it for Cloudflare Pages instead, but
pages take 15 to 27 ms of CPU there and the free plan allows 10.

`node front/build.mjs https://ADDRESS-OF-THE-SHOP` writes `front/dist`: a static front page in both languages that opens at once and wakes the
shop if its host puts it to sleep. `front/check.ts` tests it, `front/shots.ts` takes its pictures from the running app.

Something has to `POST /api/sweep` with `Authorization: Bearer $SWEEP_SECRET` every now and then (a sale waits for it only when a message got lost or a hold period ended); on a demo also `/api/reset` at night.
`DEMO_MODE=1` keeps visitors' listings and shop names out of public view.

The tests bring their own database. They look for `pg/bin`, `bin/postgrest` and `auth/auth` (Postgres 16 or newer, PostgREST and Supabase Auth
as plain programs) in `.tools` or the folder `TOOLS` points to; `npm test` and the fault runs need only Postgres.

## Not in it
A real payment service (its fees, currencies, bank payouts, partial and second disputes), shipping costs, taxes, messages between buyer
and seller, e-mail. Storage is imitated in the local tests. The stand-in keeps its books in one row, which is fine for a demo and
nothing else.

Fonts: Sofia Sans, SIL Open Font License (`public/fonts/OFL.txt`). Pictures are drawn by `scripts/draw.mjs`. Code: MIT.
