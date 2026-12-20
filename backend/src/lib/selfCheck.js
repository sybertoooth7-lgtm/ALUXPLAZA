// backend/src/lib/selfCheck.js
// Public, PASSIVE website self-check.
//
// What "passive" means here, and why it matters for a tool anyone can use:
//   - It only does what a normal browser or mail server would do: fetch the home
//     page, fetch /.well-known/security.txt, open one TLS connection, and read
//     public DNS TXT records.
//   - It never guesses paths (no /.env, /.git, /admin), never sends payloads,
//     never touches ports other than 80 and 443, and never tests logins.
//   - Active probing is a different tool that must require proof of ownership.
//     Do not add it here.
//
// Every outbound connection goes through the same SSRF-safe primitives as the
// admin audit (assertPublicTarget + pinnedGet from authAudit.js): hostnames are
// resolved once, checked against the private/internal blocklist, and the socket
// is pinned to the checked address.

import dns from 'dns/promises';
import tls from 'node:tls';
import net from 'node:net';
import { URL } from 'node:url';
import { assertPublicTarget, pinnedGet } from './authAudit.js';

export const USER_AGENT = 'AluxPlaza-SelfCheck/1.0 (+https://aluxplaza.vercel.app/self-check)';

const REQUEST_TIMEOUT_MS = 6000;
const HOME_MAX_BYTES = 512 * 1024;
const SMALL_MAX_BYTES = 64 * 1024;
const MAX_REDIRECTS = 4;
const DNS_TIMEOUT_MS = 5000;
const MAX_VALUE_LENGTH = 160;

const HSTS_MIN_SECONDS = 15552000; // 180 days

// Error codes the route turns into friendly, translatable messages.
export class SelfCheckError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'SelfCheckError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Target handling
// ---------------------------------------------------------------------------

const BLOCKED_HOST_SUFFIXES = [
  '.local',
  '.localhost',
  '.internal',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.home.arpa',
];

/**
 * Turns whatever a visitor typed ("example.co.ke", "https://www.example.com/x")
 * into a bare host. Only a public-looking hostname on the default web ports is
 * accepted: no IP addresses, no credentials, no odd ports. That keeps the public
 * tool from being used as a port scanner or aimed at an address instead of a site.
 *
 * Returns { ok: true, host } or { ok: false, reason }.
 */
export function normalizeSelfCheckTarget(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'invalid_target' };
  let raw = input.trim();
  if (raw.length < 3 || raw.length > 253) return { ok: false, reason: 'invalid_target' };
  if (/\s/.test(raw)) return { ok: false, reason: 'invalid_target' };

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid_target' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'invalid_target' };
  }
  if (url.username || url.password) return { ok: false, reason: 'invalid_target' };
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    return { ok: false, reason: 'invalid_target' };
  }

  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);

  if (host.startsWith('[') || net.isIP(host) !== 0) return { ok: false, reason: 'invalid_target' };
  if (!host.includes('.') || host === 'localhost') return { ok: false, reason: 'invalid_target' };
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return { ok: false, reason: 'invalid_target' };
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.length > 253) {
    return { ok: false, reason: 'invalid_target' };
  }

  return { ok: true, host };
}

// Second-level public suffixes common where Alux Plaza's clients are. Without a
// full public-suffix list this keeps SPF/DMARC lookups on the right domain for
// the typical East African and UK/ZA/AU/NG addresses. Anything else falls back
// to the last two labels.
const TWO_LEVEL_SUFFIXES = new Set([
  'co.ke',
  'or.ke',
  'ac.ke',
  'go.ke',
  'ne.ke',
  'sc.ke',
  'me.ke',
  'info.ke',
  'co.ug',
  'or.ug',
  'ac.ug',
  'go.ug',
  'co.tz',
  'or.tz',
  'ac.tz',
  'go.tz',
  'co.rw',
  'ac.rw',
  'gov.rw',
  'co.za',
  'org.za',
  'ac.za',
  'gov.za',
  'com.ng',
  'org.ng',
  'gov.ng',
  'edu.ng',
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'org.au',
  'net.au',
  'co.nz',
  'co.in',
]);

