const PUBLIC_PATHS = [
  '/auth/login',
  '/auth/login-pin',
  '/auth/users',
  '/auth/logout',
  '/health',
  '/ip',
  '/heartbeat',
];

const isUnguardedMutatingRoute = (path, method, middlewares) => {
  const mutatingMethods = ['post', 'put', 'patch', 'delete'];
  if (!mutatingMethods.includes(method.toLowerCase())) return false;

  if (PUBLIC_PATHS.some(p => path.startsWith(p) || path.startsWith('/api' + p))) return false;

  const hasRequireRole = middlewares.some(
    m => m === 'requireRole' || m === 'requirePermission' || m.includes('requireRole')
  );

  return !hasRequireRole;
};

const getUnguardedRoutes = router => {
  const unguardedRoutes = [];

  const extractRoutes = (routerObj, prefix = '') => {
    if (!routerObj || !Array.isArray(routerObj.stack)) return;
    routerObj.stack.forEach(layer => {
      if (!layer) return;
      if (layer.route) {
        const path = prefix + (layer.route.path || '');
        const methods = Object.keys(layer.route.methods || {});
        const middlewares = Array.isArray(layer.route.stack)
          ? layer.route.stack.map(s => {
              if (s.name && s.name !== '<anonymous>') return s.name;
              if (s.handle && typeof s.handle === 'function') {
                const code = s.handle.toString();
                if (code.includes('req.user.role') || code.includes('requireRole'))
                  return 'requireRole';
              }
              return s.name || '';
            })
          : [];

        methods.forEach(method => {
          if (isUnguardedMutatingRoute(path, method, middlewares)) {
            unguardedRoutes.push(`${method.toUpperCase()} ${path}`);
          }
        });
      } else if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
        let nextPrefix = prefix;
        if (layer.regexp) {
          const str = layer.regexp.toString();
          const match = str.match(/\^\\\/([^\\/?$]+)/);
          if (match && match[1]) {
            nextPrefix = prefix + '/' + match[1];
          } else if (str.includes('api')) {
            nextPrefix = '/api';
          }
        } else {
          // Express 5 workaround: layer.regexp is not available.
          // Since our app routes are all mounted under /api, we use it directly
          // if we are traversing the top-level router.
          if (prefix === '') {
            nextPrefix = '/api';
          }
        }
        extractRoutes(layer.handle, nextPrefix);
      }
    });
  };

  extractRoutes(router);
  return unguardedRoutes;
};

module.exports = { PUBLIC_PATHS, isUnguardedMutatingRoute, getUnguardedRoutes };
