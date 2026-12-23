// Read-only check: can every enrolled admin's MFA secret be decrypted with the
// current key? Run with production's DATABASE_URL, JWT_SECRET and
// MFA_ENCRYPTION_KEY before deploying a change to the key or to lib/mfa.js:
//
//   node src/scripts/check-mfa-secrets.js
//
// Exits 1 if any secret is unreadable. Never prints secrets or writes to the database.
import db from '../db.js';
import { decryptSecret } from '../lib/mfa.js';

try {
  const { rows } = await db.query(
    'SELECT email, mfa_secret FROM admin_users WHERE mfa_enabled = TRUE ORDER BY email'
  );
  const unreadable = rows.filter((row) => {
    try {
      decryptSecret(row.mfa_secret);
      return false;
    } catch {
      return true;
    }
  });

  console.log(`Enrolled admins: ${rows.length}. Unreadable secrets: ${unreadable.length}.`);
  unreadable.forEach((row) => console.log(`  - ${row.email}`));
  if (unreadable.length > 0) process.exitCode = 1;
} catch (err) {
  console.error(`Check failed: ${err.message}`);
  process.exitCode = 2;
} finally {
  await db.end();
}
