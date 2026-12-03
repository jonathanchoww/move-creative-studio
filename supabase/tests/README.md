# Database tests

Run the migrations in an in-memory PostgreSQL (PGlite) with stand-ins for
Supabase's `auth` schema and `anon`/`authenticated` roles, then test
behaviour and access. Nothing touches the hosted project.

PGlite is not a project dependency. To run, install it in a scratch folder
and run the tests from there, passing paths to this repository:

```bash
mkdir -p /tmp/pgtest && cd /tmp/pgtest && npm init -y && npm install @electric-sql/pglite
cp <repo>/supabase/tests/*.mjs .
node build04.test.mjs <repo>/supabase/migrations <repo>/supabase/admin/promote_to_admin.sql
node build04_preexisting_grants.test.mjs <repo>/supabase/migrations
node build03_regression.test.mjs <repo>/supabase/migrations
node run_verify_build04.mjs <repo>/supabase/migrations <repo>/supabase/checks/verify_build04.sql <repo>/supabase/admin/promote_to_admin.sql
```
