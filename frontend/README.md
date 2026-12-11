# Alux Plaza — Frontend

React single-page app for Alux Plaza: the public marketing site, the client
portal (`/client/*`) and the admin dashboard (`/admin/*`). It talks to the
Express API in [`../backend`](../backend/README.md).

## Stack

- React 19, TypeScript, Vite 7, React Router 7
- Tailwind CSS 3 with CSS-variable design tokens, `next-themes` for dark/light
- GSAP for section animation
- `vite-plugin-pwa` (installable app, app-shell cache only — API calls always
  go to the network)
- Sentry (`@sentry/react`), enabled only when `VITE_SENTRY_DSN` is set
- Playwright for end-to-end tests

## Local development

Use Node **24.x** (see the root `.nvmrc`).

```bash
cd frontend
npm install
cp .env.example .env     # VITE_API_BASE_URL=http://localhost:3001
npm run dev              # http://localhost:3000
```

Start the backend first (see the backend README) so the API is reachable on
port 3001. `VITE_API_BASE_URL` must be the backend **origin only** — no
trailing `/api`; the app appends `/api/...` itself.

## Environment variables

| Variable            | Required         | Purpose                                                         |
| ------------------- | ---------------- | --------------------------------------------------------------- |
| `VITE_API_BASE_URL` | Production build | Backend origin, e.g. `https://alux-plaza-backend.onrender.com`  |
| `VITE_SENTRY_DSN`   | No               | Frontend error tracking; blank disables it                      |
| `SENTRY_AUTH_TOKEN` | No               | Build-time source-map upload (maps are only generated when set) |

`VITE_*` values are embedded into the bundle at build time. Changing one in
Vercel needs a new deployment before it takes effect.

## Scripts

| Command                      | What it does                                                            |
| ---------------------------- | ----------------------------------------------------------------------- |
| `npm run dev`                | Vite dev server on port 3000                                            |
| `npm run build`              | Checks env, generates PWA icons, type-checks (`tsc -b`), builds `dist/` |
| `npm run preview`            | Serves the production build locally                                     |
| `npm run lint`               | ESLint                                                                  |
| `npm run test:e2e`           | Playwright suite with the API mocked (`e2e/`)                           |
| `npm run test:e2e:fullstack` | Playwright against a real backend and PostgreSQL (`e2e-fullstack/`)     |

Type-check with `npx tsc -b`. Plain `tsc --noEmit` does not work here: the root
`tsconfig.json` only holds project references, so it checks nothing and exits
0 even when there are type errors.

## Project layout

```
src/
  pages/        Route-level pages (public, client portal, admin)
  sections/     Marketing-site sections (hero, services, contact, …)
  components/   Shared components, layouts, error boundary, theme toggle
  lib/          API base URL, CSRF helper, Sentry setup, utilities
  hooks/        Custom hooks
public/         robots.txt, sitemap.xml (PWA icons are generated, see below)
scripts/        check-env.js — build-time environment guard
```

Routes are declared in `src/App.tsx`; every page except the home page is
lazy-loaded.

## PWA icons

The three icon files named in the web app manifest (`pwa-192x192.png`,
`pwa-512x512.png`, `pwa-maskable-512x512.png`) are not committed. `npm run
build` runs `generate-pwa-icons.js`, which writes them into `public/` before
Vite runs, so a fresh checkout builds with working icons. To regenerate them by
hand: `node generate-pwa-icons.js`.

## Deployment

The frontend deploys to Vercel from this directory (`vercel.json` sets the
build command, the security headers and the SPA rewrite). The build fails in
production if `VITE_API_BASE_URL` is missing — see `scripts/check-env.js`.
`nginx.conf` and the `Dockerfile` are for self-hosting the built app.
