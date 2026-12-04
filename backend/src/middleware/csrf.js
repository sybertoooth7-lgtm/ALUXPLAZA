// backend/src/middleware/csrf.js
import { randomBytes, timingSafeEqual } from 'crypto';
import { logger } from '../logger.js';
import { isAllowedOrigin, getAllowedOrigins } from '../lib/origins.js';

const CSRF_COOKIE = 'csrfToken';
const CSRF_HEADER = 'x-csrf-token';

function generateToken() {
  return randomBytes(32).toString('base64url');
}

function validateOrigin(req) {
  const origin = req.headers.origin || req.headers.referer;
  if (!origin) {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      logger.warn({ method: req.method, ip: req.ip, path: req.path }, 'State-changing request without origin or referer');
    }
    return false;
  }

  if (!isAllowedOrigin(origin)) {
    logger.warn(
      { origin, allowed: getAllowedOrigins(), ip: req.ip, path: req.path },
      'CSRF origin validation failed'
    );
    return false;
  }
  return true;
}

export function setCsrfCookie(req, res, next) {
  let token = req.cookies?.[CSRF_COOKIE];
  if (!token || token.length < 32) {
    token = generateToken();
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      maxAge: 24 * 60 * 60 * 1000,
      path: '/',
    });
  }
  req.csrfToken = token;
  next();
}

export function verifyCsrfToken(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  if (!validateOrigin(req)) {
    return res.status(403).json({ error: 'CSRF validation failed: origin or referer required' });
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER];

  if (!cookieToken || !headerToken) {
    logger.warn(
      { hasCookie: !!cookieToken, hasHeader: !!headerToken, ip: req.ip, path: req.path },
      'CSRF token missing'
    );
    return res.status(403).json({ error: 'CSRF token missing' });
  }

  try {
    const cookieBuf = Buffer.from(cookieToken, 'base64url');
    const headerBuf = Buffer.from(headerToken, 'base64url');
    if (cookieBuf.length !== headerBuf.length || !timingSafeEqual(cookieBuf, headerBuf)) {
      logger.warn({ ip: req.ip, path: req.path, mismatch: 'token_mismatch' }, 'CSRF token validation failed');
      return res.status(403).json({ error: 'Invalid CSRF token' });
    }
  } catch (err) {
    logger.warn({ ip: req.ip, path: req.path, error: err.message }, 'CSRF token parsing error');
    return res.status(403).json({ error: 'Invalid CSRF token' });
  }

  next();
}

export function rotateCsrfToken(res) {
  const token = generateToken();
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
  return token;
}

export function refreshCsrfToken(req, res, next) {
  req.csrfToken = rotateCsrfToken(res);
  next();
}
