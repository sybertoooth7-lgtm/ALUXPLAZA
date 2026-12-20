import { describe, it, expect, vi, beforeEach } from 'vitest';
import dns from 'dns/promises';
import {
  normalizeSelfCheckTarget,
  orgDomainOf,
  evaluateHsts,
  evaluateCsp,
  evaluateFrameProtection,
  evaluateCookies,
  evaluateDisclosure,
  evaluateMixedContent,
  evaluateHttpRedirect,
  evaluateTls,
  evaluateSpf,
  evaluateDmarc,
  evaluateSecurityTxt,
  scoreChecks,
  resolveTxt,
  runSelfCheck,
  SelfCheckError,
} from '../src/lib/selfCheck.js';

vi.mock('dns/promises', () => ({ default: { resolveTxt: vi.fn(), lookup: vi.fn() } }));

const status = (check) => check.status;
const byId = (result, id) => result.checks.find((c) => c.id === id);

describe('normalizeSelfCheckTarget', () => {
  it.each([
    ['example.co.ke', 'example.co.ke'],
    ['  Example.COM  ', 'example.com'],
    ['https://www.example.com/some/path?q=1', 'www.example.com'],
    ['http://shop.example.co.ke:80/', 'shop.example.co.ke'],
    ['https://example.com:443', 'example.com'],
    ['example.com.', 'example.com'],
  ])('accepts %s', (input, host) => {
    expect(normalizeSelfCheckTarget(input)).toEqual({ ok: true, host });
  });

  it.each([
    '',
    'ab',
    'localhost',
    'intranet',
    '127.0.0.1',
    '10.0.0.5',
    '169.254.169.254',
    'http://[::1]/',
    'https://user:pass@example.com',
    'https://example.com:8443',
    'https://example.com:22',
    'ftp://example.com',
    'javascript:alert(1)',
    'my printer.local',
    'router.local',
    'db.internal',
    'exa mple.com',
  ])('rejects %j', (input) => {
    expect(normalizeSelfCheckTarget(input)).toEqual({ ok: false, reason: 'invalid_target' });
  });

  it('rejects non-strings and oversized input', () => {
    expect(normalizeSelfCheckTarget(undefined).ok).toBe(false);
    expect(normalizeSelfCheckTarget({ host: 'example.com' }).ok).toBe(false);
    expect(normalizeSelfCheckTarget(`${'a'.repeat(260)}.com`).ok).toBe(false);
  });
});

describe('orgDomainOf', () => {
  it.each([
    ['example.com', 'example.com'],
    ['www.example.com', 'example.com'],
    ['shop.example.com', 'example.com'],
    ['example.co.ke', 'example.co.ke'],
    ['www.example.co.ke', 'example.co.ke'],
    ['a.b.example.co.ug', 'example.co.ug'],
    ['mail.example.co.uk', 'example.co.uk'],
  ])('%s -> %s', (host, expected) => {
    expect(orgDomainOf(host)).toBe(expected);
  });
});

