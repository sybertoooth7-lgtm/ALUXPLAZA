import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(__dirname, '..');

function runNodeWithEnv(env) {
  try {
    const output = execFileSync(
      'node',
      ['-e', "import('./src/config.js').then(() => console.log('CONFIG_OK'))"],
      { cwd: backendRoot, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }
    );
    return { code: 0, output };
  } catch (err) {
    return { code: err.status, output: (err.stdout || '') + (err.stderr || '') };
  }
}

const strong = {
  JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
  JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
  JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
  MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
  COOKIE_SECRET: 'cookie-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
  MFA_ENCRYPTION_KEY: 'encryption-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
};

describe('config.js fail-fast validation', () => {
  it('exits non-zero in production with no JWT_SECRET or CORS_ORIGIN set', () => {
    const { code, output } = runNodeWithEnv({ NODE_ENV: 'production', JWT_SECRET: '', CORS_ORIGIN: '' });
    expect(code).not.toBe(0);
    expect(output).toMatch(/JWT_SECRET is not set/);
    expect(output).toMatch(/CORS_ORIGIN is not set/);
  });

  it('exits non-zero in production with JWT_SECRET set but CORS_ORIGIN missing', () => {
    const { code, output } = runNodeWithEnv({ NODE_ENV: 'production', ...strong, CORS_ORIGIN: '' });
    expect(code).not.toBe(0);
    expect(output).toMatch(/CORS_ORIGIN is not set/);
  });

  it('exits non-zero in production with a short JWT_SECRET', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production', ...strong, JWT_SECRET: 'short', CORS_ORIGIN: 'https://example.com',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/JWT_SECRET is shorter than 32 characters/);
  });

  it('exits non-zero in production when a per-plane secret is missing', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production', JWT_ADMIN_SECRET: '', CORS_ORIGIN: 'https://example.com',
      JWT_SECRET: strong.JWT_SECRET,
      JWT_CLIENT_SECRET: strong.JWT_CLIENT_SECRET,
      MFA_TOKEN_SECRET: strong.MFA_TOKEN_SECRET,
      COOKIE_SECRET: strong.COOKIE_SECRET,
      MFA_ENCRYPTION_KEY: strong.MFA_ENCRYPTION_KEY,
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/JWT_ADMIN_SECRET is not set/);
  });

  it('starts successfully in production with complete strong configuration', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production', ...strong, CORS_ORIGIN: 'https://example.com',
    });
    expect(code).toBe(0);
    expect(output).toMatch(/CONFIG_OK/);
  });

  it('does not require CORS_ORIGIN outside of production', () => {
    const { code, output } = runNodeWithEnv({ NODE_ENV: 'development', JWT_SECRET: strong.JWT_SECRET, CORS_ORIGIN: '' });
    expect(code).toBe(0);
  });

  it('rejects a CORS_ORIGIN missing the scheme', () => {
    const { code, output } = runNodeWithEnv({ NODE_ENV: 'production', ...strong, CORS_ORIGIN: 'aluxplaza.com' });
    expect(code).not.toBe(0);
    expect(output).toMatch(/missing scheme/);
  });

  it('strips a trailing slash from CORS_ORIGIN', () => {
    const output = execFileSync('node', ['-e', "import('./src/config.js').then(m => console.log(JSON.stringify(m.config.corsOrigins)))"], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', ...strong, CORS_ORIGIN: 'https://aluxplaza.com/' },
      encoding: 'utf8',
    });
    expect(JSON.parse(output.trim())).toEqual(['https://aluxplaza.com']);
  });

  it('rejects an unanchored VERCEL_PREVIEW_ORIGIN_REGEX', () => {
    const { stdout, stderr } = spawnSync('node', ['-e', "import('./src/config.js').then(m => console.log(JSON.stringify({ re: m.config.vercelPreviewOriginRegex })))"], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', ...strong, CORS_ORIGIN: 'https://aluxplaza.com', VERCEL_PREVIEW_ORIGIN_REGEX: 'https://[a-z0-9-]+-team\\.vercel\\.app' },
      encoding: 'utf8',
    });
    expect(stderr).toMatch(/must start with "\^" and end with "\$"/);
    expect(JSON.parse(stdout.trim()).re).toBeNull();
  });

  it('keeps an anchored VERCEL_PREVIEW_ORIGIN_REGEX', () => {
    const { stdout } = spawnSync('node', ['-e', "import('./src/config.js').then(m => console.log(JSON.stringify({ re: m.config.vercelPreviewOriginRegex && m.config.vercelPreviewOriginRegex.source })))"], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: 'production', ...strong, CORS_ORIGIN: 'https://aluxplaza.com', VERCEL_PREVIEW_ORIGIN_REGEX: '^https://[a-z0-9-]+-team\\.vercel\\.app$' },
      encoding: 'utf8',
    });
    const re = new RegExp(JSON.parse(stdout.trim()).re);
    expect(re.test('https://abc-123-team.vercel.app')).toBe(true);
    expect(re.test('https://abc-123-team.vercel.app.evil.tld')).toBe(false);
  });
});
