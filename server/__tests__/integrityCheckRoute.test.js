const request = require('supertest');
const { app, db } = require('../index');

describe('GET /api/system/integrity', () => {
  it('returns 200 with report for admin', async () => {
    const res = await request(app).get('/api/system/integrity').set('x-test-role', 'admin');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('ok');
    expect(res.body).toHaveProperty('summary');
    expect(res.body).toHaveProperty('checks');
  });

  it('returns 403 for cashier', async () => {
    const res = await request(app).get('/api/system/integrity').set('x-test-role', 'cashier');
    expect(res.status).toBe(403);
  });

  it('returns 403 for unauthorized role', async () => {
    const res = await request(app).get('/api/system/integrity').set('x-test-role', 'none');
    expect(res.status).toBe(403);
  });
});