/** The domain whose SPF and DMARC records apply to a hostname. */
export function orgDomainOf(host) {
  const labels = host.replace(/^www\./, '').split('.');
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  return TWO_LEVEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

// ---------------------------------------------------------------------------
// Check helpers
// ---------------------------------------------------------------------------

function clean(value) {
  if (value === null || value === undefined) return null;
  // Everything here is text taken from someone else's server. Strip control
  // characters and cap the length so a hostile response cannot bloat or
  // smuggle anything into our JSON.
  const text = String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

function check(id, group, status, value = null) {
  return { id, group, status, value: clean(value) };
}

function headerString(headers, name) {
  const v = headers[name];
  if (Array.isArray(v)) return v.join(', ');
  return typeof v === 'string' ? v : '';
}

export function evaluateHsts(headers, isHttps) {
  if (!isHttps) return check('hsts', 'headers', 'fail', 'not served over HTTPS');
  const value = headerString(headers, 'strict-transport-security');
  if (!value) return check('hsts', 'headers', 'fail', 'missing');
  const m = /max-age\s*=\s*"?(\d+)/i.exec(value);
  const maxAge = m ? Number(m[1]) : 0;
  if (maxAge >= HSTS_MIN_SECONDS) return check('hsts', 'headers', 'pass', value);
  return check('hsts', 'headers', 'warn', `max-age too short: ${value}`);
}

export function evaluateCsp(headers) {
  const value = headerString(headers, 'content-security-policy');
  if (!value) {
    const reportOnly = headerString(headers, 'content-security-policy-report-only');
    return reportOnly
      ? check('csp', 'headers', 'warn', 'report-only (not enforced)')
      : check('csp', 'headers', 'fail', 'missing');
  }
  if (/'unsafe-inline'|'unsafe-eval'/i.test(value)) {
    return check('csp', 'headers', 'warn', "allows 'unsafe-inline' or 'unsafe-eval'");
  }
  return check('csp', 'headers', 'pass', 'present');
}

export function evaluateFrameProtection(headers) {
  const xfo = headerString(headers, 'x-frame-options').trim();
  const csp = headerString(headers, 'content-security-policy');
  if (/^(deny|sameorigin)$/i.test(xfo)) return check('frame_protection', 'headers', 'pass', xfo);
  if (/frame-ancestors/i.test(csp)) {
    return check('frame_protection', 'headers', 'pass', 'CSP frame-ancestors');
  }
  return check('frame_protection', 'headers', 'fail', xfo || 'missing');
}

export function evaluateNosniff(headers) {
  const value = headerString(headers, 'x-content-type-options').trim();
  return /nosniff/i.test(value)
    ? check('nosniff', 'headers', 'pass', value)
    : check('nosniff', 'headers', 'fail', value || 'missing');
}

export function evaluateReferrerPolicy(headers) {
  const value = headerString(headers, 'referrer-policy').trim();
  if (!value) return check('referrer_policy', 'headers', 'fail', 'missing');
  if (/unsafe-url/i.test(value)) return check('referrer_policy', 'headers', 'warn', value);
  return check('referrer_policy', 'headers', 'pass', value);
}

// Recommended, not required: reported but not scored.
export function evaluatePermissionsPolicy(headers) {
  const value = headerString(headers, 'permissions-policy').trim();
  return value
    ? check('permissions_policy', 'headers', 'pass', 'present')
    : check('permissions_policy', 'headers', 'info', 'missing');
}

function parseCookie(line) {
  const parts = String(line).split(';');
  const name = (parts.shift() || '').split('=')[0].trim();
  const attrs = parts.join(';');
  return {
    name,
    secure: /(^|;)\s*secure\s*(;|$)/i.test(`;${attrs}`),
    httpOnly: /(^|;)\s*httponly\s*(;|$)/i.test(`;${attrs}`),
    sameSite: /(^|;)\s*samesite\s*=\s*(lax|strict|none)/i.test(`;${attrs}`),
  };
}

export function evaluateCookies(setCookieHeader) {
  const lines = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : typeof setCookieHeader === 'string' && setCookieHeader
      ? [setCookieHeader]
      : [];
  if (lines.length === 0) {
    return [check('cookies', 'cookies', 'info', 'no cookies set on the home page')];
  }
  const cookies = lines.map(parseCookie).filter((c) => c.name);
  if (cookies.length === 0) {
    return [check('cookies', 'cookies', 'info', 'no cookies set on the home page')];
  }
  const names = (list) => list.map((c) => c.name).join(', ');
  const noSecure = cookies.filter((c) => !c.secure);
  const noHttpOnly = cookies.filter((c) => !c.httpOnly);
  const noSameSite = cookies.filter((c) => !c.sameSite);

  return [
    noSecure.length
      ? check('cookie_secure', 'cookies', 'fail', `missing Secure: ${names(noSecure)}`)
      : check('cookie_secure', 'cookies', 'pass', `${cookies.length} cookie(s)`),
    noHttpOnly.length
      ? check('cookie_httponly', 'cookies', 'warn', `missing HttpOnly: ${names(noHttpOnly)}`)
      : check('cookie_httponly', 'cookies', 'pass', `${cookies.length} cookie(s)`),
    noSameSite.length
      ? check('cookie_samesite', 'cookies', 'warn', `missing SameSite: ${names(noSameSite)}`)
      : check('cookie_samesite', 'cookies', 'pass', `${cookies.length} cookie(s)`),
  ];
}

function generatorFrom(body) {
  const a = /<meta[^>]+name=["']generator["'][^>]*content=["']([^"']+)["']/i.exec(body);
  if (a) return a[1];
  const b = /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']generator["']/i.exec(body);
  return b ? b[1] : null;
}

export function evaluateDisclosure(headers, body = '') {
  const server = headerString(headers, 'server').trim();
  const serverLeaks = /\d+\.\d+/.test(server) || /\/\d/.test(server);

  const poweredBy = headerString(headers, 'x-powered-by').trim();
  const aspnet =
    headerString(headers, 'x-aspnet-version').trim() ||
    headerString(headers, 'x-aspnetmvc-version').trim();
  const generator = generatorFrom(body);
  const generatorLeaks = generator && /\d/.test(generator);

  const techLeak = poweredBy || aspnet || (generatorLeaks ? generator : '');

  return [
    serverLeaks
      ? check('server_version', 'disclosure', 'warn', server)
      : check('server_version', 'disclosure', 'pass', server || 'not shown'),
    techLeak
      ? check('tech_disclosure', 'disclosure', 'warn', techLeak)
      : check('tech_disclosure', 'disclosure', 'pass', 'not shown'),
  ];
}

export function evaluateMixedContent(body, isHttps) {
  if (!isHttps) return check('mixed_content', 'connection', 'info', 'page not served over HTTPS');
  const active =
    /<script\b[^>]*\bsrc\s*=\s*["']http:\/\//i.test(body) ||
    /<iframe\b[^>]*\bsrc\s*=\s*["']http:\/\//i.test(body) ||
    /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*\bhref\s*=\s*["']http:\/\//i.test(body) ||
    /<link\b[^>]*\bhref\s*=\s*["']http:\/\/[^"']*["'][^>]*\brel\s*=\s*["']stylesheet["']/i.test(
      body
    );
  if (active) return check('mixed_content', 'connection', 'fail', 'scripts or styles over HTTP');
  const passive = /<(?:img|source|video|audio)\b[^>]*\bsrc\s*=\s*["']http:\/\//i.test(body);
  if (passive) return check('mixed_content', 'connection', 'warn', 'images or media over HTTP');
  return check('mixed_content', 'connection', 'pass', 'none found');
}

export function evaluateHttpRedirect(result) {
  if (!result || result.error) {
    return check('http_redirects_https', 'connection', 'warn', 'plain HTTP port not reachable');
  }
  const { status, headers } = result;
  if (status >= 300 && status < 400 && headers.location) {
    try {
      const next = new URL(String(headers.location), 'http://placeholder.invalid/');
      if (next.protocol === 'https:') {
        return check('http_redirects_https', 'connection', 'pass', `${status} to HTTPS`);
      }
    } catch {
      // fall through to the failure below
    }
    return check('http_redirects_https', 'connection', 'fail', `${status} but not to HTTPS`);
  }
  if (status >= 200 && status < 300) {
    return check('http_redirects_https', 'connection', 'fail', 'served over plain HTTP');
  }
  return check('http_redirects_https', 'connection', 'warn', `status ${status}`);
}

export function evaluateTls(info, now = Date.now()) {
  if (!info || !info.ok) {
    return [check('tls_valid', 'connection', 'fail', info?.error || 'TLS handshake failed')];
  }
  const results = [];
  if (!info.authorized) {
    results.push(check('tls_valid', 'connection', 'fail', info.authorizationError || 'invalid'));
  } else if (/^TLSv1(\.0|\.1)?$/.test(info.protocol || '')) {
    results.push(check('tls_valid', 'connection', 'fail', `outdated ${info.protocol}`));
  } else {
    results.push(check('tls_valid', 'connection', 'pass', info.protocol || 'valid'));
  }

  if (info.validTo) {
    // Automatic renewal usually happens with about 30 days left, so a healthy
    // site is often seen at 25-30 days. Only flag a certificate that is really
    // close to expiring or that has stopped renewing.
    const days = Math.floor((info.validTo - now) / 86400000);
    if (days < 0) results.push(check('tls_expiry', 'connection', 'fail', 'expired'));
    else if (days < 7) results.push(check('tls_expiry', 'connection', 'fail', `${days} days left`));
    else if (days < 14)
      results.push(check('tls_expiry', 'connection', 'warn', `${days} days left`));
    else results.push(check('tls_expiry', 'connection', 'pass', `${days} days left`));
  }
  return results;
}

export function evaluateSpf(txtRecords) {
  if (txtRecords === null) return check('spf', 'email', 'info', 'lookup failed');
  const records = txtRecords.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
  if (records.length === 0) return check('spf', 'email', 'fail', 'missing');
  if (records.length > 1) return check('spf', 'email', 'fail', 'more than one SPF record');
  const record = records[0].trim();
  const m = /\s([+\-~?]?)all\b/i.exec(record);
  if (!m) return check('spf', 'email', 'warn', 'no "all" rule');
  const qualifier = m[1];
  if (qualifier === '' || qualifier === '+')
    return check('spf', 'email', 'fail', 'allows any sender');
  if (qualifier === '?') return check('spf', 'email', 'warn', 'neutral (?all)');
  return check('spf', 'email', 'pass', `${qualifier}all`);
}

export function evaluateDmarc(txtRecords) {
  if (txtRecords === null) return check('dmarc', 'email', 'info', 'lookup failed');
  const records = txtRecords.filter((t) => /^v=DMARC1\b/i.test(t.trim()));
  if (records.length === 0) return check('dmarc', 'email', 'fail', 'missing');
  const p = /\bp\s*=\s*(none|quarantine|reject)\b/i.exec(records[0]);
  if (!p) return check('dmarc', 'email', 'fail', 'no policy');
  const policy = p[1].toLowerCase();
  return policy === 'none'
    ? check('dmarc', 'email', 'warn', 'p=none (monitoring only)')
    : check('dmarc', 'email', 'pass', `p=${policy}`);
}

// Optional and unscored: it is a courtesy for people who report problems.
export function evaluateSecurityTxt(result) {
  if (result && !result.error && result.status === 200 && /^\s*contact\s*:/im.test(result.body)) {
    return check('security_txt', 'contact', 'pass', 'found');
  }
  return check('security_txt', 'contact', 'info', 'not found');
}

export function scoreChecks(checks) {
  const scored = checks.filter((c) => c.status !== 'info');
  const points = scored.reduce(
    (sum, c) => sum + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0),
    0
  );
  return {
    score: scored.length ? Math.round((points / scored.length) * 100) : 0,
    passed: checks.filter((c) => c.status === 'pass').length,
    warnings: checks.filter((c) => c.status === 'warn').length,
    failed: checks.filter((c) => c.status === 'fail').length,
    info: checks.filter((c) => c.status === 'info').length,
  };
}

// ---------------------------------------------------------------------------
// Network (replaceable in tests)
// ---------------------------------------------------------------------------

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Reads a domain's TXT records.
 *   - an array  -> the answer (an empty array means "no such record")
 *   - null      -> no usable answer; reported as an unscored "lookup failed"
 *
 * `nxdomainIsAnswer` says whether "this name does not exist" is a real answer.
 * It is for the _dmarc label, which usually does not exist. It is NOT for the
 * domain the site itself lives on: that name was just resolved, and a name with
 * a subdomain under it can never be NXDOMAIN, so such an answer means the
 * resolver is wrong and must not be turned into "you have no SPF record".
 */
export async function resolveTxt(name, { nxdomainIsAnswer = true } = {}) {
  try {
    const records = await withTimeout(dns.resolveTxt(name), DNS_TIMEOUT_MS);
    return records.map((chunks) => chunks.join(''));
  } catch (err) {
    if (err && err.code === 'ENODATA') return [];
    if (err && err.code === 'ENOTFOUND' && nxdomainIsAnswer) return [];
    return null;
  }
}

function tlsProbe(host, addresses, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const candidate = addresses.find((a) => a.family === 4) || addresses[0];
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    let socket;
    try {
      socket = tls.connect({
        host: candidate.address,
        port: 443,
        servername: host,
        // Certificate problems are findings to report, not reasons to abort.
        rejectUnauthorized: false,
        timeout: timeoutMs,
      });
    } catch (err) {
      finish({ ok: false, error: err.code || 'connect failed' });
      return;
    }
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const validTo = cert && cert.valid_to ? Date.parse(cert.valid_to) : NaN;
      finish({
        ok: true,
        authorized: socket.authorized,
        authorizationError: socket.authorizationError ? String(socket.authorizationError) : null,
        protocol: socket.getProtocol(),
        validTo: Number.isNaN(validTo) ? null : validTo,
      });
      socket.end();
    });
    socket.once('timeout', () => {
      finish({ ok: false, error: 'timed out' });
      socket.destroy();
    });
    socket.once('error', (err) => {
      finish({ ok: false, error: err.code || 'connect failed' });
    });
  });
}

export const defaultDeps = {
  assertPublicTarget,
  pinnedGet,
  tlsProbe,
  resolveTxt,
  now: () => Date.now(),
};

function mapNetworkError(err) {
  if (err instanceof SelfCheckError) return err;
  const message = String((err && err.message) || '');
  if (/private or internal/i.test(message)) return new SelfCheckError('blocked_target', message);
  if (/could not be resolved/i.test(message)) return new SelfCheckError('unresolvable', message);
  if (/timed out/i.test(message)) return new SelfCheckError('timeout', message);
  return new SelfCheckError('unreachable', message);
}

function redirectAllowed(next) {
  if (next.protocol !== 'http:' && next.protocol !== 'https:') return false;
  if (next.username || next.password) return false;
  if (next.port !== '' && next.port !== '80' && next.port !== '443') return false;
  const host = next.hostname.toLowerCase();
  return !(host.startsWith('[') || net.isIP(host) !== 0);
}

// Follows redirects by hand, one hop at a time. Every hop is re-validated
// against the private-address blocklist and the port rules before it is fetched.
async function fetchFollowing(startUrl, addresses, deps) {
  let current = new URL(startUrl);
  let currentAddresses = addresses;
  let resp;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    resp = await deps.pinnedGet(current, {
      addresses: currentAddresses,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxBytes: HOME_MAX_BYTES,
      userAgent: USER_AGENT,
      truncate: true,
    });
    const isRedirect = resp.status >= 300 && resp.status < 400 && resp.headers.location;
    if (!isRedirect || hop === MAX_REDIRECTS) break;

    let next;
    try {
      next = new URL(String(resp.headers.location), current);
    } catch {
      break;
    }
    if (!redirectAllowed(next)) break;
    const revalidated = await deps.assertPublicTarget(next.toString());
    current = next;
    currentAddresses = revalidated.addresses;
  }
  return { resp, finalUrl: current };
}

async function fetchOnce(url, addresses, deps, maxBytes = SMALL_MAX_BYTES) {
  try {
    return await deps.pinnedGet(new URL(url), {
      addresses,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxBytes,
      userAgent: USER_AGENT,
      truncate: true,
    });
  } catch (err) {
    return { error: String((err && err.message) || 'request failed') };
  }
}

async function fetchHome(host, addresses, deps) {
  try {
    return await fetchFollowing(`https://${host}/`, addresses, deps);
  } catch (httpsErr) {
    // HTTPS did not work. Try plain HTTP so the remaining checks still run and
    // the report can say HTTPS is the problem rather than just "unreachable".
    try {
      const fallback = await fetchFollowing(`http://${host}/`, addresses, deps);
      return { ...fallback, httpsError: httpsErr };
    } catch {
      throw mapNetworkError(httpsErr);
    }
  }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * Runs the full passive self-check for one site.
 * `deps` exists so tests can run the whole flow without a network.
 */
export async function runSelfCheck(input, deps = defaultDeps) {
  const target = normalizeSelfCheckTarget(input);
  if (!target.ok) throw new SelfCheckError(target.reason);
  const { host } = target;

  let addresses;
  try {
    ({ addresses } = await deps.assertPublicTarget(`https://${host}/`));
  } catch (err) {
    throw mapNetworkError(err);
  }

  const orgDomain = orgDomainOf(host);
  const [homeR, httpR, tlsR, secTxtR, spfR, dmarcR] = await Promise.allSettled([
    fetchHome(host, addresses, deps),
    fetchOnce(`http://${host}/`, addresses, deps),
    deps.tlsProbe(host, addresses),
    fetchOnce(`https://${host}/.well-known/security.txt`, addresses, deps),
    deps.resolveTxt(orgDomain, { nxdomainIsAnswer: false }),
    deps.resolveTxt(`_dmarc.${orgDomain}`, { nxdomainIsAnswer: true }),
  ]);

  if (homeR.status === 'rejected') throw mapNetworkError(homeR.reason);
  const { resp, finalUrl, httpsError } = homeR.value;
  const isHttps = finalUrl.protocol === 'https:';

  const headers = Object.fromEntries(
    Object.entries(resp.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  const body = typeof resp.body === 'string' ? resp.body : '';

  const checks = [];

  // Connection
  checks.push(
    isHttps
      ? check('https_available', 'connection', 'pass', null)
      : check(
          'https_available',
          'connection',
          'fail',
          httpsError ? 'HTTPS did not respond' : 'redirected away from HTTPS'
        )
  );
  checks.push(evaluateHttpRedirect(httpR.status === 'fulfilled' ? httpR.value : null));
  checks.push(
    ...evaluateTls(
      tlsR.status === 'fulfilled' ? tlsR.value : null,
      deps.now ? deps.now() : Date.now()
    )
  );
  checks.push(evaluateMixedContent(body, isHttps));

  // Browser protections
  checks.push(
    evaluateHsts(headers, isHttps),
    evaluateCsp(headers),
    evaluateFrameProtection(headers),
    evaluateNosniff(headers),
    evaluateReferrerPolicy(headers),
    evaluatePermissionsPolicy(headers)
  );

  // Cookies and information leaks
  checks.push(...evaluateCookies(headers['set-cookie']));
  checks.push(...evaluateDisclosure(headers, body));

  // Email spoofing protection
  checks.push(evaluateSpf(spfR.status === 'fulfilled' ? spfR.value : null));
  checks.push(evaluateDmarc(dmarcR.status === 'fulfilled' ? dmarcR.value : null));

  // Courtesy
  checks.push(evaluateSecurityTxt(secTxtR.status === 'fulfilled' ? secTxtR.value : null));

  return {
    target: {
      host,
      emailDomain: orgDomain,
      finalUrl: clean(`${finalUrl.origin}${finalUrl.pathname}`),
    },
    checks,
    summary: scoreChecks(checks),
    checkedAt: new Date(deps.now ? deps.now() : Date.now()).toISOString(),
  };
}
