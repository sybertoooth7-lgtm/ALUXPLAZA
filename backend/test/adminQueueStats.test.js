import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';

const mockGetQueueStats = vi.fn();
const mockIsDisabled = vi.fn();

vi.mock('../src/lib/email-queue.js', () => ({
  getQueueStats: (...args) => mockGetQueueStats(...args),
  isEmailQueueDisabled: () => mockIsDisabled(),
}));

import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import adminRoutes from '../src/routes/admin.js';
import db from '../src/db.js';

import jwt from 'jsonwebtoken';
import { config } from '../src/config.js';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/admin', adminRoutes);
  return app;
}

// requireAuth re-reads the admin's role from the DB, so the token's `sub` must be
// a real admin_users row (a hard-coded id of 1 only works by accident).
let adminId;

beforeAll(async () => {
  const email = `queue-stats-${crypto.randomUUID()}@example.com`;
  const hash = bcrypt.hashSync('irrelevant-for-this-test', 10);
  const result = await db.query(
    'INSERT INTO admin_users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id',
    [email, hash, 'admin']
  );
  adminId = result.rows[0].id;
});

function adminCookie() {
  const token = jwt.sign(
    {
      sub: adminId,
      email: 'admin@example.com',
      jti: crypto.randomUUID(),
      role: 'admin',
      type: 'admin_access',
    },
    config.jwtAdminSecret,
    { expiresIn: '2h' }
  );
  return `adminToken=${token}`;
}

describe('GET /api/admin/queue-stats', () => {
  let app;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildApp();
  });

  it('returns 401 without a session', async () => {
    const res = await request(app).get('/api/admin/queue-stats');
    expect(res.status).toBe(401);
    expect(mockGetQueueStats).not.toHaveBeenCalled();
  });

  it('reports disabled when the queue is off', async () => {
    mockIsDisabled.mockReturnValue(true);
    const res = await request(app).get('/api/admin/queue-stats').set('Cookie', adminCookie());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ disabled: true });
    expect(mockGetQueueStats).not.toHaveBeenCalled();
  });

  it('returns counts when the queue is running', async () => {
    mockIsDisabled.mockReturnValue(false);
    mockGetQueueStats.mockResolvedValue([
      { queuedCount: 3, activeCount: 1, failedCount: 2, totalCount: 40 },
    ]);
    const res = await request(app).get('/api/admin/queue-stats').set('Cookie', adminCookie());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      disabled: false,
      queuedCount: 3,
      activeCount: 1,
      failedCount: 2,
      totalCount: 40,
    });
  });

  it('defaults missing counts to 0', async () => {
    mockIsDisabled.mockReturnValue(false);
    mockGetQueueStats.mockResolvedValue([{}]);
    const res = await request(app).get('/api/admin/queue-stats').set('Cookie', adminCookie());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      disabled: false,
      queuedCount: 0,
      activeCount: 0,
      failedCount: 0,
      totalCount: 0,
    });
  });

  it('returns 500 when the stats query throws', async () => {
    mockIsDisabled.mockReturnValue(false);
    mockGetQueueStats.mockRejectedValue(new Error('db down'));
    const res = await request(app).get('/api/admin/queue-stats').set('Cookie', adminCookie());
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to load queue stats' });
  });
});
