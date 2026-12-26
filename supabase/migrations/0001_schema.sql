-- Money is whole cents, one currency (CAD). Ledger amounts: plus = debit, minus = credit.
create function public.app_now() returns timestamptz language sql stable set search_path = '' as $$ select pg_catalog.now() $$;

create table public.settings (
  one boolean primary key default true check (one),
  hold_days integer not null default 7 check (hold_days between 0 and 90),
  pay_minutes integer not null default 30 check (pay_minutes between 5 and 1440)
);
insert into public.settings default values;

create table public.profiles (
  user_id uuid primary key,
  role text not null default 'member' check (role in ('member', 'operator')),
  name text not null default '' check (length(name) <= 80),
  locale text not null default 'en' check (locale in ('en', 'fr'))
);

create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique,
  name text not null check (length(name) between 1 and 80),
  account_id text unique,
  account_state text not null default 'none' check (account_state in ('none', 'pending', 'ready', 'restricted')),
  account_read_at timestamptz
);

create table public.categories (
  id text primary key,
  name_en text not null,
  name_fr text not null,
  fee_bps integer not null check (fee_bps between 0 and 5000)
);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers,
  category_id text not null references public.categories,
  title_en text not null check (length(title_en) between 1 and 120),
  title_fr text not null check (length(title_fr) between 1 and 120),
  price_cents integer not null check (price_cents between 1 and 10000000),
  stock integer not null check (stock >= 0),
  listed_total integer not null check (listed_total >= stock), -- every piece ever put up for sale
  photo_path text check (length(photo_path) <= 200), -- '/goods/…' comes with the app, anything else is a name in the private storage bucket
  active boolean not null default true,
  reviewed boolean not null default false -- somebody looked at it: until then only its seller sees it and nobody can buy it
);
create index on public.listings (seller_id);
create index on public.listings (category_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null,
  request_key uuid not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired')),
  total_cents bigint not null default 0,
  payment_id text unique,
  charge_id text unique,
  created_at timestamptz not null default public.app_now(),
  pay_until timestamptz not null,
  paid_at timestamptz,
  dispute_id text unique,
  dispute_state text not null default 'none' check (dispute_state in ('none', 'open', 'won', 'lost')),
  dispute_cents bigint,
  unique (buyer_id, request_key)
);
create index on public.orders (created_at) where status = 'pending';

-- The part of an order that one seller delivers and gets paid for.
create table public.seller_orders (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders,
  seller_id uuid not null references public.sellers,
  total_cents bigint not null,
  fee_cents bigint not null check (fee_cents between 0 and total_cents),
  shipped_at timestamptz,
  release_after timestamptz,
  received_at timestamptz,
  released_at timestamptz,
  unique (order_id, seller_id)
);
create index on public.seller_orders (seller_id);
create index on public.seller_orders (release_after) where released_at is null;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  seller_order_id uuid not null references public.seller_orders,
  listing_id uuid not null references public.listings,
  title_en text not null,
  title_fr text not null,
  qty integer not null check (qty > 0),
  unit_cents integer not null,
  unit_fee_cents integer not null -- THE rounding rule: the fee is rounded half up once per piece, never on sums
);
create index on public.order_items (seller_order_id);
create index on public.order_items (listing_id);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  seller_order_id uuid not null references public.seller_orders,
  order_item_id uuid not null references public.order_items,
  request_key uuid not null,
  qty integer not null check (qty > 0),
  amount_cents bigint not null check (amount_cents > 0),
  fee_cents bigint not null check (fee_cents >= 0),
  reason text not null default '' check (length(reason) <= 500),
  status text not null default 'requested' check (status in ('requested', 'declined', 'sending', 'done', 'failed')),
  created_at timestamptz not null default public.app_now(),
  decided_by uuid,
  unique (seller_order_id, request_key)
);
create index on public.refunds (order_item_id);

-- Every call that moves money is written down here first, then sent. The row id is the idempotency key.
create table public.money_ops (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('transfer', 'reversal', 'refund')),
  seller_id uuid not null references public.sellers,
  seller_order_id uuid not null references public.seller_orders,
  refund_id uuid references public.refunds,
  transfer_op uuid references public.money_ops, -- the transfer a reversal takes back from
  amount_cents bigint not null check (amount_cents > 0),
  from_charge boolean not null default false,
  status text not null default 'queued' check (status in ('queued', 'done', 'failed', 'cancelled')),
  sent boolean not null default false,
  first_sent_at timestamptz,
  lease_until timestamptz,
  claim uuid,
  attempts integer not null default 0,
  processor_id text,
  error text,
  created_at timestamptz not null default public.app_now(),
  done_at timestamptz,
  unique (kind, processor_id),
  check ((kind = 'refund') = (refund_id is not null)),
  check ((kind = 'reversal') = (transfer_op is not null))
);
create index on public.money_ops (seller_id, status);
create index on public.money_ops (seller_order_id);
create index on public.money_ops (refund_id);
create index on public.money_ops (transfer_op);
create index on public.money_ops (created_at) where status = 'queued';
create unique index one_live_refund_op on public.money_ops (refund_id) where status in ('queued', 'done');

create table public.payment_events (
  id text primary key,
  type text not null,
  object_id text not null,
  received_at timestamptz not null default public.app_now(),
  handled_at timestamptz
);

-- Double-entry books. cash = our balance at the payment service, held = sellers' money not yet released,
-- payable = released to the seller and not yet sent (debit balance = the seller owes us), fees = ours,
-- disputed = taken by the bank while a dispute is open.
create table public.journals (
  id bigint generated always as identity primary key,
  kind text not null,
  ref text not null,
  at timestamptz not null default public.app_now(),
  unique (kind, ref)
);
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  journal_id bigint not null references public.journals,
  account text not null check (account in ('cash', 'held', 'payable', 'fees', 'disputed')),
  seller_id uuid references public.sellers,
  seller_order_id uuid references public.seller_orders,
  amount bigint not null check (amount <> 0),
  check ((account in ('held', 'payable')) = (seller_id is not null))
);
create index on public.ledger_entries (journal_id);
create index on public.ledger_entries (seller_id, account);
create index on public.ledger_entries (seller_order_id);

create function public.journal_must_balance() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select sum(amount) from public.ledger_entries where journal_id = new.journal_id) <> 0 then
    raise exception 'journal % does not balance', new.journal_id;
  end if;
  return null;
end $$;
create constraint trigger balanced after insert on public.ledger_entries deferrable initially deferred
  for each row execute function public.journal_must_balance();

create function public.books_are_append_only() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'the books are append-only'; end $$;
create trigger append_only before update or delete on public.ledger_entries for each row execute function public.books_are_append_only();
create trigger append_only before update or delete on public.journals for each row execute function public.books_are_append_only();
