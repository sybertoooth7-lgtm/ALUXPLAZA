# Contributing to Alux Plaza

Thanks for taking a look at this project. This document covers how to
get set up locally and what's expected before a PR gets merged.

## Local setup

Follow the [README](README.md#local-setup) for both `backend/` and
`frontend/`. Use Node **24.x** — see the root `.nvmrc` and each
package's `engines` field. If you use `nvm`:

```bash
nvm use
```

## Before you commit

This repo runs Prettier + ESLint automatically via a Husky pre-commit
hook (set up once with `npm install` at the repo root — see the root
`package.json`). It will:

- Auto-fix formatting and lintable issues in whatever you've staged
- **Block the commit outright** if a file has a real lint error (e.g. a
  reference to an undefined variable) it can't auto-fix

If your commit is rejected, read the error — it's telling you about a
real problem, not being pedantic.

## Before you open a PR

These GitHub Actions workflows run on pushes and pull requests against
`main`. Some only run when files in their area change.

- **`ci.yml`** — Prettier format check, ESLint for both packages, frontend
  TypeScript check (`tsc -b`), the backend test suite with coverage (against a
  real Postgres service container), and `npm audit` for both packages.
- **`backend-ci.yml`** (changes under `backend/`) — boots the real server
  against Postgres and smoke-tests it: `/api/health` must report `"db":"up"`,
  then the defense-matrix status, CSRF and the contact form (including
  oversize-body and honeypot checks).
- **`frontend-ci.yml`** (changes under `frontend/`) — a full production build
  (`npm run build`) plus the mocked Playwright suite. A typecheck alone won't
  catch a broken static-asset pipeline; an actual `vite build` will.
- **`e2e-fullstack.yml`** (changes under `frontend/` or `backend/`) — Playwright
  against a real backend and PostgreSQL, with no mocks.
- **`security-invariants.yml`** — runs `scripts/verify-security-hardening.py`,
  a static check (no Node or database needed) that earlier security-hardening
  changes haven't been silently undone by a later refactor.
- **`codeql.yml`** — CodeQL static analysis, also weekly.
- **`gitleaks.yml`** — secret scanning.

All of them need to pass before merging. You can run the main checks locally:

```bash
# Repo root
npm run format:check

# Backend
cd backend
npm run lint
npm test

# Frontend
cd frontend
npm run lint
npx tsc -b
npm run build
npm run test:e2e
```

Use `npx tsc -b`, not `npx tsc --noEmit`: the frontend `tsconfig.json` only
holds project references, so `--noEmit` checks nothing and reports success even
when there are type errors.

## Database migrations

Migrations live in `backend/migrations/` and run automatically on
server boot, or manually via `npm run migrate`. A few conventions to
follow:

- Number them sequentially (`0NN_description.sql`) and never renumber
  or edit a migration that's already been applied anywhere — add a new
  one instead.
- Use `IF NOT EXISTS` / `IF EXISTS` guards so a migration is safe to
  re-run against a database that's already partway there.
- If you're changing a column that existing code reads, check
  `backend/test/` for coverage first — the test suite spins up a real
  Postgres instance and runs every migration against it, so a genuinely
  broken migration will fail CI, not just silently misbehave in prod.

## Security-sensitive changes

If your change touches authentication, session handling, CSRF, rate
limiting, or anything else with security implications, please read
[SECURITY.md](SECURITY.md) first — there's a short list of invariants
this codebase currently relies on (separate client/admin cookies, no
Redis dependency for rate limiting, enumeration-resistant auth
responses, etc.) that are easy to accidentally break while making an
unrelated change.

## Commit style

No strict format required, but a commit message that explains _why_
(not just _what_) is genuinely helpful for anyone debugging this
codebase in six months — including future you.

## Questions

Open an issue, or see [SECURITY.md](SECURITY.md) if it's something
that shouldn't be public yet.
