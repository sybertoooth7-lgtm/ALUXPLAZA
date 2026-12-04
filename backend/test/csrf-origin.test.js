import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(__dirname, '..');

const PROBE = `
const { verifyCsrfToken } = await import('./src/middleware/csrf.js');
const token = 'a'.repeat(43);
const cases = JSON.parse(process.env.PROBE_CASES);
const out = {};
for (const item of cases) {
  out[item.name] = await new Promise((resolve) => {
    const headers = { 'x-csrf-token': token, ...(item.origin ? { origin: item.origin } : {}), ...(item.referer ? { referer: item.referer } : {}) };
    const req = { method: 'POST', headers, cookies: { csrfToken: token }, ip: '127.0.0.1', path: '/api/x' };
    const res = { status(c) { this.c = c; return this; }, json() { resolve(this.c); } };
    verifyCsrfToken(req, res, () => resolve('pass'));
  });
}
console.log('RESULT:' + JSON.stringify(out));
`;

function probe(env, cases) {
  const stdout = execFileSync('node', ['--input-type=module', '-e', PROBE], {
    cwd: backendRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      JWT_SECRET: 'x'.repeat(48),
      PROBE_CASES: JSON.stringify(cases),
      ...env,
    },
    encoding: 'utf8',
    stdio: 'pipe',
  });
  const line = stdout.split('\n').find((l) => l.startsWith('RESULT:'));
  return JSON.parse(line.slice('RESULT:'.length));
}

const PROD = 'https://jinarous.vercel.app';

describe('CSRF origin check uses the same allowlist as CORS', () => {
  it('accepts an allowed Origin', () => {
    expect(probe({ CORS_ORIGIN: PROD }, [{ name: 'allowed', origin: PROD }]).allowed).toBe('pass');
  });

  it('accepts an allowed Referer', () => {
    expect(probe({ CORS_ORIGIN: PROD }, [{ name: 'referer', referer: PROD + '/client/login' }]).referer).toBe('pass');
  });

  it('rejects mutations with no Origin or Referer', () => {
    expect(probe({ CORS_ORIGIN: PROD }, [{ name: 'missing' }]).missing).toBe(403);
  });

  it('rejects foreign origins', () => {
    expect(probe({ CORS_ORIGIN: PROD }, [{ name: 'evil', origin: 'https://evil.example.com' }]).evil).toBe(403);
  });

  it('rejects an unparseable Origin', () => {
    expect(probe({ CORS_ORIGIN: PROD }, [{ name: 'null', origin: 'null' }]).null).toBe(403);
  });

  it('does not let an unanchored preview pattern widen the allowlist', () => {
    const pattern = '^https://jinarous-[a-z0-9]+-example-team\\.vercel\\.app$';
    const cases = [{ name: 'lookalike', origin: 'https://jinarous-abc123-example-team.vercel.app.evil.com' }];
    expect(probe({ CORS_ORIGIN: PROD, VERCEL_PREVIEW_ORIGIN_REGEX: pattern }, cases).lookalike).toBe(403);
  });
});
