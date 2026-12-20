// backend/src/routes/selfCheck.js
// POST /api/self-check — public, passive website self-check.
// See lib/selfCheck.js for exactly what is (and is not) done to the target.

import { Router } from 'express';
import { logger } from '../logger.js';
import { runSelfCheck, normalizeSelfCheckTarget, SelfCheckError } from '../lib/selfCheck.js';
import { selfCheckLimiter, selfCheckHostLimiter } from '../middleware/self-check-rate-limit.js';

const router = Router();

// A scan opens several outbound connections, so the number running at once is
// capped per process. Past that, callers get a clear "busy" answer instead of
// the server slowing down for everyone.
const MAX_CONCURRENT_SCANS = Number(process.env.SELF_CHECK_MAX_CONCURRENT) || 8;
const DEADLINE_MS = 25000;
let activeScans = 0;

const STATUS_BY_CODE = {
  invalid_target: 400,
  not_confirmed: 400,
  blocked_target: 400,
  unresolvable: 422,
  unreachable: 502,
  timeout: 504,
  busy: 503,
};

// Fixed messages on purpose. Low-level network errors can carry addresses and
// internals, and none of that belongs in a public response.
const MESSAGE_BY_CODE = {
  invalid_target: 'Enter a website address such as example.co.ke.',
  not_confirmed: 'Please confirm you own or manage this website.',
  blocked_target: 'That address cannot be checked.',
  unresolvable: 'That website address could not be found.',
  unreachable: 'The website did not respond.',
  timeout: 'The check took too long. Please try again.',
  busy: 'The checker is busy. Please try again in a minute.',
  internal: 'Something went wrong. Please try again.',
};

function sendError(res, code) {
  const status = STATUS_BY_CODE[code] || 500;
  return res.status(status).json({ error: code, message: MESSAGE_BY_CODE[code] });
}

function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SelfCheckError('timeout')), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// Validates the body and records the normalised host on the request, so the
// per-target limiter that follows can key on it.
function prepare(req, res, next) {
  const body = req.body || {};
  if (body.confirmed !== true) return sendError(res, 'not_confirmed');
  const target = normalizeSelfCheckTarget(body.url);
  if (!target.ok) return sendError(res, target.reason);
  req.selfCheckHost = target.host;
  return next();
}

// Order matters. Validation comes first so a typo or an unticked box never uses
// up a visitor's scans; the visitor's own budget comes before the target's, so a
// visitor who is over their limit cannot burn a site's budget either.
router.post('/', prepare, selfCheckLimiter, selfCheckHostLimiter, async (req, res) => {
  if (activeScans >= MAX_CONCURRENT_SCANS) return sendError(res, 'busy');

  activeScans++;
  try {
    const result = await withDeadline(runSelfCheck(req.selfCheckHost), DEADLINE_MS);
    // Only the host is logged, so abuse against a third-party site can be
    // traced. Results are never stored.
    logger.info({ host: req.selfCheckHost, score: result.summary.score }, 'self-check completed');
    return res.json({ success: true, result });
  } catch (err) {
    if (err instanceof SelfCheckError) {
      logger.info({ host: req.selfCheckHost, code: err.code }, 'self-check not completed');
      return sendError(res, err.code);
    }
    logger.error({ err: err.message, host: req.selfCheckHost }, 'self-check failed');
    return sendError(res, 'internal');
  } finally {
    activeScans--;
  }
});

export default router;
