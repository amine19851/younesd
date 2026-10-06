// server/services/routeGuardAudit.js

const PUBLIC_PATHS = [
  '/auth/login',
  '/auth/login-pin',
  '/auth/users',
  '/auth/logout',
  '/health',
  '/ip',
  '/heartbeat',
];

/**
 * Checks if a route is a guarded mutating route.
 * @param {string} path - The route path (e.g. '/api/money')
 * @param {string} method - The HTTP method (e.g. 'post')
 * @param {Array<string>} middlewares - Array of middleware function names attached to this specific route.
 * @returns {boolean} true if it is a mutating route and it is NOT guarded (i.e. it lacks requireRole and is not public).
 */
const isGuardedMutatingRoute = (path, method, middlewares) => {
  const mutatingMethods = ['post', 'put', 'patch', 'delete'];
  if (!mutatingMethods.includes(method.toLowerCase())) return true; // not a mutating route -> we don't flag it as unguarded mutating

  // Exclude public paths
  if (PUBLIC_PATHS.some(p => path.startsWith(p) || path.startsWith('/api' + p))) return true;

  // Check if requireRole is in the middlewares
  const hasRequireRole = middlewares.some(
    m => m === 'requireRole' || m === 'requirePermission' || m.includes('requireRole')
  );

  if (!hasRequireRole) {
    return false; // It is mutating and NOT guarded
  }

  return true; // It is guarded
};

module.exports = { PUBLIC_PATHS, isGuardedMutatingRoute };
