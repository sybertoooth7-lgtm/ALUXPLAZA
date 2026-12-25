# Deploying the Backend to Render + Neon (free)

Replaces the old Railway setup (free trial ended). Total cost: $0.
Downtime trade-off of free tiers: after ~15 minutes without traffic the
API sleeps and the next request takes up to ~50s to wake it.

## Architecture

| Piece       | Service                              | Plan             |
| ----------- | ------------------------------------ | ---------------- |
| Frontend    | Vercel (your current production URL) | Free (unchanged) |
| Backend API | Render web service                   | Free             |
| PostgreSQL  | Neon                                 | Free (0.5 GB)    |

## 1. Create the database (Neon)

1. Sign up at [neon.tech](https://neon.tech) with GitHub (no card).
2. Create a project (any name, e.g. `alux-plaza`).
3. Open the **Connection Details** / dashboard and copy the
   connection string. It looks like:
   `postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`
4. Keep this tab open — you'll paste it into Render next.
   **Treat it like a password** (it contains one).

Neon's default string uses their **pooled** endpoint (`-pooler`), which
is what you want for this app.

## 2. Deploy the backend (Render)

1. Sign up at [render.com](https://render.com) with GitHub (no card).
2. Click this button:

   [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/sybertoooth7-lgtm/ALUXPLAZA)

   (or: Render dashboard → New → Blueprint → pick this repo — it reads
   `render.yaml` from the repo root.)

3. When prompted for environment variables, fill in:
   - **DATABASE_URL** — paste the Neon connection string from step 1.
   - **CORS_ORIGIN** — your live frontend origin, e.g.
     `https://your-project.vercel.app` (comma-separated if there are
     several). The app refuses to boot in production without it.
   - **VERCEL_PREVIEW_ORIGIN_REGEX** — optional. Only needed if you want
     Vercel _preview_ deployments to call the API. Preview hostnames look
     like `<project>-<hash>-<team>.vercel.app`, so they can't be listed in
     `CORS_ORIGIN`; set a regex for your own project/team, anchored with
     `^` and `$` (e.g. `^https://your-project-[a-z0-9]+-your-team\.vercel\.app$`).
     Leave it unset to reject previews — that is the safe default, because
     any matching origin is allowed to send the session cookie.
   - **FRONTEND_URL** — the same origin; used for verification and
     password-reset links in emails.
   - **ADMIN_BOOTSTRAP_EMAIL** — your real email.
   - **ADMIN_BOOTSTRAP_PASSWORD** — a strong password (min 12 chars).
     You'll log into the admin dashboard with these once, then change it
     from Security → Account.
   - `JWT_SECRET` is generated automatically by Render.
4. Click **Apply**. First deploy takes a few minutes. Migrations run
   automatically on boot (`src/db.js` applies `backend/migrations/*.sql`
   in order), and the bootstrap above creates the first admin while the
   users table is still empty.
5. Verify: open `https://alux-plaza-backend.onrender.com/api/health`
   (your exact URL is shown on the service page) → should return
   `{"status":"healthy","db":"up","timestamp":"..."}`.

## 3. Remove the bootstrap variables

Render service page → **Environment** → delete
`ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`.
They are inert once an admin exists (the bootstrap only fires on an
empty `admin_users` table), but removing them is good hygiene since
they contain your login.

## 4. Point the frontend at the new backend

1. Vercel project **Settings → Environment Variables**:
   - Set `VITE_API_BASE_URL` to your Render URL,
     e.g. `https://alux-plaza-backend.onrender.com`
2. Redeploy: **Deployments → ⋯ → Redeploy** (env var changes don't
   apply to already-built bundles).

## 5. Ongoing deploys

Pushes to `main` under `backend/**` run Backend CI, then Render
auto-deploys the new commit (GitHub App integration, no tokens stored
in the repo — the old Railway token flow is gone).

## Checking visitor IPs

Rate limits, IP blocks, failed-login counts, new-device alerts and the Shield
all work from the visitor's IP. Behind Render the app only sees that IP if it
trusts the right number of proxy hops, set by `TRUST_PROXY_HOPS` (default `1`).
Too low and every visitor looks like one of Render's own proxies, so one person
hitting a rate limit locks out everyone. Too high and a visitor can forge their
IP by sending their own `X-Forwarded-For` header. The right number depends on
the proxies in front of the service, so check it once on the live service
instead of assuming:

1. Sign in to the admin dashboard as a **superadmin**, from a real device.
2. In the same browser, open `<backend-url>/api/admin/diagnostics/client-ip`.
3. Compare `detectedIp` with that device's real public IP (search "what is my
   IP" on the same network).
   - **They match** (and `looksInternal` is `false`): leave `TRUST_PROXY_HOPS`
     alone.
   - **A private or Render address** (`looksInternal` is `true`, or an address
     that is not yours): in Render, set `TRUST_PROXY_HOPS` to one higher,
     let it redeploy, and check again.
4. Repeat from a second network, such as mobile data.
5. Re-check after any change to what sits in front of the backend (a custom
   domain, a CDN, a proxy rewrite).

The page also lists the raw `X-Forwarded-For`, `True-Client-IP` and
`CF-Connecting-IP` values it received. If you are unsure, copy that JSON when
asking for help.

## Notes & limits

- **Cold starts**: first request after idle can take ~50s. If that's
  unacceptable, Render paid plans keep the service warm.
- Neon free tier autosuspends the database compute after inactivity;
  it wakes automatically on the next connection (adds a few seconds).
- The admin dashboard is part of the frontend at `<frontend-url>/admin`
  (sign-in at `/admin/login`). The backend serves no admin UI of its own.
- `tools/` Python audit tools need python3 + `requests` on the host;
  Render's native Node runtime doesn't include them, so those admin
  endpoints will report tool-unavailable errors. Everything else works.