describe('header and cookie evaluators', () => {
  it('HSTS: needs HTTPS, a header and a long enough max-age', () => {
    expect(status(evaluateHsts({}, false))).toBe('fail');
    expect(status(evaluateHsts({}, true))).toBe('fail');
    expect(status(evaluateHsts({ 'strict-transport-security': 'max-age=300' }, true))).toBe('warn');
    expect(
      status(
        evaluateHsts({ 'strict-transport-security': 'max-age=31536000; includeSubDomains' }, true)
      )
    ).toBe('pass');
  });

  it('CSP: missing fails, report-only and unsafe-inline warn, strict passes', () => {
    expect(status(evaluateCsp({}))).toBe('fail');
    expect(
      status(evaluateCsp({ 'content-security-policy-report-only': "default-src 'self'" }))
    ).toBe('warn');
    expect(
      status(evaluateCsp({ 'content-security-policy': "script-src 'self' 'unsafe-inline'" }))
    ).toBe('warn');
    expect(status(evaluateCsp({ 'content-security-policy': "default-src 'self'" }))).toBe('pass');
  });

  it('frame protection accepts X-Frame-Options or frame-ancestors', () => {
    expect(status(evaluateFrameProtection({}))).toBe('fail');
    expect(status(evaluateFrameProtection({ 'x-frame-options': 'SAMEORIGIN' }))).toBe('pass');
    expect(
      status(evaluateFrameProtection({ 'content-security-policy': "frame-ancestors 'none'" }))
    ).toBe('pass');
  });

  it('cookies: reports each missing flag and never echoes a cookie value', () => {
    const checks = evaluateCookies([
      'sid=SECRETVALUE; Path=/',
      'pref=1; Secure; HttpOnly; SameSite=Lax',
    ]);
    const map = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(map.cookie_secure.status).toBe('fail');
    expect(map.cookie_httponly.status).toBe('warn');
    expect(map.cookie_samesite.status).toBe('warn');
    expect(JSON.stringify(checks)).not.toContain('SECRETVALUE');
    expect(map.cookie_secure.value).toContain('sid');

    const good = evaluateCookies(['a=1; Secure; HttpOnly; SameSite=Strict']);
    expect(good.map(status)).toEqual(['pass', 'pass', 'pass']);

    expect(evaluateCookies(undefined)[0].status).toBe('info');
  });

  it('disclosure: flags versioned Server, X-Powered-By and generator tags', () => {
    const leaky = evaluateDisclosure(
      { server: 'nginx/1.18.0', 'x-powered-by': 'PHP/8.1' },
      '<meta name="generator" content="WordPress 6.4.2">'
    );
    expect(leaky.map(status)).toEqual(['warn', 'warn']);
    const quiet = evaluateDisclosure({ server: 'cloudflare' }, '<html></html>');
    expect(quiet.map(status)).toEqual(['pass', 'pass']);
    const generatorOnly = evaluateDisclosure(
      {},
      '<meta content="WordPress 6.4.2" name="generator">'
    );
    expect(generatorOnly[1].status).toBe('warn');
  });

  it('mixed content: scripts fail, images warn, clean passes, HTTP pages are not scored', () => {
    expect(status(evaluateMixedContent('<script src="http://x.test/a.js"></script>', true))).toBe(
      'fail'
    );
    expect(status(evaluateMixedContent('<img src="http://x.test/a.png">', true))).toBe('warn');
    expect(status(evaluateMixedContent('<img src="https://x.test/a.png">', true))).toBe('pass');
    expect(status(evaluateMixedContent('<script src="http://x.test/a.js">', false))).toBe('info');
  });
});

