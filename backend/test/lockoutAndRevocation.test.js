// Regression tests: parallel failed logins are all counted, and a session
// revocation that fails changes nothing, so it can be retried.
import { beforeEach, describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import clientAuthRoutes from '../src/routes/clientAuth.js';
import clientSessionRoutes from '../src/routes/clientSessions.js';
import adminRoutes from '../src/routes/admin.js';
import adminClientsRoutes from '../src/routes/adminClients.js';
import db from '../src/db.js';

const app = express();
app.use(express.json(), cookieParser());
app.use('/client', clientAuthRoutes);
app.use('/sessions', clientSessionRoutes);
app.use('/admin', adminRoutes);
app.use('/admin-clients', adminClientsRoutes);

beforeEach(async () => {
  await db.query('DELETE FROM shield_counters');
  await db.query('DELETE FROM blocked_ips');
});

const PASSWORD = 'SuperSecret123!';

async function account(plane) {
  const email = `lr-${crypto.randomUUID()}@example.com`;
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const sql =
    plane === 'client'
      ? `INSERT INTO clients (company_name, email, password_hash, email_verified)
         VALUES ('Test Co', $1, $2, TRUE) RETURNING id`
      : `INSERT INTO admin_users (email, password_hash, role)
         VALUES ($1, $2, 'admin') RETURNING id`;
  const { rows } = await db.query(sql, [email, hash]);
  return { id: rows[0].id, email };
}

const login = (plane, email, password) =>
  request(app).post(`/${plane}/login`).send({ email, password });

describe.each([
  ['client', 'clients'],
  ['admin', 'admin_users'],
])('%s lockout with parallel guesses', (plane, table) => {
  it('counts every failure and locks the account', async () => {
    const { id, email } = await account(plane);
    await Promise.all(Array.from({ length: 8 }, () => login(plane, email, 'not-the-password')));
    const { rows } = await db.query(
      `SELECT failed_login_count, locked_until FROM ${table} WHERE id = $1`,
      [id]
    );
    expect(rows[0].failed_login_count).toBe(8);
    expect(rows[0].locked_until).not.toBeNull();
    await db.query('DELETE FROM shield_counters');
    await db.query('DELETE FROM blocked_ips');
    expect((await login(plane, email, PASSWORD)).status).toBe(401);
  });
});

// A real database failure that affects only the blocklist write.
async function withFailingBlocklist(fn) {
  await db.query(`CREATE OR REPLACE FUNCTION test_fail_blocklist() RETURNS trigger
    AS $$ BEGIN RAISE EXCEPTION 'blocklist write failed'; END $$ LANGUAGE plpgsql`);
  await db.query(`CREATE TRIGGER test_fail_blocklist BEFORE INSERT ON token_blocklist
    FOR EACH ROW EXECUTE FUNCTION test_fail_blocklist()`);
  try {
    return await fn();
  } finally {
    await db.query('DROP TRIGGER test_fail_blocklist ON token_blocklist');
    await db.query('DROP FUNCTION test_fail_blocklist()');
  }
}

async function twoSessions() {
  const { id, email } = await account('client');
  const signIn = async () => {
    const res = await login('client', email, PASSWORD);
    return res.headers['set-cookie'].find((c) => c.startsWith('clientToken=')).split(';')[0];
  };
  const first = await signIn();
  const second = await signIn();
  const { jti } = JSON.parse(Buffer.from(second.split('.')[1], 'base64url'));
  return { id, first, second, jti };
}

const me = (cookie) => request(app).get('/client/me').set('Cookie', [cookie]);

describe('session revocation is all or nothing', () => {
  it('client revoking one session can retry after a failure', async () => {
    const { first, second, jti } = await twoSessions();
    const revoke = () => request(app).post(`/sessions/${jti}/revoke`).set('Cookie', [first]);

    await withFailingBlocklist(async () => expect((await revoke()).status).toBe(500));
    expect((await revoke()).status).toBe(200);
    expect((await me(second)).status).toBe(401);
    expect((await me(first)).status).toBe(200);
  });

  it('admin revoke-all can retry after a failure', async () => {
    const { id, first, second } = await twoSessions();
    const admin = await account('admin');
    const signIn = await login('admin', admin.email, PASSWORD);
    const adminCookie = signIn.headers['set-cookie'].find((c) => c.startsWith('adminToken='));
    const revokeAll = () =>
      request(app)
        .post(`/admin-clients/${id}/sessions/revoke-all`)
        .set('Cookie', [adminCookie.split(';')[0]]);

    await withFailingBlocklist(async () => expect((await revokeAll()).status).toBe(500));
    const retry = await revokeAll();
    expect(retry.status).toBe(200);
    expect(retry.body.revokedCount).toBe(2);
    expect((await me(first)).status).toBe(401);
    expect((await me(second)).status).toBe(401);
  });
});
