import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// The limits are read when the modules load, so they are set before importing.
process.env.SELF_CHECK_HOST_MAX = '2';
process.env.SELF_CHECK_MAX_CONCURRENT = '2';
process.env.SELF_CHECK_RATE_LIMIT_MAX = '1000'; // per-visitor cap is tested in selfCheckIpLimit.test.js

vi.mock('../src/lib/selfCheck.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, runSelfCheck: vi.fn() };
});

const { runSelfCheck, SelfCheckError } = await import('../src/lib/selfCheck.js');
const { default: selfCheckRoutes } = await import('../src/routes/selfCheck.js');

const okResult = {
  target: { host: 'example.com', emailDomain: 'example.com', finalUrl: 'https://example.com/' },
  checks: [],
  summary: { score: 100, passed: 0, warnings: 0, failed: 0, info: 0 },
  checkedAt: '2026-12-20T00:00:00.000Z',
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/self-check', selfCheckRoutes);
  return app;
}

let counter = 0;
const uniqueHost = () => `site${Date.now()}${counter++}.example.com`;
const post = (app, body) => request(app).post('/api/self-check').send(body);

beforeEach(() => {
  runSelfCheck.mockReset();
  runSelfCheck.mockResolvedValue(okResult);
});

describe('POST /api/self-check', () => {
  it('returns the scan result for a confirmed, valid site', async () => {
    const host = uniqueHost();
    const res = await post(buildApp(), { url: host, confirmed: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, result: okResult });
    // The scanner receives the normalised host, never the raw input.
    expect(runSelfCheck).toHaveBeenCalledWith(host);
  });

  it('requires the ownership confirmation', async () => {
    const res = await post(buildApp(), { url: uniqueHost() });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('not_confirmed');
    const res2 = await post(buildApp(), { url: uniqueHost(), confirmed: 'true' });
    expect(res2.body.error).toBe('not_confirmed');
    expect(runSelfCheck).not.toHaveBeenCalled();
  });

  it.each(['127.0.0.1', 'localhost', 'https://example.com:8080', 'http://[::1]/', '', 42, null])(
    'rejects target %j before any scan starts',
    async (url) => {
      const res = await post(buildApp(), { url, confirmed: true });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_target');
      expect(runSelfCheck).not.toHaveBeenCalled();
    }
  );

  it('handles a missing body without crashing', async () => {
    const res = await request(buildApp()).post('/api/self-check');
    expect(res.status).toBe(400);
  });

  it.each([
    ['blocked_target', 400],
    ['unresolvable', 422],
    ['unreachable', 502],
    ['timeout', 504],
  ])('maps %s to HTTP %i with a fixed message', async (code, status) => {
    runSelfCheck.mockRejectedValue(new SelfCheckError(code, 'connect ECONNREFUSED 10.1.2.3:443'));
    const res = await post(buildApp(), { url: uniqueHost(), confirmed: true });
    expect(res.status).toBe(status);
    expect(res.body.error).toBe(code);
    // Low-level error text (addresses, ports) must never reach the response.
    expect(JSON.stringify(res.body)).not.toMatch(/10\.1\.2\.3|ECONNREFUSED/);
  });

  it('turns an unexpected error into a generic 500 without leaking it', async () => {
    runSelfCheck.mockRejectedValue(new Error('secret internal detail /var/app/db'));
    const res = await post(buildApp(), { url: uniqueHost(), confirmed: true });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('internal');
    expect(JSON.stringify(res.body)).not.toContain('secret internal detail');
  });

  it('limits repeated scans of the same site, but not other sites', async () => {
    const app = buildApp();
    const host = uniqueHost();
    expect((await post(app, { url: host, confirmed: true })).status).toBe(200);
    // "www." and a full URL are the same target for the limit's purposes only
    // when they normalise to the same host, so use the identical host here.
    expect((await post(app, { url: `https://${host}/page`, confirmed: true })).status).toBe(200);
    const third = await post(app, { url: host, confirmed: true });
    expect(third.status).toBe(429);
    expect(third.body.error).toBe('target_rate_limited');
    expect((await post(app, { url: uniqueHost(), confirmed: true })).status).toBe(200);
  });

  it('does not let invalid requests use up a site budget', async () => {
    const app = buildApp();
    for (let i = 0; i < 5; i++) {
      const res = await post(app, { url: '127.0.0.1', confirmed: true });
      expect(res.body.error).toBe('invalid_target');
    }
  });

  it('caps how many scans run at once and recovers afterwards', async () => {
    const app = buildApp();
    const releases = [];
    runSelfCheck.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(() => resolve(okResult));
        })
    );

    const a = post(app, { url: uniqueHost(), confirmed: true }).then((r) => r);
    const b = post(app, { url: uniqueHost(), confirmed: true }).then((r) => r);
    // Wait until both scans are actually in flight.
    while (releases.length < 2) await new Promise((r) => setTimeout(r, 10));

    const third = await post(app, { url: uniqueHost(), confirmed: true });
    expect(third.status).toBe(503);
    expect(third.body.error).toBe('busy');

    releases.forEach((release) => release());
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);

    runSelfCheck.mockResolvedValue(okResult);
    expect((await post(app, { url: uniqueHost(), confirmed: true })).status).toBe(200);
  });
});
