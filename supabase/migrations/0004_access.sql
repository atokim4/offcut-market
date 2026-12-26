-- Browsers only read, and only their own rows. Every change goes through the server and the functions of 0002.
do $$ declare t text; f record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
revoke all on public.seller_order_open, public.seller_order_payout from anon, authenticated;
grant select on public.seller_order_open, public.seller_order_payout to service_role;
revoke update, delete, truncate on public.journals, public.ledger_entries from service_role; -- append-only for the server too
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Helpers for the rules below. They live outside the API schema and only answer about the person asking.
create schema private;
grant usage on schema private to authenticated;
create function private.is_operator() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where user_id = (select auth.uid()) and role = 'operator') $$;
create function private.my_seller() returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.sellers where owner_id = (select auth.uid()) $$;
create function private.sees_order(p_order uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders where id = p_order and buyer_id = (select auth.uid())) $$;
create function private.sees_seller_order(p_so uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.seller_orders so join public.orders o on o.id = so.order_id left join public.sellers s on s.id = so.seller_id
    where so.id = p_so and (o.buyer_id = (select auth.uid()) or s.owner_id = (select auth.uid()))) $$;
revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

grant select on public.categories, public.listings to anon, authenticated;
create policy anyone_reads on public.categories for select to anon, authenticated using (true);
create policy anyone_reads_active on public.listings for select to anon, authenticated using (active and reviewed);
create policy seller_reads_own on public.listings for select to authenticated using (seller_id = (select private.my_seller()));
grant select (id, name) on public.sellers to anon, authenticated; -- shop names are public, account details are not
create policy anyone_reads_names on public.sellers for select to anon, authenticated using (true);

grant select on public.profiles, public.orders, public.seller_orders, public.order_items, public.refunds, public.money_ops, public.ledger_entries, public.journals, public.settings to authenticated;
create policy own on public.profiles for select to authenticated using (user_id = (select auth.uid()) or (select private.is_operator()));
create policy signed_in on public.settings for select to authenticated using (true);
create policy buyer_or_operator on public.orders for select to authenticated using (buyer_id = (select auth.uid()) or (select private.is_operator()));
create policy party_or_operator on public.seller_orders for select to authenticated using (seller_id = (select private.my_seller()) or private.sees_order(order_id) or (select private.is_operator()));
create policy party_or_operator on public.order_items for select to authenticated using (private.sees_seller_order(seller_order_id) or (select private.is_operator()));
create policy party_or_operator on public.refunds for select to authenticated using (private.sees_seller_order(seller_order_id) or (select private.is_operator()));
create policy seller_or_operator on public.money_ops for select to authenticated using (seller_id = (select private.my_seller()) or (select private.is_operator()));
create policy seller_or_operator on public.ledger_entries for select to authenticated using (seller_id = (select private.my_seller()) or (select private.is_operator()));
create policy seller_or_operator on public.journals for select to authenticated using ((select private.is_operator()) or exists (select 1 from public.ledger_entries e where e.journal_id = id and e.seller_id = (select private.my_seller())));
