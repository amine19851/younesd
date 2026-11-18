const {
  validateSession,
  touchSession,
  extractSessionTokenFromCookie,
  getSessionCookieOptions,
} = require('../services/session.service');
const { loadUserById } = require('../services/auth.service');
const { db } = require('../db'); // Assuming db is exported from here

const attachSession = (req, res, next) => {
  const token = extractSessionTokenFromCookie(req.headers.cookie);

  if (!token) return next(); // req.user stays undefined

  const validation = validateSession(db, token);
  if (!validation.ok) {
    res.clearCookie('session_token', getSessionCookieOptions(req));
    if (validation.code === 'EXPIRED_IDLE') req.sessionExpiredReason = 'idle';
    return next();
  }

  touchSession(db, token);

  const user = loadUserById(db, validation.userId);
  if (user) {
    if (!user.isActive) {
      res.clearCookie('session_token', getSessionCookieOptions(req));
      req.sessionExpiredReason = 'disabled';
      req.user = null;
      return next();
    }
    req.user = user;
    // Legacy compatibility aliases for existing backend routes
    req.user.uid = user.id;
    req.user.username = user.fullName;
  }

  next();
};

module.exports = {
  attachSession,
};
