import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(__dirname, '..');

// config.js calls process.exit(1) on invalid config, which would kill the
// test runner itself if imported in-process. We test it the same way it
// actually runs in production: as a real child process with a real
// environment, and check the real exit code/stderr.
function runNodeWithEnv(env) {
  try {
    const output = execFileSync(
      'node',
      ['-e', "import('./src/config.js').then(() => console.log('CONFIG_OK'))"],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          ...env,
        },
        encoding: 'utf8',
        stdio: 'pipe',
      }
    );
    return { code: 0, output };
  } catch (err) {
    return { code: err.status, output: (err.stdout || '') + (err.stderr || '') };
  }
}

describe('config.js fail-fast validation', () => {
  it('exits non-zero in production with no JWT_SECRET or CORS_ORIGIN set', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: '',
      CORS_ORIGIN: '',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/JWT_SECRET is not set/);
    expect(output).toMatch(/CORS_ORIGIN is not set/);
  });

  it('exits non-zero in production with JWT_SECRET set but CORS_ORIGIN missing (the original footgun)', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: '',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/CORS_ORIGIN is not set/);
  });

  it('starts successfully in production with both JWT_SECRET and CORS_ORIGIN set', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: 'https://example.com',
      JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
    });
    expect(code).toBe(0);
    expect(output).toMatch(/CONFIG_OK/);
  });

  it('rejects short JWT secrets in production', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'too-short',
      CORS_ORIGIN: 'https://example.com',
      JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/JWT_SECRET is too short/);
  });

  it('rejects the public placeholder JWT secret in production', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'your-64-char-random-secret-here-change-me',
      CORS_ORIGIN: 'https://example.com',
      JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/default or publicly known value/);
  });

  it('rejects missing or shared per-plane JWT secrets in production', () => {
    const missing = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: 'https://example.com',
      JWT_ADMIN_SECRET: '',
      JWT_CLIENT_SECRET: '',
      MFA_TOKEN_SECRET: '',
    });
    expect(missing.code).not.toBe(0);
    expect(missing.output).toMatch(/fall back to JWT_SECRET/);

    const shared = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: 'https://example.com',
      JWT_ADMIN_SECRET: 'shared-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      JWT_CLIENT_SECRET: 'shared-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
      MFA_TOKEN_SECRET: 'shared-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
    });
    expect(shared.code).not.toBe(0);
    expect(shared.output).toMatch(/must differ from each other/);
  });

  it('does not require CORS_ORIGIN outside of production (local dev stays convenient)', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'development',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: '',
    });
    expect(code).toBe(0);
    expect(output).toMatch(/CONFIG_OK/);
  });

  it('rejects a CORS_ORIGIN missing the http(s):// scheme (a common real deployment mistake)', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: 'aluxplaza.com', // missing scheme - would never match a real Origin header
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/missing scheme/);
  });

  it('strips a trailing slash from CORS_ORIGIN rather than leaving a value that can never match', () => {
    const output = execFileSync(
      'node',
      [
        '-e',
        "import('./src/config.js').then(m => console.log(JSON.stringify(m.config.corsOrigins)))",
      ],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
          CORS_ORIGIN: 'https://aluxplaza.com/',
          JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
        },
        encoding: 'utf8',
      }
    );
    expect(JSON.parse(output.trim())).toEqual(['https://aluxplaza.com']);
  });

  // The preview allowlist is trusted with session cookies. An unanchored
  // pattern matches a suffix-confusion host (…vercel.app.evil.tld), so it is
  // rejected outright rather than used with a wider meaning than intended.
  it('rejects an unanchored VERCEL_PREVIEW_ORIGIN_REGEX', () => {
    const { stdout, stderr } = spawnSync(
      'node',
      [
        '-e',
        "import('./src/config.js').then(m => console.log(JSON.stringify({ re: m.config.vercelPreviewOriginRegex })))",
      ],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
          CORS_ORIGIN: 'https://aluxplaza.com',
          JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          VERCEL_PREVIEW_ORIGIN_REGEX: 'https://[a-z0-9-]+-team\\.vercel\\.app',
        },
        encoding: 'utf8',
      }
    );
    expect(stderr).toMatch(/must start with "\^" and end with "\$"/);
    expect(JSON.parse(stdout.trim()).re).toBeNull();
  });

  it('keeps an anchored VERCEL_PREVIEW_ORIGIN_REGEX', () => {
    const { stdout } = spawnSync(
      'node',
      [
        '-e',
        "import('./src/config.js').then(m => console.log(JSON.stringify({ re: m.config.vercelPreviewOriginRegex && m.config.vercelPreviewOriginRegex.source })))",
      ],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
          CORS_ORIGIN: 'https://aluxplaza.com',
          JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          VERCEL_PREVIEW_ORIGIN_REGEX: '^https://[a-z0-9-]+-team\\.vercel\\.app$',
        },
        encoding: 'utf8',
      }
    );
    const re = new RegExp(JSON.parse(stdout.trim()).re);
    expect(re.test('https://abc-123-team.vercel.app')).toBe(true);
    expect(re.test('https://abc-123-team.vercel.app.evil.tld')).toBe(false);
  });

  it('rejects alternation in a preview origin regex', () => {
    const { stdout, stderr } = spawnSync(
      'node',
      [
        '-e',
        "import('./src/config.js').then(m => console.log(JSON.stringify({ re: m.config.vercelPreviewOriginRegex })))",
      ],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
          CORS_ORIGIN: 'https://aluxplaza.com',
          JWT_ADMIN_SECRET: 'admin-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          JWT_CLIENT_SECRET: 'client-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          MFA_TOKEN_SECRET: 'mfa-kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1',
          VERCEL_PREVIEW_ORIGIN_REGEX:
            '^https://trusted-[a-z0-9]+\\.vercel\\.app$|^https://attacker\\.example\\.com$',
        },
        encoding: 'utf8',
        stdio: 'pipe',
      }
    );
    expect(stderr).toMatch(/no alternation/);
    expect(JSON.parse(stdout.trim()).re).toBeNull();
  });

  it('rejects a short MFA_ENCRYPTION_KEY in production', () => {
    const { code, output } = runNodeWithEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'kQ7mZx2Rp9LtVb4WnJf8CyU3HdEa6Ns1Mg5X',
      CORS_ORIGIN: 'https://example.com',
      MFA_ENCRYPTION_KEY: 'too-short',
    });
    expect(code).not.toBe(0);
    expect(output).toMatch(/MFA_ENCRYPTION_KEY is too short/);
  });
});
