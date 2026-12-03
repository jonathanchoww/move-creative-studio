-- Read-only: who owns the app's functions and tables, and what those owners
-- can do. Run in the Supabase SQL Editor; changes nothing.
select
  'function' as kind,
  p.oid::regprocedure::text as name,
  o.rolname as owner,
  o.rolsuper as owner_superuser,
  o.rolbypassrls as owner_bypassrls,
  case when p.prosecdef then 'DEFINER' else 'invoker' end as security,
  coalesce(array_to_string(p.proconfig, ', '), '') as config,
  pg_has_role('anon', o.oid, 'MEMBER') or pg_has_role('authenticated', o.oid, 'MEMBER') as api_role_is_member_of_owner,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  null::boolean as force_rls
from pg_proc as p
join pg_roles as o on o.oid = p.proowner
where p.pronamespace = 'public'::regnamespace
union all
select
  'table',
  c.relname,
  o.rolname,
  o.rolsuper,
  o.rolbypassrls,
  null, null,
  pg_has_role('anon', o.oid, 'MEMBER') or pg_has_role('authenticated', o.oid, 'MEMBER'),
  null, null,
  c.relforcerowsecurity
from pg_class as c
join pg_roles as o on o.oid = c.relowner
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
order by kind, name;
