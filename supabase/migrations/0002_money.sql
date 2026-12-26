-- Lock order everywhere: order, then sellers by id, then the money_ops row. Listings are locked by id, and only
-- by a transaction that takes no order or seller lock afterwards.
-- Every function here is for the server only (0003 takes the execute right away from browsers).

create function public.post(p_kind text, p_ref text, p_lines jsonb) returns void language plpgsql set search_path = '' as $$
declare j bigint;
begin
  if not exists (select 1 from jsonb_array_elements(p_lines) l where (l->>'amount')::bigint <> 0) then return; end if;
  insert into public.journals (kind, ref) values (p_kind, p_ref) returning id into j;
  insert into public.ledger_entries (journal_id, account, seller_id, seller_order_id, amount)
  select j, l->>'account', (l->>'seller')::uuid, (l->>'so')::uuid, (l->>'amount')::bigint
  from jsonb_array_elements(p_lines) l where (l->>'amount')::bigint <> 0;
end $$;

create function public.line(p_account text, p_amount bigint, p_so public.seller_orders default null) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('account', p_account, 'amount', p_amount, 'so', (p_so).id,
    'seller', case when p_account in ('held', 'payable') then (p_so).seller_id end)
$$;

-- What is left of a seller's part after the refunds that were sent or are being sent.
create view public.seller_order_open with (security_invoker = true) as
select so.id, so.order_id, so.seller_id, so.released_at, so.total_cents - so.fee_cents as share_at_sale,
  so.total_cents - coalesce(r.amount, 0) as total_cents, so.fee_cents - coalesce(r.fee, 0) as fee_cents,
  so.total_cents - coalesce(r.amount, 0) - (so.fee_cents - coalesce(r.fee, 0)) as share_cents
from public.seller_orders so left join lateral (
  select sum(amount_cents)::bigint amount, sum(fee_cents)::bigint fee from public.refunds where seller_order_id = so.id and status in ('sending', 'done')
) r on true;

create function public.lock_order(p_order uuid) returns public.orders language plpgsql set search_path = '' as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for no key update;
  if not found then raise exception 'not_found'; end if;
  perform 1 from public.sellers where id in (select seller_id from public.seller_orders where order_id = p_order) order by id for no key update;
  return o;
end $$;

