const request = require('supertest');
const { app } = require('../index');

describe('Body Parsing Hardening', () => {
  let originalVitest;

  beforeEach(() => {
    originalVitest = process.env.VITEST;
  });

  afterEach(() => {
    process.env.VITEST = originalVitest;
  });

  it('(a) unauthenticated POST to normal route with malformed JSON body returns 401', async () => {
    delete process.env.VITEST;
    // Malformed JSON should be ignored by parser until after auth
    const res = await request(app).post('/api/products').type('json').send('{ "name": "bad');

    // Auth should block it first
    expect(res.status).toBe(401);
  });

  it('(b) authenticated POST to normal route with >5MB body returns 413', async () => {
    const mediumPayload = { data: 'a'.repeat(6 * 1024 * 1024) };
    const res = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(mediumPayload);
    expect(res.status).toBe(413);
  });

  it('(c) authenticated POST with malformed JSON returns 400 Bad Request', async () => {
    const res = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .type('json')
      .send('{ "name": "bad');

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
  });

  it('(d) authenticated POST to AI generate with 6MB body does not return 413 or 401', async () => {
    const mediumPayload = { data: 'a'.repeat(6 * 1024 * 1024) };
    const res = await request(app)
      .post('/api/ai/generate')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(mediumPayload);
    expect(res.status).not.toBe(413);
    expect(res.status).not.toBe(401);
  });

  it('(e) normal small POST still works', async () => {
    const smallPayload = { name: 'Test Product', buyPrice: 100, sellPrice: 150 };
    const res = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(smallPayload);
    expect(res.status).not.toBe(413);
    expect(res.status).not.toBe(401);
  });
});
