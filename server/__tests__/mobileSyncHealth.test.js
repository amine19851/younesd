const request = require('supertest');
const { app } = require('../index');

describe('Mobile Sync Health Route', () => {
  it('should return 200 and success true for /health', async () => {
    const res = await request(app).get('/api/mobile/health');
    expect(res.statusCode).toEqual(200);
    expect(res.body.success).toBe(true);
    expect(res.body.version).toBeDefined();
  });
});
