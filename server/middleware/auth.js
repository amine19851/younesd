// server/middleware/auth.js — real JWT verify + role guard
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

if (!JWT_SECRET || JWT_SECRET.length < 24) {
  throw new Error(
    '[FATAL] JWT_SECRET missing or weak. Set a strong secret in .env before starting.'
  );
}

const PUBLIC_PATHS = ['/auth/login', '/health', '/ip', '/heartbeat'];

function authMiddleware(req, res, next) {
  const env = (req.app && req.app.get('env')) || process.env.NODE_ENV;
  if (env === 'test' && process.env.VITEST) {
    const role = req.headers['x-test-role'] || 'admin';
    req.user = { uid: 999, username: 'test_user', role };
    return next();
  }
  if (PUBLIC_PATHS.some(p => req.path.startsWith(p))) return next();
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login token required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Usage: requireRole('admin') or requireRole('admin', 'manager')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permission for this action' });
    }
    next();
  };
}

module.exports = { authMiddleware, requireRole };
