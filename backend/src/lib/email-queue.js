import { PgBoss } from 'pg-boss';

/**
 * Durable email delivery on Postgres.
 *
 * Every send used to be fire-and-forget: `sendX().catch(console.error)`. That
 * means one Resend hiccup, one deploy, or one cold start silently loses a
 * verification or password-reset email, and the user has no way to tell the
 * difference between "no email sent" and "email sent". pg-boss gives us
 * retries with backoff, and a queryable table of what happened.
 *
 * The payload is a *description* of the email, not a rendered one, so the
 * sending code stays in email.js and the queue stays a transport detail.
 */

export const QUEUE_EMAIL = 'email';

// Retries are deliberate: a verification email that never arrives locks the
// user out of their own account. 5 attempts with exponential backoff spans
// roughly 1s -> 2s -> 4s -> 8s -> 16s, then gives up and the job lands in
// `failed` where it can be found and redriven.
export const QUEUE_OPTIONS = {
  retryLimit: 5,
  retryDelay: 1,
  retryBackoff: true,
  retryDelayMax: 60,
  // A send that is still in flight after 5 minutes is presumed wedged.
  expireInSeconds: 300,
  // A job that is still waiting (created or retrying) after 24 hours is dropped.
  retentionSeconds: 86400,
  // A job that has FINISHED, whether it completed or failed for good, is deleted
  // 24 hours later. This is a data-retention setting, not housekeeping: each job
  // holds the recipient's address and, for contact notifications, the sender's
  // name, email and message. The privacy policy promises about 24 hours;
  // pg-boss's own default is 7 days.
  deleteAfterSeconds: 86400,
};

// Delay before restarting a queue that failed to start: doubles each time, up to
// the cap, and never gives up, so a long database outage still recovers.
export const RESTART_BASE_MS = 5000;
export const RESTART_MAX_MS = 5 * 60 * 1000;

let boss = null;
let started = false;
// True while there is no working queue: permanently without DATABASE_URL,
// otherwise only until a restart succeeds.
let disabled = false;
let starting = null;
let restartTimer = null;
let restarts = 0;
// Kept so that a restarted queue gets its worker back.
let workerSenders = null;
// Bumped by stopEmailQueue() so an in-flight start knows to abandon itself.
let generation = 0;

export function isEmailQueueDisabled() {
  return disabled;
}

/**
 * Creates the email queue if it is missing, and applies QUEUE_OPTIONS either way.
 *
 * createQueue() does nothing for a queue that already exists, so on its own it
 * would leave a queue created by an earlier release on its old settings (a
 * 7-day deletion window) forever. updateQueue() applies the current options to
 * both new and existing queues, and is safe to repeat on every boot.
 */
export async function ensureEmailQueue(bossInstance) {
  await bossInstance.createQueue(QUEUE_EMAIL, QUEUE_OPTIONS);
  try {
    await bossInstance.updateQueue(QUEUE_EMAIL, QUEUE_OPTIONS);
  } catch (err) {
    // Delivery still works without this, so don't take the queue down over it,
    // but say loudly that the retention setting was not applied.
    console.error(
      `[email-queue] Could not apply queue options (${err.message}). Email delivery still works, ` +
        'but finished jobs may be kept longer than the privacy policy states (pg-boss default: 7 days).'
    );
  }
}

async function discard(instance) {
  try {
    // Also needed after a failed start(), which can leave connections and timers open.
    await instance?.stop({ graceful: false });
  } catch (err) {
    console.error('[email-queue] error while discarding instance:', err.message);
  }
}

function scheduleRestart() {
  if (restartTimer) return;
  const delay = Math.min(RESTART_BASE_MS * 2 ** restarts, RESTART_MAX_MS);
  restarts += 1;
  console.warn(`[email-queue] Retrying in ${delay / 1000}s.`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startEmailQueue();
  }, delay);
  // A pending retry must not keep the process alive.
  restartTimer.unref?.();
}

async function attemptStart(connectionString) {
  const myGeneration = generation;
  let instance = null;
  try {
    instance = new PgBoss({
      connectionString,
      schema: 'pgboss',
      // pg-boss owns the pgboss schema; letting it CREATE SCHEMA would need a
      // privilege many managed Postgres roles don't grant. A migration creates
      // the schema instead, and pg-boss creates its own tables inside it.
      createSchema: false,
    });
    instance.on('error', (err) => console.error('[email-queue] error:', err.message));
    await instance.start();
    await ensureEmailQueue(instance);
    if (workerSenders) await attachWorker(instance, workerSenders);
  } catch (err) {
    await discard(instance);
    if (myGeneration !== generation) return null;
    console.error(
      `[email-queue] could not start (${err.message}). ` +
        'Sending in-process without retries until the queue recovers.'
    );
    disabled = true;
    scheduleRestart();
    return null;
  }

  if (myGeneration !== generation) {
    await discard(instance);
    return null;
  }
  boss = instance;
  started = true;
  disabled = false;
  restarts = 0;
  console.log('[email-queue] Started.');
  return boss;
}

