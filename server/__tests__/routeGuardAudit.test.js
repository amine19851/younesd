const express = require('express');
const {
  getUnguardedRoutes,
  getUnguardedGetRoutes,
  PUBLIC_PATHS,
  PUBLIC_GET_ALLOWLIST,
  AUTHENTICATED_GET_ALLOWLIST,
} = require('../services/routeGuardAudit');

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

  it('PUBLIC_PATHS drift test', () => {
    const { PUBLIC_PATHS } = require('../services/routeGuardAudit');
    const expectedPaths = [
      '/auth/login',
      '/auth/login-pin',
      '/auth/users/for-login',
      '/auth/logout',
      '/health',
      '/heartbeat',
    ];
    expect(PUBLIC_PATHS).toEqual(expectedPaths);
  });

  it('GET /diagnostics succeeds with correct structure', async () => {
    // Tests that /diagnostics is guarded properly but we only test the audit functionality logic here
    // Wait, the prompt said: "add a test for /diagnostics". Usually this means testing the actual route via supertest.
    // Let's do a request to /api/diagnostics
    const request = require('supertest');
    const { app } = require('../index');

    // As cashier, it should fail (guarded)
    const cashierRes = await request(app).get('/api/diagnostics').set('x-test-role', 'cashier');
    expect(cashierRes.status).toBe(403);

    // As admin, it should pass and return the audit structure
    const adminRes = await request(app).get('/api/diagnostics').set('x-test-role', 'admin');
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toHaveProperty('security');
    expect(adminRes.body.security).toHaveProperty('mutatingRoutesWithoutRoleGuard');
    expect(adminRes.body.security).toHaveProperty('getRoutesWithoutRoleGuard');

    expect(typeof adminRes.body.security.mutatingRoutesWithoutRoleGuard.count).toBe('number');
    expect(Array.isArray(adminRes.body.security.mutatingRoutesWithoutRoleGuard.routes)).toBe(true);
    expect(adminRes.body.security.getRoutesWithoutRoleGuard.count).toBe(0);
    expect(adminRes.body.security.getRoutesWithoutRoleGuard.routes).toEqual([]);
  });

  it('audits GET routes against explicit allowlists and router-level/permission guards', () => {
    const app = express();
    const apiRouter = express.Router();
    const suppliersRouter = express.Router();
    const usersRouter = express.Router();
    const { requirePermission } = require('../middleware/requirePermission');

    const requireRole = _role =>
      function requireRole(req, res, next) {
        next();
      };
    const dummyHandler = (req, res) => res.json({ ok: true });

    // Router-level global guard (matches supplierRoutes.js)
    suppliersRouter.use(requireRole('admin', 'manager'));
    suppliersRouter.get('/', dummyHandler);
    suppliersRouter.post('/', dummyHandler);

    // Path-scoped router-level guard (matches usersRoutes.js)
    usersRouter.use('/users', requireRole('admin'));
    usersRouter.get('/users', dummyHandler);
    usersRouter.post('/users', dummyHandler);
    usersRouter.get('/public-leak', dummyHandler);

    // Direct role / permission guards + allowlists
    apiRouter.get('/health', dummyHandler);
    apiRouter.get('/shifts/current', dummyHandler);
    apiRouter.get('/carts/suspended', requirePermission('sale:create'), dummyHandler);
    apiRouter.get('/reports/secret', dummyHandler);

    app.use('/api/suppliers', suppliersRouter);
    app.use('/api', usersRouter);
    app.use('/api', apiRouter);

    const rootRouter = app.router || app._router;
    const unguardedGet = getUnguardedGetRoutes(rootRouter);
    const unguardedMut = getUnguardedRoutes(rootRouter);

    expect(unguardedMut).toEqual([]);
    expect(unguardedGet).toContain('GET /api/reports/secret');
    expect(unguardedGet).toContain('GET /api/public-leak');
    expect(unguardedGet).not.toContain('GET /api/suppliers');
    expect(unguardedGet).not.toContain('GET /api/users');
    expect(unguardedGet).not.toContain('GET /api/health');
    expect(unguardedGet).not.toContain('GET /api/shifts/current');
    expect(unguardedGet).not.toContain('GET /api/carts/suspended');
    expect(PUBLIC_GET_ALLOWLIST).not.toContain('/api/auth/users');
    expect(PUBLIC_GET_ALLOWLIST).toContain('/api/auth/users/for-login');
    expect(AUTHENTICATED_GET_ALLOWLIST).toContain('/api/auth/users');
    expect(AUTHENTICATED_GET_ALLOWLIST).toContain('/api/mobile/pull');
    expect(Array.isArray(PUBLIC_PATHS)).toBe(true);
  });
});