describe('connection evaluators', () => {
  it('HTTP redirect', () => {
    expect(
      status(evaluateHttpRedirect({ status: 301, headers: { location: 'https://example.com/' } }))
    ).toBe('pass');
    expect(
      status(evaluateHttpRedirect({ status: 301, headers: { location: 'http://example.com/x' } }))
    ).toBe('fail');
    expect(status(evaluateHttpRedirect({ status: 200, headers: {} }))).toBe('fail');
    expect(status(evaluateHttpRedirect({ error: 'ECONNREFUSED' }))).toBe('warn');
    expect(status(evaluateHttpRedirect(null))).toBe('warn');
  });

  it('TLS validity and expiry', () => {
    const now = Date.UTC(2026, 11, 20);
    const day = 86400000;
    const good = { ok: true, authorized: true, protocol: 'TLSv1.3', validTo: now + 90 * day };
    expect(evaluateTls(good, now).map(status)).toEqual(['pass', 'pass']);
    // A healthy auto-renewing site is often seen with 25-30 days left: not a finding.
    expect(evaluateTls({ ...good, validTo: now + 27 * day }, now).map(status)).toEqual([
      'pass',
      'pass',
    ]);
    expect(evaluateTls({ ...good, validTo: now + 10 * day }, now).map(status)).toEqual([
      'pass',
      'warn',
    ]);
    expect(evaluateTls({ ...good, validTo: now + 5 * day }, now).map(status)).toEqual([
      'pass',
      'fail',
    ]);
    expect(evaluateTls({ ...good, validTo: now - day }, now)[1].value).toBe('expired');
    expect(
      evaluateTls(
        { ok: true, authorized: false, authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
        now
      )[0]
    ).toMatchObject({ status: 'fail', value: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    expect(evaluateTls({ ...good, protocol: 'TLSv1.1' }, now)[0].status).toBe('fail');
    expect(evaluateTls({ ok: false, error: 'ECONNRESET' }, now)).toHaveLength(1);
    expect(evaluateTls(null, now)[0].status).toBe('fail');
  });
});

describe('email evaluators', () => {
  it('SPF', () => {
    expect(status(evaluateSpf([]))).toBe('fail');
    expect(status(evaluateSpf(['v=spf1 include:_spf.google.com -all']))).toBe('pass');
    expect(status(evaluateSpf(['v=spf1 include:_spf.google.com ~all']))).toBe('pass');
    expect(status(evaluateSpf(['v=spf1 include:x.test ?all']))).toBe('warn');
    expect(status(evaluateSpf(['v=spf1 +all']))).toBe('fail');
    expect(status(evaluateSpf(['v=spf1 all']))).toBe('fail');
    expect(status(evaluateSpf(['v=spf1 include:x.test']))).toBe('warn');
    expect(status(evaluateSpf(['v=spf1 -all', 'v=spf1 ~all']))).toBe('fail');
    expect(status(evaluateSpf(['google-site-verification=abc']))).toBe('fail');
    expect(status(evaluateSpf(null))).toBe('info');
  });

  it('DMARC', () => {
    expect(status(evaluateDmarc([]))).toBe('fail');
    expect(status(evaluateDmarc(['v=DMARC1; p=none; rua=mailto:a@b.test']))).toBe('warn');
    expect(status(evaluateDmarc(['v=DMARC1; p=quarantine']))).toBe('pass');
    expect(status(evaluateDmarc(['v=DMARC1; p=reject']))).toBe('pass');
    expect(status(evaluateDmarc(['v=DMARC1; rua=mailto:a@b.test']))).toBe('fail');
    expect(status(evaluateDmarc(null))).toBe('info');
  });

  it('security.txt is a courtesy: found passes, anything else is info only', () => {
    expect(
      evaluateSecurityTxt({ status: 200, body: 'Contact: mailto:security@example.com\n' }).status
    ).toBe('pass');
    expect(evaluateSecurityTxt({ status: 404, body: '' }).status).toBe('info');
    expect(evaluateSecurityTxt({ status: 200, body: '<html>soft 404</html>' }).status).toBe('info');
    expect(evaluateSecurityTxt({ error: 'x' }).status).toBe('info');
  });
});

describe('scoreChecks', () => {
  it('scores pass=1, warn=0.5, fail=0 and ignores info', () => {
    const checks = [
      { status: 'pass' },
      { status: 'warn' },
      { status: 'fail' },
      { status: 'pass' },
      { status: 'info' },
    ];
    expect(scoreChecks(checks)).toEqual({ score: 63, passed: 2, warnings: 1, failed: 1, info: 1 });
    expect(scoreChecks([{ status: 'info' }]).score).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Orchestration with a fake network
// ---------------------------------------------------------------------------

const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const NOW = Date.UTC(2026, 11, 20);

function makeDeps(overrides = {}) {
  return {
    assertPublicTarget: vi.fn(async () => ({ addresses: PUBLIC })),
    pinnedGet: vi.fn(async (url) => {
      if (url.pathname === '/.well-known/security.txt') {
        return { status: 200, headers: {}, body: 'Contact: mailto:sec@example.com' };
      }
      if (url.protocol === 'http:') {
        return { status: 301, headers: { location: `https://${url.hostname}/` }, body: '' };
      }
      return {
        status: 200,
        headers: {
          'strict-transport-security': 'max-age=63072000; includeSubDomains',
          'content-security-policy': "default-src 'self'",
          'x-frame-options': 'DENY',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'camera=()',
          server: 'cloudflare',
        },
        body: '<html><img src="https://example.com/a.png"></html>',
      };
    }),
    tlsProbe: vi.fn(async () => ({
      ok: true,
      authorized: true,
      protocol: 'TLSv1.3',
      validTo: NOW + 60 * 86400000,
    })),
    resolveTxt: vi.fn(async (name) =>
      name.startsWith('_dmarc.') ? ['v=DMARC1; p=reject'] : ['v=spf1 include:_spf.google.com -all']
    ),
    now: () => NOW,
    ...overrides,
  };
}

describe('runSelfCheck', () => {
  it('scores a well-configured site at 100 with no failures or warnings', async () => {
    const deps = makeDeps();
    const result = await runSelfCheck('https://www.example.com/anything', deps);
    expect(result.target).toMatchObject({
      host: 'www.example.com',
      emailDomain: 'example.com',
    });
    expect(result.summary).toMatchObject({ score: 100, failed: 0, warnings: 0 });
    expect(result.checks.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        'https_available',
        'http_redirects_https',
        'tls_valid',
        'tls_expiry',
        'hsts',
        'csp',
        'spf',
        'dmarc',
        'security_txt',
      ])
    );
    // SPF/DMARC are looked up on the organisational domain, not the www host.
    expect(deps.resolveTxt).toHaveBeenCalledWith('example.com', { nxdomainIsAnswer: false });
    expect(deps.resolveTxt).toHaveBeenCalledWith('_dmarc.example.com', { nxdomainIsAnswer: true });
    expect(result.checkedAt).toBe(new Date(NOW).toISOString());
  });

  it('makes only the requests a browser would: home page, HTTP redirect, security.txt', async () => {
    const deps = makeDeps();
    await runSelfCheck('example.com', deps);
    const urls = deps.pinnedGet.mock.calls.map(([u]) => `${u.protocol}//${u.host}${u.pathname}`);
    expect(urls.sort()).toEqual(
      [
        'http://example.com/',
        'https://example.com/',
        'https://example.com/.well-known/security.txt',
      ].sort()
    );
    // Every request is pinned to the validated address and identifies itself.
    for (const [, options] of deps.pinnedGet.mock.calls) {
      expect(options.addresses).toEqual(PUBLIC);
      expect(options.userAgent).toMatch(/^AluxPlaza-SelfCheck/);
      expect(options.truncate).toBe(true);
    }
  });

  it('reports real problems on a poorly configured site', async () => {
    const deps = makeDeps({
      pinnedGet: vi.fn(async (url) => {
        if (url.pathname === '/.well-known/security.txt')
          return { status: 404, headers: {}, body: '' };
        return {
          status: 200,
          headers: { server: 'Apache/2.4.41', 'set-cookie': ['sid=1; Path=/'] },
          body: '<script src="http://cdn.test/a.js"></script>',
        };
      }),
      tlsProbe: vi.fn(async () => ({
        ok: true,
        authorized: false,
        authorizationError: 'CERT_HAS_EXPIRED',
        protocol: 'TLSv1.2',
        validTo: NOW - 86400000,
      })),
      resolveTxt: vi.fn(async () => []),
    });
    const result = await runSelfCheck('example.com', deps);
    const failing = result.checks.filter((c) => c.status === 'fail').map((c) => c.id);
    expect(failing).toEqual(
      expect.arrayContaining([
        'http_redirects_https',
        'tls_valid',
        'tls_expiry',
        'mixed_content',
        'hsts',
        'csp',
        'frame_protection',
        'cookie_secure',
        'spf',
        'dmarc',
      ])
    );
    expect(byId(result, 'server_version').status).toBe('warn');
    expect(result.summary.score).toBeLessThan(40);
  });

  it('falls back to HTTP and says HTTPS is the problem when HTTPS does not respond', async () => {
    const deps = makeDeps({
      pinnedGet: vi.fn(async (url) => {
        if (url.protocol === 'https:') throw new Error('connect ECONNREFUSED');
        return { status: 200, headers: {}, body: '<html></html>' };
      }),
      tlsProbe: vi.fn(async () => ({ ok: false, error: 'ECONNREFUSED' })),
    });
    const result = await runSelfCheck('example.com', deps);
    expect(byId(result, 'https_available')).toMatchObject({
      status: 'fail',
      value: 'HTTPS did not respond',
    });
    expect(byId(result, 'hsts').status).toBe('fail');
    expect(byId(result, 'tls_valid').status).toBe('fail');
  });

  it('throws unreachable when neither HTTPS nor HTTP answer', async () => {
    const deps = makeDeps({
      pinnedGet: vi.fn(async () => {
        throw new Error('connect ECONNREFUSED 93.184.216.34:443');
      }),
    });
    await expect(runSelfCheck('example.com', deps)).rejects.toMatchObject({
      name: 'SelfCheckError',
      code: 'unreachable',
    });
  });

  it('maps the SSRF guard and DNS failures to their own codes', async () => {
    const blocked = makeDeps({
      assertPublicTarget: vi.fn(async () => {
        throw new Error('Target resolves to a private or internal address — not allowed.');
      }),
    });
    await expect(runSelfCheck('example.com', blocked)).rejects.toMatchObject({
      code: 'blocked_target',
    });
    expect(blocked.pinnedGet).not.toHaveBeenCalled();
    expect(blocked.tlsProbe).not.toHaveBeenCalled();

    const missing = makeDeps({
      assertPublicTarget: vi.fn(async () => {
        throw new Error('Target hostname could not be resolved.');
      }),
    });
    await expect(runSelfCheck('example.com', missing)).rejects.toMatchObject({
      code: 'unresolvable',
    });
  });

  it('rejects an invalid target before any network call', async () => {
    const deps = makeDeps();
    await expect(runSelfCheck('127.0.0.1', deps)).rejects.toMatchObject({
      code: 'invalid_target',
    });
    expect(deps.assertPublicTarget).not.toHaveBeenCalled();
  });

  it('re-validates every redirect hop and never follows one to an address or odd port', async () => {
    // Redirect to another public host: validated again before it is fetched.
    const hop = makeDeps({
      pinnedGet: vi.fn(async (url) => {
        if (url.pathname === '/.well-known/security.txt' || url.protocol === 'http:') {
          return { status: 404, headers: {}, body: '' };
        }
        if (url.hostname === 'example.com') {
          return { status: 302, headers: { location: 'https://www.example.com/' }, body: '' };
        }
        return { status: 200, headers: {}, body: '<html></html>' };
      }),
    });
    const result = await runSelfCheck('example.com', hop);
    expect(hop.assertPublicTarget).toHaveBeenCalledWith('https://www.example.com/');
    expect(result.target.finalUrl).toBe('https://www.example.com/');

    // Redirects to a raw IP, a metadata address or a non-web port are not followed.
    for (const location of [
      'http://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/',
      'https://example.com:8443/',
      'https://user:pw@example.com/',
      'ftp://example.com/',
    ]) {
      const deps = makeDeps({
        pinnedGet: vi.fn(async (url) => {
          if (url.pathname === '/.well-known/security.txt' || url.protocol === 'http:') {
            return { status: 404, headers: {}, body: '' };
          }
          return { status: 302, headers: { location }, body: '' };
        }),
      });
      await runSelfCheck('example.com', deps);
      const fetched = deps.pinnedGet.mock.calls.map(([u]) => u.href);
      expect(fetched.some((h) => /169\.254|10\.0\.0\.1|:8443|user:pw|^ftp:/.test(h))).toBe(false);
    }
  });

  it('stops after a bounded number of redirects', async () => {
    const deps = makeDeps({
      pinnedGet: vi.fn(async (url) => {
        if (url.pathname === '/.well-known/security.txt' || url.protocol === 'http:') {
          return { status: 404, headers: {}, body: '' };
        }
        return { status: 302, headers: { location: '/again' }, body: '' };
      }),
    });
    await runSelfCheck('example.com', deps);
    const homeCalls = deps.pinnedGet.mock.calls.filter(
      ([u]) => u.protocol === 'https:' && u.pathname !== '/.well-known/security.txt'
    );
    expect(homeCalls.length).toBeLessThanOrEqual(5);
  });

  it('cleans and truncates text that comes from the target server', async () => {
    const hostile = `nginx/1.0\u0000\u001b[31m${'A'.repeat(500)}`;
    const deps = makeDeps({
      pinnedGet: vi.fn(async (url) => {
        if (url.pathname === '/.well-known/security.txt' || url.protocol === 'http:') {
          return { status: 404, headers: {}, body: '' };
        }
        return { status: 200, headers: { server: hostile }, body: '' };
      }),
    });
    const result = await runSelfCheck('example.com', deps);
    const value = byId(result, 'server_version').value;
    expect(value.length).toBeLessThanOrEqual(161);
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f]/.test(value)).toBe(false);
  });

  it('exposes SelfCheckError with a code', () => {
    const err = new SelfCheckError('busy');
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('busy');
  });
});

describe('resolveTxt (DNS answers vs resolver failures)', () => {
  beforeEach(() => {
    // Braces matter: a function returned from beforeEach is run as cleanup.
    dns.resolveTxt.mockReset();
  });
  const failWith = (code) =>
    dns.resolveTxt.mockImplementation(async () => {
      throw Object.assign(new Error('dns failure'), { code });
    });

  it('joins TXT chunks into one string per record', async () => {
    dns.resolveTxt.mockResolvedValue([['v=spf1 include:a.test ', '-all'], ['other']]);
    expect(await resolveTxt('example.com')).toEqual(['v=spf1 include:a.test -all', 'other']);
  });

  it('treats NODATA as "no such record" everywhere', async () => {
    failWith('ENODATA');
    expect(await resolveTxt('example.com', { nxdomainIsAnswer: false })).toEqual([]);
    expect(await resolveTxt('_dmarc.example.com', { nxdomainIsAnswer: true })).toEqual([]);
  });

  it('treats NXDOMAIN as an answer only for names that may not exist (_dmarc)', async () => {
    failWith('ENOTFOUND');
    expect(await resolveTxt('_dmarc.example.com', { nxdomainIsAnswer: true })).toEqual([]);
    // The site's own domain cannot be NXDOMAIN while a host under it resolves,
    // so that answer is a broken resolver: report "lookup failed", never "missing".
    expect(await resolveTxt('example.com', { nxdomainIsAnswer: false })).toBeNull();
  });

  it('reports timeouts and server failures as no usable answer', async () => {
    failWith('ESERVFAIL');
    expect(await resolveTxt('example.com')).toBeNull();
    failWith('ETIMEOUT');
    expect(await resolveTxt('example.com')).toBeNull();
  });

  it('a failed lookup becomes an unscored info check, not a failure', () => {
    expect(evaluateSpf(null).status).toBe('info');
    expect(evaluateDmarc(null).status).toBe('info');
  });
});
