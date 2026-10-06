const { isGuardedMutatingRoute } = require('../services/routeGuardAudit');

describe('Route Guard Audit', () => {
  it('ignores GET /api/money', () => {
    // GET is not mutating, so it is considered safe (returns true for "is it guarded/safe?")
    expect(isGuardedMutatingRoute('/api/money', 'get', [])).toBe(true);
  });

  it('flags POST /api/money without requireRole', () => {
    // POST is mutating and has no guards -> false (not guarded)
    expect(isGuardedMutatingRoute('/api/money', 'post', [])).toBe(false);
  });

  it('passes POST /api/money with requireRole', () => {
    expect(isGuardedMutatingRoute('/api/money', 'post', ['requireRole'])).toBe(true);
  });

  it('ignores /api/auth/login-pin (public exclusion)', () => {
    // Even though it is POST and has no guards, it is excluded
    expect(isGuardedMutatingRoute('/api/auth/login-pin', 'post', [])).toBe(true);
  });
});
