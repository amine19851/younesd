// server/middleware/auth.js — real JWT verify + role guard
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

const {
  extractSessionTokenFromCookie,
  getSessionCookieOptions,
  validateSession,
  touchSession,
  revokeSession,
} = require('../services/session.service');

if (!JWT_SECRET || JWT_SECRET.length < 24) {
  throw new Error(
    '[FATAL] JWT_SECRET missing or weak. Set a strong secret in .env before starting.'
  );
}

const PUBLIC_PATHS = [
  '/auth/login',
  '/auth/login-pin',
  '/auth/login-owner',
  '/auth/owner',
  '/auth/recovery/recover',
  // P1-1: only the minimal login-directory endpoint stays public.
  '/auth/users/for-login',
  '/auth/logout',
  '/health',
  '/heartbeat',
  '/mobile/health',
  '/mobile/sync/health',
];

const PUBLIC_PATH_SET = new Set(PUBLIC_PATHS);
const CHANGE_CREDENTIAL_EXCEPTION_SET = new Set([
  '/auth/change-pin',
  '/auth/change-password',
  '/auth/logout',
  '/auth/session',
]);

function normalizeRequestPath(reqPath) {
  if (!reqPath || reqPath === '/') return '/';
  return reqPath.replace(/\/+$/, '') || '/';
}

