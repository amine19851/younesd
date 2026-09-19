const attempts = new Map(); // key: userId, value: { count, lockedUntil }
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

function checkLoginRateLimit(userId) {
  const entry = attempts.get(userId);
  if (entry?.lockedUntil && Date.now() < entry.lockedUntil)
    return { allowed: false, retryAfterMs: entry.lockedUntil - Date.now() };
  return { allowed: true };
}

function recordFailedAttempt(userId) {
  const entry = attempts.get(userId) ?? { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_ATTEMPTS) entry.lockedUntil = Date.now() + LOCKOUT_MS;
  attempts.set(userId, entry);
}

function clearAttempts(userId) {
  attempts.delete(userId);
}

module.exports = { checkLoginRateLimit, recordFailedAttempt, clearAttempts };
