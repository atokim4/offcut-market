-- The books of the payment stand-in (src/standin). Not part of the market: a real payment service keeps its own.
create table public.standin_books (one boolean primary key default true check (one), version bigint not null, books jsonb not null);
create function public.standin_read() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('version', version, 'books', books) from public.standin_books $$;
-- True when nobody else wrote in between. Version 0 creates the row.
create function public.standin_write(p_version bigint, p_books jsonb) returns boolean language plpgsql set search_path = '' as $$
begin
  if p_version = 0 then insert into public.standin_books (version, books) values (1, p_books) on conflict do nothing;
  else update public.standin_books set version = version + 1, books = p_books where version = p_version; end if;
  return found;
end $$;
