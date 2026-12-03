-- Build 04 (revision 2): roles and coach registry.
--
-- 1. profiles.role ('admin' | 'member') and is_admin() for policies.
-- 2. Extra public coach fields: display name, job title, joining and
--    deactivation dates.
-- 3. Admin-only sensitive data, in separate tables so RLS can hide whole
--    rows from members (column privileges cannot tell admins and members
--    apart, because both are the `authenticated` role):
--      coach_internal_notes         staff notes, admin read/write
--      coach_status_change_reasons  why a status changed, admin read only,
--                                   written by the status-history trigger
-- 4. set_coach_status(): change a coach's status with an optional reason.
-- 5. Admin-only writes to locations, coaches and coach_locations, enforced
--    by column-level grants plus RLS. Members stay read-only. Nobody can
--    delete coaches or locations.
-- 6. coach_creative_profiles: the AI-safe view of the registry.
-- 7. Privileges on every registry object are reset from scratch, granted
--    as intended, then verified: effective privileges (including PUBLIC and
--    inherited role memberships), the exact RLS policy set, and SECURITY
--    DEFINER ownership. Any difference aborts the whole migration.
-- 8. Internal-note changes are audited without recording note contents.
--
-- Unchanged: profiles' own-row read policy, coach_status_history columns
-- and contents (no reason column is added), activity_log, assets, and
-- log_activity().

------------------------------------------------------------------------------
-- Roles
------------------------------------------------------------------------------

alter table public.profiles
  add column role text not null default 'member'
  check (role in ('admin', 'member'));

comment on column public.profiles.role is
  'admin: can manage the coach registry and read staff-only data. member: read-only, no staff-only data. Changed only via SQL by an administrator.';

-- True when the signed-in user is an admin. security definer so policies on
-- other tables can read the caller's role; it only ever looks at the
-- caller's own row. Returns false when there is no signed-in user.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

-- Audit role changes (who became admin, when). Reuses the Build 03
-- log_activity(), which records only the changed column (role) and a null
-- actor when the change is made in the SQL Editor.
create trigger profiles_log_role_change
  after update of role on public.profiles
  for each row
  when (old.role is distinct from new.role)
  execute function public.log_activity();

------------------------------------------------------------------------------
-- Public coach fields (readable by all signed-in staff)
------------------------------------------------------------------------------

alter table public.coaches
  add column display_name text check (display_name is null or length(btrim(display_name)) between 1 and 100),
  add column job_title text check (job_title is null or length(btrim(job_title)) between 1 and 150),
  add column joined_on date,
  add column deactivated_on date,
  add constraint coaches_deactivated_on_only_when_inactive
    check (status = 'inactive' or deactivated_on is null),
  add constraint coaches_deactivated_after_joined
    check (deactivated_on is null or joined_on is null or deactivated_on >= joined_on);

-- Keep deactivated_on consistent with status: filled with today when a coach
-- becomes inactive without a date, cleared when reactivated.
create or replace function public.sync_coach_deactivated_on()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'active' then
    new.deactivated_on := null;
  elsif new.deactivated_on is null then
    new.deactivated_on := current_date;
  end if;
  return new;
end;
$$;

create trigger coaches_sync_deactivated_on
  before insert or update of status, deactivated_on on public.coaches
  for each row execute function public.sync_coach_deactivated_on();

------------------------------------------------------------------------------
-- Admin-only: internal notes
------------------------------------------------------------------------------

