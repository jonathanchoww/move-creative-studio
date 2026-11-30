-- Build 03: core data architecture.
--
-- Locations, coaches (many-to-many with locations), coach status history,
-- an assets foundation and an activity log.
--
-- Access model until roles exist:
--   anon           no access to anything here
--   authenticated  read-only on registry and asset tables; no writes
--   activity_log   not readable or writable through the API at all
-- Data is maintained from the Supabase dashboard until the admin milestone.
--
-- Domain rule: the coach registry is the source of truth for which coaches
-- may appear in MOVE creative. Only coaches with status 'active' are
-- eligible for new creative. Enforcement in the AI pipeline comes later.

------------------------------------------------------------------------------
-- Locations
------------------------------------------------------------------------------

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  -- ISO 3166-1 alpha-2, e.g. 'MY' (Malaysia), 'TH' (Thailand).
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  city text not null check (length(btrim(city)) between 1 and 200),
  address text check (address is null or length(btrim(address)) between 1 and 1000),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.locations is 'MOVE branches. Deactivate rather than delete.';

create unique index locations_country_name_key on public.locations (country_code, lower(name));
create index locations_status_idx on public.locations (status);

------------------------------------------------------------------------------
-- Coaches
------------------------------------------------------------------------------

create table public.coaches (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(btrim(full_name)) between 1 and 200),
  bio text check (bio is null or length(bio) <= 5000),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.coaches is
  'Authoritative registry of MOVE coaches. Only status = active coaches are eligible for new creative. Deactivate rather than delete.';

create index coaches_status_idx on public.coaches (status);

-- A coach can work at several locations; a location has many coaches.
create table public.coach_locations (
  coach_id uuid not null references public.coaches (id) on delete restrict,
  location_id uuid not null references public.locations (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (coach_id, location_id)
);

create index coach_locations_location_id_idx on public.coach_locations (location_id);

------------------------------------------------------------------------------
-- Coach status history (append-only, written by trigger)
------------------------------------------------------------------------------

create table public.coach_status_history (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (id) on delete restrict,
  status text not null check (status in ('active', 'inactive')),
  effective_from timestamptz not null default now(),
  -- null when the change was made outside the app (e.g. SQL editor).
  changed_by uuid references auth.users (id) on delete set null,
  -- Strictly increasing; breaks ties when two changes share a timestamp.
  sequence bigint generated always as identity unique,
  created_at timestamptz not null default now()
);

comment on table public.coach_status_history is
  'Every coach status change, newest by effective_from. Use coach_was_active() for point-in-time checks.';

create index coach_status_history_coach_time_idx
  on public.coach_status_history (coach_id, effective_from desc, sequence desc);
create index coach_status_history_changed_by_idx on public.coach_status_history (changed_by);

------------------------------------------------------------------------------
-- Assets foundation (metadata only; no uploads or Storage yet)
------------------------------------------------------------------------------

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 300),
  asset_type text not null check (asset_type in ('image', 'video', 'document', 'other')),
  -- Reference to the stored file once storage exists. Never a signed URL.
  storage_path text unique check (storage_path is null or length(btrim(storage_path)) between 1 and 1024),
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.assets is 'Creative asset metadata. Archive rather than delete.';

create index assets_status_idx on public.assets (status);
create index assets_asset_type_idx on public.assets (asset_type);
create index assets_created_by_idx on public.assets (created_by);

------------------------------------------------------------------------------
-- Activity log (append-only, written by triggers)
------------------------------------------------------------------------------

create table public.activity_log (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- null when the change was made outside the app (e.g. SQL editor).
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('insert', 'update', 'delete')),
  entity_type text not null check (length(entity_type) between 1 and 100),
  entity_id uuid,
  -- insert: new row; delete: old row; update: {"column": {"old": .., "new": ..}}
  -- Never store passwords, tokens, keys or auth data here.
  changes jsonb not null default '{}'::jsonb
);

comment on table public.activity_log is
  'Audit trail of data changes, written by triggers. Not exposed through the API.';

create index activity_log_entity_idx on public.activity_log (entity_type, entity_id, occurred_at desc);
create index activity_log_occurred_at_idx on public.activity_log (occurred_at desc);
create index activity_log_actor_id_idx on public.activity_log (actor_id);

------------------------------------------------------------------------------
-- Trigger functions
------------------------------------------------------------------------------

