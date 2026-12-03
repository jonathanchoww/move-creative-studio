-- Build 04 verification (read-only). Every row should show ok = true.
-- Matches migration 20261203090000_roles_and_coach_registry.sql.
-- Supersedes verify_build03.sql, whose grant/policy expectations predate
-- admin writes.
--
-- The first row uses the same rules as the migration's self-check:
-- EFFECTIVE privileges of anon and authenticated (direct, PUBLIC and
-- inherited through role memberships), table-, column- and function-level,
-- compared in both directions with the intended state.
--
-- The policy inventory compares PostgreSQL's rendering of each policy
-- expression with an empty search_path (so names are fully qualified).
-- The migration's own self-check compares against reference policies it
-- builds at run time; this read-only report uses their rendered text.
set search_path = '';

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
privilege_problems as (
  select format('%s %s table-level %s on %s', roles.r,
                case when has_table_privilege(roles.r, format('public.%I', o.obj), tp.p)
                     then 'has unexpected' else 'is missing' end, tp.p, o.obj) as problem
  from roles cross join objects as o cross join table_privs as tp
  where has_table_privilege(roles.r, format('public.%I', o.obj), tp.p)
        <> exists (select 1 from expected_table as e where e.r = roles.r and e.obj = o.obj and e.p = tp.p)
  union all
  select format('%s %s %s on %s.%s', roles.r,
                case when has_column_privilege(roles.r, format('public.%I', c.obj), c.col, cp.p)
                     then 'has unexpected' else 'is missing' end, cp.p, c.obj, c.col)
  from roles cross join columns as c cross join column_privs as cp
  where has_column_privilege(roles.r, format('public.%I', c.obj), c.col, cp.p)
        <> exists (select 1 from expected_column as e
                   where e.r = roles.r and e.obj = c.obj and e.col = c.col and e.p = cp.p)
  union all
  select format('%s %s EXECUTE on %s', roles.r,
                case when has_function_privilege(roles.r, f.sig, 'EXECUTE')
                     then 'has unexpected' else 'is missing' end, f.sig)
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
  where has_function_privilege(roles.r, f.sig, 'EXECUTE') <> (roles.r = 'authenticated' and f.authenticated_may)),
expected_policies(tbl, policy, cmd, using_expr, check_expr) as (values
  ('profiles', 'Users can read their own profile', 'r', '(( SELECT auth.uid() AS uid) = id)', null),
  ('locations', 'Signed-in users can read locations', 'r', 'true', null),
  ('locations', 'Admins can add locations', 'a', null, '( SELECT public.is_admin() AS is_admin)'),
  ('locations', 'Admins can edit locations', 'w', '( SELECT public.is_admin() AS is_admin)', '( SELECT public.is_admin() AS is_admin)'),
  ('coaches', 'Signed-in users can read coaches', 'r', 'true', null),
  ('coaches', 'Admins can add coaches', 'a', null, '( SELECT public.is_admin() AS is_admin)'),
  ('coaches', 'Admins can edit coaches', 'w', '( SELECT public.is_admin() AS is_admin)', '( SELECT public.is_admin() AS is_admin)'),
  ('coach_locations', 'Signed-in users can read coach locations', 'r', 'true', null),
  ('coach_locations', 'Admins can assign coaches to locations', 'a', null, '( SELECT public.is_admin() AS is_admin)'),
  ('coach_locations', 'Admins can unassign coaches from locations', 'd', '( SELECT public.is_admin() AS is_admin)', null),
  ('coach_status_history', 'Signed-in users can read coach status history', 'r', 'true', null),
  ('coach_internal_notes', 'Admins can read internal notes', 'r', '( SELECT public.is_admin() AS is_admin)', null),
  ('coach_internal_notes', 'Admins can add internal notes', 'a', null, '( SELECT public.is_admin() AS is_admin)'),
  ('coach_internal_notes', 'Admins can edit internal notes', 'w', '( SELECT public.is_admin() AS is_admin)', '( SELECT public.is_admin() AS is_admin)'),
  ('coach_internal_notes', 'Admins can remove internal notes', 'd', '( SELECT public.is_admin() AS is_admin)', null),
  ('coach_status_change_reasons', 'Admins can read status change reasons', 'r', '( SELECT public.is_admin() AS is_admin)', null),
  ('assets', 'Signed-in users can read assets', 'r', 'true', null)),
actual_policies as (
  select c.relname::text as tbl, p.polname::text as policy, p.polcmd::text as cmd, p.polpermissive as permissive,
         p.polroles = array['authenticated'::regrole]::oid[] as roles_ok,
         pg_get_expr(p.polqual, p.polrelid) as using_expr, pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
  from pg_policy as p join pg_class as c on c.oid = p.polrelid
  where c.relnamespace = 'public'::regnamespace
    and c.relname in ('profiles', 'locations', 'coaches', 'coach_locations', 'coach_status_history',
                      'coach_internal_notes', 'coach_status_change_reasons', 'assets', 'activity_log')),