create table public.coach_internal_notes (
  coach_id uuid primary key references public.coaches (id) on delete restrict,
  notes text not null check (length(btrim(notes)) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.coach_internal_notes is
  'Staff-only notes, admins only. Never sent to AI creative generation. Audited in activity_log.';

alter table public.coach_internal_notes enable row level security;

create trigger coach_internal_notes_set_updated_at
  before update on public.coach_internal_notes
  for each row execute function public.set_updated_at();

-- Audit who added, edited or removed a coach's notes, and when, WITHOUT
-- the note text. The Build 03 log_activity() copies whole rows (insert,
-- delete) and old/new values (update) into activity_log, so it must never
-- be attached to this table.
create or replace function public.log_coach_internal_notes_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_coach uuid;
  what text;
begin
  if tg_op = 'INSERT' then
    target_coach := new.coach_id;
    what := 'added';
  elsif tg_op = 'UPDATE' then
    if new.notes is not distinct from old.notes then
      return new;
    end if;
    target_coach := new.coach_id;
    what := 'edited';
  else
    target_coach := old.coach_id;
    what := 'removed';
  end if;

  insert into public.activity_log (actor_id, action, entity_type, entity_id, changes)
  values (auth.uid(), lower(tg_op), 'coach_internal_notes', target_coach,
          jsonb_build_object('notes', what));

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger coach_internal_notes_log_activity
  after insert or update or delete on public.coach_internal_notes
  for each row execute function public.log_coach_internal_notes_activity();

------------------------------------------------------------------------------
-- Admin-only: status change reasons
------------------------------------------------------------------------------

-- One optional reason per coach_status_history row. Written only by the
-- status-history trigger; never updated or deleted through the API, so the
-- recorded reason for a past change cannot be rewritten.
create table public.coach_status_change_reasons (
  status_history_id uuid primary key references public.coach_status_history (id) on delete restrict,
  coach_id uuid not null references public.coaches (id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default now()
);

comment on table public.coach_status_change_reasons is
  'Why a coach status changed. Admins only. Append-only, written by record_coach_status_change().';

create index coach_status_change_reasons_coach_id_idx on public.coach_status_change_reasons (coach_id);

alter table public.coach_status_change_reasons enable row level security;

-- Same as Build 03, plus: if set_coach_status() supplied a reason for this
-- change, store it against the new history row and consume it, so it can
-- never be reused by a later change in the same transaction.
create or replace function public.record_coach_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  history_id uuid;
  pending_reason text := nullif(btrim(current_setting('app.coach_status_reason', true)), '');
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    -- clock_timestamp(), not now(): several changes in one transaction must
    -- still get distinct, ordered times.
    insert into public.coach_status_history (coach_id, status, effective_from, changed_by)
    values (new.id, new.status, clock_timestamp(), auth.uid())
    returning id into history_id;

    if pending_reason is not null then
      insert into public.coach_status_change_reasons (status_history_id, coach_id, reason)
      values (history_id, new.id, pending_reason);
      perform set_config('app.coach_status_reason', '', true);
    end if;
  end if;
  return new;
end;
$$;

-- Change a coach's status, optionally with a reason and deactivation date.
-- security invoker: the caller's own privileges and RLS apply, so only an
-- admin can change anything. The reason is passed to the trigger through a
-- transaction-local setting that the trigger consumes.
create or replace function public.set_coach_status(
  target_coach_id uuid,
  new_status text,
  reason text default null,
  deactivation_date date default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed integer;
begin
  if new_status not in ('active', 'inactive') then
    raise exception 'Status must be active or inactive';
  end if;
  if reason is not null and length(btrim(reason)) > 500 then
    raise exception 'Reason must be 500 characters or fewer';
  end if;

  perform set_config('app.coach_status_reason', coalesce(btrim(reason), ''), true);

  update public.coaches
  set status = new_status,
      deactivated_on = case when new_status = 'inactive' then deactivation_date end
  where id = target_coach_id and status is distinct from new_status;
  get diagnostics changed = row_count;

  perform set_config('app.coach_status_reason', '', true);

  if changed = 0 then
    raise exception 'Coach not found, already %, or you are not allowed to change it', new_status;
  end if;
end;
$$;

------------------------------------------------------------------------------
-- AI-safe registry view
------------------------------------------------------------------------------

-- The only source future AI creative generation may use for coaches:
-- active coaches, public-facing fields, active locations. Internal notes and
-- status reasons live in admin-only tables and are not joined here.
-- security_invoker: the caller's own privileges and RLS on coaches,
-- coach_locations and locations apply, exactly as if queried directly.
-- The aggregate makes it read-only (not an updatable view).
-- Photographs: when coach photos arrive, AI may use a coach's photo only if
-- its asset is approved for marketing use. That rule belongs here or in a
-- sibling view, never in prompts.
create view public.coach_creative_profiles
with (security_invoker = true)
as
select
  c.id,
  c.full_name,
  c.display_name,
  c.job_title,
  c.bio,
  coalesce(
    array_agg(l.name order by l.name) filter (where l.status = 'active'),
    '{}'
  ) as location_names
from public.coaches as c
left join public.coach_locations as cl on cl.coach_id = c.id
left join public.locations as l on l.id = cl.location_id
where c.status = 'active'
group by c.id;

comment on view public.coach_creative_profiles is
  'AI-safe coach data: active coaches only, public-facing fields only. Future AI context must read coaches from here, never from public.coaches or the admin-only tables. Coach photos may only be used when their asset is approved for marketing use.';

------------------------------------------------------------------------------
-- Privileges, step 1: reset everything (no reliance on earlier grants)
------------------------------------------------------------------------------

-- Every registry object, table-level and every column, for PUBLIC, anon and
-- authenticated. Column privileges are revoked one column at a time rather
-- than relying on table-level REVOKE to cascade.
do $$
declare
  obj text;
  col text;
begin
  foreach obj in array array[
    'profiles', 'locations', 'coaches', 'coach_locations', 'coach_status_history',
    'coach_internal_notes', 'coach_status_change_reasons',
    'assets', 'activity_log', 'coach_creative_profiles'
  ] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', obj);
    for col in
      select a.attname from pg_attribute as a
      where a.attrelid = format('public.%I', obj)::regclass
        and a.attnum > 0 and not a.attisdropped
    loop
      execute format('revoke all (%I) on table public.%I from public, anon, authenticated', col, obj);
    end loop;
  end loop;
end;
$$;

-- Every function in public, including Build 02/03 ones. Trigger functions
-- keep working without EXECUTE: PostgreSQL checks it only when a trigger is
-- created, never when it fires.
revoke all on function public.is_admin() from public, anon, authenticated;
revoke all on function public.coach_was_active(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.set_coach_status(uuid, text, text, date) from public, anon, authenticated;
revoke all on function public.sync_coach_deactivated_on() from public, anon, authenticated;
revoke all on function public.record_coach_status_change() from public, anon, authenticated;
revoke all on function public.log_activity() from public, anon, authenticated;
revoke all on function public.log_coach_internal_notes_activity() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;

------------------------------------------------------------------------------
-- Privileges, step 2: grant exactly the intended state
------------------------------------------------------------------------------

-- Reads. Which rows are visible is decided by RLS: the two admin-only tables
-- show rows to admins only.
grant select on table
  public.profiles, public.locations, public.coaches, public.coach_locations,
  public.coach_status_history, public.coach_internal_notes,
  public.coach_status_change_reasons, public.assets, public.coach_creative_profiles
to authenticated;
-- activity_log: no privileges at all; written only by triggers.

-- Writes: column-level only. id, created_at and updated_at stay under
-- database control. No DELETE on locations or coaches (deactivate instead).
grant insert (name, country_code, city, address, status),
      update (name, country_code, city, address, status)
  on table public.locations to authenticated;

grant insert (full_name, display_name, job_title, bio, status, joined_on, deactivated_on),
      update (full_name, display_name, job_title, bio, status, joined_on, deactivated_on)
  on table public.coaches to authenticated;

-- Assignments are added or removed, never edited.
grant insert (coach_id, location_id), delete
  on table public.coach_locations to authenticated;

-- Notes: add, edit the text, or remove.
grant insert (coach_id, notes), update (notes), delete
  on table public.coach_internal_notes to authenticated;

-- coach_status_change_reasons: SELECT only (above); written by the trigger.

grant execute on function public.is_admin() to authenticated;
grant execute on function public.coach_was_active(uuid, timestamptz) to authenticated;
grant execute on function public.set_coach_status(uuid, text, text, date) to authenticated;

------------------------------------------------------------------------------
-- RLS policies
------------------------------------------------------------------------------

-- Registry writes: admins only.
create policy "Admins can add locations"
  on public.locations for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins can edit locations"
  on public.locations for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "Admins can add coaches"
  on public.coaches for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins can edit coaches"
  on public.coaches for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "Admins can assign coaches to locations"
  on public.coach_locations for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins can unassign coaches from locations"
  on public.coach_locations for delete to authenticated
  using ((select public.is_admin()));

-- Staff-only data: admins only, for reads as well as writes.
create policy "Admins can read internal notes"
  on public.coach_internal_notes for select to authenticated
  using ((select public.is_admin()));
create policy "Admins can add internal notes"
  on public.coach_internal_notes for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins can edit internal notes"
  on public.coach_internal_notes for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins can remove internal notes"
  on public.coach_internal_notes for delete to authenticated
  using ((select public.is_admin()));

create policy "Admins can read status change reasons"
  on public.coach_status_change_reasons for select to authenticated
  using ((select public.is_admin()));

------------------------------------------------------------------------------
-- Privileges, step 3: self-check of EFFECTIVE privileges
------------------------------------------------------------------------------

-- has_table_privilege / has_column_privilege / has_function_privilege report
-- what a role can actually do: direct grants, grants to PUBLIC, and grants
-- inherited through role memberships. Every (role, object, privilege)
-- combination is compared with the intended state in both directions:
-- anything extra, or anything missing, aborts the migration.
do $$
declare
  problems text;
begin
  with
  roles(r) as (values ('anon'::name), ('authenticated'::name)),
  objects(obj) as (values
    ('profiles'), ('locations'), ('coaches'), ('coach_locations'), ('coach_status_history'),
    ('coach_internal_notes'), ('coach_status_change_reasons'),
    ('assets'), ('activity_log'), ('coach_creative_profiles')),
  table_privs(p) as (values
    ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')),
  expected_table(r, obj, p) as (values
    ('authenticated'::name, 'profiles', 'SELECT'),
    ('authenticated', 'locations', 'SELECT'),
    ('authenticated', 'coaches', 'SELECT'),
    ('authenticated', 'coach_locations', 'SELECT'),
    ('authenticated', 'coach_locations', 'DELETE'),
    ('authenticated', 'coach_status_history', 'SELECT'),
    ('authenticated', 'coach_internal_notes', 'SELECT'),
    ('authenticated', 'coach_internal_notes', 'DELETE'),
    ('authenticated', 'coach_status_change_reasons', 'SELECT'),
    ('authenticated', 'assets', 'SELECT'),
    ('authenticated', 'coach_creative_profiles', 'SELECT')),
  columns(obj, col) as (
    select o.obj, a.attname::text
    from objects as o
    join pg_attribute as a on a.attrelid = format('public.%I', o.obj)::regclass
    where a.attnum > 0 and not a.attisdropped),
  column_privs(p) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')),
  expected_column(r, obj, col, p) as (
    -- Column SELECT follows from table-level SELECT.
    select e.r, c.obj, c.col, 'SELECT'
    from expected_table as e join columns as c on c.obj = e.obj
    where e.p = 'SELECT'
    union all
    select 'authenticated', 'locations', col, p
    from unnest(array['name', 'country_code', 'city', 'address', 'status']) as col,
         unnest(array['INSERT', 'UPDATE']) as p
    union all
    select 'authenticated', 'coaches', col, p
    from unnest(array['full_name', 'display_name', 'job_title', 'bio', 'status',
                      'joined_on', 'deactivated_on']) as col,
         unnest(array['INSERT', 'UPDATE']) as p
    union all
    select 'authenticated', 'coach_locations', col, 'INSERT'
    from unnest(array['coach_id', 'location_id']) as col
    union all
    select 'authenticated', 'coach_internal_notes', col, 'INSERT'
    from unnest(array['coach_id', 'notes']) as col
    union all
    select 'authenticated', 'coach_internal_notes', 'notes', 'UPDATE'),
  table_mismatch as (
    select format('%s %s table-level %s on %s',
                  roles.r,
                  case when has_table_privilege(roles.r, format('public.%I', o.obj), tp.p)
                       then 'has unexpected' else 'is missing' end,
                  tp.p, o.obj) as problem
    from roles cross join objects as o cross join table_privs as tp
    where has_table_privilege(roles.r, format('public.%I', o.obj), tp.p)
          <> exists (select 1 from expected_table as e
                     where e.r = roles.r and e.obj = o.obj and e.p = tp.p)),
  column_mismatch as (
    select format('%s %s %s on %s.%s',
                  roles.r,
                  case when has_column_privilege(roles.r, format('public.%I', c.obj), c.col, cp.p)
                       then 'has unexpected' else 'is missing' end,
                  cp.p, c.obj, c.col) as problem
    from roles cross join columns as c cross join column_privs as cp
    where has_column_privilege(roles.r, format('public.%I', c.obj), c.col, cp.p)
          <> exists (select 1 from expected_column as e
                     where e.r = roles.r and e.obj = c.obj and e.col = c.col and e.p = cp.p)),
  function_mismatch as (
    select format('%s %s EXECUTE on %s',
                  roles.r,
                  case when has_function_privilege(roles.r, f.sig, 'EXECUTE')
                       then 'has unexpected' else 'is missing' end,
                  f.sig) as problem
    from roles cross join (values
      ('public.is_admin()', true),
      ('public.coach_was_active(uuid, timestamptz)', true),
      ('public.set_coach_status(uuid, text, text, date)', true),
      ('public.sync_coach_deactivated_on()', false),
      ('public.record_coach_status_change()', false),
      ('public.log_activity()', false),
      ('public.log_coach_internal_notes_activity()', false),
      ('public.set_updated_at()', false),
      ('public.handle_new_user()', false),
      ('public.handle_user_email_change()', false)) as f(sig, authenticated_may)
    where has_function_privilege(roles.r, f.sig, 'EXECUTE')
          <> (roles.r = 'authenticated' and f.authenticated_may))
  select string_agg(problem, '; ' order by problem) into problems
  from (
    select problem from table_mismatch
    union all select problem from column_mismatch
    union all select problem from function_mismatch
  ) as all_problems;

  if problems is not null then
    raise exception 'Privilege self-check failed: %', problems
      using hint = 'Effective privileges include PUBLIC and inherited role memberships. Remove the grant (or the role membership) and run the migration again.';
  end if;
end;
$$;

------------------------------------------------------------------------------
-- Self-check: exact RLS policy set, and staff-only data
------------------------------------------------------------------------------

-- Every policy on every app table must match the intended set EXACTLY:
-- same names (nothing missing, nothing extra, permissive or restrictive),
-- same command, PERMISSIVE, roles = {authenticated}, and USING / WITH CHECK
-- expressions identical to the canonical ones. An extra permissive policy
-- would OR with the intended ones and bypass them, so any extra policy
-- aborts. Expressions are compared by letting PostgreSQL render both the
-- real policy and a reference policy built from the canonical SQL, with an
-- empty search_path so every name is fully qualified. This does not depend
-- on the PostgreSQL version's formatting or on the session's search_path.
do $$
declare
  saved_search_path text := current_setting('search_path');
  admin_expr text;
  true_expr text;
  own_profile_expr text;
  problems text;
begin
  perform set_config('search_path', '', true);

  create temporary table policy_reference (id uuid) on commit drop;
  alter table pg_temp.policy_reference enable row level security;
  create policy ref_admin on pg_temp.policy_reference
    using ((select public.is_admin())) with check ((select public.is_admin()));
  create policy ref_true on pg_temp.policy_reference using (true);
  create policy ref_own_profile on pg_temp.policy_reference using ((select auth.uid()) = id);

  select pg_get_expr(polqual, polrelid) into admin_expr
  from pg_policy where polrelid = 'pg_temp.policy_reference'::regclass and polname = 'ref_admin';
  select pg_get_expr(polqual, polrelid) into true_expr
  from pg_policy where polrelid = 'pg_temp.policy_reference'::regclass and polname = 'ref_true';
  select pg_get_expr(polqual, polrelid) into own_profile_expr
  from pg_policy where polrelid = 'pg_temp.policy_reference'::regclass and polname = 'ref_own_profile';
  drop table pg_temp.policy_reference;

  with
  -- using_kind / check_kind: 'admin', 'true', 'own_profile', or null (none).
  expected(tbl, policy, cmd, using_kind, check_kind) as (values
    ('profiles', 'Users can read their own profile', 'r', 'own_profile', null),
    ('locations', 'Signed-in users can read locations', 'r', 'true', null),
    ('locations', 'Admins can add locations', 'a', null, 'admin'),
    ('locations', 'Admins can edit locations', 'w', 'admin', 'admin'),
    ('coaches', 'Signed-in users can read coaches', 'r', 'true', null),
    ('coaches', 'Admins can add coaches', 'a', null, 'admin'),
    ('coaches', 'Admins can edit coaches', 'w', 'admin', 'admin'),
    ('coach_locations', 'Signed-in users can read coach locations', 'r', 'true', null),
    ('coach_locations', 'Admins can assign coaches to locations', 'a', null, 'admin'),
    ('coach_locations', 'Admins can unassign coaches from locations', 'd', 'admin', null),
    ('coach_status_history', 'Signed-in users can read coach status history', 'r', 'true', null),
    ('coach_internal_notes', 'Admins can read internal notes', 'r', 'admin', null),
    ('coach_internal_notes', 'Admins can add internal notes', 'a', null, 'admin'),
    ('coach_internal_notes', 'Admins can edit internal notes', 'w', 'admin', 'admin'),
    ('coach_internal_notes', 'Admins can remove internal notes', 'd', 'admin', null),
    ('coach_status_change_reasons', 'Admins can read status change reasons', 'r', 'admin', null),
    ('assets', 'Signed-in users can read assets', 'r', 'true', null)),
  tables(tbl) as (values
    ('profiles'), ('locations'), ('coaches'), ('coach_locations'), ('coach_status_history'),
    ('coach_internal_notes'), ('coach_status_change_reasons'), ('assets'), ('activity_log')),
  actual as (
    select c.relname::text as tbl, p.polname::text as policy, p.polcmd::text as cmd,
           p.polpermissive as permissive,
           p.polroles = array['authenticated'::regrole]::oid[] as roles_ok,
           pg_get_expr(p.polqual, p.polrelid) as using_expr,
           pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
    from pg_policy as p
    join pg_class as c on c.oid = p.polrelid
    where c.relnamespace = 'public'::regnamespace
      and c.relname in (select tbl from tables)),
  canonical(kind, expr) as (values
    ('admin', admin_expr), ('true', true_expr), ('own_profile', own_profile_expr))
  select string_agg(problem, '; ' order by problem) into problems
  from (
    select format('missing policy "%s" on %s', e.policy, e.tbl) as problem
    from expected as e
    where not exists (select 1 from actual as a where a.tbl = e.tbl and a.policy = e.policy)
    union all
    select format('unexpected %s policy "%s" on %s',
                  case when a.permissive then 'PERMISSIVE' else 'RESTRICTIVE' end, a.policy, a.tbl)
    from actual as a
    where not exists (select 1 from expected as e where e.tbl = a.tbl and e.policy = a.policy)
    union all
    select format('policy "%s" on %s: %s', a.policy, a.tbl, issue)
    from actual as a
    join expected as e on e.tbl = a.tbl and e.policy = a.policy
    cross join lateral (values
      (case when a.cmd <> e.cmd then format('command is %s, expected %s', a.cmd, e.cmd) end),
      (case when not a.permissive then 'is RESTRICTIVE, expected PERMISSIVE' end),
      (case when not a.roles_ok then 'must apply to authenticated only' end),
      (case when a.using_expr is distinct from (select expr from canonical where kind = e.using_kind)
            then format('USING is %s', coalesce(a.using_expr, 'none')) end),
      (case when a.check_expr is distinct from (select expr from canonical where kind = e.check_kind)
            then format('WITH CHECK is %s', coalesce(a.check_expr, 'none')) end)
    ) as issues(issue)
    where issue is not null
    union all
    select format('RLS is not enabled on %s', c.relname)
    from pg_class as c
    where c.relnamespace = 'public'::regnamespace
      and c.relname in (select tbl from tables)
      and not c.relrowsecurity
    union all
    select 'coaches still has a staff-only column'
    from pg_attribute
    where attrelid = 'public.coaches'::regclass and attname in ('internal_notes', 'status_reason')
      and not attisdropped
    union all
    select 'coach_status_history has a reason column'
    from pg_attribute
    where attrelid = 'public.coach_status_history'::regclass and attname = 'reason' and not attisdropped
    union all
    select format('trigger %s on coach_internal_notes uses %s, which would copy note contents into activity_log',
                  t.tgname, t.tgfoid::regproc)
    from pg_trigger as t
    where t.tgrelid = 'public.coach_internal_notes'::regclass and not t.tgisinternal
      and t.tgfoid = 'public.log_activity()'::regprocedure
    union all
    select 'coach_internal_notes is not audited by log_coach_internal_notes_activity()'
    where not exists (
      select 1 from pg_trigger as t
      where t.tgrelid = 'public.coach_internal_notes'::regclass and not t.tgisinternal
        and t.tgfoid = 'public.log_coach_internal_notes_activity()'::regprocedure)
  ) as all_problems;

  perform set_config('search_path', saved_search_path, true);

  if problems is not null then
    raise exception 'RLS policy / staff-only data self-check failed: %', problems;
  end if;
end;
$$;

------------------------------------------------------------------------------
-- Self-check: SECURITY DEFINER functions
------------------------------------------------------------------------------

-- A SECURITY DEFINER function runs with its owner's rights, so it must be:
-- * one of the expected functions (no surprise definer functions in public);
-- * owned by the same role that owns the app tables (on Supabase: the role
--   that runs migrations), so it can write past RLS on those tables as the
--   table owner, and not by a role the API roles belong to;
-- * pinned to an empty search_path, so every reference is schema-qualified.
-- set_coach_status() must stay SECURITY INVOKER so RLS applies to callers.
-- Tables those functions write to must not FORCE RLS unless the owner has
-- BYPASSRLS, or the triggers would fail.
-- Ownership is checked, not changed: the migration does not alter owners.
do $$
declare
  table_owner oid := (select relowner from pg_class where oid = 'public.coaches'::regclass);
  problems text;
begin
  select string_agg(problem, '; ' order by problem) into problems
  from (
    select format('unexpected SECURITY DEFINER function %s', p.oid::regprocedure) as problem
    from pg_proc as p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      -- Compared by OID, not by name text, so the result does not depend
      -- on the session's search_path.
      and p.oid not in (
        'public.is_admin()'::regprocedure, 'public.record_coach_status_change()'::regprocedure,
        'public.log_activity()'::regprocedure, 'public.log_coach_internal_notes_activity()'::regprocedure,
        'public.handle_new_user()'::regprocedure, 'public.handle_user_email_change()'::regprocedure)
    union all
    select format('%s is not SECURITY DEFINER', f.sig)
    from (values ('public.is_admin()'), ('public.record_coach_status_change()'), ('public.log_activity()'),
                 ('public.log_coach_internal_notes_activity()'),
                 ('public.handle_new_user()'), ('public.handle_user_email_change()')) as f(sig)
    where not (select prosecdef from pg_proc where oid = f.sig::regprocedure)
    union all
    select format('%s is owned by %s, expected the table owner %s',
                  p.oid::regprocedure, pg_get_userbyid(p.proowner), pg_get_userbyid(table_owner))
    from pg_proc as p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proowner <> table_owner
    union all
    select format('%s owner %s has anon/authenticated as a member', p.oid::regprocedure, pg_get_userbyid(p.proowner))
    from pg_proc as p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and (pg_has_role('anon', p.proowner, 'MEMBER') or pg_has_role('authenticated', p.proowner, 'MEMBER'))
    union all
    select format('%s does not pin search_path to empty (config: %s)',
                  p.oid::regprocedure, coalesce(array_to_string(p.proconfig, ','), 'none'))
    from pg_proc as p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and not coalesce('search_path=""' = any (p.proconfig), false)
    union all
    select 'set_coach_status must be SECURITY INVOKER'
    where (select prosecdef from pg_proc where oid = 'public.set_coach_status(uuid, text, text, date)'::regprocedure)
    union all
    select format('%s forces RLS but its owner cannot bypass it', c.relname)
    from pg_class as c
    join pg_roles as o on o.oid = c.relowner
    where c.oid in ('public.profiles'::regclass, 'public.coach_status_history'::regclass,
                    'public.coach_status_change_reasons'::regclass, 'public.activity_log'::regclass)
      and c.relforcerowsecurity and not o.rolbypassrls
  ) as all_problems;

  if problems is not null then
    raise exception 'SECURITY DEFINER self-check failed: %', problems;
  end if;
end;
$$;
