@AGENTS.md

# MOVE Creative Studio — project instructions

## What this is

An internal, AI-powered creative and marketing operations web application for
**MOVE Private Fitness**. It is a real, long-lived application. It is not a
prototype, a marketing website, a portfolio or an asset dump.

Long-term capabilities, built incrementally, one milestone at a time:

- Campaign briefs and AI-generated creative concepts
- MOVE brand intelligence and knowledge retrieval
- A central creative asset library
- A coach registry with active/inactive status
- Enforcement of approved coach photography
- Creative generation and copywriting
- Canva integration for creative production
- Creative revision and approval workflows
- Meta Marketing API integration for advertising monitoring (read-only first)
- Creative performance intelligence, later AI-assisted optimisation

**Build one milestone at a time.** Do not start a later milestone's work (AI
features, database schemas, Canva, Meta, asset storage) until it is the
current milestone.

## Milestones

| Build | Scope | Status |
| ----- | ----- | ------ |
| 01 | Application foundation: Next.js, Tailwind, app shell, sidebar, placeholder pages, conventions | Done |
| 02 | Supabase connection, email/password auth, route protection, migrations, `profiles` table with RLS | Done |
| 03 | Core data architecture: locations, coaches, coach status history, assets metadata, activity log (no UI) | Done |
| 04 | Roles (admin/member) and coach registry data layer: admin-only writes, admin-only notes and status reasons, `set_coach_status()`, AI-safe view. Migration `20261203090000` applied and verified live (21/21). | Done (database only) |
| Later | Coach registry UI (list, detail, admin edit), asset library and uploads, website directory sync, AI, approvals, Canva, Meta | Not started |

Update this table when a milestone lands.

## Stack

- **Next.js 16** (App Router, `src/` directory, Turbopack, `cacheComponents` on)
- **TypeScript** (strict)
- **Tailwind CSS v4** (CSS-first config in `src/app/globals.css`, no `tailwind.config`)
- **Supabase** (Postgres, Auth, RLS) via `@supabase/ssr` cookie sessions
- Planned: Anthropic Claude API, Vercel,
  Cloudflare R2 or similar (to be evaluated), Canva Connect APIs (subject to
  feasibility), Meta Marketing API (read-only first)

This Next.js version differs from older releases. Before writing Next.js code,
read the relevant guide in `node_modules/next/dist/docs/` (see `AGENTS.md`).

## Commands

```bash
npm run dev        # local dev server at http://localhost:3000
npm run lint       # ESLint
npm run typecheck  # generate route types, then tsc --noEmit
npm run build      # production build
```

Run `lint`, `typecheck` and `build` before every commit.

## Project structure

```
src/
  app/
    layout.tsx            Root layout: fonts, global metadata
    globals.css           Tailwind import and design tokens (@theme)
    (auth)/login/         Public sign-in page
    (app)/                Route group for the authenticated application
      layout.tsx          Wraps every section in <AppShell>
      <section>/page.tsx  One folder per navigation section
  components/
    auth/                 Login form, user menu
    layout/               App shell, sidebar, page header
    ui/                   Reusable presentational components
    icons/                In-house SVG icons
  config/
    navigation.ts         Single source of truth for nav sections
  lib/
    auth/
      dal.ts              Data Access Layer: getCurrentUser / requireUser (server-only)
      actions.ts          signIn / signOut server actions
      routes.ts           Public routes and safe post-login redirects
    supabase/
      server.ts           Client for server components and actions (server-only)
      client.ts           Browser client (only when truly needed)
      proxy.ts            Session refresh used by src/proxy.ts
      env.ts              Public Supabase env vars
  proxy.ts                Refreshes the session and redirects signed-out users
supabase/
  config.jsonc            Supabase CLI config (local stack only)
  migrations/             SQL migrations, including RLS policies and self-checks
  checks/                 Read-only verification queries for the live project
                          (verify_build04.sql is the current full check)
  admin/                  Hand-run admin procedures (promote_to_admin.sql)
  tests/                  PGlite database tests for the migrations (see README)
```

Add these folders when a milestone first needs them, not before:

- `src/lib/ai/` — server-only Claude client
- `src/features/<domain>/` — domain logic, server actions and components for
  one domain (`coaches`, `assets`, `campaigns`, `approvals`…) when it outgrows
  its route folder

## Coding conventions

- **Server components by default.** Add `"use client"` only to the smallest
  component that needs browser state or hooks (see `sidebar-nav.tsx`).
- **File names** are kebab-case (`page-header.tsx`). Components are
  PascalCase named exports. Route files (`page.tsx`, `layout.tsx`) use default
  exports because Next.js requires them.
- **Imports** use the `@/` alias for anything outside the current folder.
- **Styling** uses Tailwind utilities and the design tokens in `globals.css`
  (`bg-canvas`, `text-ink`, `border-line`, `text-accent`…). Do not hard-code
  hex values in components. Add a token if one is missing.
- **Navigation** changes go through `src/config/navigation.ts` only.
- **Types:** no `any`. Model data with explicit types, and derive types from
  the database schema once Supabase is in.
