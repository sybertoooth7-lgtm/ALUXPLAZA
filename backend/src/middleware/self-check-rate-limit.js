// backend/src/middleware/self-check-rate-limit.js
// Limits for the public, unauthenticated website self-check.
//
// Both run inside routes/selfCheck.js, after the request body has been validated.
//
// Two separate budgets, because there are two ways to misuse it:
//   1. One visitor running scan after scan        -> per-IP limiter.
//   2. Many visitors aiming at the SAME third-party site, so that our server
//      becomes the source of repeated requests to it -> per-target limiter.

import rateLimit from 'express-rate-limit';
import { PostgresRateLimitStore } from '../lib/rate-limit-store.js';
import { rateLimitKey } from './rate-limit.js';

export const selfCheckLimiter = rateLimit({
  windowMs: (Number(process.env.SELF_CHECK_WINDOW_MINUTES) || 15) * 60 * 1000,
  max: Number(process.env.SELF_CHECK_RATE_LIMIT_MAX) || 5,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PostgresRateLimitStore(),
  keyGenerator: (req) => rateLimitKey('selfcheck', req),
  handler: (req, res) => {
    res.status(429).json({
      error: 'rate_limited',
      message: 'Too many checks. Please try again later.',
    });
  },
});

export const selfCheckHostKey = (req) => `selfcheck-host:${req.selfCheckHost}`;

// Runs after the route has validated the target and set req.selfCheckHost.
// Requests with no valid host skip it; they are rejected by the route anyway.
export const selfCheckHostLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.SELF_CHECK_HOST_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PostgresRateLimitStore(),
  skip: (req) => !req.selfCheckHost,
  keyGenerator: selfCheckHostKey,
  handler: (req, res) => {
    res.status(429).json({
      error: 'target_rate_limited',
      message: 'This site was checked many times recently. Please try again later.',
    });
  },
});
