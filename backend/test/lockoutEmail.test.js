// The sign-in response never says an account is locked, so its owner is emailed:
// once per lockout, and never for a closed or disabled account.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import clientAuthRoutes from '../src/routes/clientAuth.js';
import adminRoutes from '../src/routes/admin.js';
import { enqueueEmail } from '../src/lib/email-queue.js';
import db from '../src/db.js';

vi.mock('../src/lib/email-queue.js', async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueEmail: vi.fn(async () => null),
}));

const app = express();
app.use(express.json(), cookieParser());
app.use('/client', clientAuthRoutes);
app.use('/admin', adminRoutes);

async function account(table, { disabled = false } = {}) {
  const email = `le-${crypto.randomUUID()}@example.com`;
  const hash = bcrypt.hashSync('SuperSecret123!', 4);
  const sql =
    table === 'clients'
      ? `INSERT INTO clients (company_name, email, password_hash, email_verified, disabled_at)
         VALUES ('Test Co', $1, $2, TRUE, $3)`
      : `INSERT INTO admin_users (email, password_hash, role, disabled_at)
         VALUES ($1, $2, 'admin', $3)`;
  await db.query(sql, [email, hash, disabled ? new Date() : null]);
  return email;
}

const fail = (plane, email) =>
  request(app).post(`/${plane}/login`).send({ email, password: 'not-the-password' });
const lockEmails = () =>
  vi.mocked(enqueueEmail).mock.calls.filter(([kind]) => kind === 'account-locked');

beforeEach(() => vi.mocked(enqueueEmail).mockClear());

describe.each([
  ['client', 'clients'],
  ['admin', 'admin_users'],
])('%s lockout email', (plane, table) => {
  it('is sent once for a burst of parallel failures', async () => {
    const email = await account(table);
    await Promise.all(Array.from({ length: 8 }, () => fail(plane, email)));
    await fail(plane, email);
    expect(lockEmails()).toHaveLength(1);
    expect(lockEmails()[0][1].email).toBe(email);
  });

  it('is sent again when an expired lock is set anew', async () => {
    const email = await account(table);
    for (let i = 0; i < 6; i++) await fail(plane, email);
    await db.query(`UPDATE ${table} SET locked_until = NOW() - interval '1 day' WHERE email = $1`, [
      email,
    ]);
    await fail(plane, email);
    expect(lockEmails()).toHaveLength(2);
  });

  it('is not sent for a disabled account', async () => {
    const email = await account(table, { disabled: true });
    for (let i = 0; i < 6; i++) await fail(plane, email);
    expect(lockEmails()).toHaveLength(0);
  });
});