- **Accessibility:** semantic HTML, visible focus states, `aria-current` on the
  active link, labelled landmarks.
- **Dependencies:** do not add one without a clear need that the platform or a
  few lines of code cannot meet. Note why in the commit message.
- Keep the code plain. No abstractions for future features that do not exist
  yet.

## Authentication

- Email and password via Supabase Auth. There is no public sign-up: accounts
  are created by an administrator in the Supabase dashboard, and public
  sign-ups are turned off there.
- `src/proxy.ts` refreshes the session cookie on every request. It sends
  signed-out users to `/login?next=…` and signed-in users away from
  `/login`. It is a convenience, **not** the security boundary.
- **Verify identity close to the data.** Every server component, server
  action or route handler that reads or changes app data calls
  `requireUser()` from `src/lib/auth/dal.ts` first. It uses `getClaims()`,
  which validates the JWT. Never use `getSession()` for authorisation.
- With Cache Components on, reading the session (cookies) must happen inside
  a `<Suspense>` boundary, not at the top level of a layout. See
  `src/components/auth/user-menu.tsx` and the Next.js guide
  `authentication-with-cache-components.md`.
- Post-login redirects go through `getSafeRedirectPath()` (same-origin paths only).

## Roles and permissions

- **Two roles**, stored in `profiles.role`: `admin` and `member` (default).
  Both sign in as the same Postgres role, `authenticated`; the difference is
  enforced by RLS through `public.is_admin()`.
- **Changing a role** is only possible in the Supabase SQL Editor, using
  `supabase/admin/promote_to_admin.sql` (matches exactly one profile by
  email, refuses otherwise). Signed-in users have SELECT only on `profiles`,
  so nobody can promote themselves. Role changes are recorded in
  `activity_log`. Roles take effect on the user's next request.
- **How admin rights are enforced, in layers:**
  1. Table privileges: `authenticated` may write only specific columns
     (column-level grants). `id`, `created_at` and `updated_at` are never
     writable, and nobody can delete coaches or locations.
  2. RLS: every write policy, and every policy on staff-only tables,
     requires `(select public.is_admin())`. A member calling the API
     directly is rejected by the database.
  3. Server code: server actions must call `requireUser()` and check the
     user is an admin before writing, for clear errors. This is a
     convenience; RLS is the security boundary.
- **What members can see:** the registry (locations, coaches, coach
  locations, status history without reasons), assets metadata, their own
  profile, and `coach_creative_profiles`. Never internal notes, status
  reasons or `activity_log`.
- **Column privileges cannot separate admins from members** (same Postgres
  role). Data that only admins may read goes in its own table whose RLS
  policies require `is_admin()`, never in a column of a member-readable table.

## Security requirements

These apply from the first line of code that touches data or secrets.

- **Secrets stay on the server.** API keys (Anthropic, Supabase service role,
  Canva, Meta, storage) are read only in server code: server components, route
  handlers, server actions. Never prefix them with `NEXT_PUBLIC_`. Never import
  them into a `"use client"` file. Mark server-only modules with
  `import "server-only"`.
- **AI calls are server-side only.** The browser never calls the Anthropic API
  directly.
- **Supabase RLS on every table.** Enable RLS in the migration that creates
  the table and add explicit policies (see `supabase/README.md`).
  Also `grant` the matching table privileges to `authenticated`
  explicitly: this project does not grant them by default. Never rely on client-side checks for authorisation. The
  service-role key is never used in code that handles a user's request unless
  it is unavoidable and documented.
- **Environment files** (`.env*`) are git-ignored. `.env.example` is committed
  with variable names only, never values. Only `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` may be public. Any future secret key
  has no `NEXT_PUBLIC_` prefix and is read only in `server-only` modules.
- **Validate input** at every server boundary (route handlers, server actions).

## Data model

Defined in `supabase/migrations/`. Summary:

| Table | Notes |
| ----- | ----- |
| Table / object | Who can read | Who can write | Notes |
| -------------- | ------------ | ------------- | ----- |
| `profiles` | own row | nobody (SQL Editor only) | One per auth user, created by trigger. `role`: `admin` / `member`. |
| `locations` | all signed-in | admins: insert, update (no delete) | MOVE branches. `country_code` is ISO 3166-1 alpha-2 (`MY`, `TH`, `SG`…). Name unique per country. |
| `coaches` | all signed-in | admins: insert, update (no delete) | **Authoritative coach registry.** `full_name`, `display_name`, `job_title`, `bio`, `status` (`active`/`inactive`), `joined_on`, `deactivated_on`. No staff-only columns. |
| `coach_locations` | all signed-in | admins: add, remove | Many-to-many coach ↔ location. |
| `coach_status_history` | all signed-in | trigger only | Append-only; one row per create/status change, with who and when. `coach_was_active(coach_id, at)` answers point-in-time eligibility. |
| `coach_status_change_reasons` | **admins only** | trigger only | Optional reason per history row. Append-only; cannot be edited or deleted. |
| `coach_internal_notes` | **admins only** | admins: add, edit, remove | One row per coach. Never sent to AI. |
| `assets` | all signed-in | nobody yet | Metadata only (`storage_path` reference, no uploads). `status`: `draft`, `approved`, `archived`. |
| `activity_log` | nobody via API | triggers only | Append-only audit trail. |
| `coach_creative_profiles` (view) | all signed-in | n/a | **AI-safe** registry, described below. |

