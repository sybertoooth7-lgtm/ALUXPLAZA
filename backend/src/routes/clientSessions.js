// backend/src/routes/clientSessions.js
// Client-facing: list and revoke their own active sessions.

import { Router } from 'express';
import db from '../db.js';
import { requireClientAuth } from '../middleware/clientAuth.js';

const router = Router();

router.get('/', requireClientAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT jti, ip_address, user_agent, expires_at, created_at
       FROM client_sessions
       WHERE client_id = $1 AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [req.client.sub]
    );

    const sessions = rows.map((r) => ({
      jti: r.jti,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      isCurrent: r.jti === req.client.jti,
    }));

    res.json({ sessions });
  } catch (err) {
    console.error('[clientSessions] Failed to list sessions:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:jti/revoke', requireClientAuth, async (req, res) => {
  const { jti } = req.params;
  if (jti === req.client.jti) {
    return res.status(400).json({ error: 'Use /logout to end your current session.' });
  }

  try {
    // One statement, so the session is only removed if its token is blocked too.
    // A failure changes nothing and the client can retry.
    const result = await db.query(
      `WITH gone AS (
         DELETE FROM client_sessions WHERE jti = $1 AND client_id = $2
         RETURNING jti, expires_at
       ), blocked AS (
         INSERT INTO token_blocklist (jti, expires_at) SELECT jti::uuid, expires_at FROM gone
         ON CONFLICT (jti) DO NOTHING
       )
       SELECT jti FROM gone`,
      [jti, req.client.sub]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found or already expired.' });
    }
    res.json({ success: true, message: 'Session revoked.' });
  } catch (err) {
    console.error('[clientSessions] Failed to revoke session:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
