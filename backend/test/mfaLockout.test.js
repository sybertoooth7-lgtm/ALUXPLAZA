// Wrong MFA codes must all be counted, even in parallel, and lock the account.
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import adminRoutes from '../src/routes/admin.js';
import { computeTOTP, encryptSecret, generateMfaToken } from '../src/lib/mfa.js';
import db from '../src/db.js';

const app = express();
// Each admin gets its own IP, so this file's failures do not get the shared test
// address blocked for other test files.
app.set('trust proxy', 1);
app.use(express.json(), cookieParser());
app.use('/admin', adminRoutes);

const SECRET = 'JBSWY3DPEHPK3PXP';

async function mfaAdmin() {
  const email = `mfa-${crypto.randomUUID()}@example.com`;
  const { rows } = await db.query(
    `INSERT INTO admin_users (email, password_hash, role, mfa_enabled, mfa_secret)
     VALUES ($1, $2, 'admin', TRUE, $3) RETURNING id`,
    [email, bcrypt.hashSync('SuperSecret123!', 4), encryptSecret(SECRET)]
  );
  const ip = `10.${crypto.randomInt(256)}.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  return { id: rows[0].id, ip, mfaToken: generateMfaToken(rows[0].id, email) };
}

const verify = ({ mfaToken, ip }, code) =>
  request(app).post('/admin/mfa/verify').set('X-Forwarded-For', ip).send({ mfaToken, code });
// Not six digits, so it can never match a TOTP code by chance.
const WRONG = 'wrong-code';
const state = async (id) =>
  (await db.query('SELECT failed_login_count, locked_until FROM admin_users WHERE id = $1', [id]))
    .rows[0];

describe('admin MFA lockout', () => {
  it('counts every parallel wrong code, then refuses even the right one', async () => {
    const admin = await mfaAdmin();
    await Promise.all(Array.from({ length: 8 }, () => verify(admin, WRONG)));

    const after = await state(admin.id);
    expect(after.failed_login_count).toBe(8);
    expect(after.locked_until).not.toBeNull();

    const right = await verify(admin, computeTOTP(SECRET, 0));
    expect(right.status).toBe(423);
    expect(right.headers['set-cookie']).toBeUndefined();
  });

  it('answers 401 until the threshold, then 423, and a correct code clears the count', async () => {
    const locked = await mfaAdmin();
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await verify(locked, WRONG)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 423]);

    const ok = await mfaAdmin();
    await verify(ok, WRONG);
    expect((await verify(ok, computeTOTP(SECRET, 0))).status).toBe(200);
    expect((await state(ok.id)).failed_login_count).toBe(0);
  });
});
