const request = require('supertest');
const { app } = require('../index');

describe('Settings Surface Hardening', () => {
  it('ignores unknown keys on POST /api/settings', async () => {
    const res = await request(app).post('/api/settings').set('x-test-role', 'admin').send({
      storeName: 'Valid Store',
      hackyKey: 'Should be ignored',
      anotherHacky: 123,
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.ignored).toBeDefined();
    expect(res.body.ignored).toContain('hackyKey');
    expect(res.body.ignored).toContain('anotherHacky');
  });

  it('allows valid domains and rejects unknown domains with identical 404', async () => {
    // Valid domain
    let res = await request(app).get('/api/settings/test.domain').set('x-test-role', 'admin');
    expect(res.status).toBe(200);

    // Unknown domain -> 404
    res = await request(app).get('/api/settings/unknown.domain').set('x-test-role', 'admin');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Unknown settings domain');

    // Secret domain -> identical 404
    res = await request(app).get('/api/settings/geminiApiKey').set('x-test-role', 'admin');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Unknown settings domain');

    // POST unknown domain -> 404
    res = await request(app)
      .post('/api/settings/unknown.domain')
      .set('x-test-role', 'admin')
      .send({ data: { foo: 'bar' } });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Unknown settings domain');

    // POST secret domain -> 404
    res = await request(app)
      .post('/api/settings/geminiApiKey')
      .set('x-test-role', 'admin')
      .send({ data: { foo: 'bar' } });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Unknown settings domain');
  });
});
