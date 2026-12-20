import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

process.env.SELF_CHECK_RATE_LIMIT_MAX = '3';
process.env.SELF_CHECK_HOST_MAX = '1000';

vi.mock('../src/lib/selfCheck.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    runSelfCheck: vi.fn(async () => ({
      target: {
        host: 'x.example.com',
        emailDomain: 'example.com',
        finalUrl: 'https://x.example.com/',
      },
      checks: [],
      summary: { score: 100, passed: 0, warnings: 0, failed: 0, info: 0 },
      checkedAt: '2026-12-20T00:00:00.000Z',
    })),
  };
});

const { default: selfCheckRoutes } = await import('../src/routes/selfCheck.js');

const app = express();
app.use(express.json());
app.use('/api/self-check', selfCheckRoutes);
const post = (body) => request(app).post('/api/self-check').send(body);

describe('per-visitor limit on /api/self-check', () => {
  it('is not used up by typos or a missing confirmation', async () => {
    for (let i = 0; i < 6; i++) {
      expect((await post({ url: '127.0.0.1', confirmed: true })).body.error).toBe('invalid_target');
      expect((await post({ url: 'example.com' })).body.error).toBe('not_confirmed');
    }
    // The visitor still has their full budget afterwards.
    expect((await post({ url: 'a.example.com', confirmed: true })).status).toBe(200);
  });

  it('stops real scans after the configured number, with a translatable code', async () => {
    expect((await post({ url: 'b.example.com', confirmed: true })).status).toBe(200);
    expect((await post({ url: 'c.example.com', confirmed: true })).status).toBe(200);
    const blocked = await post({ url: 'd.example.com', confirmed: true });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe('rate_limited');
  });
});
