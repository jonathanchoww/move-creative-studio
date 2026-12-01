-- Build 03 verification (read-only). Every row should show ok = true.
with
t(name) as (values ('locations'), ('coaches'), ('coach_locations'), ('coach_status_history'), ('assets'), ('activity_log')),
readable(name) as (select name from t where name <> 'activity_log'),
checks as (
  select 'table + RLS: ' || t.name as check_name,
         coalesce((select c.relrowsecurity from pg_class c
                   where c.oid = to_regclass('public.' || t.name)), false) as ok,
         '' as detail
  from t
  union all
  select 'anon has no privileges: ' || t.name,
         not exists (select 1 from information_schema.role_table_grants g
                     where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'anon'),
         coalesce((select string_agg(privilege_type, ',') from information_schema.role_table_grants g
                   where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'anon'), '')
  from t
  union all
  select 'authenticated has SELECT only: ' || t.name,
         coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants g
                   where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'authenticated'), '')
           = case when t.name = 'activity_log' then '' else 'SELECT' end,
         coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants g
                   where g.table_schema = 'public' and g.table_name = t.name and g.grantee = 'authenticated'), 'none')
  from t
  union all
  select 'select policy for authenticated: ' || r.name,
         exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = r.name
                 and p.cmd = 'SELECT' and 'authenticated' = any (p.roles)),
         ''
  from readable r
  union all
  select 'activity_log has no policies',
         not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'activity_log'), ''
  union all
  select 'no write policies on new tables',
         not exists (select 1 from pg_policies p join t on t.name = p.tablename
                     where p.schemaname = 'public' and p.cmd <> 'SELECT'), ''
  union all
  select 'security definer functions pin search_path',
         not exists (select 1 from pg_proc f where f.pronamespace = 'public'::regnamespace and f.prosecdef
                     and not coalesce(f.proconfig::text like '%search_path=%', false)),
         (select string_agg(proname, ', ') from pg_proc f where f.pronamespace = 'public'::regnamespace and f.prosecdef)
  union all
  select 'trigger functions not executable by API roles',
         not has_function_privilege('authenticated', 'public.log_activity()', 'execute')
         and not has_function_privilege('anon', 'public.log_activity()', 'execute')
         and not has_function_privilege('authenticated', 'public.record_coach_status_change()', 'execute')
         and not has_function_privilege('anon', 'public.record_coach_status_change()', 'execute'), ''
  union all
  select 'coach_was_active: authenticated yes, anon no',
         has_function_privilege('authenticated', 'public.coach_was_active(uuid, timestamptz)', 'execute')
         and not has_function_privilege('anon', 'public.coach_was_active(uuid, timestamptz)', 'execute'), ''
  union all
  select 'triggers installed (expect 8)',
         (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
          where c.relnamespace = 'public'::regnamespace and not g.tgisinternal
            and c.relname in (select name from t)) = 8,
         (select count(*)::text from pg_trigger g join pg_class c on c.oid = g.tgrelid
          where c.relnamespace = 'public'::regnamespace and not g.tgisinternal
            and c.relname in (select name from t))
  union all
  select 'foreign keys (expect 6)',
         (select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid
          where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and c.relname in (select name from t)) = 6,
         (select count(*)::text from pg_constraint k join pg_class c on c.oid = k.conrelid
          where k.contype = 'f' and c.relnamespace = 'public'::regnamespace and c.relname in (select name from t))
  union all
  select 'check constraints (expect 15)',
         (select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid
          where k.contype = 'c' and c.relnamespace = 'public'::regnamespace and c.relname in (select name from t)) = 15,
         (select count(*)::text from pg_constraint k join pg_class c on c.oid = k.conrelid
          where k.contype = 'c' and c.relnamespace = 'public'::regnamespace and c.relname in (select name from t))
  union all
  select 'indexes (expect 20)',
         (select count(*) from pg_indexes i where i.schemaname = 'public' and i.tablename in (select name from t)) = 20,
         (select count(*)::text from pg_indexes i where i.schemaname = 'public' and i.tablename in (select name from t))
  union all
  select 'profiles: RLS on, authenticated SELECT only, anon nothing',
         (select relrowsecurity from pg_class where oid = 'public.profiles'::regclass)
         and coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants g
                       where g.table_schema = 'public' and g.table_name = 'profiles' and g.grantee = 'authenticated'), '') = 'SELECT'
         and not exists (select 1 from information_schema.role_table_grants g
                         where g.table_schema = 'public' and g.table_name = 'profiles' and g.grantee = 'anon'),
         coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants g
                   where g.table_schema = 'public' and g.table_name = 'profiles' and g.grantee = 'authenticated'), 'none')
)
select check_name, ok, detail from checks order by ok, check_name;