- **Deactivate or archive, never delete.** Foreign keys block deleting coaches
  and linked locations; history must survive.
- **Changing a coach's status:** use `public.set_coach_status(coach_id,
  status, reason, deactivation_date)`. It runs as the caller (SECURITY
  INVOKER), so RLS applies and only admins succeed. The optional reason is
  handed to the status-history trigger for that one change only (a
  transaction-local setting the trigger consumes), so a reason is never
  reused for a later change. `deactivated_on` defaults to today when a coach
  becomes inactive and is cleared on reactivation. Updating `coaches.status`
  directly also works but records no reason.
- **Audit and history are enforced by the database**, not app code:
  `log_activity()` on locations, coaches, coach_locations, assets and role
  changes records changed columns. **`log_activity()` copies row contents,
  so it must never be attached to a table holding sensitive text.** Internal
  notes use `log_coach_internal_notes_activity()`, which records only who,
  when, which coach and `added` / `edited` / `removed`, never the note text.
  Never log secrets, tokens or auth data.
- **`coach_creative_profiles`** is a `security_invoker` view: active coaches
  only, columns `id, full_name, display_name, job_title, bio,
  location_names` (active locations only). Because it runs with the caller's
  privileges, the RLS on `coaches`, `coach_locations` and `locations` still
  applies; it exposes nothing the caller could not read directly, and it is
  read-only.

## Domain rules (non-negotiable)

- **AI must never invent MOVE coaches** or use unapproved coach photographs.
- **Coach eligibility is checked in code against database records**: active
  status in `coaches` (point-in-time via `coach_status_history`) and, later,
  approved photography. Prompt instructions alone are not enough.
  AI output that names or shows a coach is validated against the registry
  before anyone sees it.
- **AI reads coaches only from `coach_creative_profiles`**, never from
  `coaches`, `coach_internal_notes` or `coach_status_change_reasons`. Internal
  notes and status reasons are never part of AI context.
- **Coach photographs** may be used by AI only when their asset is approved
  for marketing use (enforced in the data layer when photos are added, never
  in prompts).
- **Meta integration is read-only** until a later milestone says otherwise.
- **Any live advertising change requires explicit human approval**, recorded
  in the approval history.
- **Keep version history** for creatives and approvals. Never overwrite or
  hard-delete a past version or decision.

## Database migrations

- **Never edit a migration after it has been applied** to the hosted project.
  Fix forward with a new migration. Build 04's applied file is
  `20261203090000_roles_and_coach_registry.sql` (SHA-256 `407b31c4…edfa`).
- Migrations are applied in the Supabase SQL Editor (the CLI does not know
  about them; see `supabase/README.md` before switching to `db push`). The
  editor runs a file as one transaction; a migration must contain nothing
  that cannot run in a transaction.
- **Every migration establishes its security state itself** instead of
  trusting earlier grants: reset privileges (`revoke all` from `public`,
  `anon`, `authenticated`, table- and column-level, and on functions), grant
  exactly what is intended, then **self-check and abort** on any difference.
  Build 04's self-checks are the template:
  - effective privileges via `has_table_privilege` / `has_column_privilege` /
    `has_function_privilege` (includes PUBLIC and inherited memberships),
    compared in both directions;
  - the **exact** RLS policy set (names, command, PERMISSIVE, roles,
    `USING` / `WITH CHECK` compared against reference policies rendered with
    an empty `search_path`); any extra policy aborts;
  - SECURITY DEFINER functions: expected set only (compared by OID), owned by
    the table owner, `search_path = ''`.
  When a migration adds a table, policy or function, update these lists
  and `supabase/checks/verify_build04.sql` (or its successor) together.
- **SECURITY DEFINER** only when a function must act beyond the caller's
  rights (triggers, `is_admin()`); always `set search_path = ''` with fully
  qualified names, and revoke EXECUTE from API roles unless it is part of the
  API. Functions callers use to change data (`set_coach_status`) are
  SECURITY INVOKER so RLS applies.
- **Supabase default privileges** auto-grant new tables, views and functions
  in `public` to API roles; the reset step must cover every new object.
- **Test before applying:** run `supabase/tests/` (PGlite, Postgres 17) for
  the new migration plus the earlier regression suites; after applying, run
  the matching `supabase/checks/` query in the SQL Editor.

## Development approach

- Work in small, reviewable milestones. Each one leaves the app running.
- Before starting a milestone, explain the approach briefly, then build it.
- Verify in the running app, not only in the build, before calling work done.
- Commit with clear messages describing what changed and why.
