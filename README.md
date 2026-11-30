# MOVE Creative Studio

Internal creative and marketing operations application for **MOVE Private
Fitness**. It will bring campaign planning, AI-assisted creative, the coach
registry, the asset library, approvals and advertising performance into one
place.

> **Status: Build 02.** The app shell, Supabase connection and sign-in are in
> place. Every section is still a placeholder. No AI or third-party
> integrations yet.

## Getting started

Requirements: Node.js 20.9 or later, npm, and access to the MOVE Creative
Studio Supabase project.

```bash
npm install
cp .env.example .env.local   # then fill in the two Supabase values
npm run dev
```

Where to find the values, in the Supabase Dashboard for the project:

- `NEXT_PUBLIC_SUPABASE_URL`: Project Settings → Data API → Project URL
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings → API Keys →
  Publishable key (the legacy `anon` key also works)

Never use the secret / `service_role` key in this file.

Open <http://localhost:3000>. You'll be sent to `/login`. Accounts are
created by an administrator in Supabase (Authentication → Users). Database
migrations and how to apply them are described in
[`supabase/README.md`](supabase/README.md).

## Scripts

| Command | What it does |
| ------- | ------------ |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate route types and run the TypeScript compiler |

## Tech stack

- [Next.js 16](https://nextjs.org) (App Router) and TypeScript
- [Tailwind CSS v4](https://tailwindcss.com)
- [Supabase](https://supabase.com) (Postgres, Auth, Row Level Security)
- Planned: Anthropic Claude API, Vercel, object storage (to be evaluated),
  Canva Connect, Meta Marketing API (read-only)

## Sections

Dashboard · Campaigns · Creative Studio · Asset Library · Coaches · Brand
Intelligence · Approvals · Settings

Navigation is defined in [`src/config/navigation.ts`](src/config/navigation.ts).

## Contributing

Project vision, structure, coding conventions and security rules are in
[`CLAUDE.md`](CLAUDE.md). Read it before making changes.

This is a private, internal project.