create function public.place_order(p_buyer uuid, p_key uuid, p_items jsonb, p_expected bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare o public.orders; got integer; wanted integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'bad_basket'; end if;
  insert into public.orders (buyer_id, request_key, pay_until)
  select p_buyer, p_key, public.app_now() + make_interval(mins => pay_minutes) from public.settings
  on conflict (buyer_id, request_key) do nothing returning * into o;
  if o.id is null then
    select * into o from public.orders where buyer_id = p_buyer and request_key = p_key;
    return jsonb_build_object('order', o.id, 'total', o.total_cents, 'status', o.status, 'payment', o.payment_id);
  end if;

  create temp table if not exists basket (listing uuid primary key, qty integer) on commit delete rows;
  delete from pg_temp.basket where true; -- hosted Supabase refuses a delete or update without a where
  insert into pg_temp.basket select (i->>'listing')::uuid, sum((i->>'qty')::integer) from jsonb_array_elements(p_items) i group by 1;
  if exists (select 1 from pg_temp.basket where qty is null or qty not between 1 and 1000) then raise exception 'bad_basket'; end if;
  perform 1 from public.listings where id in (select listing from pg_temp.basket) order by id for no key update;
  select count(*) into wanted from pg_temp.basket;
  update public.listings l set stock = l.stock - b.qty
  from pg_temp.basket b, public.sellers s
  where l.id = b.listing and l.stock >= b.qty and l.active and l.reviewed and s.id = l.seller_id and s.account_state = 'ready' and s.owner_id <> p_buyer;
  get diagnostics got = row_count;
  if got <> wanted then raise exception 'sold_out'; end if;

  insert into public.seller_orders (order_id, seller_id, total_cents, fee_cents)
  select o.id, l.seller_id, sum(b.qty::bigint * l.price_cents), sum(b.qty::bigint * ((l.price_cents::bigint * c.fee_bps + 5000) / 10000))
  from pg_temp.basket b join public.listings l on l.id = b.listing join public.categories c on c.id = l.category_id group by l.seller_id;
  insert into public.order_items (seller_order_id, listing_id, title_en, title_fr, qty, unit_cents, unit_fee_cents)
  select so.id, l.id, l.title_en, l.title_fr, b.qty, l.price_cents, (l.price_cents::bigint * c.fee_bps + 5000) / 10000
  from pg_temp.basket b join public.listings l on l.id = b.listing join public.categories c on c.id = l.category_id
  join public.seller_orders so on so.order_id = o.id and so.seller_id = l.seller_id;
  update public.orders set total_cents = (select sum(total_cents) from public.seller_orders where order_id = o.id) where id = o.id returning * into o;
  if o.total_cents <> p_expected then raise exception 'price_changed'; end if;
  return jsonb_build_object('order', o.id, 'total', o.total_cents, 'status', o.status, 'payment', null);
end $$;

-- The first payment noted for an order is the only one a buyer ever gets to see. Answers with that one.
create function public.set_payment(p_order uuid, p_payment text) returns text language plpgsql set search_path = '' as $$
declare kept text;
begin
  update public.orders set payment_id = coalesce(payment_id, p_payment) where id = p_order returning payment_id into kept;
  if not found then raise exception 'not_found'; end if;
  return kept;
end $$;

create function public.mark_paid(p_order uuid, p_payment text, p_charge text, p_amount bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare o public.orders;
begin
  o := public.lock_order(p_order);
  if o.status = 'paid' then return jsonb_build_object('new', false); end if;
  if o.status = 'expired' then raise exception 'order % was paid after it expired', p_order; end if;
  if p_amount <> o.total_cents or o.payment_id is distinct from p_payment then raise exception 'payment does not match order %', p_order; end if;
  update public.orders set status = 'paid', charge_id = p_charge, paid_at = public.app_now() where id = p_order;
  perform public.post('payment', p_order::text, (
    select jsonb_build_array(public.line('cash', p_amount)) || jsonb_agg(public.line('held', so.fee_cents - so.total_cents, so)) || jsonb_agg(public.line('fees', -so.fee_cents, so))
    from public.seller_orders so where so.order_id = p_order));
  return jsonb_build_object('new', true);
end $$;

-- Only after the payment service has confirmed that the payment can no longer succeed.
create function public.expire_order(p_order uuid) returns void language plpgsql set search_path = '' as $$
begin
  update public.orders set status = 'expired' where id = p_order and status = 'pending';
  if not found then return; end if;
  perform 1 from public.listings where id in (select i.listing_id from public.order_items i join public.seller_orders so on so.id = i.seller_order_id where so.order_id = p_order) order by id for no key update;
  update public.listings l set stock = l.stock + x.qty from (
    select i.listing_id, sum(i.qty)::integer qty from public.order_items i join public.seller_orders so on so.id = i.seller_order_id where so.order_id = p_order group by 1) x
  where l.id = x.listing_id;
end $$;

create function public.mark_shipped(p_user uuid, p_seller_order uuid) returns void language plpgsql set search_path = '' as $$
begin
  update public.seller_orders so set shipped_at = public.app_now(), release_after = public.app_now() + make_interval(days => (select hold_days from public.settings))
  from public.sellers s, public.orders o
  where so.id = p_seller_order and s.id = so.seller_id and s.owner_id = p_user and o.id = so.order_id and o.status = 'paid' and so.shipped_at is null;
end $$;

create function public.mark_received(p_user uuid, p_seller_order uuid) returns void language plpgsql set search_path = '' as $$
begin
  update public.seller_orders so set received_at = public.app_now() from public.orders o
  where so.id = p_seller_order and o.id = so.order_id and o.buyer_id = p_user and o.status = 'paid' and so.received_at is null;
end $$;

-- Hold -> payable, for every part of one order that was received or whose hold period is over. One order per
-- transaction: locks of several orders held together could be taken in different orders and block each other.
create function public.release_order(p_order uuid) returns jsonb language plpgsql set search_path = '' as $$
declare o public.orders; so public.seller_orders; share bigint; sellers uuid[] := '{}';
begin
  o := public.lock_order(p_order);
  if o.status <> 'paid' or o.dispute_state not in ('none', 'won') then return '[]'; end if;
  for so in select * from public.seller_orders where order_id = p_order and released_at is null and (received_at is not null or release_after <= public.app_now()) order by id loop
    update public.seller_orders set released_at = public.app_now() where id = so.id;
    select share_cents into share from public.seller_order_open where id = so.id;
    perform public.post('release', so.id::text, jsonb_build_array(public.line('held', share, so), public.line('payable', -share, so)));
    sellers := sellers || so.seller_id;
  end loop;
  return to_jsonb(sellers);
end $$;

create function public.request_refund(p_user uuid, p_item uuid, p_qty integer, p_reason text, p_key uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare i public.order_items; r public.refunds;
begin
  select it.* into i from public.order_items it join public.seller_orders so on so.id = it.seller_order_id join public.orders o on o.id = so.order_id
  where it.id = p_item and o.buyer_id = p_user and o.status = 'paid';
  if not found then raise exception 'not_found'; end if;
  if p_qty is null or p_qty not between 1 and i.qty then raise exception 'bad_quantity'; end if;
  insert into public.refunds (seller_order_id, order_item_id, request_key, qty, amount_cents, fee_cents, reason)
  values (i.seller_order_id, i.id, p_key, p_qty, p_qty::bigint * i.unit_cents, p_qty::bigint * i.unit_fee_cents, coalesce(p_reason, ''))
  on conflict (seller_order_id, request_key) do nothing returning * into r;
  if r.id is null then select * into r from public.refunds where seller_order_id = i.seller_order_id and request_key = p_key; end if;
  return jsonb_build_object('refund', r.id, 'status', r.status);
end $$;

-- The seller of the goods or an operator decides. From here on the refunded part is locked, whatever happens to the payout.
create function public.decide_refund(p_user uuid, p_refund uuid, p_approve boolean) returns jsonb language plpgsql set search_path = '' as $$
declare r public.refunds; so public.seller_orders; o public.orders; taken integer; bought integer; share bigint;
begin
  select * into r from public.refunds where id = p_refund;
  if not found then raise exception 'not_found'; end if;
  select * into so from public.seller_orders where id = r.seller_order_id;
  if not exists (select 1 from public.sellers where id = so.seller_id and owner_id = p_user) and not exists (select 1 from public.profiles where user_id = p_user and role = 'operator') then
    raise exception 'not_found';
  end if;
  o := public.lock_order(so.order_id);
  select * into so from public.seller_orders where id = r.seller_order_id;
  select * into r from public.refunds where id = p_refund for no key update;
  if r.status <> 'requested' then return jsonb_build_object('status', r.status, 'seller', so.seller_id); end if;
  if not p_approve then
    update public.refunds set status = 'declined', decided_by = p_user where id = r.id;
    return jsonb_build_object('status', 'declined', 'seller', so.seller_id);
  end if;
  if o.dispute_state in ('open', 'lost') then raise exception 'disputed'; end if;
  select qty into bought from public.order_items where id = r.order_item_id;
  select coalesce(sum(qty), 0) into taken from public.refunds where order_item_id = r.order_item_id and status in ('sending', 'done');
  if taken + r.qty > bought then raise exception 'already_refunded'; end if;
  update public.refunds set status = 'sending', decided_by = p_user where id = r.id;
  share := r.amount_cents - r.fee_cents;
  if so.released_at is not null then
    perform public.post('refund_lock', r.id::text, jsonb_build_array(public.line('payable', share, so), public.line('held', -share, so)));
  end if;
  insert into public.money_ops (kind, seller_id, seller_order_id, refund_id, amount_cents) values ('refund', so.seller_id, so.id, r.id, r.amount_cents);
  return jsonb_build_object('status', 'sending', 'seller', so.seller_id);
end $$;

-- A dispute puts the seller's part back on hold, also when it was released or paid out. Safe to repeat, in any order.
create function public.apply_dispute(p_order uuid, p_dispute text, p_amount bigint, p_state text) returns void language plpgsql set search_path = '' as $$
declare o public.orders;
begin
  o := public.lock_order(p_order);
  if o.status <> 'paid' then raise exception 'dispute on unpaid order %', p_order; end if;
  if o.dispute_id is not null and o.dispute_id <> p_dispute then raise exception 'second dispute on order %', p_order; end if;
  if o.dispute_state = 'none' then
    update public.orders set dispute_state = 'open', dispute_id = p_dispute, dispute_cents = p_amount where id = p_order returning * into o;
    perform public.post('dispute_open', p_order::text, jsonb_build_array(public.line('cash', -p_amount), public.line('disputed', p_amount)) || coalesce((
      select jsonb_agg(public.line('payable', v.share_cents, so)) || jsonb_agg(public.line('held', -v.share_cents, so))
      from public.seller_orders so join public.seller_order_open v on v.id = so.id where so.order_id = p_order and so.released_at is not null), '[]'));
  end if;
  if o.dispute_state <> 'open' or p_state not in ('won', 'lost') then return; end if;
  update public.orders set dispute_state = p_state where id = p_order;
  if p_state = 'won' then
    perform public.post('dispute_won', p_order::text, jsonb_build_array(public.line('cash', o.dispute_cents), public.line('disputed', -o.dispute_cents)) || coalesce((
      select jsonb_agg(public.line('held', v.share_cents, so)) || jsonb_agg(public.line('payable', -v.share_cents, so))
      from public.seller_orders so join public.seller_order_open v on v.id = so.id where so.order_id = p_order and so.released_at is not null), '[]'));
  else
    -- A refund still on its way when the dispute closed is booked by finish_op, either as refunded or as lost.
    perform public.post('dispute_lost', p_order::text, (
      select jsonb_agg(public.line('held', v.share_cents, so)) || jsonb_agg(public.line('fees', v.fee_cents, so)) || jsonb_agg(public.line('disputed', -v.total_cents, so))
      from public.seller_orders so join public.seller_order_open v on v.id = so.id where so.order_id = p_order));
  end if;
end $$;

-- Per part of an order: what the seller may keep, and what was sent (minus taken back), calls on their way included.
create view public.seller_order_payout with (security_invoker = true) as
select v.id, v.seller_id, v.order_id, v.released_at, v.share_at_sale,
  case when v.released_at is not null and o.dispute_state in ('none', 'won') then v.share_cents else 0 end as entitled,
  coalesce(m.out, 0) as sent, coalesce(m.out, 0) - coalesce(m.back, 0) as net
from public.seller_order_open v join public.orders o on o.id = v.order_id left join lateral (
  select sum(amount_cents) filter (where kind = 'transfer')::bigint as out, sum(amount_cents) filter (where kind = 'reversal')::bigint as back
  from public.money_ops where seller_order_id = v.id and status in ('queued', 'done')) m on true;

-- Writes down the transfers or reversals that bring one seller to exactly what they are owed. Calling it again adds nothing.
-- p_available: the seller's balance at the payment service, only needed when money must come back.
create function public.plan_seller(p_seller uuid, p_available bigint default null) returns jsonb language plpgsql set search_path = '' as $$
declare s public.sellers; owed bigint; back bigint; room bigint; take bigint; n integer := 0; x record; t record;
begin
  select * into s from public.sellers where id = p_seller for no key update;
  if not found then raise exception 'not_found'; end if;
  select coalesce(sum(entitled - net), 0) into owed from public.seller_order_payout where seller_id = p_seller;
  if owed < 0 then -- a transfer nobody has sent yet is simply dropped
    update public.money_ops set status = 'cancelled' where seller_id = p_seller and kind = 'transfer' and status = 'queued' and not sent;
  elsif owed > 0 then
    update public.money_ops set status = 'cancelled' where seller_id = p_seller and kind = 'reversal' and status = 'queued' and not sent;
  end if;
  select coalesce(sum(entitled - net), 0) into owed from public.seller_order_payout where seller_id = p_seller;

  if owed > 0 and s.account_state = 'ready' then
    for x in select * from public.seller_order_payout where seller_id = p_seller and entitled > net order by released_at, id loop
      exit when owed = 0;
      take := least(owed, x.entitled - x.net);
      insert into public.money_ops (kind, seller_id, seller_order_id, amount_cents, from_charge)
      values ('transfer', p_seller, x.id, take, x.sent + take <= x.share_at_sale); -- transfers tied to a charge may not exceed it in total
      owed := owed - take; n := n + 1;
    end loop;
  elsif owed < 0 then
    if p_available is null then return jsonb_build_object('need_balance', true, 'account', s.account_id); end if;
    select coalesce(sum(amount_cents), 0) into back from public.money_ops where seller_id = p_seller and kind = 'reversal' and status = 'queued';
    room := least(-owed, p_available - back);
    for x in select * from public.seller_order_payout where seller_id = p_seller and net > entitled order by released_at desc, id loop
      for t in select m.id, m.amount_cents - coalesce((select sum(b.amount_cents) from public.money_ops b where b.transfer_op = m.id and b.status in ('queued', 'done')), 0) as left_cents
        from public.money_ops m where m.seller_order_id = x.id and m.kind = 'transfer' and m.status = 'done' order by m.done_at desc, m.id
      loop
        take := least(room, t.left_cents, x.net - x.entitled);
        continue when take <= 0;
        insert into public.money_ops (kind, seller_id, seller_order_id, transfer_op, amount_cents) values ('reversal', p_seller, x.id, t.id, take);
        room := room - take; x.net := x.net - take; n := n + 1;
      end loop;
    end loop;
  end if;
  return jsonb_build_object('planned', n);
end $$;

create function public.claim_ops(p_limit integer default 10) returns jsonb language plpgsql set search_path = '' as $$
declare out jsonb;
begin
  with picked as (
    select id from public.money_ops where status = 'queued' and (lease_until is null or lease_until < public.app_now())
    order by created_at, id limit p_limit for update skip locked
  ), taken as (
    update public.money_ops m set sent = true, first_sent_at = coalesce(first_sent_at, public.app_now()), attempts = attempts + 1, claim = gen_random_uuid(), lease_until = public.app_now() + interval '2 minutes'
    from picked p where m.id = p.id returning m.*
  )
  select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'amount', t.amount_cents, 'claim', t.claim, 'seller', t.seller_id, 'account', s.account_id,
    'order', o.id, 'charge', case when t.kind = 'refund' or t.from_charge then o.charge_id end, 'transfer', src.processor_id,
    'old', t.first_sent_at < public.app_now() - interval '12 hours') order by t.created_at, t.id) into out
  from taken t join public.sellers s on s.id = t.seller_id join public.seller_orders so on so.id = t.seller_order_id join public.orders o on o.id = so.order_id
  left join public.money_ops src on src.id = t.transfer_op;
  return coalesce(out, '[]');
end $$;

-- p_outcome: done | again (same call later) | failed (it certainly did not happen, plan anew) | refused (will never happen)
create function public.finish_op(p_op uuid, p_claim uuid, p_outcome text, p_processor_id text default null, p_error text default null) returns void
language plpgsql set search_path = '' as $$
declare m public.money_ops; o public.orders; so public.seller_orders; r public.refunds; share bigint;
begin
  select s.* into so from public.money_ops x join public.seller_orders s on s.id = x.seller_order_id where x.id = p_op;
  if not found then raise exception 'not_found'; end if;
  o := public.lock_order(so.order_id);
  select * into so from public.seller_orders where id = so.id;
  select * into m from public.money_ops where id = p_op for no key update;
  if m.status = 'done' then return; end if;
  if p_outcome = 'done' then
    if m.status <> 'queued' then raise exception 'money moved for closed operation %', p_op; end if;
    update public.money_ops set status = 'done', processor_id = p_processor_id, done_at = public.app_now(), lease_until = null, error = null where id = p_op;
    if m.kind = 'transfer' then
      perform public.post('transfer', p_op::text, jsonb_build_array(public.line('payable', m.amount_cents, so), public.line('cash', -m.amount_cents)));
    elsif m.kind = 'reversal' then
      perform public.post('reversal', p_op::text, jsonb_build_array(public.line('cash', m.amount_cents), public.line('payable', -m.amount_cents, so)));
    else
      update public.refunds set status = 'done' where id = m.refund_id returning * into r;
      perform public.post('refund', r.id::text, jsonb_build_array(public.line('held', r.amount_cents - r.fee_cents, so), public.line('fees', r.fee_cents, so), public.line('cash', -r.amount_cents)));
    end if;
    return;
  end if;
  if m.status <> 'queued' or m.claim is distinct from p_claim then return; end if; -- somebody else has it now
  if p_outcome = 'again' then
    update public.money_ops set lease_until = public.app_now() + interval '1 minute', error = p_error where id = p_op;
    return;
  end if;
  update public.money_ops set status = 'failed', error = p_error, lease_until = null where id = p_op;
  if m.kind <> 'refund' then return; end if;
  if p_outcome = 'failed' then
    insert into public.money_ops (kind, seller_id, seller_order_id, refund_id, amount_cents) values ('refund', m.seller_id, m.seller_order_id, m.refund_id, m.amount_cents);
    return;
  end if;
  update public.refunds set status = 'failed' where id = m.refund_id returning * into r;
  share := r.amount_cents - r.fee_cents;
  if o.dispute_state = 'lost' then
    perform public.post('refund_lost', r.id::text, jsonb_build_array(public.line('held', share, so), public.line('fees', r.fee_cents, so), public.line('disputed', -r.amount_cents)));
  elsif o.dispute_state <> 'open' and so.released_at is not null then
    perform public.post('refund_unlock', r.id::text, jsonb_build_array(public.line('held', share, so), public.line('payable', -share, so)));
  end if;
end $$;

create function public.set_account(p_seller uuid, p_account text) returns text language sql set search_path = '' as $$
  update public.sellers set account_id = coalesce(account_id, p_account), account_state = case when account_id is null then 'pending' else account_state end
  where id = p_seller returning account_id
$$;
-- p_read_at: when the state was asked for. An answer older than the one we have is ignored.
create function public.set_account_state(p_account text, p_state text, p_read_at timestamptz) returns uuid language sql set search_path = '' as $$
  update public.sellers set account_state = p_state, account_read_at = p_read_at
  where account_id = p_account and (account_read_at is null or account_read_at <= p_read_at) returning id
$$;

create function public.event_new(p_id text, p_type text, p_object text) returns boolean language sql set search_path = '' as $$
  with i as (insert into public.payment_events (id, type, object_id) values (p_id, p_type, p_object) on conflict do nothing)
  select not exists (select 1 from public.payment_events where id = p_id and handled_at is not null)
$$;
create function public.event_done(p_id text) returns void language sql set search_path = '' as $$
  update public.payment_events set handled_at = public.app_now() where id = p_id
$$;

create function public.sweep_list() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('order', id, 'payment', payment_id, 'total', total_cents, 'late', pay_until < public.app_now())), '[]')
      from (select * from public.orders where status = 'pending' and created_at < public.app_now() - interval '2 minutes' order by created_at limit 50) o),
    'accounts', (select coalesce(jsonb_agg(account_id), '[]') from public.sellers where account_id is not null and account_state <> 'ready'),
    'disputes', (select coalesce(jsonb_agg(dispute_id), '[]') from public.orders where dispute_state = 'open'),
    'release', (select coalesce(jsonb_agg(id), '[]') from (select distinct o.id from public.seller_orders so join public.orders o on o.id = so.order_id
      where so.released_at is null and o.status = 'paid' and o.dispute_state in ('none', 'won') and (so.received_at is not null or so.release_after <= public.app_now()) limit 50) d),
    'sellers', (select coalesce(jsonb_agg(distinct seller_id), '[]') from public.seller_order_payout where entitled <> net))
$$;
create function public.order_by_payment(p_payment text) returns uuid language sql stable set search_path = '' as $$ select id from public.orders where payment_id = p_payment $$;
create function public.books_summary() returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(account, n), '{}') from (select account, sum(amount)::bigint n from public.ledger_entries group by 1) x
$$;
