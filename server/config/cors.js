const cors = require('cors');

const STATIC_ALLOWED = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
]);

// allow private LAN origins on any port (phone on same Wi-Fi)
const LAN_RE =
  /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

const isAllowedOrigin = (origin, cb) => {
  if (!origin) return cb(null, true);
  if (STATIC_ALLOWED.has(origin)) return cb(null, true);
  if (LAN_RE.test(origin)) return cb(null, true);
  return cb(new Error('Not allowed by CORS: ' + origin));
};

const corsOptions = {
  origin: isAllowedOrigin,
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
};

const corsMiddleware = cors(corsOptions);

module.exports = { corsMiddleware, corsOptions, isAllowedOrigin };
