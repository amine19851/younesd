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
  '/auth/users',
  '/auth/logout',
  '/auth/change-pin',
  '/health',
  '/ip',
  '/heartbeat',
];

function authMiddleware(req, res, next) {
  if (req.user) return next();
  if (process.env.NODE_ENV === 'test' && process.env.VITEST) {
    const role = req.headers['x-test-role'] || 'admin';
    req.user = { uid: 999, username: 'test_user', role };
    return next();
  }
  if (PUBLIC_PATHS.some(p => req.path.startsWith(p))) return next();
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login token required' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    try {
      const { db } = require('../db');
      const user = db
        .prepare('SELECT status, token_version FROM app_users WHERE id = ?')
        .get(decoded.uid);
      if (!user || user.status !== 'active' || user.token_version !== decoded.tokenVersion) {
        return res.status(401).json({ error: 'Token revoked or account disabled' });
      }
      req.user = decoded;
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
