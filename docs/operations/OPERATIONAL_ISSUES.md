# Alux Plaza operational issues runbook

## Purpose

This read-only audit helps investigate three operational concerns:

1. Files that appear again after they were deleted.
2. Render backend deployment and health status.
3. Whether `VITE_API_BASE_URL` is listed for the linked Vercel project's **Production** environment.

It reports evidence and blockers. It does not delete files, deploy, edit settings, or automatically retry failed operations.

## Files included

- `scripts/ops-audit.sh` — read-only audit script.
- `docs/operations/OPERATIONAL_ISSUES.md` — this runbook.

## Run from Git Bash (Windows), WSL, macOS, or Linux

From the repository root:

```bash
bash scripts/ops-audit.sh
```

It writes `ops-audit-report.txt` in the repository root (the file is listed in `.gitignore`, so it will not be committed by accident). Review the report before sharing it; it may include repository metadata and the public health endpoint's response text. It does not intentionally print the Render API key or environment variable values.

## Git: investigate reappearing deletions

The audit checks these repository-relative paths, plus the shorter `components/...`, `hooks/...` and `src/...` variants of the three UI files in case a copy lands in the wrong directory:

- `PATCH_GUIDE.pdf`
- `VERIFICATION_REPORT.docx`
- `env.example` (repo root; the real file is `backend/.env.example`)
- `frontend/info.md`
- `frontend/src/components/ui/carousel.tsx`
- `frontend/src/components/ui/sidebar.tsx`
- `frontend/src/hooks/use-mobile.ts`

As of a fresh checkout of `main` on 2026-12-11, `PATCH_GUIDE.pdf`, `VERIFICATION_REPORT.docx`, `env.example`, `carousel.tsx`, `sidebar.tsx` and `use-mobile.ts` are gone. `frontend/info.md` had come back even though the changelog records it as removed, which is the same pattern: additions and edits land, deletions do not.

The output includes tracked status, working-tree status, local branch information, remotes, and recent local history. If a file is tracked and its deletion is not committed, a checkout, reset, branch switch, or sync can restore it. If the deletion is committed but a merge or another branch reintroduces it, inspect the listed commit history and the branch that was merged. If it is untracked and reappears, inspect generators, scripts, editor sync, and other tooling.

The audit cannot prove which process recreated a file unless the relevant event is present in Git history or logs.

### Making a deletion stick

A file copied out of a working folder or removed in an editor is not a deletion until Git records it:

```bash
git rm path/to/file          # stages the deletion (use `git rm -r` for a folder)
git status                   # the file must be listed under "deleted:"
git commit -m "Remove path/to/file"
git push
```

Afterwards, pull a fresh copy (or open the file on GitHub) and confirm the path is gone. If it is back after a later sync, run the audit and read the history for that path before deleting it again.

## Render checks

The backend is deployed on Render at `https://alux-plaza-backend.onrender.com`. Its health route is `GET /api/health`: it runs a cached `SELECT 1` against Postgres and returns `200` with `{"status":"healthy","db":"up",...}`, or `503` with `{"status":"unhealthy","db":"down",...}` when the database is unreachable. Set the URL for the current terminal session:

```bash
export RENDER_HEALTH_URL="https://alux-plaza-backend.onrender.com/api/health"
```

The backend runs on Render's free plan (see `RENDER_SETUP.md`): after about 15 minutes without traffic it sleeps, and the next request can take up to about 50 seconds to wake it. A suspended service will not answer at all. A failure here is therefore not proof of a code problem; check the service state in the Render dashboard.

To query Render service metadata, create or use a Render API key and take the service ID from the Render dashboard, then set:

```bash
export RENDER_API_KEY="your-key-in-your-terminal-only"
export RENDER_SERVICE_ID="srv-xxxxxxxx"
```

Then run the script. Do not commit credentials, add them to `.env.example`, or paste them into the report. The API metadata query reports whether the service is suspended, but it does not replace checking the latest deploy in the Render dashboard or reviewing deploy logs.

## Vercel check

Install and authenticate the Vercel CLI, then link the **`frontend/`** directory to the Vercel project (`cd frontend && vercel link`); `vercel.json` lives there. The script runs `vercel env ls production` from `frontend/`. If you linked a different directory, set `VERCEL_PROJECT_DIR` to it before running the script.

The script checks only whether `VITE_API_BASE_URL` appears in the Production environment listing. It deliberately does not print variable values. Confirm the value privately in Vercel Project Settings → Environment Variables. It must be the backend origin only, for example `https://alux-plaza-backend.onrender.com`, with no trailing `/api`, because the app appends `/api/...` to it.

Vite embeds `VITE_*` values into the frontend bundle at build time. After changing the variable, trigger a new deployment; changing the setting alone does not update an already-built bundle. Also check Preview separately if preview deployments are expected to work.

If `frontend/dist` exists (after `cd frontend && npm run build`), the script also scans it for `http://localhost` and `127.0.0.1` URLs and prints only the matching URLs. A match inside the react chunk is expected: react-router's bundled code contains an internal `http://localhost` fallback. The scan does not prove the intended production URL is embedded.

## Manual verification checklist

- [ ] Review the report; note every `ERROR`, `WARNING`, `BLOCKED`, and `NOT CHECKED`.
- [ ] Confirm each file deletion is committed (`git status` shows nothing pending) on the intended branch before switching branches or syncing.
- [ ] Compare Render's latest deployment status and logs with the expected commit.
- [ ] Confirm `GET /api/health` returns `200` with `"db":"up"`.
- [ ] Verify `VITE_API_BASE_URL` in Vercel Production without exposing its value.
- [ ] Redeploy only after the configuration is corrected.
- [ ] Verify browser network requests target the expected API and that CORS and authentication work.

## Validation status

Validated on 2026-12-11 against a fresh checkout of `main`:

- `bash -n scripts/ops-audit.sh` passes, and the script runs to completion inside a Git checkout (it exits with an error outside one).
- Section 1 reports tracked, present and history status for each path above, and flags `frontend/info.md` when it is present.
- The health check works against a local stub that returns the real `/api/health` response shape.
- The `dist` scan finds `frontend/dist`.

Not validated, because they need credentials or network access the test environment did not have: the Render API call and the `vercel env ls` call. Run the script once with real credentials and compare its output with the Render and Vercel dashboards before relying on those two sections.
