const request = require('supertest');
const { app, db, server } = require('../index');
const argon2 = require('argon2');

let testUserId;

beforeAll(async () => {
  db.prepare('DELETE FROM sessions').run();
  const hash = await argon2.hash('1234');
  const insertUser = db.prepare(`
    INSERT INTO users (full_name, role_id, pin_hash, is_active, created_at)
    VALUES ('Throttle Test User', 1, ?, 1, datetime('now'))
  `);
  const res = insertUser.run(hash);
  testUserId = res.lastInsertRowid;
});

afterAll(async () => {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(testUserId);
  db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
  await new Promise(r => server.close(r));
});

describe('Login Throttle Integration Proofs', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM login_attempts').run();
  });

  afterEach(() => {
    db.prepare('DELETE FROM login_attempts').run();
  });

  test('login-pin: 5 wrong -> 6th 429 + Retry-After; then correct pin is still 429 without session', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: testUserId, pin: '0000' });
      expect(res.status).toBe(401);
    }

    // 6th is 429
    const res2 = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '0000' });
    expect(res2.status).toBe(429);
    expect(res2.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect(res2.headers['retry-after']).toBeDefined();

    // correct pin while locked
    const res3 = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '1234' });
    expect(res3.status).toBe(429);
    expect(res3.body.code).toBe('TOO_MANY_ATTEMPTS');

    // ensure no session was created
    const sessionCount = db
      .prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ?')
      .get(testUserId);
    expect(sessionCount.c).toBe(0);
  }, 30000);

  test('change-pin: authenticate, 5 wrong currentPin -> 6th 429', async () => {
    const resLogin = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '1234' });
    const cookie = resLogin.headers['set-cookie'];

    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', cookie)
        .send({ currentPin: '0000', newPin: '8294' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_PIN');
    }

    const res2 = await request(app)
      .post('/api/auth/change-pin')
      .set('Cookie', cookie)
      .send({ currentPin: '0000', newPin: '8294' });
    expect(res2.status).toBe(429);
    expect(res2.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect(res2.headers['retry-after']).toBeDefined();
  }, 30000);

  test('5 failures with different forged X-Forwarded-For lock the same IP key', async () => {
    // Because trust proxy is false, req.ip ignores XFF
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/auth/login-pin')
        .set('X-Forwarded-For', `10.0.0.${i}`)
        .send({ userId: testUserId, pin: '0000' });
    }
    const res = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '0000' });

    expect(res.status).toBe(429);
  }, 30000);

  test('success clears own row only', async () => {
    for (let i = 0; i < 4; i++) {
      await request(app).post('/api/auth/login-pin').send({ userId: testUserId, pin: '0000' });
    }

    const hash = await argon2.hash('1234');
    const u2 = db
      .prepare(
        `INSERT INTO users (full_name, role_id, pin_hash, is_active, created_at)
         VALUES ('Success User', 1, ?, 1, datetime('now'))`
      )
      .run(hash);

    const resSucc = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: u2.lastInsertRowid, pin: '1234' });
    expect(resSucc.status).toBe(200);

    // 5th attempt for testUserId
    await request(app).post('/api/auth/login-pin').send({ userId: testUserId, pin: '0000' });

    // 6th -> 429
    const resLock = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '0000' });

    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u2.lastInsertRowid);
    db.prepare('DELETE FROM users WHERE id = ?').run(u2.lastInsertRowid);

    expect(resLock.status).toBe(429);
  }, 30000);

  test('userId string length > 64 is 400', async () => {
    const longId = 'a'.repeat(65);
    const res = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: longId, pin: '1234' });
    expect(res.status).toBe(400);
  });
});
