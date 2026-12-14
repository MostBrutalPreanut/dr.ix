-- =====================================================================================
-- Drix OS: secure gateway.  Run once in Supabase -> SQL Editor -> New query -> Run.
-- Safe to run again (it only re-creates functions and never deletes your content).
--
-- What it does
--   * Closes the open door of the first version: nobody can read or write the tables
--     directly any more.
--   * All access goes through the functions below, which check, on the server:
--       - who you are (name + PIN, bcrypt-hashed; 3 wrong tries lock the account for 5 min,
--         3 more after that lock it for an hour)
--       - finance (the "כספים" screens) needs a second, 6-digit finance code and a short
--         finance session, and only people given finance access (view / edit) can use it
--       - what you may do (staff vs manager, per collection - see the `acl` table)
--   * Creates the employees table with the starting team (everyone's PIN is 0000
--     and must be changed on first login).
-- =====================================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ---------------------------------------------------------------

create table if not exists public.docs (
  collection text        not null,
  id         text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create table if not exists public.employees (
  id               text primary key,
  name             text not null unique,
  role             text not null check (role in ('manager', 'staff')),
  pin_hash         text not null,
  must_change_pin  boolean not null default true,
  failed_attempts  int not null default 0,
  locked_until     timestamptz,
  created_at       timestamptz not null default now()
);

-- Upgrade for existing installs: a person who may edit the inventory list (besides managers).
alter table public.employees add column if not exists inventory_editor boolean not null default false;
-- Lockout steps: how many locks in a row (the second and later locks last an hour).
alter table public.employees add column if not exists lock_strikes int not null default 0;
-- Finance: who may see ('view') or also change ('edit') the finance screens, and their own 6-digit finance code.
alter table public.employees add column if not exists finance_access text not null default 'none';
alter table public.employees drop constraint if exists employees_finance_access_check;
alter table public.employees add constraint employees_finance_access_check
  check (finance_access in ('none', 'view', 'products', 'edit'));
alter table public.employees add column if not exists finance_pin_hash text;
alter table public.employees add column if not exists fin_failed_attempts int not null default 0;
alter table public.employees add column if not exists fin_lock_strikes int not null default 0;
alter table public.employees add column if not exists fin_locked_until timestamptz;

create table if not exists public.sessions (
  token_hash   text primary key,
  employee_id  text not null references public.employees (id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
);

-- Opened with the 6-digit finance code; short-lived (the app also forgets it when it is closed).
create table if not exists public.finance_sessions (
  token_hash   text primary key,
  employee_id  text not null references public.employees (id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
);

-- Which role may read / write each collection.
--   read_role : 'any' (every signed-in employee) | 'manager' | 'self' (employees get only their own documents)
--   write_role: 'any' | 'manager' | 'inventory' (manager or inventory editor) | 'self' (only your own documents)
create table if not exists public.acl (
  collection text primary key,
  read_role  text not null check (read_role in ('any', 'manager', 'self')),
  write_role text not null check (write_role in ('any', 'manager', 'self'))
);
-- (re-created below so that an existing table accepts the new 'inventory' role)
alter table public.acl drop constraint if exists acl_read_role_check;
alter table public.acl add constraint acl_read_role_check
  check (read_role in ('any', 'manager', 'self'));
alter table public.acl drop constraint if exists acl_write_role_check;
alter table public.acl add constraint acl_write_role_check
  check (write_role in ('any', 'manager', 'self', 'inventory'));

insert into public.acl (collection, read_role, write_role) values
  ('notes',           'any',     'manager'),
  ('noteAcks',        'any',     'self'),
  ('checklists',      'any',     'manager'),
  ('checks',          'any',     'any'),
  ('closures',        'any',     'any'),
  ('tasks',           'any',     'manager'),
  ('taskCompletions', 'any',     'any'),
  ('handbook',        'any',     'manager'),
  ('games',           'any',     'manager'),
  ('settings',        'any',     'manager'),
  ('meta',            'manager', 'manager'),
  ('inventoryItems',   'any',    'inventory'),
  ('inventoryReports', 'any',    'any'),
  ('inventoryPhotos',  'any',    'any'),
  ('tipEntries',       'manager', 'any'),
  ('tipWorkers',       'any',    'any'),
  ('shiftDays',        'any',    'manager'),
  ('shiftAssign',      'manager', 'manager'),
  ('schedulePublished','any',    'manager'),
  ('shiftRequests',    'self',   'self'),
  ('events',           'any',    'manager')
on conflict (collection) do nothing;
-- tip amounts are for managers only (employees may add, never read) - also fixes an earlier install
update public.acl set read_role = 'manager' where collection = 'tipEntries';

-- ---------- lock the tables: only the functions below can touch them ---------------

alter table public.docs      enable row level security;
alter table public.employees enable row level security;
alter table public.sessions  enable row level security;
alter table public.acl       enable row level security;
alter table public.finance_sessions enable row level security;

drop policy if exists "phase1 open access" on public.docs;   -- the open door of version 1

revoke all on public.docs, public.employees, public.sessions, public.acl, public.finance_sessions from anon, authenticated;

-- Old employee documents (with PIN hashes) from the first version are not used any more.
delete from public.docs where collection = 'employees';
delete from public.docs where collection = 'meta' and id = 'seeded_employees';

-- ---------- the starting team (PIN 0000, must be changed on first login) -------------

insert into public.employees (id, name, role, pin_hash) values
  ('elad',   'אלעד',   'manager', extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('midori', 'מידורי', 'manager', extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('ari',    'ארי',    'manager', extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('gaia',   'גאיה',   'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('bar',    'בר',     'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('anker',  'אנקר',   'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('nadin',  'נדין',   'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('nicole', 'ניקול',  'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('ayala',  'איילה',  'staff',   extensions.crypt('0000', extensions.gen_salt('bf'))),
  ('tomer',  'תומר',   'staff',   extensions.crypt('0000', extensions.gen_salt('bf')))
on conflict (id) do nothing;

-- One-time migrations (each runs once, so a manager's later changes are never overwritten).
create table if not exists public.migrations (name text primary key, ran_at timestamptz not null default now());
alter table public.migrations enable row level security;
revoke all on public.migrations from anon, authenticated;

do $fn$
begin
  if not exists (select 1 from public.migrations where name = 'gaia-inventory-editor') then
    update public.employees set inventory_editor = true where id = 'gaia';
    insert into public.migrations (name) values ('gaia-inventory-editor');
  end if;
  -- Finance: Elad edits; Midori, Ari and Gaia see. Changed later in the app (finance -> permissions).
  if not exists (select 1 from public.migrations where name = 'finance-access-v1') then
    update public.employees set finance_access = 'edit' where id = 'elad';
    update public.employees set finance_access = 'view' where id in ('midori', 'ari', 'gaia');
    insert into public.migrations (name) values ('finance-access-v1');
  end if;
end;
$fn$;

-- ---------- internal helper: who is calling? ---------------------------------------

create or replace function public._auth(p_token text)
returns public.employees
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees;
begin
  select em.* into e
  from public.sessions s
  join public.employees em on em.id = s.employee_id
  where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and s.expires_at > now();
  if not found then
    raise exception 'unauthorized';
  end if;
  return e;
end;
$fn$;

create or replace function public._employee_json(e public.employees)
returns jsonb
language sql
immutable
as $fn$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'role', e.role,
    'mustChangePin', e.must_change_pin, 'inventoryEditor', e.inventory_editor,
    'financeAccess', e.finance_access, 'hasFinancePin', e.finance_pin_hash is not null,
    'createdAt', e.created_at);
$fn$;

-- ---------- wrong codes ---------------------------------------------------------------
-- 3 wrong codes in a row lock for 5 minutes; 3 more after that lock for an hour (and so on).
-- A day without a lock forgets the earlier ones. Returns the seconds to wait, or null (not locked yet).
create or replace function public._lock_step(p_fails int, p_strikes int, p_locked_until timestamptz,
                                             out fails int, out strikes int, out locked_until timestamptz, out wait int)
language plpgsql
as $fn$
begin
  strikes := case when p_locked_until is not null and p_locked_until < now() - interval '1 day' then 0
                  else coalesce(p_strikes, 0) end;
  fails := coalesce(p_fails, 0) + 1;
  locked_until := p_locked_until;
  wait := null;
  if fails >= 3 then
    strikes := strikes + 1;
    wait := case when strikes >= 2 then 3600 else 300 end;
    locked_until := now() + make_interval(secs => wait);
    fails := 0;
  end if;
end;
$fn$;

-- ---------- sign in / out ----------------------------------------------------------

-- Names for the "who are you?" screen (no PINs, no hashes).
create or replace function public.public_employees()
returns jsonb
language sql
security definer
set search_path = public
as $fn$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role) order by name),
    '[]'::jsonb)
  from public.employees;
$fn$;

create or replace function public.api_login(p_id text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees;
  v_token text;
  st record;
begin
  select * into e from public.employees where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'bad_pin');
  end if;

  if e.locked_until is not null and e.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked',
      'retryAfterSeconds', ceil(extract(epoch from (e.locked_until - now())))::int);
  end if;

  if e.pin_hash = crypt(coalesce(p_pin, ''), e.pin_hash) then
    update public.employees set failed_attempts = 0, lock_strikes = 0, locked_until = null where id = e.id;
    delete from public.sessions where expires_at < now();
    v_token := encode(gen_random_bytes(32), 'hex');
    insert into public.sessions (token_hash, employee_id, expires_at)
    values (encode(digest(v_token, 'sha256'), 'hex'), e.id, now() + interval '30 days');
    return jsonb_build_object('ok', true, 'token', v_token, 'employee', public._employee_json(e));
  end if;

  select * into st from public._lock_step(e.failed_attempts, e.lock_strikes, e.locked_until);
  update public.employees
     set failed_attempts = st.fails, lock_strikes = st.strikes, locked_until = st.locked_until
   where id = e.id;
  if st.wait is not null then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'retryAfterSeconds', st.wait);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'bad_pin');
end;
$fn$;

create or replace function public.api_logout(p_token text)
returns void
language sql
security definer
set search_path = public, extensions
as $fn$
  delete from public.sessions where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
$fn$;

create or replace function public.api_me(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  return public._employee_json(public._auth(p_token));
end;
$fn$;

-- ---------- employees --------------------------------------------------------------

create or replace function public.api_employees(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  perform public._auth(p_token);
  return coalesce(
    (select jsonb_agg(public._employee_json(e) order by e.name) from public.employees e),
    '[]'::jsonb);
end;
$fn$;

create or replace function public.api_set_pin(p_token text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if length(coalesce(p_pin, '')) <> 4 or p_pin ~ '[^0-9]' or p_pin = '0000' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_pin');
  end if;
  update public.employees
     set pin_hash = crypt(p_pin, gen_salt('bf')), must_change_pin = false
   where id = e.id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_skip_pin_change(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  update public.employees set must_change_pin = false where id = e.id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_add_employee(p_token text, p_name text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  v_name text := btrim(coalesce(p_name, ''));
begin
  if e.role <> 'manager' then raise exception 'forbidden'; end if;
  if v_name = '' or p_role not in ('manager', 'staff') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if exists (select 1 from public.employees where name = v_name) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate_name');
  end if;
  insert into public.employees (id, name, role, pin_hash)
  values (gen_random_uuid()::text, v_name, p_role, crypt('0000', gen_salt('bf')));
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_set_role(p_token text, p_id text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if e.role <> 'manager' then raise exception 'forbidden'; end if;
  if p_role not in ('manager', 'staff') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if p_role = 'staff'
     and (select role from public.employees where id = p_id) = 'manager'
     and (select count(*) from public.employees where role = 'manager') <= 1 then
    return jsonb_build_object('ok', false, 'reason', 'last_manager');
  end if;
  update public.employees set role = p_role where id = p_id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_set_inventory_editor(p_token text, p_id text, p_value boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if e.role <> 'manager' then raise exception 'forbidden'; end if;
  update public.employees set inventory_editor = coalesce(p_value, false) where id = p_id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_reset_pin(p_token text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if e.role <> 'manager' then raise exception 'forbidden'; end if;
  update public.employees
     set pin_hash = crypt('0000', gen_salt('bf')), must_change_pin = true,
         failed_attempts = 0, lock_strikes = 0, locked_until = null
   where id = p_id;
  delete from public.sessions where employee_id = p_id;
  delete from public.finance_sessions where employee_id = p_id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_remove_employee(p_token text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if e.role <> 'manager' then raise exception 'forbidden'; end if;
  if p_id = e.id then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if (select role from public.employees where id = p_id) = 'manager'
     and (select count(*) from public.employees where role = 'manager') <= 1 then
    return jsonb_build_object('ok', false, 'reason', 'last_manager');
  end if;
  delete from public.employees where id = p_id;
  return jsonb_build_object('ok', true);
end;
$fn$;

-- ---------- generic documents (notes, checklists, games ...) ------------------------

create or replace function public.api_list(
  p_token text, p_collection text, p_from text default null, p_to text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  a public.acl;
begin
  select * into a from public.acl where collection = p_collection;
  if not found or (a.read_role = 'manager' and e.role <> 'manager') then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(t.data order by t.id)
    from (
      select d.id, d.data from public.docs d
      where d.collection = p_collection
        and (p_from is null or d.id >= p_from)
        and (p_to   is null or d.id <= p_to)
        and (a.read_role <> 'self' or e.role = 'manager' or d.data ->> 'employeeId' = e.id)
      order by d.id
      limit 5000
    ) t), '[]'::jsonb);
end;
$fn$;

create or replace function public.api_upsert(p_token text, p_collection text, p_doc jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  a public.acl;
begin
  select * into a from public.acl where collection = p_collection;
  if not found then raise exception 'forbidden'; end if;
  if a.write_role = 'manager' and e.role <> 'manager' then raise exception 'forbidden'; end if;
  if a.write_role = 'inventory' and e.role <> 'manager' and not e.inventory_editor then raise exception 'forbidden'; end if;
  if a.write_role = 'self' and coalesce(p_doc ->> 'employeeId', '') <> e.id then
    raise exception 'forbidden';
  end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' or coalesce(p_doc ->> 'id', '') = '' then
    raise exception 'invalid document';
  end if;
  if octet_length(p_doc::text) > 200000 then raise exception 'document too large'; end if;

  insert into public.docs (collection, id, data, updated_at)
  values (p_collection, p_doc ->> 'id', p_doc, now())
  on conflict (collection, id) do update set data = excluded.data, updated_at = now();
end;
$fn$;

create or replace function public.api_remove(p_token text, p_collection text, p_id text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  a public.acl;
  owner text;
begin
  select * into a from public.acl where collection = p_collection;
  if not found then raise exception 'forbidden'; end if;
  if a.write_role = 'manager' and e.role <> 'manager' then raise exception 'forbidden'; end if;
  if a.write_role = 'inventory' and e.role <> 'manager' and not e.inventory_editor then raise exception 'forbidden'; end if;
  if a.write_role = 'self' and e.role <> 'manager' then
    select data ->> 'employeeId' into owner from public.docs where collection = p_collection and id = p_id;
    if owner is distinct from e.id then raise exception 'forbidden'; end if;
  end if;
  delete from public.docs where collection = p_collection and id = p_id;
end;
$fn$;

-- ---------- tips: an employee's own share ------------------------------------------
-- The amounts (tipEntries) stay manager-only. This returns only the caller's own share, per tips shift,
-- split exactly like src/lib/tips.ts: per tips shift (key '' = the day's main shift), regular workers an equal
-- share, a reinforcement worker hours / full shift (8, Saturday 14), agorot-exact with the largest remainder.

create or replace function public.api_my_tips(p_token text, p_from text, p_to text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  if p_from is null or p_to is null or p_from !~ '^\d{4}-\d{2}-\d{2}$' or p_to !~ '^\d{4}-\d{2}-\d{2}$'
     or p_to::date - p_from::date not between 0 and 62 then
    raise exception 'invalid range';
  end if;
  return coalesce((
    with w as (
      select d.id,
             d.data ->> 'date' as day,
             coalesce(d.data ->> 'shift', '') as shift,
             d.data ->> 'employeeId' as emp,
             coalesce((d.data ->> 'reinforcement')::boolean, false) as reinf,
             (d.data ->> 'hours')::numeric as hours
      from public.docs d
      where d.collection = 'tipWorkers' and d.id >= p_from and d.id <= p_to || '~'
    ),
    mine as (select distinct day, shift from w where emp = e.id),
    tot as (
      select d.data ->> 'date' as day, coalesce(d.data ->> 'shift', '') as shift,
             round(sum((d.data ->> 'amount')::numeric * 100)) as agorot
      from public.docs d
      where d.collection = 'tipEntries' and d.id >= p_from and d.id <= p_to || '~'
      group by 1, 2
      having round(sum((d.data ->> 'amount')::numeric * 100)) > 0
    ),
    ww as (
      select w.*, t.agorot,
             case when w.reinf
               then greatest(0, coalesce(w.hours, f.full_hours)) / f.full_hours
               else 1 end as weight
      from w
      join mine using (day, shift)
      join tot t using (day, shift)
      cross join lateral (select case when extract(dow from w.day::date) = 6 then 14.0 else 8.0 end as full_hours) f
    ),
    ex as (
      select ww.*,
             case when sum(weight) over g > 0 then agorot * weight / sum(weight) over g else 0 end as exact
      from ww
      window g as (partition by day, shift)
    ),
    fl as (select ex.*, floor(exact) as base, exact - floor(exact) as frac from ex),
    rk as (
      select fl.*,
             agorot - sum(base) over g as remainder,
             row_number() over (partition by day, shift order by frac desc, id collate "C") as rn
      from fl
      window g as (partition by day, shift)
    )
    select jsonb_agg(jsonb_build_object('date', day, 'shift', shift,
                                        'amount', (base + case when rn <= remainder then 1 else 0 end) / 100.0)
                     order by day, shift)
    from rk
    where emp = e.id
  ), '[]'::jsonb);
end;
$fn$;

-- ---------- finance ("כספים") -------------------------------------------------------
-- Separate from the generic documents: the finance collections are NOT in `acl`, so api_list / api_upsert
-- refuse them. They are reachable only through the functions below, which need BOTH the sign-in token
-- and a finance session (opened with the person's 6-digit finance code, valid 3 hours), and check the
-- person's finance access on every call ('view' reads, 'edit' also writes).

create or replace function public._fin_collection(p_collection text)
returns void
language plpgsql
immutable
as $fn$
begin
  if p_collection is null or p_collection not in
     ('fin_tx', 'fin_sales', 'fin_goals', 'fin_products', 'fin_recipes', 'fin_settings', 'fin_items') then
    raise exception 'forbidden';
  end if;
end;
$fn$;

create or replace function public._fin_auth(p_token text, p_fin_token text, p_need text)
returns public.employees
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
begin
  -- 'products' = view, and also add / change products and their prices (nothing else)
  if e.finance_access = 'none'
     or (p_need = 'edit' and e.finance_access <> 'edit')
     or (p_need = 'products' and e.finance_access not in ('products', 'edit')) then
    raise exception 'forbidden';
  end if;
  if not exists (
    select 1 from public.finance_sessions f
    where f.token_hash = encode(digest(coalesce(p_fin_token, ''), 'sha256'), 'hex')
      and f.employee_id = e.id and f.expires_at > now()) then
    raise exception 'finance_locked';
  end if;
  return e;
end;
$fn$;

-- First time (or after an editor reset it): choose the 6-digit finance code, proven with the sign-in PIN.
-- Changing an existing finance code needs the old finance code.
create or replace function public.api_fin_set_pin(p_token text, p_proof text, p_new text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  st record;
  v_ok boolean;
begin
  if e.finance_access = 'none' then raise exception 'forbidden'; end if;
  if length(coalesce(p_new, '')) <> 6 or p_new ~ '[^0-9]' or p_new ~ '^(\d)\1{5}$' or p_new in ('123456', '654321') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_pin');
  end if;
  if e.finance_pin_hash is null then
    if e.locked_until is not null and e.locked_until > now() then
      return jsonb_build_object('ok', false, 'reason', 'locked',
        'retryAfterSeconds', ceil(extract(epoch from (e.locked_until - now())))::int);
    end if;
    v_ok := e.pin_hash = crypt(coalesce(p_proof, ''), e.pin_hash);
    if not v_ok then
      select * into st from public._lock_step(e.failed_attempts, e.lock_strikes, e.locked_until);
      update public.employees set failed_attempts = st.fails, lock_strikes = st.strikes, locked_until = st.locked_until
       where id = e.id;
      if st.wait is not null then
        return jsonb_build_object('ok', false, 'reason', 'locked', 'retryAfterSeconds', st.wait);
      end if;
      return jsonb_build_object('ok', false, 'reason', 'bad_pin');
    end if;
  else
    if e.fin_locked_until is not null and e.fin_locked_until > now() then
      return jsonb_build_object('ok', false, 'reason', 'locked',
        'retryAfterSeconds', ceil(extract(epoch from (e.fin_locked_until - now())))::int);
    end if;
    v_ok := e.finance_pin_hash = crypt(coalesce(p_proof, ''), e.finance_pin_hash);
    if not v_ok then
      select * into st from public._lock_step(e.fin_failed_attempts, e.fin_lock_strikes, e.fin_locked_until);
      update public.employees set fin_failed_attempts = st.fails, fin_lock_strikes = st.strikes, fin_locked_until = st.locked_until
       where id = e.id;
      if st.wait is not null then
        return jsonb_build_object('ok', false, 'reason', 'locked', 'retryAfterSeconds', st.wait);
      end if;
      return jsonb_build_object('ok', false, 'reason', 'bad_pin');
    end if;
  end if;
  update public.employees
     set finance_pin_hash = crypt(p_new, gen_salt('bf')),
         fin_failed_attempts = 0, fin_lock_strikes = 0, fin_locked_until = null
   where id = e.id;
  delete from public.finance_sessions where employee_id = e.id;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.api_fin_unlock(p_token text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._auth(p_token);
  st record;
  v_token text;
begin
  if e.finance_access = 'none' then raise exception 'forbidden'; end if;
  if e.finance_pin_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'no_pin');
  end if;
  if e.fin_locked_until is not null and e.fin_locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked',
      'retryAfterSeconds', ceil(extract(epoch from (e.fin_locked_until - now())))::int);
  end if;
  if e.finance_pin_hash = crypt(coalesce(p_pin, ''), e.finance_pin_hash) then
    update public.employees set fin_failed_attempts = 0, fin_lock_strikes = 0, fin_locked_until = null where id = e.id;
    delete from public.finance_sessions where expires_at < now();
    v_token := encode(gen_random_bytes(32), 'hex');
    insert into public.finance_sessions (token_hash, employee_id, expires_at)
    values (encode(digest(v_token, 'sha256'), 'hex'), e.id, now() + interval '3 hours');
    return jsonb_build_object('ok', true, 'finToken', v_token, 'expiresInSeconds', 3 * 3600);
  end if;
  select * into st from public._lock_step(e.fin_failed_attempts, e.fin_lock_strikes, e.fin_locked_until);
  update public.employees set fin_failed_attempts = st.fails, fin_lock_strikes = st.strikes, fin_locked_until = st.locked_until
   where id = e.id;
  if st.wait is not null then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'retryAfterSeconds', st.wait);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'bad_pin');
end;
$fn$;

create or replace function public.api_fin_lock(p_token text, p_fin_token text)
returns void
language sql
security definer
set search_path = public, extensions
as $fn$
  delete from public.finance_sessions where token_hash = encode(digest(coalesce(p_fin_token, ''), 'sha256'), 'hex');
$fn$;

create or replace function public.api_fin_list(
  p_token text, p_fin_token text, p_collection text, p_from text default null, p_to text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  perform public._fin_collection(p_collection);
  perform public._fin_auth(p_token, p_fin_token, 'view');
  return coalesce((
    select jsonb_agg(t.data order by t.id)
    from (
      select d.id, d.data from public.docs d
      where d.collection = p_collection
        and (p_from is null or d.id collate "C" >= p_from)
        and (p_to   is null or d.id collate "C" <= p_to)
      order by d.id collate "C"
      limit 20000
    ) t), '[]'::jsonb);
end;
$fn$;

create or replace function public.api_fin_upsert(p_token text, p_fin_token text, p_collection text, p_doc jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  perform public._fin_collection(p_collection);
  perform public._fin_auth(p_token, p_fin_token, case when p_collection = 'fin_products' then 'products' else 'edit' end);
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' or coalesce(p_doc ->> 'id', '') = '' then
    raise exception 'invalid document';
  end if;
  if octet_length(p_doc::text) > 200000 then raise exception 'document too large'; end if;
  insert into public.docs (collection, id, data, updated_at)
  values (p_collection, p_doc ->> 'id', p_doc, now())
  on conflict (collection, id) do update set data = excluded.data, updated_at = now();
end;
$fn$;

create or replace function public.api_fin_remove(p_token text, p_fin_token text, p_collection text, p_id text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees;
begin
  perform public._fin_collection(p_collection);
  if p_collection = 'fin_products' then
    -- someone with 'products' may delete only a product that was added in the app, not one from the invoices
    e := public._fin_auth(p_token, p_fin_token, 'products');
    if e.finance_access <> 'edit' and coalesce(p_id, '') not like 'manual|%' then
      raise exception 'forbidden';
    end if;
  else
    perform public._fin_auth(p_token, p_fin_token, 'edit');
  end if;
  delete from public.docs where collection = p_collection and id = p_id;
end;
$fn$;

-- Imports: in one step, removes the documents of one source in an id range (e.g. a whole year of the
-- accountant's ledger) and writes the new ones. Running the same import twice gives the same result.
create or replace function public.api_fin_replace(
  p_token text, p_fin_token text, p_collection text, p_from text, p_to text, p_source text, p_docs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_removed int;
begin
  perform public._fin_collection(p_collection);
  perform public._fin_auth(p_token, p_fin_token, 'edit');
  -- no range (null) = the whole collection
  if (p_from is not null and p_to is not null and p_from collate "C" > p_to) or coalesce(p_source, '') = '' then
    raise exception 'invalid range';
  end if;
  if p_docs is null or jsonb_typeof(p_docs) <> 'array' or jsonb_array_length(p_docs) > 10000 then
    raise exception 'invalid documents';
  end if;
  if octet_length(p_docs::text) > 8000000 then raise exception 'documents too large'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_docs) x
    where jsonb_typeof(x) <> 'object' or coalesce(x ->> 'id', '') = ''
       or (x ->> 'id') collate "C" < p_from or (x ->> 'id') collate "C" > p_to
       or x ->> 'source' is distinct from p_source) then
    raise exception 'invalid document';
  end if;
  delete from public.docs d
   where d.collection = p_collection and d.data ->> 'source' = p_source
     and (p_from is null or d.id collate "C" >= p_from) and (p_to is null or d.id collate "C" <= p_to);
  get diagnostics v_removed = row_count;
  insert into public.docs (collection, id, data, updated_at)
  select p_collection, x ->> 'id', x, now() from jsonb_array_elements(p_docs) x
  on conflict (collection, id) do update set data = excluded.data, updated_at = now();
  return jsonb_build_object('ok', true, 'removed', v_removed, 'written', jsonb_array_length(p_docs));
end;
$fn$;

-- Who sees the finance screens. Only someone with 'edit' (and an open finance session) can change it.
create or replace function public.api_fin_set_access(p_token text, p_fin_token text, p_id text, p_access text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._fin_auth(p_token, p_fin_token, 'edit');
begin
  if p_access not in ('none', 'view', 'products', 'edit') then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if p_access <> 'edit'
     and (select finance_access from public.employees where id = p_id) = 'edit'
     and (select count(*) from public.employees where finance_access = 'edit') <= 1 then
    return jsonb_build_object('ok', false, 'reason', 'last_editor');
  end if;
  update public.employees set finance_access = p_access where id = p_id;
  if p_access = 'none' then
    delete from public.finance_sessions where employee_id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end;
$fn$;

-- Forgotten finance code: an editor clears it; the person chooses a new one (proven with their sign-in PIN).
create or replace function public.api_fin_reset_pin(p_token text, p_fin_token text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  e public.employees := public._fin_auth(p_token, p_fin_token, 'edit');
begin
  update public.employees
     set finance_pin_hash = null, fin_failed_attempts = 0, fin_lock_strikes = 0, fin_locked_until = null
   where id = p_id;
  delete from public.finance_sessions where employee_id = p_id;
  return jsonb_build_object('ok', true);
end;
$fn$;

-- ---------- who may call what -------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.public_employees(),
  public.api_login(text, text),
  public.api_logout(text),
  public.api_me(text),
  public.api_employees(text),
  public.api_set_pin(text, text),
  public.api_skip_pin_change(text),
  public.api_add_employee(text, text, text),
  public.api_set_role(text, text, text),
  public.api_reset_pin(text, text),
  public.api_set_inventory_editor(text, text, boolean),
  public.api_remove_employee(text, text),
  public.api_list(text, text, text, text),
  public.api_upsert(text, text, jsonb),
  public.api_remove(text, text, text),
  public.api_my_tips(text, text, text),
  public.api_fin_set_pin(text, text, text),
  public.api_fin_unlock(text, text),
  public.api_fin_lock(text, text),
  public.api_fin_list(text, text, text, text, text),
  public.api_fin_upsert(text, text, text, jsonb),
  public.api_fin_remove(text, text, text, text),
  public.api_fin_replace(text, text, text, text, text, text, jsonb),
  public.api_fin_set_access(text, text, text, text),
  public.api_fin_reset_pin(text, text, text)
to anon, authenticated;
