// server/middleware/auth.js — real JWT verify + role guard
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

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
  '/auth/users',
  '/auth/logout',
  '/health',
  '/ip',
  '/heartbeat',
  '/mobile/health',
  '/mobile/sync/health',
  '/mobile/push',
  '/mobile/sync/push',
  '/mobile/pull',
  '/mobile/live-scan',
];

function authMiddleware(req, res, next) {
  if (PUBLIC_PATHS.some(p => req.path.startsWith(p))) return next();

  if (req.sessionExpiredReason === 'disabled') {
    return res.status(401).json({ error: 'Token revoked or account disabled' });
  }

  // Helper to check if a route is exempt from the mustChangeCredentials lockout
  const isChangeCredentialsException = path => {
    return ['/auth/change-pin', '/auth/logout', '/auth/session'].some(p => path.startsWith(p));
  };

  if (req.user) {
    if (req.user.mustChangeCredentials && !isChangeCredentialsException(req.path)) {
      return res.status(403).json({ error: 'MUST_CHANGE_CREDENTIALS' });
    }
    return next();
  }

  if (process.env.NODE_ENV === 'test' && process.env.VITEST) {
    const role = req.headers['x-test-role'] || 'admin';
    req.user = {
      id: req.headers['x-test-uid'] ? parseInt(req.headers['x-test-uid'], 10) : undefined,
      uid: req.headers['x-test-uid'] ? parseInt(req.headers['x-test-uid'], 10) : 999,
      username: 'test_user',
      role: { name: role, permissions: ['*'] },
    };
    return next();
  }

  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;

  if (!token) {
    // Fallback to session cookie
    const cookieHeader = req.headers.cookie;
    let sessionToken = undefined;
    if (cookieHeader) {
      const cookies = cookieHeader.split(';').map(c => c.trim());
      const sessionCookie = cookies.find(c => c.startsWith('session_token='));
      if (sessionCookie) sessionToken = sessionCookie.split('=')[1];
    }

    if (sessionToken) {
      const { validateSession, touchSession } = require('../services/session.service');
      const { loadUserById } = require('../services/auth.service');
      const { db } = require('../db');

      const validation = validateSession(db, sessionToken);
      if (validation.ok) {
        // Touch the session to reset the idle timer on every authenticated request
        touchSession(db, sessionToken);
        const user = loadUserById(db, validation.userId);
        if (user) {
          if (!user.isActive) {
            const { revokeSession } = require('../services/session.service');
            revokeSession(db, sessionToken);
            res.clearCookie('session_token');
            return res.status(401).json({ error: 'Token revoked or account disabled' });
          }
          req.user = user;
          req.user.uid = user.id;
          req.user.username = user.fullName;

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
    try {
      const { db } = require('../db');
      const user = db
        .prepare('SELECT status, token_version, must_change_password FROM app_users WHERE id = ?')
        .get(decoded.uid);
      if (!user || user.status !== 'active' || user.token_version !== decoded.tokenVersion) {
        return res.status(401).json({ error: 'Token revoked or account disabled' });
      }
      req.user = decoded;
      req.user.mustChangeCredentials = user.must_change_password === 1;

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
