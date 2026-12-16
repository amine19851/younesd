// P1-1: strict per-IP throttles for public login metadata endpoints.
// Deliberately independent from the DB-backed loginThrottle: these endpoints are
// reachable without a session, so they must never touch the auth tables and must
// keep failing closed while the database is busy.
const { isTestEnvironment } = require('../lib/isTestEnvironment');

const WINDOW_MS = Number(process.env.AUTH_USERS_FOR_LOGIN_WINDOW_MS) || 60_000;
const MAX_REQUESTS = process.env.AUTH_USERS_FOR_LOGIN_MAX
  ? Number(process.env.AUTH_USERS_FOR_LOGIN_MAX)
  : isTestEnvironment()
    ? 1000
    : 30;

const registeredMaps = [];

function normalizeIp(ip) {
  if (ip == null || ip === '') return 'unknown';
  const str = String(ip);
  return str.startsWith('::ffff:') ? str.substring(7) : str;
}

function pruneStale(map, now) {
  if (map.size < 512) return;
  for (const [key, entry] of map) {
    if (now - entry.windowStartMs >= WINDOW_MS) map.delete(key);
  }
}

function createPublicIpThrottle() {
  const hitsByIp = new Map();
  registeredMaps.push(hitsByIp);

  function checkAndConsume(ip, now = Date.now()) {
    const key = normalizeIp(ip);
    const entry = hitsByIp.get(key);
    if (!entry || now - entry.windowStartMs >= WINDOW_MS) {
      hitsByIp.set(key, { count: 1, windowStartMs: now });
      pruneStale(hitsByIp, now);
      return { allowed: true, remaining: Math.max(MAX_REQUESTS - 1, 0), retryAfterMs: 0 };
    }
    if (entry.count >= MAX_REQUESTS) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: WINDOW_MS - (now - entry.windowStartMs),
      };
    }
    entry.count += 1;
    return { allowed: true, remaining: Math.max(MAX_REQUESTS - entry.count, 0), retryAfterMs: 0 };
  }

  return function publicIpThrottleMiddleware(req, res, next) {
    const result = checkAndConsume(req.ip);
    res.setHeader('X-RateLimit-Limit', String(MAX_REQUESTS));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(Math.max(Math.ceil(result.retryAfterMs / 1000), 1)));
      return res.status(429).json({ code: 'TOO_MANY_ATTEMPTS', retryAfterMs: result.retryAfterMs });
    }
    return next();
  };
}

const publicUsersThrottle = createPublicIpThrottle();
const publicOwnerThrottle = createPublicIpThrottle();

function __resetPublicUsersThrottle() {
  for (const map of registeredMaps) {
    map.clear();
  }
}

module.exports = {
  createPublicIpThrottle,
  publicUsersThrottle,
  publicOwnerThrottle,
  __resetPublicUsersThrottle,
  WINDOW_MS,
  MAX_REQUESTS,
};
