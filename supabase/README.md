# Supabase

Database schema for MOVE Creative Studio lives here as SQL migrations.
The hosted Supabase project is the source of truth for data; these files are
the source of truth for **schema**.

```
supabase/
  config.jsonc   Supabase CLI config (local development stack only)
  migrations/    Timestamped SQL migrations, applied in order
  checks/        Read-only verification queries; run in the SQL Editor,
                 every row should return ok = true
  admin/         Hand-run admin procedures (e.g. promote_to_admin.sql)
  tests/         Local PGlite tests for the migrations (see tests/README.md)
```

## Rules

- Every schema change is a new migration file. Never edit a migration that
  has already been applied to the hosted project; add a new one.
- Every table enables Row Level Security in the same migration that creates
  it, with explicit policies. Never disable RLS as a workaround.
- Grant table privileges explicitly (e.g. `grant select on table … to
  authenticated`). This project does not grant them to the API roles by
  default, and a policy without the matching grant still returns
  "permission denied". Grant only the operations the policies allow.
- `security definer` functions pin `search_path = ''`, schema-qualify every
  reference, and revoke `execute` from `public`, `anon` and `authenticated`
  unless they are deliberately part of the API.
- Start every new table from `revoke all … from anon, authenticated`, then
  grant only what its policies allow. Supabase's defaults also hand out
  `REFERENCES` and `TRIGGER`, which the app never needs.
- History and audit tables are append-only and written by triggers, never by
  app code.
- Never commit database passwords, access tokens or secret keys.

## Applying migrations to the hosted project

The CLI is run with `npx`, so it is not a project dependency.

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

`link` asks for the database password (Dashboard → Project Settings →
Database). It is stored in your local CLI config, not in this repository.

Alternatively, paste a migration's contents into Dashboard → SQL Editor and
run it once. If you do that, the CLI won't know the migration was applied.
Record it with `npx supabase migration repair --status applied <timestamp>`
before you next run `db push`.

## Creating a migration

```bash
npx supabase migration new <short_description>
```
