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
  db.prepare('DELETE FROM users WHERE id = ?').run(testUserId);
  await new Promise(r => server.close(r));
});

describe('Login Throttle Integration Proofs', () => {
  beforeEach(() => {
    try {
      db.prepare('DELETE FROM login_attempts').run();
    } catch {
      /* ignore */
    }

    try {
      const { clearAttempts } = require('../middleware/rateLimitLogin');
      clearAttempts(testUserId);
    } catch {
      /* ignore */
    }
  });

  afterEach(() => {
    try {
      db.prepare('DELETE FROM login_attempts').run();
    } catch {
      /* ignore */
    }
  });

  test('(1) lock threshold at 5 with 429', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: testUserId, pin: '0000' });
      if (res.status === 500) console.error('500 ERROR BODY:', res.body);
      expect(res.status).toBe(401);
    }
    const res2 = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '0000' });
    expect(res2.status).toBe(429);
    expect(res2.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect(res2.body.retryAfterMs).toBeGreaterThan(0);
  });

  test('(2) XFF/IP key behaviour', async () => {
    for (let i = 0; i < 20; i++) {
      await request(app)
        .post('/api/auth/login-pin')
        .set('X-Forwarded-For', `10.0.0.${i}`)
        .send({ userId: testUserId + i + 100, pin: '0000' });
    }
    const res = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId + 999, pin: '0000' });

    expect(res.status).toBe(429);
  });

  test('(3) success clears only own row', async () => {
    for (let i = 0; i < 4; i++) {
      await request(app).post('/api/auth/login-pin').send({ userId: testUserId, pin: '0000' });
    }

    const hash = await argon2.hash('1234');
    const u2 = db
      .prepare(
        `
      INSERT INTO users (full_name, role_id, pin_hash, is_active, created_at)
      VALUES ('Success User', 1, ?, 1, datetime('now'))
    `
      )
      .run(hash);

    const resSucc = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: u2.lastInsertRowid, pin: '1234' });
    expect(resSucc.status).toBe(200);

    await request(app).post('/api/auth/login-pin').send({ userId: testUserId, pin: '0000' });

    const resLock = await request(app)
      .post('/api/auth/login-pin')
      .send({ userId: testUserId, pin: '0000' });

    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u2.lastInsertRowid);
    db.prepare('DELETE FROM users WHERE id = ?').run(u2.lastInsertRowid);
    expect(resLock.status).toBe(429);
  });
});
