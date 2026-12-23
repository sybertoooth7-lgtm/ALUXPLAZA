// backend/src/config.js
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const isProduction = process.env.NODE_ENV === 'production';
const warnings = [];
const fatalErrors = [];

// JWT Secret validation
// No dev fallback secret: a hardcoded 'dev-secret-change-me' is a real risk
// if NODE_ENV is ever accidentally unset on a deployed container, since the
// app would boot silently with a publicly-known secret. Always require a
// real value, in every environment.
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  fatalErrors.push('JWT_SECRET is not set. Admin and client login will fail on every request.');
}
if (jwtSecret && jwtSecret.length < 32) {
  const message = 'JWT_SECRET is too short. It must be at least 32 characters for security.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}
if (jwtSecret === 'your-64-char-random-secret-here-change-me' || jwtSecret === 'secret') {
  const message =
    'JWT_SECRET appears to be a default or publicly known value. Please replace it with a random secret.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}

// Per-plane signing secrets. One shared key means a leak in any token plane
// (admin session, client session, or the short-lived MFA challenge) lets the
// holder mint tokens for every other plane. The fallback preserves existing
// deployments that only set JWT_SECRET, but production should set all three.
const jwtAdminSecret = process.env.JWT_ADMIN_SECRET || jwtSecret;
const jwtClientSecret = process.env.JWT_CLIENT_SECRET || jwtSecret;
const mfaTokenSecret = process.env.MFA_TOKEN_SECRET || jwtSecret;

if (isProduction) {
  const missing = [
    ['JWT_ADMIN_SECRET', process.env.JWT_ADMIN_SECRET],
    ['JWT_CLIENT_SECRET', process.env.JWT_CLIENT_SECRET],
    ['MFA_TOKEN_SECRET', process.env.MFA_TOKEN_SECRET],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    fatalErrors.push(
      `${missing.join(', ')} not set: those token planes fall back to JWT_SECRET. Set distinct 32+ character secrets so one leaked key cannot mint tokens for another plane.`
    );
  }
  const configured = [jwtAdminSecret, jwtClientSecret, mfaTokenSecret].filter(Boolean);
  if (new Set(configured).size < configured.length) {
    fatalErrors.push(
      'JWT_ADMIN_SECRET, JWT_CLIENT_SECRET, and MFA_TOKEN_SECRET must differ from each other; at least two planes share a signing key.'
    );
  }
}
if (process.env.JWT_ADMIN_SECRET && process.env.JWT_ADMIN_SECRET.length < 32) {
  const message = 'JWT_ADMIN_SECRET is too short. It must be at least 32 characters.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}
if (process.env.JWT_CLIENT_SECRET && process.env.JWT_CLIENT_SECRET.length < 32) {
  const message = 'JWT_CLIENT_SECRET is too short. It must be at least 32 characters.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}
if (process.env.MFA_TOKEN_SECRET && process.env.MFA_TOKEN_SECRET.length < 32) {
  const message = 'MFA_TOKEN_SECRET is too short. It must be at least 32 characters.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}

// Cookie Secret validation
const cookieSecret = process.env.COOKIE_SECRET || jwtSecret || '';
if (cookieSecret && cookieSecret.length < 32) {
  warnings.push('COOKIE_SECRET is too short. It should be at least 32 characters for security.');
}

// MFA encryption key — deliberately separate from JWT_SECRET. A signing
// key and an encryption key should never be the same secret (if one ever
// leaks, the other stays safe). Falls back to deriving from JWT_SECRET via
// HKDF (not the old raw-SHA256 scheme) if not set, so MFA still works
// without a second secret configured, but a dedicated key is strongly
// recommended — see the warning below.
const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY || '';
if (!mfaEncryptionKey) {
  warnings.push(
    'MFA_ENCRYPTION_KEY is not set. Falling back to a key derived from JWT_SECRET — set a dedicated MFA_ENCRYPTION_KEY (32+ random bytes) so a leaked JWT_SECRET cannot also decrypt stored MFA secrets.'
  );
} else if (mfaEncryptionKey.length < 32) {
  const message = 'MFA_ENCRYPTION_KEY is too short. It must be at least 32 characters.';
  if (isProduction) fatalErrors.push(message);
  else warnings.push(message);
}

// Mandatory admin MFA is on unless ADMIN_MFA_REQUIRED is exactly "false".
if (
  isProduction &&
  String(process.env.ADMIN_MFA_REQUIRED ?? '')
    .trim()
    .toLowerCase() === 'false'
) {
  warnings.push(
    'ADMIN_MFA_REQUIRED=false: admin accounts can sign in without two-factor authentication. Remove this variable to enforce it.'
  );
}

// CORS validation
// CORS_ORIGIN is required in production — without it, the browser silently
// blocks every request from the real frontend, which is a confusing,
// hard-to-diagnose way for the whole site to go down. Fail loudly at boot
// instead. A trailing slash is stripped rather than left as a value that
// can never match a real Origin header (browsers never send one).
const rawCorsOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

if (isProduction) {
  if (rawCorsOrigins.length === 0) {
    fatalErrors.push(
      "CORS_ORIGIN is not set in production. Set it to your frontend's origin(s), comma-separated."
    );
  } else {
    const missingScheme = rawCorsOrigins.filter((o) => !/^https?:\/\//.test(o));
    if (missingScheme.length > 0) {
      fatalErrors.push(
        `CORS_ORIGIN entry is missing scheme (http:// or https://): ${missingScheme.join(', ')}`
      );
    }
    const nonHttps = rawCorsOrigins.filter((o) => o.startsWith('http://'));
    if (nonHttps.length > 0) {
      warnings.push(`CORS_ORIGIN contains non-HTTPS origins in production: ${nonHttps.join(', ')}`);
    }
  }
}

const corsOrigins = rawCorsOrigins;

// Optional wildcard for Vercel preview deployments, whose hostnames cannot be
// enumerated in advance. Deliberately opt-in and environment-supplied: the
// previous hardcoded value named a team slug the project owner does not
// control, and any unclaimed Vercel team slug can be registered by someone
// else. Whatever pattern is set here is also trusted with cookies (CORS
// credentials), so it must be anchored (^...$) and describe only hosts you
// control; an unanchored pattern is rejected below.
function parsePreviewOriginRegex(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const pattern = String(raw).trim();
  // The whole origin must match, not a substring. An unanchored pattern such
  // as `https://.*\.vercel\.app` also matches `https://x.vercel.app.evil.tld`,
  // and this allowlist decides which origins may send session cookies. Config
  // cannot tell whether the missing anchors were intentional, so it refuses
  // rather than silently trusting more hosts than the pattern appears to name.
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) {
    warnings.push(
      'VERCEL_PREVIEW_ORIGIN_REGEX must start with "^" and end with "$" so it matches a whole origin; preview origins will be rejected.'
    );
    return null;
  }
  if (
    pattern.includes('|') ||
    !pattern.startsWith('^https://') ||
    !pattern.endsWith('\\.vercel\\.app$')
  ) {
    warnings.push(
      'VERCEL_PREVIEW_ORIGIN_REGEX must be an HTTPS-only Vercel hostname pattern with no alternation; preview origins will be rejected.'
    );
    return null;
  }
  try {
    return new RegExp(pattern);
  } catch (err) {
    warnings.push(
      `VERCEL_PREVIEW_ORIGIN_REGEX is not a valid regular expression (${err.message}); preview origins will be rejected.`
    );
    return null;
  }
}
const vercelPreviewOriginRegex = parsePreviewOriginRegex(process.env.VERCEL_PREVIEW_ORIGIN_REGEX);

if (isProduction && process.env.DB_SSL === 'false') {
  warnings.push('DB_SSL is set to false in production. Database traffic will be unencrypted.');
}

// Used to build the links inside verification/password-reset emails
// (see buildLink() in clientAuth.js) and to pin those links' hostname in
// lib/email.js's isSafeLink() check. Not fatal if unset — those emails
// already no-op without RESEND_API_KEY/FROM_EMAIL — but a loud warning is
// worth it since a missing value means every such email silently contains
// no working link, or gets silently refused by isSafeLink.
const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');

/**
 * How many reverse proxies sit between the internet and this app, i.e. how many
 * hops of X-Forwarded-For to trust when working out req.ip (which rate limits,
 * IP blocks, login alerts and the Shield all key on).
 *
 * Too LOW and every visitor looks like the host's proxy (one shared IP, so one
 * rate-limit bucket and one ban for everyone). Too HIGH and a visitor can forge
 * their IP by adding their own X-Forwarded-For header. Unset or invalid gives 1.
 * GET /api/admin/diagnostics/client-ip shows what the host actually sends.
 */
export function parseTrustProxyHops(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 1;
  const hops = Number(raw);
  if (Number.isInteger(hops) && hops >= 0 && hops <= 5) return hops;
  console.warn(
    `[config] Invalid TRUST_PROXY_HOPS "${String(raw).slice(0, 20)}"; using 1. Valid: a whole number from 0 to 5.`
  );
  return 1;
}
if (isProduction && !frontendUrl) {
  warnings.push(
    'FRONTEND_URL is not set. Verification and password-reset emails cannot include a working link.'
  );
}

if (warnings.length > 0) {
  console.warn('[config] Security warnings:');
  warnings.forEach((w) => console.warn(`  - ${w}`));
}

if (fatalErrors.length > 0) {
  console.error('[config] Refusing to start:\n');
  fatalErrors.forEach((e) => console.error(`  - ${e}`));
  process.exit(1);
}

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  isProduction,
  jwtSecret,
  jwtAdminSecret,
  jwtClientSecret,
  mfaTokenSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '2h',
  cookieSecret,
  mfaEncryptionKey,
  corsOrigins,
  vercelPreviewOriginRegex,
  frontendUrl,
  trustProxyHops: parseTrustProxyHops(process.env.TRUST_PROXY_HOPS),
  adminBootstrapEmail: process.env.ADMIN_BOOTSTRAP_EMAIL,
  adminBootstrapPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD,
  dbSsl: isProduction && process.env.DB_SSL !== 'false',
};
