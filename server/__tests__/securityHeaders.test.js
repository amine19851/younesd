const request = require('supertest');
const { app } = require('../index');

const PUBLIC_ROUTE = '/api/health';

function cspOf(res) {
  return String(res.headers['content-security-policy'] || '');
}

describe('Security headers policy (P1-4)', () => {
  let res;

  beforeAll(async () => {
    res = await request(app).get(PUBLIC_ROUTE);
  });

  it('answers the public health route', () => {
    expect([200, 204]).toContain(res.status);
  });

  it('keeps a self-only script policy and forbids eval', () => {
    const csp = cspOf(res);
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('forbids plugins and objects', () => {
    expect(cspOf(res)).toContain("object-src 'none'");
  });

  it('locks the document base uri', () => {
    expect(cspOf(res)).toContain("base-uri 'self'");
  });

  it('blocks framing by third parties but allows the app itself', () => {
    expect(cspOf(res)).toContain("frame-ancestors 'self'");
  });

  it('restricts form submissions to the app origin', () => {
    expect(cspOf(res)).toContain("form-action 'self'");
  });

  it('does not force https upgrades on the local http app', () => {
    expect(cspOf(res)).not.toContain('upgrade-insecure-requests');
  });

  it('keeps nosniff on every response', () => {
    expect(String(res.headers['x-content-type-options'])).toBe('nosniff');
  });

  it('limits who may embed our resources', () => {
    expect(String(res.headers['cross-origin-resource-policy'])).toBe('same-site');
  });
});
