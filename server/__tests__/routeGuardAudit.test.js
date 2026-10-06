const express = require('express');
const { getUnguardedRoutes } = require('../services/routeGuardAudit');

describe('Route Guard Audit', () => {
  it('identifies unguarded mutating routes correctly with a fixture', () => {
    const app = express();
    const router = express.Router();

    const requireRole = _role =>
      function requireRole(req, res, next) {
        next();
      };
    const dummyHandler = (req, res) => res.json({ ok: true });

    // 1 guarded mutating route
    router.post('/guarded', requireRole('admin'), dummyHandler);

    // 2 unguarded mutating routes
    router.put('/unguarded1', dummyHandler);
    router.delete('/unguarded2', dummyHandler);

    // GET ignored
    router.get('/ignored-get', dummyHandler);

    // Public path excluded
    router.post('/auth/login', dummyHandler); // starts with /auth/login which is public

    // Mount under /api
    app.use('/api', router);

    // Force _router initialization if needed
    const routes = getUnguardedRoutes(app.router || app._router);

    expect(routes.length).toBe(2);
    expect(routes).toContain('PUT /api/unguarded1');
    expect(routes).toContain('DELETE /api/unguarded2');
  });
});
