-- Family Secret Santa: database setup.
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run (once).
-- The result shows your ORGANIZER LINK one time. Save it in your password manager.
--
-- Security model: all tables live in the private "santa" schema, which the website's
-- public key cannot reach. The website can only call the santa_* functions below,
-- and each one checks a private link token before doing anything.

create schema if not exists santa;
revoke all on schema santa from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema santa from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema santa from authenticated'; end if;
end $$;

-- ---------- tables ----------
create table santa.exchange (
  id int primary key default 1 check (id = 1),
  budget int check (budget is null or budget between 0 and 100000),
  exchange_date date,
  admin_hash text not null,
  drawn_at timestamptz
);

create table santa.person (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  revealed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index person_name_key on santa.person (lower(name));

create table santa.exclusion (
  a uuid not null references santa.person on delete cascade,
  b uuid not null references santa.person on delete cascade,
  primary key (a, b),
  check (a < b)
);

create table santa.assignment (
  giver uuid primary key references santa.person on delete cascade,
  receiver uuid not null unique references santa.person on delete cascade
);

create table santa.item (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references santa.person on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  url text check (url is null or (url ~* '^https?://' and char_length(url) <= 2048)),
  price int check (price is null or price between 0 and 100000),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index item_owner_idx on santa.item (owner);

create table santa.message (
  id uuid primary key default gen_random_uuid(),
  giver uuid not null references santa.person on delete cascade,  -- thread = this giver and their receiver
  from_giver boolean not null,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index message_giver_idx on santa.message (giver);

alter table santa.exchange enable row level security;
alter table santa.person enable row level security;
alter table santa.exclusion enable row level security;
alter table santa.assignment enable row level security;
alter table santa.item enable row level security;
alter table santa.message enable row level security;

-- ---------- private helpers ----------
create function santa.fail(code text) returns void language plpgsql set search_path = '' as $$
begin raise exception using message = code, errcode = 'P0001'; end $$;

create function santa.who(p_token text) returns santa.person
language plpgsql stable set search_path = '' as $$
declare p santa.person;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then perform santa.fail('bad_link'); end if;
  select * into p from santa.person where token = p_token;
  if not found then perform santa.fail('bad_link'); end if;
  return p;
end $$;

create function santa.org(p_otoken text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_otoken is null or p_otoken !~ '^[0-9a-f]{64}$'
     or not exists (select 1 from santa.exchange where admin_hash = encode(sha256(convert_to(p_otoken, 'UTF8')), 'hex')) then
    perform santa.fail('bad_link');
  end if;
end $$;

create function santa.is_locked() returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from santa.person where revealed_at is not null) $$;

create function santa.clean(t text) returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(t), '') $$;

create function santa.santa_of(pid uuid) returns uuid language sql stable set search_path = '' as $$
  select giver from santa.assignment where receiver = pid $$;

create function santa.unread(pid uuid) returns int language sql stable set search_path = '' as $$
  select (select count(*) from santa.message where giver = pid and not from_giver and read_at is null)::int
       + (select count(*) from santa.message where giver = santa.santa_of(pid) and from_giver and read_at is null)::int $$;

create function santa.items_json(pid uuid) returns json language sql stable set search_path = '' as $$
  select coalesce(json_agg(json_build_object('id', id, 'name', name, 'url', url, 'price', price, 'notes', notes) order by created_at), '[]'::json)
  from santa.item where owner = pid $$;

create function santa.check_item(p_name text, p_url text, p_price int, p_notes text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_name is null then perform santa.fail('item_name_required'); end if;
  if char_length(p_name) > 120 then perform santa.fail('item_name_too_long'); end if;
  if p_url is not null and (p_url !~* '^https?://[^\s]+$' or char_length(p_url) > 2048) then perform santa.fail('bad_url'); end if;
  if p_price is not null and (p_price < 0 or p_price > 100000) then perform santa.fail('bad_price'); end if;
  if p_notes is not null and char_length(p_notes) > 500 then perform santa.fail('notes_too_long'); end if;
end $$;

create function santa.org_state() returns json language sql stable set search_path = '' as $$
  select json_build_object(
    'people', coalesce((select json_agg(json_build_object('id', id, 'name', name, 'token', token, 'revealed', revealed_at is not null) order by lower(name)) from santa.person), '[]'::json),
    'exclusions', coalesce((select json_agg(json_build_object('a', e.a, 'b', e.b, 'a_name', pa.name, 'b_name', pb.name) order by lower(pa.name))
                    from santa.exclusion e join santa.person pa on pa.id = e.a join santa.person pb on pb.id = e.b), '[]'::json),
    'budget', (select budget from santa.exchange),
    'date', (select exchange_date from santa.exchange),
    'drawn', exists (select 1 from santa.assignment),
    'revealed', (select count(*) from santa.person where revealed_at is not null)
  ) $$;

create function santa.clear_draw() returns void language sql set search_path = '' as $$
  delete from santa.assignment where true;
  delete from santa.message where true;
  update santa.exchange set drawn_at = null where true; $$;

-- ---------- person API ----------
create function public.santa_me(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; g santa.person; ph text; ex santa.exchange;
begin
  p := santa.who(p_token);
  select * into ex from santa.exchange;
  ph := case when not exists (select 1 from santa.assignment) then 'before'
             when p.revealed_at is null then 'ready' else 'revealed' end;
  if ph = 'revealed' then
    select pr.* into g from santa.assignment a join santa.person pr on pr.id = a.receiver where a.giver = p.id;
  end if;
  return json_build_object('id', p.id, 'name', p.name, 'phase', ph, 'budget', ex.budget, 'date', ex.exchange_date,
    'giftee', case when ph = 'revealed' then json_build_object('id', g.id, 'name', g.name) end,
    'unread', santa.unread(p.id), 'items', (select count(*) from santa.item where owner = p.id));
end $$;

create function public.santa_reveal(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person;
begin
  p := santa.who(p_token);
  if not exists (select 1 from santa.assignment where giver = p.id) then perform santa.fail('not_drawn'); end if;
  update santa.person set revealed_at = coalesce(revealed_at, now()) where id = p.id;
  return public.santa_me(p_token);
end $$;

create function public.santa_people(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person;
begin
  p := santa.who(p_token);
  return coalesce((select json_agg(json_build_object('id', x.id, 'name', x.name,
            'items', (select count(*) from santa.item i where i.owner = x.id)) order by lower(x.name))
          from santa.person x where x.id <> p.id), '[]'::json);
end $$;

create function public.santa_wishlist(p_token text, p_person uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; t santa.person;
begin
  p := santa.who(p_token);
  select * into t from santa.person where id = p_person;
  if not found then perform santa.fail('not_found'); end if;
  return json_build_object('id', t.id, 'name', t.name, 'mine', t.id = p.id,
    'is_my_giftee', p.revealed_at is not null and exists (select 1 from santa.assignment where giver = p.id and receiver = t.id),
    'items', santa.items_json(t.id));
end $$;

create function public.santa_add_item(p_token text, p_name text, p_url text default null, p_price int default null, p_notes text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; n text := santa.clean(p_name); u text := santa.clean(p_url); d text := santa.clean(p_notes); r santa.item;
begin
  p := santa.who(p_token);
  perform santa.check_item(n, u, p_price, d);
  if (select count(*) from santa.item where owner = p.id) >= 50 then perform santa.fail('too_many'); end if;
  insert into santa.item (owner, name, url, price, notes) values (p.id, n, u, p_price, d) returning * into r;
  return json_build_object('id', r.id, 'name', r.name, 'url', r.url, 'price', r.price, 'notes', r.notes);
end $$;

create function public.santa_update_item(p_token text, p_id uuid, p_name text, p_url text default null, p_price int default null, p_notes text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; n text := santa.clean(p_name); u text := santa.clean(p_url); d text := santa.clean(p_notes); r santa.item;
begin
  p := santa.who(p_token);
  perform santa.check_item(n, u, p_price, d);
  update santa.item set name = n, url = u, price = p_price, notes = d, updated_at = now()
   where id = p_id and owner = p.id returning * into r;
  if not found then perform santa.fail('not_found'); end if;
  return json_build_object('id', r.id, 'name', r.name, 'url', r.url, 'price', r.price, 'notes', r.notes);
end $$;

create function public.santa_delete_item(p_token text, p_id uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; r santa.item;
begin
  p := santa.who(p_token);
  delete from santa.item where id = p_id and owner = p.id returning * into r;
  if not found then perform santa.fail('not_found'); end if;
  return json_build_object('id', r.id, 'name', r.name, 'url', r.url, 'price', r.price, 'notes', r.notes);
end $$;

create function public.santa_threads(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; s uuid; res json;
begin
  p := santa.who(p_token);
  if not exists (select 1 from santa.assignment) then return json_build_object('open', false); end if;
  s := santa.santa_of(p.id);
  res := json_build_object('open', true, 'revealed', p.revealed_at is not null,
    'giftee', case when p.revealed_at is not null then (select pr.name from santa.assignment a join santa.person pr on pr.id = a.receiver where a.giver = p.id) end,
    'to', case when p.revealed_at is not null then coalesce((select json_agg(json_build_object('mine', from_giver, 'body', body, 'at', created_at) order by created_at) from santa.message where giver = p.id), '[]'::json) else '[]'::json end,
    'from', coalesce((select json_agg(json_build_object('mine', not from_giver, 'body', body, 'at', created_at) order by created_at) from santa.message where giver = s), '[]'::json),
    'to_unread', (select count(*) from santa.message where giver = p.id and not from_giver and read_at is null and p.revealed_at is not null),
    'from_unread', (select count(*) from santa.message where giver = s and from_giver and read_at is null),
    'can_reply', exists (select 1 from santa.message where giver = s and from_giver));
  update santa.message set read_at = now()
   where read_at is null and ((giver = p.id and not from_giver and p.revealed_at is not null) or (giver = s and from_giver));
  return res;
end $$;

create function public.santa_send_message(p_token text, p_thread text, p_body text) returns json
language plpgsql security definer set search_path = '' as $$
declare p santa.person; b text := santa.clean(p_body); g uuid;
begin
  p := santa.who(p_token);
  if b is null then perform santa.fail('message_required'); end if;
  if char_length(b) > 1000 then perform santa.fail('message_too_long'); end if;
  if p_thread = 'to' then
    if p.revealed_at is null then perform santa.fail('not_revealed'); end if;
    g := p.id;
  elsif p_thread = 'from' then
    g := santa.santa_of(p.id);
    if g is null or not exists (select 1 from santa.message where giver = g and from_giver) then perform santa.fail('no_santa_message'); end if;
  else
    perform santa.fail('bad_thread');
  end if;
  if (select count(*) from santa.message where giver = g) >= 200 then perform santa.fail('too_many'); end if;
  insert into santa.message (giver, from_giver, body) values (g, p_thread = 'to', b);
  return json_build_object('ok', true);
end $$;

-- ---------- organizer API ----------
create function public.santa_org_state(p_otoken text) returns json
language plpgsql security definer set search_path = '' as $$
begin perform santa.org(p_otoken); return santa.org_state(); end $$;

create function public.santa_org_add_person(p_otoken text, p_name text) returns json
language plpgsql security definer set search_path = '' as $$
declare n text := santa.clean(p_name);
begin
  perform santa.org(p_otoken);
  if santa.is_locked() then perform santa.fail('locked'); end if;
  if n is null then perform santa.fail('name_required'); end if;
  if char_length(n) > 40 then perform santa.fail('name_too_long'); end if;
  if (select count(*) from santa.person) >= 40 then perform santa.fail('too_many'); end if;
  if exists (select 1 from santa.person where lower(name) = lower(n)) then perform santa.fail('name_taken'); end if;
  insert into santa.person (name) values (n);
  perform santa.clear_draw();
  return santa.org_state();
end $$;

create function public.santa_org_remove_person(p_otoken text, p_person uuid) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform santa.org(p_otoken);
  if santa.is_locked() then perform santa.fail('locked'); end if;
  delete from santa.person where id = p_person;
  perform santa.clear_draw();
  return santa.org_state();
end $$;

create function public.santa_org_add_exclusion(p_otoken text, p_a uuid, p_b uuid) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform santa.org(p_otoken);
  if santa.is_locked() then perform santa.fail('locked'); end if;
  if p_a is null or p_b is null or p_a = p_b then perform santa.fail('same_person'); end if;
  if (select count(*) from santa.person where id in (p_a, p_b)) <> 2 then perform santa.fail('not_found'); end if;
  insert into santa.exclusion (a, b) values (least(p_a, p_b), greatest(p_a, p_b)) on conflict do nothing;
  perform santa.clear_draw();
  return santa.org_state();
end $$;

create function public.santa_org_remove_exclusion(p_otoken text, p_a uuid, p_b uuid) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform santa.org(p_otoken);
  if santa.is_locked() then perform santa.fail('locked'); end if;
  delete from santa.exclusion where a = least(p_a, p_b) and b = greatest(p_a, p_b);
  return santa.org_state();
end $$;

create function public.santa_org_set_details(p_otoken text, p_budget int, p_date date) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform santa.org(p_otoken);
  if p_budget is not null and (p_budget < 0 or p_budget > 100000) then perform santa.fail('bad_price'); end if;
  update santa.exchange set budget = p_budget, exchange_date = p_date where true;
  return santa.org_state();
end $$;

create function public.santa_org_draw(p_otoken text) returns json
language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; perm uuid[]; ex text[]; n int; ok boolean;
begin
  perform santa.org(p_otoken);
  if santa.is_locked() then perform santa.fail('locked'); end if;
  ids := array(select id from santa.person order by id);
  n := coalesce(array_length(ids, 1), 0);
  if n < 3 then perform santa.fail('too_few'); end if;
  ex := array(select a::text || b::text from santa.exclusion);
  for attempt in 1..5000 loop
    perm := array(select x from unnest(ids) x order by random());
    ok := true;
    for i in 1..n loop
      if perm[i] = ids[i] or (least(ids[i], perm[i])::text || greatest(ids[i], perm[i])::text) = any(ex) then
        ok := false; exit;
      end if;
    end loop;
    if ok then
      perform santa.clear_draw();
      insert into santa.assignment (giver, receiver) select ids[k], perm[k] from generate_series(1, n) as k;
      update santa.exchange set drawn_at = now() where true;
      return santa.org_state();
    end if;
  end loop;
  perform santa.fail('impossible');
  return null;
end $$;

-- ---------- permissions ----------
revoke all on all tables in schema santa from public;
revoke execute on all functions in schema santa from public;
do $$ declare f text; r text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'santa\_%' loop
    execute format('revoke execute on function %s from public', f);
  end loop;
  for r in select rolname from pg_roles where rolname in ('anon', 'authenticated') loop
    execute format('revoke all on all tables in schema santa from %I', r);
    execute format('revoke execute on all functions in schema santa from %I', r);
    for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like 'santa\_%' loop
      execute format('grant execute on function %s to %I', f, r);
    end loop;
  end loop;
end $$;

-- ---------- create the exchange and show the organizer link (once) ----------
with t as (select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') as tok),
ins as (insert into santa.exchange (admin_hash) select encode(sha256(convert_to(tok, 'UTF8')), 'hex') from t
        on conflict (id) do nothing returning 1)
select case when exists (select 1 from ins)
            then 'https://ome-yei.github.io/secret-santa/#o/' || tok
            else 'Already set up. Your organizer link was shown the first time.' end as organizer_link
from t;
