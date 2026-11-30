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
| Later | Auth + Supabase, coach registry, asset library, AI, approvals, Canva, Meta | Not started |

Update this table when a milestone lands.

## Stack

- **Next.js 16** (App Router, `src/` directory, Turbopack, `cacheComponents` on)
- **TypeScript** (strict)
- **Tailwind CSS v4** (CSS-first config in `src/app/globals.css`, no `tailwind.config`)
- Planned: Supabase (Postgres, Auth, RLS), Anthropic Claude API, Vercel,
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
    (app)/                Route group for the authenticated application
      layout.tsx          Wraps every section in <AppShell>
      <section>/page.tsx  One folder per navigation section
  components/
    layout/               App shell, sidebar, page header
    ui/                   Reusable presentational components
    icons/                In-house SVG icons
  config/
    navigation.ts         Single source of truth for nav sections
```

Add these folders when a milestone first needs them, not before:

- `src/lib/` — framework-agnostic helpers, and clients such as `lib/supabase/`
  and `lib/ai/` (server-only)
- `src/features/<domain>/` — domain logic, server actions and components for
  one domain (`coaches`, `assets`, `campaigns`, `approvals`…) when it outgrows
  its route folder
- `supabase/migrations/` — SQL migrations, including RLS policies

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

## Security requirements

These apply from the first line of code that touches data or secrets.

- **Secrets stay on the server.** API keys (Anthropic, Supabase service role,
  Canva, Meta, storage) are read only in server code: server components, route
  handlers, server actions. Never prefix them with `NEXT_PUBLIC_`. Never import
  them into a `"use client"` file. Mark server-only modules with
  `import "server-only"`.
- **AI calls are server-side only.** The browser never calls the Anthropic API
  directly.
- **Supabase RLS on every table.** Enable RLS when a table is created and add
  explicit policies. Never rely on client-side checks for authorisation. The
  service-role key is never used in code that handles a user's request unless
  it is unavoidable and documented.
- **Environment files** (`.env*`) are git-ignored. Keep a committed
  `.env.example` with variable names only, no values, once variables exist.
- **Validate input** at every server boundary (route handlers, server actions).

## Domain rules (non-negotiable)

- **AI must never invent MOVE coaches** or use unapproved coach photographs.
- **Coach eligibility is checked in code against database records**: active
  status and approved photography. Prompt instructions alone are not enough.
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