policy_problems as (
  select format('missing policy "%s" on %s', e.policy, e.tbl) as problem
  from expected_policies as e
  where not exists (select 1 from actual_policies as a where a.tbl = e.tbl and a.policy = e.policy)
  union all
  select format('unexpected %s policy "%s" on %s', case when a.permissive then 'PERMISSIVE' else 'RESTRICTIVE' end, a.policy, a.tbl)
  from actual_policies as a
  where not exists (select 1 from expected_policies as e where e.tbl = a.tbl and e.policy = a.policy)
  union all
  select format('policy "%s" on %s differs (cmd %s, permissive %s, roles_ok %s, USING %s, WITH CHECK %s)',
                a.policy, a.tbl, a.cmd, a.permissive, a.roles_ok, coalesce(a.using_expr, 'none'), coalesce(a.check_expr, 'none'))
  from actual_policies as a join expected_policies as e on e.tbl = a.tbl and e.policy = a.policy
  where a.cmd <> e.cmd or not a.permissive or not a.roles_ok
     or a.using_expr is distinct from e.using_expr or a.check_expr is distinct from e.check_expr),
checks as (
  select 'effective privileges match intended state (PUBLIC + inherited included)' as check_name,
         not exists (select 1 from privilege_problems) as ok,
         coalesce((select string_agg(problem, '; ' order by problem) from privilege_problems), '') as detail
  union all
  select 'RLS enabled: ' || o.obj,
         coalesce((select relrowsecurity from pg_class where oid = format('public.%I', o.obj)::regclass), false), ''
  from objects as o where o.obj <> 'coach_creative_profiles'
  union all
  select 'coaches has no internal_notes or status_reason column',
         not exists (select 1 from pg_attribute where attrelid = 'public.coaches'::regclass
                     and attname in ('internal_notes', 'status_reason') and not attisdropped), ''
  union all
  select 'coach_status_history unchanged (no reason column)',
         not exists (select 1 from pg_attribute where attrelid = 'public.coach_status_history'::regclass
                     and attname = 'reason' and not attisdropped), ''
  union all
  select 'RLS policies exactly as intended (17 policies, no extras, exact expressions)',
         not exists (select 1 from policy_problems),
         coalesce((select string_agg(problem, '; ' order by problem) from policy_problems), '')
  union all
  select 'internal notes audited without note contents',
         not exists (select 1 from pg_trigger where tgrelid = 'public.coach_internal_notes'::regclass
                     and not tgisinternal and tgfoid = 'public.log_activity()'::regprocedure)
         and exists (select 1 from pg_trigger where tgrelid = 'public.coach_internal_notes'::regclass
                     and not tgisinternal and tgfoid = 'public.log_coach_internal_notes_activity()'::regprocedure)
         and not exists (select 1 from public.activity_log where entity_type = 'coach_internal_notes'
                         and changes <> jsonb_build_object('notes', changes ->> 'notes')
                            or (entity_type = 'coach_internal_notes'
                                and changes ->> 'notes' not in ('added', 'edited', 'removed'))), ''
  union all
  select 'view is security_invoker',
         coalesce((select 'security_invoker=true' = any (reloptions) from pg_class
                   where oid = 'public.coach_creative_profiles'::regclass), false), ''
  union all
  select 'view columns are public fields only',
         (select string_agg(attname, ',' order by attnum) from pg_attribute
          where attrelid = 'public.coach_creative_profiles'::regclass and attnum > 0)
           = 'id,full_name,display_name,job_title,bio,location_names',
         (select string_agg(attname, ',' order by attnum) from pg_attribute
          where attrelid = 'public.coach_creative_profiles'::regclass and attnum > 0)
  union all
  select 'view returns active coaches only',
         not exists (select 1 from public.coach_creative_profiles v
                     join public.coaches c on c.id = v.id where c.status <> 'active'), ''
  union all
  select 'profiles.role exists, defaults to member',
         exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'profiles' and column_name = 'role' and column_default like '''member''%'), ''
  union all
  select 'SECURITY DEFINER functions: expected set, table owner, empty search_path',
         (select string_agg(oid::regprocedure::text, ',' order by oid::regprocedure::text) from pg_proc
          where pronamespace = 'public'::regnamespace and prosecdef)
           = 'public.handle_new_user(),public.handle_user_email_change(),public.is_admin(),public.log_activity(),public.log_coach_internal_notes_activity(),public.record_coach_status_change()'
         and not exists (select 1 from pg_proc f where f.pronamespace = 'public'::regnamespace and f.prosecdef
                         and (f.proowner <> (select relowner from pg_class where oid = 'public.coaches'::regclass)
                              or not coalesce('search_path=""' = any (f.proconfig), false)
                              or pg_has_role('anon', f.proowner, 'MEMBER')
                              or pg_has_role('authenticated', f.proowner, 'MEMBER'))),
         (select string_agg(f.oid::regprocedure::text || ' owner=' || pg_get_userbyid(f.proowner), ', ')
          from pg_proc f where f.pronamespace = 'public'::regnamespace and f.prosecdef)
  union all
  select 'set_coach_status is SECURITY INVOKER',
         not (select prosecdef from pg_proc where oid = 'public.set_coach_status(uuid, text, text, date)'::regprocedure), ''
  union all
  select 'at least one admin exists',
         exists (select 1 from public.profiles where role = 'admin'),
         (select count(*)::text from public.profiles where role = 'admin')
)
select check_name, ok, detail from checks order by ok, check_name;
