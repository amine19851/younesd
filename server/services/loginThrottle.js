const THROTTLE = {
  USER_THRESHOLD: 5,
  USER_BASE_LOCK_MS: 30000,
  USER_MAX_LOCK_MS: 900000,
  USER_IDLE_RESET_MS: 1800000, // 30 min
  USER_GLOBAL_THRESHOLD: 10,
  USER_GLOBAL_WINDOW_MS: 1800000, // 30 min
  USER_GLOBAL_LOCK_MS: 900000, // 15 min
  IP_THRESHOLD: 20,
  IP_WINDOW_MS: 600000, // 10 min
  IP_LOCK_MS: 900000,
  CLEANUP_AGE_MS: 86400000, // 24h
};

let lastCleanup = 0;

function normalizeIp(ip) {
  if (ip == null || ip === '') return 'unknown';
  const str = String(ip);
  if (str.startsWith('::ffff:')) {
    return str.substring(7);
  }
  return str;
}

function normalizeUserKey(userId) {
  if (userId == null) return 'unknown';
  const str = String(userId).trim();
  if (/^\d+$/.test(str)) {
    const num = Number(str);
    if (Number.isSafeInteger(num)) {
      return String(num);
    }
  }
  return str.toLowerCase();
}

function cleanupOldAttempts(db, now = Date.now()) {
  try {
    const res = db
      .prepare('DELETE FROM login_attempts WHERE updated_at_ms < ?')
      .run(now - THROTTLE.CLEANUP_AGE_MS);
    return res.changes;
  } catch {
    // never throws
    return 0;
  }
}

function checkLoginRateLimit(db, userId, ip, now = Date.now()) {
  try {
    const normIp = normalizeIp(ip);
    const normUser = normalizeUserKey(userId);
    const userKey = `u:${normUser}|${normIp}`;
    const globalUserKey = `user:${normUser}`;
    const ipKey = `ip:${normIp}`;

    const rows = db
      .prepare('SELECT locked_until_ms FROM login_attempts WHERE key IN (?, ?, ?)')
      .all(userKey, globalUserKey, ipKey);

    let retryAfterMs = 0;

    for (const row of rows) {
      if (row.locked_until_ms > now) {
        const remaining = row.locked_until_ms - now;
        if (remaining > retryAfterMs) {
          retryAfterMs = remaining;
        }
      }
    }

    if (retryAfterMs > 0) {
      return { allowed: false, retryAfterMs };
    }
    return { allowed: true, retryAfterMs: 0 };
  } catch (err) {
    // Fail-closed to prevent brute-force bypass during error conditions
    console.error('Login throttle check failed (fail-closed):', err);
    return { allowed: false, retryAfterMs: 60000 };
  }
}

function recordFailedAttempt(db, userId, ip, now = Date.now()) {
  try {
    const normIp = normalizeIp(ip);
    const normUser = normalizeUserKey(userId);
    const userKey = `u:${normUser}|${normIp}`;
    const globalUserKey = `user:${normUser}`;
    const ipKey = `ip:${normIp}`;

    const tx = db.transaction(() => {
      const getRow = db.prepare(
        'SELECT fail_count, window_start_ms, locked_until_ms, updated_at_ms FROM login_attempts WHERE key = ?'
      );
      const insertOrUpdate = db.prepare(`
        INSERT INTO login_attempts (key, fail_count, window_start_ms, locked_until_ms, updated_at_ms)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          fail_count = excluded.fail_count,
          window_start_ms = excluded.window_start_ms,
          locked_until_ms = excluded.locked_until_ms,
          updated_at_ms = excluded.updated_at_ms
      `);

      // 1) USER KEY
      let uRow = getRow.get(userKey);
      if (!uRow || uRow.locked_until_ms <= now) {
        let count = 0;
        let windowStart = now;

        if (uRow) {
          if (now - uRow.updated_at_ms > THROTTLE.USER_IDLE_RESET_MS) {
            count = 0;
          } else {
            count = uRow.fail_count;
            windowStart = uRow.window_start_ms;
          }
        }

        count += 1;
        let lockedUntil = 0;
        if (count >= THROTTLE.USER_THRESHOLD) {
          const p = count - THROTTLE.USER_THRESHOLD;
          const lockMs = Math.min(
            THROTTLE.USER_BASE_LOCK_MS * Math.pow(2, p),
            THROTTLE.USER_MAX_LOCK_MS
          );
          lockedUntil = now + lockMs;
        }

        insertOrUpdate.run(userKey, count, windowStart, lockedUntil, now);
      }

      // 2) GLOBAL USER KEY (cross-IP brute-force protection)
      let gRow = getRow.get(globalUserKey);
      if (!gRow || gRow.locked_until_ms <= now) {
        let count = 0;
        let windowStart = now;

        if (gRow) {
          if (
            now - gRow.window_start_ms > THROTTLE.USER_GLOBAL_WINDOW_MS ||
            (gRow.locked_until_ms > 0 && gRow.locked_until_ms <= now)
          ) {
            count = 0;
            windowStart = now;
          } else {
            count = gRow.fail_count;
            windowStart = gRow.window_start_ms;
          }
        }

        count += 1;
        let lockedUntil = 0;
        if (count >= THROTTLE.USER_GLOBAL_THRESHOLD) {
          lockedUntil = now + THROTTLE.USER_GLOBAL_LOCK_MS;
        }

        insertOrUpdate.run(globalUserKey, count, windowStart, lockedUntil, now);
      }

      // 3) IP KEY
      let ipRow = getRow.get(ipKey);
      if (!ipRow || ipRow.locked_until_ms <= now) {
        let count = 0;
        let windowStart = now;

        if (ipRow) {
          if (
            now - ipRow.window_start_ms > THROTTLE.IP_WINDOW_MS ||
            (ipRow.locked_until_ms > 0 && ipRow.locked_until_ms <= now)
          ) {
            count = 0;
            windowStart = now;
          } else {
            count = ipRow.fail_count;
            windowStart = ipRow.window_start_ms;
          }
        }

        count += 1;
        let lockedUntil = 0;
        if (count >= THROTTLE.IP_THRESHOLD) {
          lockedUntil = now + THROTTLE.IP_LOCK_MS;
        }

        insertOrUpdate.run(ipKey, count, windowStart, lockedUntil, now);
      }
    });

    tx();

    if (now - lastCleanup > 60000) {
      lastCleanup = now;
      cleanupOldAttempts(db, now);
    }
  } catch (err) {
    console.error('Login throttle record fail failed:', err);
  }
}

function clearAttempts(db, userId, ip) {
  try {
    const normIp = normalizeIp(ip);
    const normUser = normalizeUserKey(userId);
    const userKey = `u:${normUser}|${normIp}`;
    const globalUserKey = `user:${normUser}`;
    db.prepare('DELETE FROM login_attempts WHERE key IN (?, ?)').run(userKey, globalUserKey);
  } catch (err) {
    console.error('Login throttle clear failed:', err);
  }
}

module.exports = {
  THROTTLE,
  normalizeIp,
  normalizeUserKey,
  cleanupOldAttempts,
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
};
