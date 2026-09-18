const request = require('supertest');
const { app } = require('../index');

describe('Session Service & Auth Routes', () => {
  it('should authenticate user and create session', async () => {
    const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '1234' });
    expect(res.status).toBe(200);
    expect(res.body.user).toHaveProperty('id', 1);
    expect(res.body.user.mustChangeCredentials).toBe(true);
    const setCookie = res.headers['set-cookie'][0];
    expect(setCookie).toMatch(/session_token=/);
  });

  it('should fail with invalid PIN', async () => {
    const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '0000' });
    expect(res.status).toBe(401);
  });

  it('should clear cookie on logout', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: 1, pin: '1234' });
    const cookie = loginRes.headers['set-cookie'][0];
    const logoutRes = await request(app).post('/api/auth/logout').set('cookie', cookie);
    expect(logoutRes.status).toBe(204);
  });
});