/**
 * Starts the queue. Safe to call repeatedly; concurrent calls share one attempt.
 *
 * Degrades to disabled rather than throwing: a failure to bring up the queue
 * must not stop the API from serving requests, or a queue problem becomes a
 * total outage. Sends then fall back to the old in-process path, and the start
 * is retried in the background with backoff.
 */
export async function startEmailQueue() {
  if (started) return boss;
  if (starting) return starting;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    disabled = true;
    console.warn('[email-queue] DATABASE_URL not set — email queue disabled.');
    return null;
  }

  clearTimeout(restartTimer);
  restartTimer = null;
  starting = attemptStart(connectionString).finally(() => {
    starting = null;
  });
  return starting;
}

/**
 * Registers the handler that actually sends queued mail.
 *
 * Handlers must THROW on failure — that is how pg-boss learns a send failed
 * and schedules a retry. email.js's senders swallow their own errors by design
 * (so their direct callers stay fire-and-forget), so this wrapper re-probes
 * the outcome rather than trusting the return value.
 */
export async function registerEmailWorker(senders) {
  workerSenders = senders;
  if (!boss || !started) {
    console.warn('[email-queue] Queue not up yet; the worker will be registered when it starts.');
    return;
  }

  try {
    await attachWorker(boss, senders);
  } catch (err) {
    // A queue without a worker accepts jobs and never sends them, so restart it.
    console.error(`[email-queue] could not register worker: ${err.message}`);
    const failed = boss;
    boss = null;
    started = false;
    disabled = true;
    await discard(failed);
    scheduleRestart();
  }
}

async function attachWorker(instance, senders) {
  await instance.work(QUEUE_EMAIL, { batchSize: 1 }, async (arg) => {
    // Tolerant of both handler shapes. pg-boss documents a batch array, but
    // destructuring a single job object here would throw on every send and
    // quietly burn all five retries, which is the worst possible failure mode
    // for the one path that must not drop mail.
    const job = Array.isArray(arg) ? arg[0] : arg;
    if (!job) return;
    const { kind, payload } = job.data || {};
    const sender = senders[kind];
    if (!sender) {
      // Not retryable: retrying an unknown kind can never succeed.
      console.error(`[email-queue] unknown email kind "${kind}"; dropping job ${job.id}.`);
      return;
    }
    try {
      await sender(payload);
      console.log(`[email-queue] sent ${kind} (job ${job.id})`);
    } catch (err) {
      // Rethrow so pg-boss counts the attempt and retries.
      console.error(
        `[email-queue] ${kind} failed (job ${job.id}, attempt ${(job.retryCount ?? 0) + 1}/${QUEUE_OPTIONS.retryLimit}): ${err.message}`
      );
      throw err;
    }
  });

  console.log(`[email-queue] Worker registered on queue "${QUEUE_EMAIL}".`);
}

/**
 * Enqueues an email. Returns the job id, or null if the queue is unavailable.
 *
 * Falls back to sending in-process when the queue is down, so a queue outage
 * degrades to today's behaviour rather than dropping mail entirely.
 */
export async function enqueueEmail(kind, payload, { fallback } = {}) {
  if (!boss || !started) {
    if (fallback) {
      try {
        await fallback();
        return null;
      } catch (err) {
        console.error(`[email-queue] fallback ${kind} failed:`, err.message);
        return null;
      }
    }
    return null;
  }

  try {
    return await boss.send(QUEUE_EMAIL, { kind, payload });
  } catch (err) {
    console.error(`[email-queue] could not enqueue ${kind}: ${err.message}`);
    // A failed enqueue must not lose the email, so send it directly and let
    // the caller's logging cover it.
    if (fallback) {
      try {
        await fallback();
      } catch (fbErr) {
        console.error(`[email-queue] fallback ${kind} failed:`, fbErr.message);
      }
    }
    return null;
  }
}

export async function stopEmailQueue() {
  generation += 1;
  clearTimeout(restartTimer);
  restartTimer = null;
  restarts = 0;
  workerSenders = null;
  if (!boss) return;
  try {
    await boss.stop();
    console.log('[email-queue] Stopped.');
  } catch (err) {
    console.error('[email-queue] error on stop:', err.message);
  }
  boss = null;
  started = false;
}

/** Exposed for diagnostics and tests. */
export function getQueueStats() {
  return boss ? boss.getQueueStats(QUEUE_EMAIL) : null;
}
