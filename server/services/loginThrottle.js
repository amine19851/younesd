const IP_LIMIT = 20;
const IP_LOCK_MS = 15 * 60 * 1000;

function getUserLockMs(attempts) {
  if (attempts === 5) return 5 * 60 * 1000;
  if (attempts === 6) return 15 * 60 * 1000;
  if (attempts >= 7) return 60 * 60 * 1000;
  return 0;
}

function checkLoginRateLimit(db, userId, ip) {
  try {
    const now = Date.now();
    const userKey = `u:${userId}|${ip}`;
    const ipKey = `ip:${ip}`;

    const rows = db
      .prepare('SELECT key, locked_until FROM login_attempts WHERE key IN (?, ?)')
      .all(userKey, ipKey);
    let retryAfterMs = 0;

    for (const row of rows) {
      if (row.locked_until > now) {
        const remaining = row.locked_until - now;
        if (remaining > retryAfterMs) {
          retryAfterMs = remaining;
        }
      }
    }

    if (retryAfterMs > 0) {
      return { allowed: false, retryAfterMs };
    }
    return { allowed: true };
  } catch (err) {
    // Fail-open
    console.error('Login throttle check failed:', err);
    return { allowed: true };
  }
}

function recordFailedAttempt(db, userId, ip) {
  try {
    const now = Date.now();
    const userKey = `u:${userId}|${ip}`;
    const ipKey = `ip:${ip}`;

    const tx = db.transaction(() => {
      // Helper to update a key
      const updateKey = (key, lockMsFunc, isIp) => {
        let row = db
          .prepare('SELECT attempts, locked_until FROM login_attempts WHERE key = ?')
          .get(key);
        if (!row) {
          row = { attempts: 0, locked_until: 0 };
        }

        // If the lock has expired long ago, we should reset attempts.
        // For IP, we reset if it's past the window (which is same as lock time basically, or if locked_until < now).
        if (row.locked_until > 0 && row.locked_until < now) {
          row.attempts = 0;
        }

        row.attempts += 1;

        let lockMs = 0;
        if (isIp) {
          if (row.attempts >= IP_LIMIT) lockMs = IP_LOCK_MS;
        } else {
          lockMs = getUserLockMs(row.attempts);
        }

        const lockedUntil = lockMs > 0 ? now + lockMs : 0;

        db.prepare(
          `
          INSERT INTO login_attempts (key, attempts, locked_until)
          VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET
            attempts = excluded.attempts,
            locked_until = excluded.locked_until
        `
        ).run(key, row.attempts, lockedUntil);
      };

      updateKey(userKey, null, false);
      updateKey(ipKey, null, true);
    });

    tx();
  } catch (err) {
    console.error('Login throttle record fail failed:', err);
  }
}

function clearAttempts(db, userId, ip) {
  try {
    const userKey = `u:${userId}|${ip}`;
    db.prepare('DELETE FROM login_attempts WHERE key = ?').run(userKey);
  } catch (err) {
    console.error('Login throttle clear failed:', err);
  }
}

module.exports = {
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
};
