// Wave M1-B: Fixed-window in-memory rate limiters for mobile device endpoints and pairing exchange.
const { isTestEnvironment } = require('../lib/isTestEnvironment');

const WINDOW_MS = 60_000;
const DEVICE_MAX_REQUESTS = process.env.MOBILE_DEVICE_RATE_MAX
  ? Number(process.env.MOBILE_DEVICE_RATE_MAX)
  : isTestEnvironment()
    ? 5000
    : 300;
const PAIR_EXCHANGE_MAX_REQUESTS = process.env.MOBILE_PAIR_EXCHANGE_MAX
  ? Number(process.env.MOBILE_PAIR_EXCHANGE_MAX)
  : isTestEnvironment()
    ? 100
    : 15;

const registeredMaps = [];

function normalizeIp(ip) {
  if (ip == null || ip === '') return 'unknown';
  const str = String(ip);
  return str.startsWith('::ffff:') ? str.substring(7) : str;
}

function pruneStale(map, windowMs, now) {
  if (map.size < 1024) return;
  for (const [key, entry] of map) {
    if (now - entry.windowStartMs >= windowMs) map.delete(key);
  }
}

function createWindowLimiter({ keyFn, maxRequests, windowMs = WINDOW_MS }) {
  const hits = new Map();
  registeredMaps.push(hits);

  return function mobileRateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const key = keyFn(req);
    let entry = hits.get(key);
    if (!entry || now - entry.windowStartMs >= windowMs) {
      entry = { count: 1, windowStartMs: now };
      hits.set(key, entry);
      pruneStale(hits, windowMs, now);
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(maxRequests - 1, 0)));
      return next();
    }

    if (entry.count >= maxRequests) {
      const retryAfterMs = Math.max(windowMs - (now - entry.windowStartMs), 1);
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(Math.max(Math.ceil(retryAfterMs / 1000), 1)));
      return res.status(429).json({
        success: false,
        code: 'TOO_MANY_ATTEMPTS',
        error: 'Too many mobile authentication requests; retry later',
        retryAfterMs,
      });
    }

    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(maxRequests - entry.count, 0)));
    return next();
  };
}

const mobileDeviceAuthLimiter = createWindowLimiter({
  maxRequests: DEVICE_MAX_REQUESTS,
  keyFn: req => {
    const ip = normalizeIp(req.ip);
    const devId = String(
      req.headers?.['x-device-id'] ||
        req.query?.device_id ||
        req.body?.device_id ||
        req.body?.deviceId ||
        'anon'
    ).trim();
    return `${ip}:${devId}`;
  },
});

const mobilePairExchangeLimiter = createWindowLimiter({
  maxRequests: PAIR_EXCHANGE_MAX_REQUESTS,
  keyFn: req => normalizeIp(req.ip),
});

function __resetMobileDeviceThrottles() {
  for (const map of registeredMaps) {
    map.clear();
  }
}

module.exports = {
  createWindowLimiter,
  mobileDeviceAuthLimiter,
  mobilePairExchangeLimiter,
  __resetMobileDeviceThrottles,
};
