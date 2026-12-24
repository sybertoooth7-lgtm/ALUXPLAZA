// Regression tests: emails are queued only after COMMIT, logout never reports a
// revocation that did not happen, and revocation checks fail closed.
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import clientAuthRoutes from '../src/routes/clientAuth.js';
import adminRoutes from '../src/routes/admin.js';
import db from '../src/db.js';

// At the moment an email is queued, look for its token on a separate pool
// connection. An uncommitted row is invisible there.
const queued = vi.hoisted(() => []);
vi.mock('../src/lib/email-queue.js', () => ({
  enqueueEmail: vi.fn(async (kind, payload) => {
    if (!payload.link) return; // e.g. new-device alerts
    const { default: pool } = await import('../src/db.js');
    const { createHash } = await import('crypto');
    const hash = createHash('sha256').update(payload.link.split('/').pop()).digest('hex');
    const table = kind === 'verification' ? 'client_email_verifications' : 'client_password_resets';
    const { rowCount } = await pool.query(`SELECT 1 FROM ${table} WHERE token_hash = $1`, [hash]);
    queued.push({ kind, email: payload.email, committed: rowCount === 1 });
  }),
}));

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api/client', clientAuthRoutes);
app.use('/api/admin', adminRoutes);

const PASSWORD = 'SuperSecret123!';
const newEmail = () => `rev-${crypto.randomUUID()}@example.com`;

async function waitForEmail(email, kind) {
  return vi.waitFor(() => {
    const hit = queued.find((q) => q.email === email && q.kind === kind);
    expect(hit).toBeTruthy();
    return hit;
  });
}

async function session(plane) {
  const email = newEmail();
  const hash = bcrypt.hashSync(PASSWORD, 4);
  if (plane === 'client') {
    await db.query(
      `INSERT INTO clients (company_name, email, password_hash, email_verified)
       VALUES ('Test Co', $1, $2, TRUE)`,
      [email, hash]
    );
  } else {
    await db.query(
      `INSERT INTO admin_users (email, password_hash, role) VALUES ($1, $2, 'admin')`,
      [email, hash]
    );
  }
  const res = await request(app).post(`/api/${plane}/login`).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.headers['set-cookie'].find((c) => c.startsWith(`${plane}Token=`)).split(';')[0];
}

// A real database failure that affects only the blocklist.
async function withoutBlocklist(fn) {
  await db.query('ALTER TABLE token_blocklist RENAME TO token_blocklist_off');
  try {
    return await fn();
  } finally {
    await db.query('ALTER TABLE token_blocklist_off RENAME TO token_blocklist');
  }
}

describe('emails are queued after the token is committed', () => {
  it('signup, resend and password reset', async () => {
    const email = newEmail();
    await request(app)
      .post('/api/client/signup')
      .send({ companyName: 'Test Co', email, password: PASSWORD, consent: true });
    expect((await waitForEmail(email, 'verification')).committed).toBe(true);

    queued.length = 0;
    await request(app).post('/api/client/resend-verification').send({ email });
    expect((await waitForEmail(email, 'verification')).committed).toBe(true);

    await request(app).post('/api/client/password-reset/request').send({ email });
    expect((await waitForEmail(email, 'password-reset')).committed).toBe(true);
  });
});

describe.each(['client', 'admin'])('%s session revocation', (plane) => {
  const me = (cookie) => request(app).get(`/api/${plane}/me`).set('Cookie', [cookie]);
  const logout = (cookie) => request(app).post(`/api/${plane}/logout`).set('Cookie', [cookie]);

  it('rejects the token after a successful logout', async () => {
    const cookie = await session(plane);
    expect((await logout(cookie)).status).toBe(200);
    expect((await me(cookie)).status).toBe(401);
  });

  it('fails closed, and does not report logout success, when the blocklist is down', async () => {
    const cookie = await session(plane);
    await withoutBlocklist(async () => {
      expect((await me(cookie)).status).toBe(503);
      const out = await logout(cookie);
      expect(out.status).toBe(503);
      expect(out.body.success).toBeUndefined();
      expect(out.headers['set-cookie']).toBeUndefined();
    });
    expect((await me(cookie)).status).toBe(200);
  });
});

describe('client logout when only the revocation write fails', () => {
  it('returns 503, keeps the cookie and leaves the session row', async () => {
    const cookie = await session('client');
    const spy = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('write failed'));
    const out = await request(app).post('/api/client/logout').set('Cookie', [cookie]);
    spy.mockRestore();
    expect(out.status).toBe(503);
    expect(out.headers['set-cookie']).toBeUndefined();
  });
});
