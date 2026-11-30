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
| Later | Coach registry UI, asset library and uploads, roles/admin writes, AI, approvals, Canva, Meta | Not started |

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
  migrations/             SQL migrations, including RLS policies
  checks/                 Read-only verification queries for the live project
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
| `profiles` | One per auth user, created by trigger. Users read only their own row. |
| `locations` | MOVE branches. `country_code` is ISO 3166-1 alpha-2 (`MY`, `TH`). Name unique per country. |
| `coaches` | **Authoritative coach registry.** `status` is `active` or `inactive`. |
| `coach_locations` | Many-to-many: coaches can work at several locations. |
| `coach_status_history` | Append-only, written by trigger on every coach create/status change. `coach_was_active(coach_id, at)` answers point-in-time eligibility. |
| `assets` | Metadata only (`storage_path` reference, no uploads yet). `status`: `draft`, `approved`, `archived`. |
| `activity_log` | Append-only audit trail written by triggers on the tables above. Not exposed through the API. |

- **Deactivate or archive, never delete.** Foreign keys block deleting coaches
  and linked locations; history must survive.
- **Access today:** signed-in users can read the registry and asset tables;
  nobody can write through the API. Data is edited in the Supabase dashboard
  until a roles/admin milestone adds controlled writes.
- **Audit and history are enforced by the database**, not app code. New
  tables that matter for auditing get the `log_activity` trigger. Never log
  secrets, tokens or auth data.
- Every new table: RLS on, `revoke all` from `anon` and `authenticated`, then
  grant only what its policies allow. Verify with a query like
  `supabase/checks/verify_build03.sql`.

## Domain rules (non-negotiable)

- **AI must never invent MOVE coaches** or use unapproved coach photographs.
- **Coach eligibility is checked in code against database records**: active
  status in `coaches` (point-in-time via `coach_status_history`) and, later,
  approved photography. Prompt instructions alone are not enough.
  AI output that names or shows a coach is validated against the registry
  before anyone sees it.
- **Meta integration is read-only** until a later milestone says otherwise.
- **Any live advertising change requires explicit human approval**, recorded
  in the approval history.
- **Keep version history** for creatives and approvals. Never overwrite or
  hard-delete a past version or decision.

## Development approach

- Work in small, reviewable milestones. Each one leaves the app running.
- Before starting a milestone, explain the approach briefly, then build it.
- Verify in the running app, not only in the build, before calling work done.
- Commit with clear messages describing what changed and why.
