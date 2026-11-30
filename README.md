# MOVE Creative Studio

Internal creative and marketing operations application for **MOVE Private
Fitness**. It will bring campaign planning, AI-assisted creative, the coach
registry, the asset library, approvals and advertising performance into one
place.

> **Status: Build 01 (foundation).** The app shell and navigation are in
> place, and every section is a placeholder. No data, authentication, AI or
> third-party integrations yet.

## Getting started

Requirements: Node.js 20.9 or later, and npm.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. It redirects to `/dashboard`.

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
- Planned: Supabase, Anthropic Claude API, Vercel, object storage (to be
  evaluated), Canva Connect, Meta Marketing API (read-only)

## Sections

Dashboard · Campaigns · Creative Studio · Asset Library · Coaches · Brand
Intelligence · Approvals · Settings

Navigation is defined in [`src/config/navigation.ts`](src/config/navigation.ts).

## Contributing

Project vision, structure, coding conventions and security rules are in
[`CLAUDE.md`](CLAUDE.md). Read it before making changes.

This is a private, internal project.
