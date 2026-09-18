const { hasPermission } = require('../services/auth.service');

/**
 * @contract 401 if no authenticated session; 403 if session lacks the permission string.
 */
function requirePermission(permission) {
  return (req, res, next) => {
    // Check if req.user exists (would be populated by an auth middleware)
    if (!req.user) {
      return res.status(401).json({ code: 'UNAUTHENTICATED' });
    }

    if (req.user.mustChangeCredentials && permission !== 'auth:change_credentials') {
      return res.status(403).json({ code: 'MUST_CHANGE_CREDENTIALS' });
    }

    // Anyone logged in is allowed to change their own PIN
    if (permission === 'auth:change_credentials') {
      return next();
    }

    if (!hasPermission(req.user, permission)) {
      return res.status(403).json({ code: 'FORBIDDEN', requiredPermission: permission });
    }

    next();
  };
}

module.exports = {
  requirePermission,
};
