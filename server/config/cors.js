const cors = require('cors');

// P1-2: explicit allow-list only. No RFC1918 / *.local wildcards.
function splitOrigins(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map(entry => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

const EXPLICIT_ORIGINS = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  // Electron desktop shell loads the bundled client from this loopback origin
  'http://127.0.0.1:3000',
  ...(process.env.PORT ? [`http://127.0.0.1:${process.env.PORT}`] : []),
  ...splitOrigins(process.env.CLIENT_ORIGIN),
]);

// Paths that must stay reachable for liveness probes and pre-flight health checks
// even when the caller never sends an Origin header.
const PUBLIC_NO_ORIGIN_PATHS = new Set([
  '/health',
  '/api/health',
  '/heartbeat',
  '/api/heartbeat',
  '/api/mobile/health',
  '/api/mobile/sync/health',
]);

function normalizePath(reqPath) {
  if (!reqPath) return '/';
  return reqPath.replace(/\/+$/, '') || '/';
}

function isPublicNoOriginPath(reqPath) {
  return PUBLIC_NO_ORIGIN_PATHS.has(normalizePath(reqPath));
}

// A request that comes from a browser and is cross-origin always carries an
// Origin header. A missing Origin together with these fetch-metadata headers is
// therefore a forged/ambiguous cross-origin request: reject it.
function isCrossOriginBrowserSignal(req) {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  // Only a real browser cross-origin context counts. Plain fetch/HTTP clients
  // (Node fetch sets sec-fetch-mode: cors on its own) carry no sec-fetch-site.
  return site === 'cross-site' || site === 'same-site';
}

/**
 * @param {string|undefined|null} origin
 * @param {(err: Error|null, allowed?: boolean) => void} cb
 * @param {{ allowNoOrigin?: boolean }} [options] allowNoOrigin defaults to true
 */
const isAllowedOrigin = (origin, cb, options = {}) => {
  const allowNoOrigin = options.allowNoOrigin !== false;
  if (!origin) {
    if (allowNoOrigin) return cb(null, true);
    return cb(new Error('Not allowed by CORS: missing origin'));
  }
  if (EXPLICIT_ORIGINS.has(origin)) return cb(null, true);
  return cb(new Error('Not allowed by CORS: ' + origin));
};

const baseOptions = {
  credentials: true,
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Idempotency-Key',
    'x-idempotency-key',
    'x-device-token',
    'x-device-id',
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
};

// Kept for consumers that only need the declarative shape (socket.io, tests).
const corsOptions = {
  origin: isAllowedOrigin,
  ...baseOptions,
};

const lenientMiddleware = cors({ ...baseOptions, origin: isAllowedOrigin });
const strictMiddleware = cors({
  ...baseOptions,
  origin: (origin, cb) => isAllowedOrigin(origin, cb, { allowNoOrigin: false }),
});

// Same-origin GET requests (the desktop shell and the mobile WebView fetching the
// API they are served from) carry no Origin header by spec, so a missing origin is
// allowed unless the request itself declares a cross-origin browser context.
const corsMiddleware = (req, res, next) => {
  const strict = isCrossOriginBrowserSignal(req) && !isPublicNoOriginPath(req.path || '');
  return (strict ? strictMiddleware : lenientMiddleware)(req, res, next);
};

module.exports = {
  corsMiddleware,
  corsOptions,
  isAllowedOrigin,
  isPublicNoOriginPath,
  EXPLICIT_ORIGINS,
};
