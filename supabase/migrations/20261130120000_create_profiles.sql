-- Build 02: foundational profiles table.
--
-- One row per Supabase Auth user, created automatically on sign-up / invite.
-- Users can read only their own profile. There are no insert, update or
-- delete policies: rows are managed by the trigger below, and editing comes
-- in a later milestone along with roles.

-- Shared helper: keeps updated_at current. Reused by future tables.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'Application profile for each authenticated MOVE Creative Studio user.';

-- RLS on from the start. Never disable it as a workaround.
alter table public.profiles enable row level security;

-- Signed-out (anon) requests get nothing, even before RLS is evaluated.
revoke all on table public.profiles from anon;

create policy "Users can read their own profile"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a profile whenever an auth user is created.
-- security definer so it can write past RLS; search_path is pinned to ''
-- so every object reference must be schema-qualified.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name');
  return new;
end;
$$;

-- Keep the profile email in sync when an auth user's email changes.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

-- Trigger functions are not part of the API: nobody may call them directly.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- Backfill profiles for any users created before this migration.
insert into public.profiles (id, email, full_name)
select u.id, u.email, u.raw_user_meta_data ->> 'full_name'
from auth.users as u
on conflict (id) do nothing;
