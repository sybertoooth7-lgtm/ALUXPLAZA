# Alux Plaza

A cybersecurity consultancy platform for SMEs in East Africa, grounded in NIST SP 800-61, PCI DSS, and the Kenya Data Protection Act 2019.

[![CI](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/ci.yml/badge.svg)](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/ci.yml)
[![CodeQL](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/codeql.yml/badge.svg)](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/codeql.yml)
[![Secret scanning](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/gitleaks.yml/badge.svg)](https://github.com/sybertoooth7-lgtm/ALUXPLAZA/actions/workflows/gitleaks.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![Admin dashboard](docs/screenshots/admin-dashboard.png)
_Admin dashboard mockup with sample data; it does not show real client data._

## Product and stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS, React Router.
- **Backend:** Node.js 24, Express 5 (ESM), PostgreSQL. Admin and client sessions use separate JWT cookies; CSRF protection and PostgreSQL-backed rate limiting are included.
- **Production deployment:** Vercel frontend, Render backend, Neon PostgreSQL. See [RENDER_SETUP.md](RENDER_SETUP.md).
- **API contract:** [backend/openapi.yaml](backend/openapi.yaml).

The client portal supports account verification, password reset, compliance tracking, risk-score sharing, and session management. The admin dashboard supports client administration, contact triage, and security operations. The repository also contains consultancy methodologies in `docs/` and standalone audit tools in `tools/`.

## Repository map

```text
backend/       Express API, SQL migrations, PostgreSQL-backed tests, OpenAPI spec
frontend/      React client/admin UI, browser tests, build and deployment config
docs/          Consultancy methodologies, operational guidance, templates, screenshots
tools/         Standalone Python and Node audit/security utilities
scripts/       Repository setup and operational verification scripts
.claude/       Claude Code project guidance and commands
.opencode/     OpenCode plugin/configuration surface
.github/       CI, security scanning, dependency and contribution configuration
```

Root-level Docker Compose files support local and self-managed deployments; `render.yaml` configures the current Render backend. `backend/railway.json` is retained as a legacy deployment descriptor, not the documented production path. `alux-plaza-update.zip` and `MANIFEST.sha256` are distribution artifacts; `apply-and-verify.sh` is a helper for applying that bundle to a local clone. They are separate from the normal app build and deploy flow.

## Local development

Use Node.js 24.x (`.nvmrc`). To prepare dependencies and environment files, see the setup helper; it installs packages and runs migrations, so ensure PostgreSQL is available and the backend environment is configured first.

```bash
npm install
npm run setup
npm run dev
```

Alternatively, run each package directly:

```bash
# Backend: configure backend/.env with DATABASE_URL, JWT_SECRET and CORS_ORIGIN
cd backend
npm ci
npm run migrate
npm run create-admin
npm run dev

# In another terminal, from the repository root:
cd frontend
npm ci
VITE_API_BASE_URL=http://localhost:3001 npm run dev
```

`VITE_API_BASE_URL` is required for a production frontend build. The backend test suite uses a disposable PostgreSQL database and requires a role with `CREATEDB` privileges; set `TEST_DATABASE_URL` if needed.

## Checks

```bash
npm run lint --prefix backend
npm test --prefix backend
npm run lint --prefix frontend
npm run build --prefix frontend
npm run test:e2e --prefix frontend
```

## Documentation

- [Backend guide](backend/README.md)
- [Production deployment on Render + Neon](RENDER_SETUP.md)
- [Contribution and migration guidelines](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
- [Architecture diagram](docs/architecture-diagram.svg)
- [Service methodologies and operations docs](docs/)

The client language selector and English/Swahili starter translations are available in the frontend. The selector changes the saved preference; translation coverage across all screens is still in progress.
