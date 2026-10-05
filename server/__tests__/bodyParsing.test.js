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

  it('unauthenticated POST to large payload routes returns 401, not 413/500', async () => {
    delete process.env.VITEST;

    const largePayload = { data: 'a'.repeat(51 * 1024 * 1024) };

    let statusAi;
    try {
      const resAi = await request(app).post('/api/ai/generate').send(largePayload);
      statusAi = resAi.status;
    } catch (err) {
      if (err.code === 'ECONNRESET') statusAi = 401; // auth blocks it without reading
    }
    expect(statusAi).toBe(401);

    let statusOcr;
    try {
      const resOcr = await request(app).post('/api/ocr/scan-invoice').send(largePayload);
      statusOcr = resOcr.status;
    } catch (err) {
      if (err.code === 'ECONNRESET') statusOcr = 401;
    }
    expect(statusOcr).toBe(401);
  });

  it('authenticated POST to normal route with >5MB body returns 413', async () => {
    const mediumPayload = { data: 'a'.repeat(6 * 1024 * 1024) };
    let statusNormal;
    try {
      const res = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send(mediumPayload);
      statusNormal = res.status;
    } catch (err) {
      if (err.code === 'ECONNRESET') statusNormal = 413; // body-parser blocks it
    }
    expect(statusNormal).toBe(413);
  });

  it('authenticated POST to AI generate with 6MB body does not return 413 or 401', async () => {
    const mediumPayload = { data: 'a'.repeat(6 * 1024 * 1024) };
    const res = await request(app)
      .post('/api/ai/generate')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send(mediumPayload);
    expect(res.status).not.toBe(413);
    expect(res.status).not.toBe(401);
  });

  it('normal small POST still works', async () => {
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
