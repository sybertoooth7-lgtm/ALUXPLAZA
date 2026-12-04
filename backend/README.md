# Alux Plaza — Backend

Node.js 24 / Express 5 (ESM) API backed by PostgreSQL. It provides public contact and verification endpoints, client accounts and compliance data, admin authentication and operations, the Shield request-scanning middleware, and a durable email queue (`pg-boss`). PostgreSQL is required; there is no SQLite fallback.

## Local setup

From the repository root, use Node 24.x (`.nvmrc`). Or run the package commands below:

```bash
cd backend
cp .env.example .env
# Set DATABASE_URL, JWT_SECRET and CORS_ORIGIN in backend/.env
npm ci
npm run migrate
npm run create-admin
npm run dev
```

`npm start` starts the production process. Migrations also run on boot. The initial admin can alternatively be bootstrapped with `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`; remove both variables after the first login. The frontend is a separate Vite application under `frontend/`.

## Tests and lint

```bash
npm run lint
npm test
npm run test:nodb
```

The main Vitest suite uses a disposable PostgreSQL database per test file (`backend/test/setup.js`); the database role needs `CREATEDB`. Set `TEST_DATABASE_URL` to select the server used for test databases. `test:nodb` runs tests that do not require PostgreSQL.

## Deployment

**Current production path:** Render web service plus managed PostgreSQL (Neon is the documented option). The service blueprint is [`render.yaml`](../render.yaml); follow [RENDER_SETUP.md](../RENDER_SETUP.md) for environment variables, initial admin setup, frontend configuration, and IP/proxy verification. Render deploys from the `backend/` root directory.

`backend/railway.json` remains in the repository as a legacy Railway descriptor. Railway is not the documented or supported current production setup; use `render.yaml` and the Render guide unless you intentionally maintain a separate Railway deployment.

For self-managed Docker, see the root `docker-compose.yml` and `docker-compose.prod.yml`. The production Compose file binds the API to loopback and expects a TLS-terminating reverse proxy in front of it; review its environment requirements before using it.

## Security and operations notes

- Admin and client JWTs use separate cookies and authentication middleware; non-GET API requests require the CSRF double-submit token.
- Passwords are bcrypt-hashed. Login paths use account lockout and enumeration-resistant responses.
- Helmet configures security headers and the API restricts browser origins through `CORS_ORIGIN`.
- Structured JSON logs use Pino. Sentry (`SENTRY_DSN`) and alert webhooks (`ALERT_WEBHOOK_URL`) are optional.
- Use `GET /api/health/deep` for uptime checks that should verify database connectivity; `/api/health` is the lightweight health endpoint.
- `GET /api/admin/queue-stats` reports email queue health to an authenticated admin.
- See [`backend/openapi.yaml`](openapi.yaml) for the API contract and [`SECURITY.md`](../SECURITY.md) for vulnerability reporting.