-- Record a coach's status when it is created or changes.
create or replace function public.record_coach_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    -- clock_timestamp(), not now(): several changes in one transaction must
    -- still get distinct, ordered times.
    insert into public.coach_status_history (coach_id, status, effective_from, changed_by)
    values (new.id, new.status, clock_timestamp(), auth.uid());
  end if;
  return new;
end;
$$;

-- Generic audit trigger. Logs only changed columns on update, and skips
-- updates where nothing but updated_at changed.
create or replace function public.log_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  new_row jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  diff jsonb := '{}'::jsonb;
  col text;
  entity uuid;
begin
  if tg_op = 'UPDATE' then
    for col in select jsonb_object_keys(new_row) loop
      if col <> 'updated_at' and (old_row -> col) is distinct from (new_row -> col) then
        diff := diff || jsonb_build_object(col, jsonb_build_object('old', old_row -> col, 'new', new_row -> col));
      end if;
    end loop;
    if diff = '{}'::jsonb then
      return new;
    end if;
  else
    diff := coalesce(new_row, old_row);
  end if;

  -- Junction rows have no id column; use the coach id as the entity.
  entity := coalesce(
    (coalesce(new_row, old_row) ->> 'id')::uuid,
    (coalesce(new_row, old_row) ->> 'coach_id')::uuid
  );

  insert into public.activity_log (actor_id, action, entity_type, entity_id, changes)
  values (auth.uid(), lower(tg_op), tg_table_name, entity, diff);

  return coalesce(new, old);
end;
$$;

-- Point-in-time eligibility: was the coach active at `at_time`?
-- security invoker, so callers only see history that RLS allows.
create or replace function public.coach_was_active(target_coach_id uuid, at_time timestamptz default now())
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (
      select h.status = 'active'
      from public.coach_status_history as h
      where h.coach_id = target_coach_id
        and h.effective_from <= at_time
      order by h.effective_from desc, h.sequence desc
      limit 1
    ),
    false
  );
$$;

-- Functions are executable by PUBLIC by default; lock them down.
revoke execute on function public.record_coach_status_change() from public, anon, authenticated;
revoke execute on function public.log_activity() from public, anon, authenticated;
revoke execute on function public.coach_was_active(uuid, timestamptz) from public, anon;
grant execute on function public.coach_was_active(uuid, timestamptz) to authenticated;

------------------------------------------------------------------------------
-- Triggers
------------------------------------------------------------------------------

create trigger locations_set_updated_at before update on public.locations
  for each row execute function public.set_updated_at();
create trigger coaches_set_updated_at before update on public.coaches
  for each row execute function public.set_updated_at();
create trigger assets_set_updated_at before update on public.assets
  for each row execute function public.set_updated_at();

create trigger coaches_record_status
  after insert or update of status on public.coaches
  for each row execute function public.record_coach_status_change();

create trigger locations_log_activity after insert or update or delete on public.locations
  for each row execute function public.log_activity();
create trigger coaches_log_activity after insert or update or delete on public.coaches
  for each row execute function public.log_activity();
create trigger coach_locations_log_activity after insert or update or delete on public.coach_locations
  for each row execute function public.log_activity();
create trigger assets_log_activity after insert or update or delete on public.assets
  for each row execute function public.log_activity();

------------------------------------------------------------------------------
-- Row Level Security and privileges
------------------------------------------------------------------------------

alter table public.locations enable row level security;
alter table public.coaches enable row level security;
alter table public.coach_locations enable row level security;
alter table public.coach_status_history enable row level security;
alter table public.assets enable row level security;
alter table public.activity_log enable row level security;

-- Start from nothing, then grant only what the policies allow.
revoke all on table
  public.locations, public.coaches, public.coach_locations,
  public.coach_status_history, public.assets, public.activity_log
from anon, authenticated;

grant select on table
  public.locations, public.coaches, public.coach_locations,
  public.coach_status_history, public.assets
to authenticated;

create policy "Signed-in users can read locations"
  on public.locations for select to authenticated using (true);
create policy "Signed-in users can read coaches"
  on public.coaches for select to authenticated using (true);
create policy "Signed-in users can read coach locations"
  on public.coach_locations for select to authenticated using (true);
create policy "Signed-in users can read coach status history"
  on public.coach_status_history for select to authenticated using (true);
create policy "Signed-in users can read assets"
  on public.assets for select to authenticated using (true);

-- activity_log: RLS on, no grants and no policies, so the API cannot read
-- or write it. Triggers write to it as the function owner.
