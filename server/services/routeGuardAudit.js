const PUBLIC_PATHS = [
  '/auth/login',
  '/auth/login-pin',
  '/auth/users/for-login',
  '/auth/logout',
  '/health',
  '/heartbeat',
];

const PUBLIC_GET_ALLOWLIST = [
  '/health',
  '/api/health',
  '/api/heartbeat',
  '/api/auth/users/for-login',
  '/api/auth/owner',
  '/api/mobile/health',
  '/api/mobile/sync/health',
  '/download-app',
];

const AUTHENTICATED_GET_ALLOWLIST = [
  '/api/auth/session',
  // P1-1: full directory is now session-guarded (no explicit role guard needed)
  '/api/auth/users',
  '/api/shifts/current',
  '/api/mobile/pull',
  '/api/mobile/verify',
  '/api/mobile/config',
  '/api/mobile/purchase-orders',
  '/api/mobile/batches/expiring',
  '/api/mobile/pos-terminals',
  '/api/mobile/my-submissions',
];

const EXPRESS5_MOUNT_PROBES = [
  '/api/suppliers/__probe__',
  '/api/import/__probe__',
  '/api/mobile/__probe__',
  '/api/shifts/__probe__',
  '/api/hardware/__probe__',
  '/api/users/__probe__',
  '/api/carts/__probe__',
  '/api/auth/__probe__',
  '/api/__probe__',
  '/uploads/__probe__',
];

