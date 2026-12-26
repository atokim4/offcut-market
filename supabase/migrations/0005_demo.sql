-- Only for the public demo: its visitors share three accounts, so every night all of it goes back to one saved state.
-- Without a saved state (any real shop) reset_demo refuses, and nothing here can touch the books.
create table private.demo_state (one boolean primary key default true check (one), taken_at timestamptz not null, rows jsonb not null);
-- Everybody can sign in to these, so anybody could also change their password or address.
create table private.demo_people (id uuid primary key, email text not null, password_hash text not null);
revoke all on private.demo_state, private.demo_people from public, anon, authenticated, service_role;

create function private.demo_tables() returns text[] language sql immutable set search_path = '' as $$
  select array['settings', 'profiles', 'sellers', 'categories', 'listings', 'orders', 'seller_orders', 'order_items', 'refunds', 'money_ops', 'payment_events', 'journals', 'ledger_entries', 'standin_books'] $$;

create function private.save_demo() returns void language plpgsql set search_path = '' as $$
declare t text; part jsonb; everything jsonb := '{}';
begin
  foreach t in array private.demo_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into part;
    everything := everything || jsonb_build_object(t, part);
  end loop;
  insert into private.demo_state (taken_at, rows) values (public.app_now(), everything)
  on conflict (one) do update set taken_at = excluded.taken_at, rows = excluded.rows;
end $$;

-- Gives the shared accounts their old password and address back, or makes them anew. Open sessions stay: otherwise one visitor
-- could sign everybody out again and again.
create function public.restore_demo_people() returns void language plpgsql security definer set search_path = '' as $$
begin
  execute $q$ insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
    select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, password_hash, now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '' from private.demo_people
    on conflict (id) do update set email = excluded.email, encrypted_password = excluded.encrypted_password, email_change = '', email_change_token_new = '', banned_until = null $q$;
  execute $q$ insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    select id::text, id, jsonb_build_object('sub', id, 'email', email, 'email_verified', true), 'email', now(), now(), now() from private.demo_people on conflict do nothing $q$;
end $$;

-- Dates move along, so an order "from yesterday" is from yesterday again.
create function public.reset_demo() returns void language plpgsql security definer set search_path = '' as $$
declare d private.demo_state; t text; into_cols text; from_cols text; was_version bigint;
begin
  select * into d from private.demo_state;
  if not found then raise exception 'this is not a demo'; end if;
  execute 'truncate ' || (select string_agg(format('public.%I', x), ', ') from unnest(private.demo_tables()) x where x <> 'standin_books') || ' restart identity';
  -- After the truncate: whoever is still writing to the old stand-in books finds another version and starts over.
  select s.version into was_version from public.standin_books s for update;
  delete from public.standin_books where true; -- see place_order
  foreach t in array private.demo_tables() loop
    select string_agg(format('%I', attname), ', ' order by attnum),
      string_agg(case when atttypid = 'timestamptz'::regtype then format('x.%I + $2', attname) else format('x.%I', attname) end, ', ' order by attnum)
    into into_cols, from_cols from pg_catalog.pg_attribute where attrelid = format('public.%I', t)::regclass and attnum > 0 and not attisdropped;
    execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_recordset(null::public.%I, $1) x', t, into_cols, from_cols, t)
      using d.rows -> t, public.app_now() - d.taken_at;
  end loop;
  perform setval('public.journals_id_seq', (select coalesce(max(id), 0) + 1 from public.journals), false),
    setval('public.ledger_entries_id_seq', (select coalesce(max(id), 0) + 1 from public.ledger_entries), false);
  update public.standin_books s set version = greatest(s.version, was_version + 1) where true;
  if to_regclass('auth.users') is not null then
    execute 'delete from auth.users where is_anonymous';
    perform public.restore_demo_people();
  end if;
end $$;
revoke all on function public.reset_demo(), public.restore_demo_people() from public, anon, authenticated;
grant execute on function public.reset_demo(), public.restore_demo_people() to service_role;

-- Sellers' pictures: private, 1 MB, JPEG or PNG. The server checks the same again and hands out short-lived links.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('photos', 'photos', false, 1048576, '{image/jpeg,image/png}') on conflict (id) do nothing;
  end if;
end $$;
