-- Make one user an admin. Run in the Supabase SQL Editor.
--
-- 1. Replace REPLACE_WITH_EMAIL on the `target_email` line below with the
--    user's login email. A find-and-replace across the whole file is also
--    fine: the guard does not contain that text.
--    Do not commit a real email to this file.
-- 2. Run. It changes nothing unless the email is valid and exactly one
--    profile matches it (case-insensitive).
-- 3. The result table shows every admin, so you can confirm it worked.

do $$
declare
  target_email constant text := 'REPLACE_WITH_EMAIL';
  -- Built from pieces so a find-and-replace of the placeholder above can
  -- never change this comparison.
  placeholder constant text := 'REPLACE' || '_WITH_' || 'EMAIL';
  normalized text := lower(btrim(coalesce(target_email, '')));
  matches integer;
  target_id uuid;
  updated integer;
begin
  if normalized = lower(placeholder) then
    raise exception 'Set target_email to a real login email first. Nothing was changed.';
  end if;

  if normalized = '' or normalized !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'target_email is blank or not a valid email address. Nothing was changed.';
  end if;

  select count(*) into matches
  from public.profiles
  where lower(email) = normalized;

  if matches <> 1 then
    raise exception 'Expected exactly 1 profile for %, found %. Nothing was changed.', normalized, matches;
  end if;

  select id into target_id
  from public.profiles
  where lower(email) = normalized;

  -- Update by primary key: exactly the one profile found above.
  update public.profiles
  set role = 'admin'
  where id = target_id;
  get diagnostics updated = row_count;

  if updated <> 1 then
    raise exception 'Expected to update 1 profile, updated %. Rolled back.', updated;
  end if;

  raise notice 'Promoted % to admin.', normalized;
end;
$$;

-- Verification: every admin, and the audit entries for role changes.
select p.email, p.role, p.updated_at,
       (select max(a.occurred_at) from public.activity_log as a
        where a.entity_type = 'profiles' and a.entity_id = p.id
          and a.changes -> 'role' ->> 'new' = 'admin') as promoted_at
from public.profiles as p
where p.role = 'admin'
order by p.email;
