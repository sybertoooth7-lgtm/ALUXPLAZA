// backend/src/config.js
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const isProduction = process.env.NODE_ENV === 'production';
const warnings = [];
const fatalErrors = [];

// JWT Secret validation
const jwtSecret = process.env.JWT_SECRET;
const MIN_SECRET_LENGTH = 32;

if (!jwtSecret) {
  fatalErrors.push('JWT_SECRET is not set. Admin and client login will fail on every request.');
} else if (jwtSecret.length < MIN_SECRET_LENGTH) {
  if (isProduction) {
    fatalErrors.push('JWT_SECRET is shorter than 32 characters. Refusing to start.');
  } else {
    warnings.push('JWT_SECRET is too short. It should be at least 32 characters for security.');
  }
}
if (jwtSecret === 'your-64-char-random-secret-here-change-me' || jwtSecret === 'secret') {
  if (isProduction) {
    fatalErrors.push('JWT_SECRET appears to be a default value. Refusing to start.');
  } else {
    warnings.push('JWT_SECRET appears to be a default value. Please change it to a random string.');
  }
}

// Per-plane signing secrets.
const jwtAdminSecret = process.env.JWT_ADMIN_SECRET || jwtSecret;
const jwtClientSecret = process.env.JWT_CLIENT_SECRET || jwtSecret;
const mfaTokenSecret = process.env.MFA_TOKEN_SECRET || jwtSecret;

if (isProduction) {
  for (const [name, value] of [
    ['JWT_ADMIN_SECRET', process.env.JWT_ADMIN_SECRET],
    ['JWT_CLIENT_SECRET', process.env.JWT_CLIENT_SECRET],
    ['MFA_TOKEN_SECRET', process.env.MFA_TOKEN_SECRET],
  ]) {
    if (!value) {
      fatalErrors.push(`${name} is not set in production. Set distinct 32+ character secrets for each token plane.`);
    } else if (value.length < MIN_SECRET_LENGTH) {
      fatalErrors.push(`${name} is shorter than 32 characters. Refusing to start.`);
    }
  }

  const configured = [jwtAdminSecret, jwtClientSecret, mfaTokenSecret].filter(Boolean);
  if (new Set(configured).size < configured.length) {
    fatalErrors.push('JWT_ADMIN_SECRET, JWT_CLIENT_SECRET, and MFA_TOKEN_SECRET must be distinct values.');
  }
}

if (!isProduction) {
  if (process.env.JWT_ADMIN_SECRET && process.env.JWT_ADMIN_SECRET.length < MIN_SECRET_LENGTH) {
    warnings.push('JWT_ADMIN_SECRET is too short. It should be at least 32 characters.');
  }
  if (process.env.JWT_CLIENT_SECRET && process.env.JWT_CLIENT_SECRET.length < MIN_SECRET_LENGTH) {
    warnings.push('JWT_CLIENT_SECRET is too short. It should be at least 32 characters.');
  }
  if (process.env.MFA_TOKEN_SECRET && process.env.MFA_TOKEN_SECRET.length < MIN_SECRET_LENGTH) {
    warnings.push('MFA_TOKEN_SECRET is too short. It should be at least 32 characters.');
  }
}

// Cookie Secret validation
const cookieSecret = process.env.COOKIE_SECRET || jwtSecret || '';
if (cookieSecret && cookieSecret.length < MIN_SECRET_LENGTH) {
  if (isProduction) {
    fatalErrors.push('COOKIE_SECRET is shorter than 32 characters. Refusing to start.');
  } else {
    warnings.push('COOKIE_SECRET is too short. It should be at least 32 characters for security.');
  }
}

// MFA encryption key
const mfaEncryptionKey = process.env.MFA_ENCRYPTION_KEY || '';
if (!mfaEncryptionKey) {
  if (isProduction) {
    fatalErrors.push('MFA_ENCRYPTION_KEY is not set in production. Set a dedicated 32+ character key.');
  } else {
    warnings.push('MFA_ENCRYPTION_KEY is not set. Falling back to a key derived from JWT_SECRET.');
  }
} else if (mfaEncryptionKey.length < MIN_SECRET_LENGTH) {
  if (isProduction) {
    fatalErrors.push('MFA_ENCRYPTION_KEY is shorter than 32 characters. Refusing to start.');
  } else {
    warnings.push('MFA_ENCRYPTION_KEY is too short. It should be at least 32 characters for security.');
  }
}

if (isProduction && String(process.env.ADMIN_MFA_REQUIRED ?? '').trim().toLowerCase() === 'false') {
  warnings.push('ADMIN_MFA_REQUIRED=false: admin accounts can sign in without two-factor authentication. Remove this variable to enforce it.');
}

// CORS validation
const rawCorsOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

if (isProduction) {
  if (rawCorsOrigins.length === 0) {
    fatalErrors.push("CORS_ORIGIN is not set in production. Set it to your frontend's origin(s), comma-separated.");
  } else {
    const missingScheme = rawCorsOrigins.filter((o) => !/^https?:\/\//.test(o));
    if (missingScheme.length > 0) {
      fatalErrors.push(`CORS_ORIGIN entry is missing scheme (http:// or https://): ${missingScheme.join(', ')}`);
    }
    const nonHttps = rawCorsOrigins.filter((o) => o.startsWith('http://'));
    if (nonHttps.length > 0) {
      warnings.push(`CORS_ORIGIN contains non-HTTPS origins in production: ${nonHttps.join(', ')}`);
    }
  }
}

const corsOrigins = rawCorsOrigins;

function parsePreviewOriginRegex(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const pattern = String(raw).trim();
  if (!pattern.startsWith('^') || !pattern.endsWith('$')) {
    warnings.push('VERCEL_PREVIEW_ORIGIN_REGEX must start with "^" and end with "$" so it matches a whole origin; preview origins will be rejected.');
    return null;
  }
  try {
    return new RegExp(pattern);
  } catch (err) {
    warnings.push(`VERCEL_PREVIEW_ORIGIN_REGEX is not a valid regular expression (${err.message}); preview origins will be rejected.`);
    return null;
  }
}
const vercelPreviewOriginRegex = parsePreviewOriginRegex(process.env.VERCEL_PREVIEW_ORIGIN_REGEX);

if (isProduction && process.env.DB_SSL === 'false') {
  warnings.push('DB_SSL is set to false in production. Database traffic will be unencrypted.');
}

const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');

export function parseTrustProxyHops(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 1;
  const hops = Number(raw);
  if (Number.isInteger(hops) && hops >= 0 && hops <= 5) return hops;
  console.warn(`[config] Invalid TRUST_PROXY_HOPS "${String(raw).slice(0, 20)}"; using 1. Valid: a whole number from 0 to 5.`);
  return 1;
}

if (isProduction && !frontendUrl) {
  warnings.push('FRONTEND_URL is not set. Verification and password-reset emails cannot include a working link.');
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