function normalizeRoutePath(fullPath) {
  if (!fullPath || typeof fullPath !== 'string') return '/';
  const collapsed = fullPath.replace(/\/+/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed;
}

function isAllowlistedPath(fullPath, allowlist) {
  const norm = normalizeRoutePath(fullPath);
  return allowlist.some(entry => {
    const normEntry = normalizeRoutePath(entry);
    return norm === normEntry || norm === '/api' + normEntry;
  });
}

function classifyGuardName(fn, explicitName) {
  if (explicitName && explicitName !== '<anonymous>') {
    if (
      explicitName === 'requireRole' ||
      explicitName === 'requirePermission' ||
      explicitName === 'requireAuth' ||
      explicitName.includes('requireRole') ||
      explicitName.includes('requirePermission')
    ) {
      return explicitName;
    }
  }
  if (fn && typeof fn === 'function') {
    const code = fn.toString();
    if (code.includes('req.user.role') || code.includes('requireRole')) return 'requireRole';
    if (
      code.includes('requirePermission') ||
      code.includes('hasPermission(') ||
      code.includes('requiredPermission')
    ) {
      return 'requirePermission';
    }
    if (code.includes('requireAuth')) return 'requireAuth';
  }
  return explicitName || '';
}

function layerMatchesPath(layer, localPath) {
  if (!layer || layer.slash === true) return true;
  if (!Array.isArray(layer.matchers) || layer.matchers.length === 0) {
    return true;
  }
  const probe = normalizeRoutePath(String(localPath || '/')).replace(/:([^/]+)/g, 'sample-$1');
  return layer.matchers.some(matcher => {
    if (typeof matcher !== 'function') return false;
    return Boolean(matcher(probe));
  });
}

function resolveRouterPrefix(layer, prefix) {
  if (layer.regexp) {
    const str = layer.regexp.toString();
    const match = str.match(/\^\\\/([^\\/?$]+)/);
    if (match && match[1]) {
      return prefix + '/' + match[1];
    }
    if (str.includes('api')) {
      return '/api';
    }
    return prefix;
  }

  // Express 5 does not expose layer.regexp; inspect layer.slash and layer.matchers instead.
  if (layer.slash === true) {
    return prefix;
  }

  if (Array.isArray(layer.matchers) && typeof layer.matchers[0] === 'function') {
    let bestMatch = '';
    for (const probe of EXPRESS5_MOUNT_PROBES) {
      const m = layer.matchers[0](probe);
      if (m && typeof m.path === 'string' && m.path.length > bestMatch.length) {
        bestMatch = m.path;
      }
    }
    if (bestMatch) {
      return normalizeRoutePath(prefix + bestMatch);
    }
  }

  if (prefix === '') {
    return '/api';
  }
  return prefix;
}

const isUnguardedMutatingRoute = (path, method, middlewares) => {
  const mutatingMethods = ['post', 'put', 'patch', 'delete'];
  if (!mutatingMethods.includes(method.toLowerCase())) return false;

  if (PUBLIC_PATHS.some(p => path.startsWith(p) || path.startsWith('/api' + p))) return false;

  const hasRequireRole = middlewares.some(
    m => m === 'requireRole' || m === 'requirePermission' || m.includes('requireRole')
  );

  return !hasRequireRole;
};

const isUnguardedGetRoute = (path, middlewares, options = {}) => {
  const publicAllowlist = options.publicGetAllowlist || PUBLIC_GET_ALLOWLIST;
  const authAllowlist = options.authenticatedGetAllowlist || AUTHENTICATED_GET_ALLOWLIST;

  if (isAllowlistedPath(path, publicAllowlist) || isAllowlistedPath(path, authAllowlist)) {
    return false;
  }

  const hasRoleGuard = (middlewares || []).some(
    m =>
      m === 'requireRole' ||
      m === 'requirePermission' ||
      m.includes('requireRole') ||
      m.includes('requirePermission')
  );

  return !hasRoleGuard;
};

function collectAllRoutes(router) {
  const collected = [];

  const extractRoutes = (routerObj, prefix = '', inheritedLayers = []) => {
    if (!routerObj || !Array.isArray(routerObj.stack)) return;
    const localMiddlewareLayers = [...inheritedLayers];

    routerObj.stack.forEach(layer => {
      if (!layer) return;

      if (layer.route) {
        const rawRoutePaths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path || ''];
        const methods = Object.keys(layer.route.methods || {});
        const routeMiddlewares = Array.isArray(layer.route.stack)
          ? layer.route.stack.map(s => classifyGuardName(s.handle, s.name))
          : [];

        rawRoutePaths.forEach(rawSubPath => {
          const fullPath = normalizeRoutePath(prefix + rawSubPath);
          const applicableInherited = localMiddlewareLayers
            .filter(ml => layerMatchesPath(ml.layer, rawSubPath))
            .map(ml => ml.guardName);
          const middlewares = [...applicableInherited, ...routeMiddlewares];

          methods.forEach(method => {
            collected.push({ method, path: fullPath, middlewares });
          });
        });
      } else if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
        const nextPrefix = resolveRouterPrefix(layer, prefix);
        extractRoutes(layer.handle, nextPrefix, localMiddlewareLayers);
      } else if (!layer.route && layer.handle) {
        const guardName = classifyGuardName(layer.handle, layer.name);
        if (guardName && guardName !== '<anonymous>') {
          localMiddlewareLayers.push({ layer, guardName });
        }
      }
    });
  };

  extractRoutes(router);
  return collected;
}

const getUnguardedRoutes = router => {
  const routes = collectAllRoutes(router);
  return routes
    .filter(r => isUnguardedMutatingRoute(r.path, r.method, r.middlewares))
    .map(r => `${r.method.toUpperCase()} ${r.path}`);
};

const getUnguardedGetRoutes = (router, options = {}) => {
  const routes = collectAllRoutes(router);
  return routes
    .filter(
      r => r.method.toLowerCase() === 'get' && isUnguardedGetRoute(r.path, r.middlewares, options)
    )
    .map(r => `GET ${r.path}`);
};

module.exports = {
  PUBLIC_PATHS,
  PUBLIC_GET_ALLOWLIST,
  AUTHENTICATED_GET_ALLOWLIST,
  isUnguardedMutatingRoute,
  isUnguardedGetRoute,
  getUnguardedRoutes,
  getUnguardedGetRoutes,
};
