// backend/src/middleware/clientAuth.js
// Client authentication with hardened token validation separate from admin auth.
// Mirrors admin auth (backend/src/middleware/auth.js) but issues a separate cookie
// and requires `role: 'client'` claim, so a stolen client token can't be replayed
// against admin routes (and vice versa) even though both are signed with the same JWT_SECRET.

import jwt from 'jsonwebtoken';
import db from '../db.js';
import { config } from '../config.js';
import { logger } from '../logger.js';

const MAX_TOKEN_AGE_SECONDS = 24 * 60 * 60; // 24 hours

// Both functions below throw on database errors. A caller must never treat a
// failed write as a revocation, or a failed lookup as "not revoked".
export async function blocklistClientToken(jti, expiresAt) {
  if (!jti) return;
  await db.query(
    `INSERT INTO token_blocklist (jti, expires_at) VALUES ($1, $2) ON CONFLICT (jti) DO NOTHING`,
    [jti, expiresAt]
  );
}

async function isBlocklisted(jti) {
  if (!jti) return false;
  // Expired rows are ignored, so the cleanup job can delete them safely.
  const result = await db.query(
    'SELECT 1 FROM token_blocklist WHERE jti = $1 AND expires_at > NOW()',
    [jti]
  );
  return result.rows.length > 0;
}

export async function requireClientAuth(req, res, next) {
  const token = req.cookies?.clientToken || req.headers.authorization?.replace('Bearer ', '');

  if (!token) {
    logger.warn({ ip: req.ip, path: req.path }, '[clientAuth] No token provided');
    return res.status(401).json({ error: 'Unauthorized: No token provided' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtClientSecret, { algorithms: ['HS256'] });
  } catch (err) {
    logger.warn({ ip: req.ip, error: err.message }, '[clientAuth] Token verification failed');
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
  }

  // Verify the token claims are well-formed
  if (!decoded.sub || !decoded.role) {
    logger.warn(
      { ip: req.ip, sub: decoded.sub, role: decoded.role },
      '[clientAuth] Token claims incomplete'
    );
    return res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }

  // Check token age against policy maximum
  const now = Math.floor(Date.now() / 1000);
  const issuedAt = decoded.iat || decoded.exp - 60 * 60;
  if (now - issuedAt > MAX_TOKEN_AGE_SECONDS) {
    logger.warn(
      { ip: req.ip, sub: decoded.sub, age: now - issuedAt },
      '[clientAuth] Token exceeds max age policy'
    );
    return res.status(401).json({ error: 'Unauthorized: Token too old' });
  }

  // Only a full client access token may pass. The explicit type check also
  // rejects an MFA challenge token or any other signed token from this plane.
  if (decoded.type !== 'client_access' || decoded.role !== 'client') {
    logger.warn(
      { ip: req.ip, sub: decoded.sub, role: decoded.role, type: decoded.type },
      '[clientAuth] Wrong token type used'
    );
    return res.status(401).json({ error: 'Unauthorized: Wrong token type' });
  }

  // Token was explicitly revoked. Fail closed: if that cannot be checked, the
  // token is not accepted.
  let revoked;
  try {
    revoked = Boolean(decoded.jti) && (await isBlocklisted(decoded.jti));
  } catch (err) {
    logger.error(
      { error: err.message, sub: decoded.sub, jti: decoded.jti },
      '[clientAuth] Blocklist check failed'
    );
    return res.status(503).json({ error: 'Service temporarily unavailable. Please try again.' });
  }
  if (revoked) {
    logger.warn(
      { ip: req.ip, sub: decoded.sub, jti: decoded.jti },
      '[clientAuth] Revoked token used'
    );
    return res.status(401).json({ error: 'Unauthorized: Token has been revoked' });
  }

  // Verify the client account still exists
  try {
    const { rows } = await db.query('SELECT email, disabled_at FROM clients WHERE id = $1', [
      decoded.sub,
    ]);
    if (rows.length === 0) {
      logger.warn({ ip: req.ip, sub: decoded.sub }, '[clientAuth] Client account no longer exists');
      return res.status(401).json({ error: 'Unauthorized: Account no longer exists' });
    }
    const client = rows[0];
    // A disabled (closed) account can never use a token, however recently or
    // long ago it was issued. This used to compare disabled_at with the token's
    // issue time the wrong way round, so a token issued BEFORE the account was
    // disabled kept working until it expired.
    if (client.disabled_at) {
      logger.warn(
        { ip: req.ip, sub: decoded.sub, disabledAt: client.disabled_at },
        '[clientAuth] Disabled account used'
      );
      return res.status(401).json({ error: 'Unauthorized: Account has been disabled' });
    }
  } catch (err) {
    logger.error({ error: err.message, sub: decoded.sub }, '[clientAuth] Failed to verify account');
    return res.status(500).json({ error: 'Internal server error' });
  }

  req.token = token;
  req.client = decoded;
  next();
}
