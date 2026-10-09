const request = require('supertest');
const { app } = require('../../server/index');
const { db } = require('../../server/db');

describe('Auth PIN Routes', () => {
  beforeEach(() => {
    // Reset admin user for test
    db.prepare('UPDATE users SET must_change_credentials = 0 WHERE id = 1').run();
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
      '$argon2id$v=19$m=65536,p=4,t=3$VbmPrHyYA/Oih18P/G7uiA$Vn7Foqa5CbuTj0iaBzVjQuB1ea4HeALSUjGl1OjZFc8'
    );
  });

  describe('POST /api/auth/login-pin', () => {
    it('returns 400 BAD_REQUEST and completes immediately if pin is not a string', async () => {
      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: 1234 });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
    });

    it('logs in ok and flags must_change_credentials if stored PIN is weak', async () => {
      // 1234 is weak
      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '1234' });
      expect(res.status).toBe(200);
      expect(res.body.user.mustChangeCredentials).toBe(true);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(1);
    });

    it('logs in ok and does not flag if stored PIN is strong', async () => {
      // Set the hash for 4827 manually
      db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
        '$argon2id$v=19$m=65536,p=4,t=3$sHhK6dWAH56Y0C70dZWl6A$xr5FnTHJAMEtr/19zf4pqBmPFYvBaRQ6PG+EKfnS/xs'
      );

      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '4827' });
      expect(res.status).toBe(200);
      expect(res.body.user.mustChangeCredentials).toBe(false);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(0);
    });
  });

  describe('POST /api/auth/change-pin', () => {
    let token;
    beforeEach(async () => {
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '1234' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      token = cookieLine.split(';')[0].split('=')[1];
    });

    it('returns 400 BAD_REQUEST if newPin is not a string', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: 4827 });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
    });

    it('returns PIN_TOO_WEAK if newPin is weak', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '1111' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PIN_TOO_WEAK');
    });

    it('returns PIN_UNCHANGED and does not clear flag if newPin == currentPin', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '1234' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PIN_UNCHANGED');

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(1);
    });

    it('accepts a strong 4-digit pin and clears the flag', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '4827' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(0);
    });
  });
});
