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

    it('rotates caller session and revokes old session on PIN change', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '4827' });

      expect(res.status).toBe(200);

      // Verify old session token was revoked in DB
      const oldSession = db.prepare('SELECT revoked_at FROM sessions WHERE token = ?').get(token);
      expect(oldSession.revoked_at).toBeTruthy();

      // Verify new session token cookie was set in response
      const newCookie = res.headers['set-cookie'].find(c => c.startsWith('session_token='));
      expect(newCookie).toBeTruthy();
      const newToken = newCookie.split(';')[0].split('=')[1];
      expect(newToken).not.toBe(token);

      // Verify new session can access protected route
      const sessionRes = await request(app)
        .get('/api/auth/session')
        .set('Cookie', [`session_token=${newToken}`]);
      expect(sessionRes.status).toBe(200);
      expect(sessionRes.body.user.id).toBe(1);
    });
  });

  describe('Server-side Safe Owner Resolution and Login', () => {
    it('GET /api/auth/owner resolves the active owner without hardcoded ID', async () => {
      const res = await request(app).get('/api/auth/owner');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.owner.id).toBe(1);
      expect(res.body.owner.fullName).toBe('Admin');
    });

    it('POST /api/auth/login-owner logs in the resolved owner directly', async () => {
      const res = await request(app).post('/api/auth/login-owner').send({ pin: '1234' });
      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe(1);
      expect(res.body.user.fullName).toBe('Admin');
      expect(res.headers['set-cookie']).toBeDefined();
    });

    it('POST /api/auth/login-owner rejects invalid PIN with 401', async () => {
      const res = await request(app).post('/api/auth/login-owner').send({ pin: '9999' });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_PIN');
    });
  });

  describe('Disabled Account Enforcement', () => {
    it('rejects active session if user is set to inactive (is_active = 0)', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '1234' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      const activeToken = cookieLine.split(';')[0].split('=')[1];

      // Session works initially
      const okRes = await request(app)
        .get('/api/auth/session')
        .set('Cookie', [`session_token=${activeToken}`]);
      expect(okRes.status).toBe(200);

      // Deactivate user in DB
      db.prepare('UPDATE users SET is_active = 0 WHERE id = 1').run();

      try {
        // Subsequent request must be rejected
        const blockedRes = await request(app)
          .get('/api/auth/session')
          .set('Cookie', [`session_token=${activeToken}`]);
        expect(blockedRes.status).toBe(401);
      } finally {
        // Restore user to active
        db.prepare('UPDATE users SET is_active = 1 WHERE id = 1').run();
      }
    });
  });

  describe('Owner Recovery System (Enrollment, Verifier Storage, Atomic Consumption)', () => {
    let adminToken;
    beforeEach(async () => {
      db.prepare('UPDATE users SET must_change_credentials = 0, is_active = 1 WHERE id = 1').run();
      db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
        '$argon2id$v=19$m=65536,p=4,t=3$sHhK6dWAH56Y0C70dZWl6A$xr5FnTHJAMEtr/19zf4pqBmPFYvBaRQ6PG+EKfnS/xs'
      );
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '4827' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      adminToken = cookieLine.split(';')[0].split('=')[1];
    });

    it('enrolls high-entropy recovery code and stores Argon2 verifier in settings', async () => {
      const res = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`]);

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.recoveryCode).toMatch(/^REC(-[0-9A-F]{4}){8}$/);

      // Verify that settings row contains an Argon2 hash, NOT plaintext code
      const setting = db
        .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
        .get();
      expect(setting).toBeDefined();
      expect(setting.value).toMatch(/^\$argon2id\$/);
      expect(setting.value).not.toContain(res.body.recoveryCode);
    });

    it('atomic consumption: recovers owner PIN, deletes recovery key, and logs in', async () => {
      // 1. Enroll recovery code
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`]);
      const code = enrollRes.body.recoveryCode;

      // 2. Execute recovery with a strong new PIN
      const recoverRes = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: code, newPin: '8392' });

      expect(recoverRes.status).toBe(200);
      expect(recoverRes.body.ok).toBe(true);
      expect(recoverRes.body.user.id).toBe(1);

      // 3. Verify single-use consumption: admin_recovery_key row is deleted
      const checkKey = db
        .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
        .get();
      expect(checkKey).toBeUndefined();

      // 4. Second attempt with same code fails
      const secondRes = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: code, newPin: '8392' });
      expect(secondRes.status).toBe(400);
      expect(secondRes.body.code).toBe('NO_RECOVERY_ENROLLED');

      // 5. Owner can log in with new PIN immediately
      const newLoginRes = await request(app).post('/api/auth/login-owner').send({ pin: '8392' });
      expect(newLoginRes.status).toBe(200);
      expect(newLoginRes.body.user.id).toBe(1);
    });
  });
});