function authMiddleware(req, res, next) {
  const normalizedPath = normalizeRequestPath(req.path);
  const authHeader =
    typeof req.headers?.authorization === 'string' ? req.headers.authorization : '';
  const bearerValue = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const hasJwtBearer = Boolean(bearerValue && bearerValue.includes('.'));
  const hasNonJwtBearer = Boolean(bearerValue && !bearerValue.includes('.'));

  const isChangeCredentialsException = pathStr =>
    CHANGE_CREDENTIAL_EXCEPTION_SET.has(normalizeRequestPath(pathStr));

  if (req.sessionExpiredReason === 'disabled' && !PUBLIC_PATH_SET.has(normalizedPath)) {
    return res.status(401).json({ error: 'Token revoked or account disabled' });
  }

  if (
    req.user?.mustChangeCredentials &&
    !isChangeCredentialsException(req.path) &&
    normalizedPath !== '/auth/logout'
  ) {
    return res.status(403).json({ error: 'MUST_CHANGE_CREDENTIALS' });
  }

  const hasDeviceCredentials = Boolean(
    req.headers?.['x-device-id'] && (req.headers?.['x-device-token'] || hasNonJwtBearer)
  );
  const isMobileDevicePull =
    normalizedPath === '/mobile/pull' &&
    !(hasJwtBearer && !req.headers?.['x-device-token']) &&
    Boolean(
      req.query?.device_id || req.headers?.['x-device-id'] || req.headers?.['x-device-token']
    );
  const isMobileDevicePhoneOcr =
    normalizedPath === '/phone/ocr' &&
    Boolean(req.headers?.['x-device-id'] && (req.headers?.['x-device-token'] || hasNonJwtBearer));
  const isMobileDeviceVerifyOrConfig =
    (normalizedPath === '/mobile/verify' || normalizedPath === '/mobile/config') &&
    hasDeviceCredentials;
  const isMobileDeviceM2Read =
    String(req.method || '').toUpperCase() === 'GET' &&
    (normalizedPath === '/mobile/purchase-orders' ||
      normalizedPath === '/mobile/batches/expiring' ||
      normalizedPath === '/mobile/pos-terminals' ||
      normalizedPath === '/mobile/my-submissions' ||
      normalizedPath.startsWith('/mobile/inventory/')) &&
    hasDeviceCredentials;
  const isMobileDeviceWrite =
    (normalizedPath === '/mobile/push' ||
      normalizedPath === '/mobile/sync/push' ||
      normalizedPath === '/mobile/live-scan') &&
    Boolean(req.headers?.['x-device-token'] || hasDeviceCredentials || hasNonJwtBearer);
  const isMobileGhostPost =
    normalizedPath === '/ghost-items' &&
    String(req.method || '').toUpperCase() === 'POST' &&
    hasDeviceCredentials;
  const isMobilePairExchange = normalizedPath === '/mobile/pair/exchange';

  if (
    PUBLIC_PATH_SET.has(normalizedPath) ||
    (!req.user?.mustChangeCredentials &&
      (isMobileDevicePull ||
        isMobileDevicePhoneOcr ||
        isMobileDeviceVerifyOrConfig ||
        isMobileDeviceM2Read ||
        isMobileDeviceWrite ||
        isMobileGhostPost ||
        isMobilePairExchange))
  ) {
    return next();
  }

  if (req.sessionExpiredReason === 'disabled') {
    return res.status(401).json({ error: 'Token revoked or account disabled' });
  }

  if (req.user) {
    if (req.user.mustChangeCredentials && !isChangeCredentialsException(req.path)) {
      return res.status(403).json({ error: 'MUST_CHANGE_CREDENTIALS' });
    }
    return next();
  }

  if (
    process.env.NODE_ENV === 'test' &&
    process.env.VITEST &&
    process.env.NODE_ENV !== 'production'
  ) {
    const role = req.headers['x-test-role'] || 'admin';
    const parsedUid = req.headers['x-test-uid']
      ? parseInt(req.headers['x-test-uid'], 10)
      : undefined;
    req.user = {
      id: parsedUid,
      uid: parsedUid ?? 999,
      username: 'test_user',
      role: { name: role, permissions: ['*'] },
    };
    return next();
  }

  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;

  if (!token) {
    // Fallback to session cookie
    const sessionToken = extractSessionTokenFromCookie(req.headers.cookie);

    if (sessionToken) {
      const { loadUserById } = require('../services/auth.service');
      const { db } = require('../db');

      const validation = validateSession(db, sessionToken);
      if (validation.ok) {
        // Touch the session to reset the idle timer on every authenticated request
        touchSession(db, sessionToken);
        const user = loadUserById(db, validation.userId);
        if (user) {
          if (!user.isActive) {
            revokeSession(db, sessionToken);
            res.clearCookie('session_token', getSessionCookieOptions(req));
            return res.status(401).json({ error: 'Token revoked or account disabled' });
          }
          req.user = user;
          req.user.uid = user.id;
          req.user.username = user.username || user.fullName;

          if (req.user.mustChangeCredentials && !isChangeCredentialsException(req.path)) {
            return res.status(403).json({ error: 'MUST_CHANGE_CREDENTIALS' });
          }
          return next();
        }
      }
    }

    if (req.sessionExpiredReason === 'idle') {
      return res.status(401).json({ error: 'SESSION_IDLE_TIMEOUT' });
    }

    return res.status(401).json({ error: 'Login token required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const lookupId = decoded.id ?? decoded.uid;
    if (decoded.tokenVersion === undefined || decoded.tokenVersion === null || !lookupId) {
      return res.status(401).json({ error: 'Token revoked or account disabled' });
    }
    try {
      const { db } = require('../db');
      const user = db
        .prepare(
          `SELECT u.id, u.full_name, u.username, u.is_active, u.token_version, u.must_change_credentials,
                  r.id AS role_id, r.name AS role_name, r.permissions
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE u.id = ?`
        )
        .get(lookupId);
      if (!user || user.is_active !== 1 || user.token_version !== decoded.tokenVersion) {
        return res.status(401).json({ error: 'Token revoked or account disabled' });
      }
      let permissions = [];
      try {
        permissions = JSON.parse(user.permissions);
      } catch {
        permissions = [];
      }
      req.user = {
        ...decoded,
        id: user.id,
        uid: user.id,
        username: user.username || user.full_name || decoded.username,
        fullName: user.full_name || user.username,
        tokenVersion: user.token_version,
        isActive: true,
        mustChangeCredentials: user.must_change_credentials === 1,
        role: {
          id: user.role_id,
          name: user.role_name,
          permissions,
        },
      };

      if (req.user.mustChangeCredentials && !isChangeCredentialsException(req.path)) {
        return res.status(403).json({ error: 'MUST_CHANGE_CREDENTIALS' });
      }
      return next();
    } catch {
      return res.status(503).json({ error: 'Authentication service unavailable' });
    }
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Usage: requireRole('admin') or requireRole('admin', 'manager')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    const role = typeof req.user.role === 'string' ? req.user.role : req.user.role?.name;
    if (!roles.includes(role)) {
      return res.status(403).json({ error: 'Insufficient permission for this action' });
    }
    next();
  };
}

module.exports = { authMiddleware, requireRole, requireAuth: authMiddleware };
