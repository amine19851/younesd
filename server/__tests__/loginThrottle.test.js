const Database = require('better-sqlite3');
const {
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
} = require('../services/loginThrottle');

let db;

beforeAll(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;
  `);
});

afterAll(() => {
  db.close();
});

beforeEach(() => {
  db.prepare('DELETE FROM login_attempts').run();
});

describe('loginThrottle service', () => {
  test('allows login initially', () => {
    const res = checkLoginRateLimit(db, 1, '127.0.0.1');
    expect(res.allowed).toBe(true);
  });

  test('locks user after 5 attempts', () => {
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(db, 1, '127.0.0.1');
    }
    const res = checkLoginRateLimit(db, 1, '127.0.0.1');
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBeGreaterThan(4 * 60 * 1000); // ~5m
    expect(res.retryAfterMs).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  test('locks user after 6 attempts for 15m', () => {
    for (let i = 0; i < 6; i++) {
      recordFailedAttempt(db, 1, '127.0.0.1');
    }
    const res = checkLoginRateLimit(db, 1, '127.0.0.1');
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBeGreaterThan(14 * 60 * 1000); // ~15m
  });

  test('locks IP after 20 attempts across users', () => {
    for (let i = 0; i < 20; i++) {
      recordFailedAttempt(db, 100 + i, '10.0.0.1');
    }
    const res = checkLoginRateLimit(db, 999, '10.0.0.1'); // new user, same IP
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBeGreaterThan(14 * 60 * 1000); // ~15m
  });

  test('clearAttempts removes user throttle but keeps IP throttle', () => {
    recordFailedAttempt(db, 1, '10.0.0.1');
    clearAttempts(db, 1, '10.0.0.1');

    const count = db
      .prepare('SELECT attempts FROM login_attempts WHERE key = ?')
      .get('u:1|10.0.0.1');
    expect(count).toBeUndefined();

    const ipCount = db
      .prepare('SELECT attempts FROM login_attempts WHERE key = ?')
      .get('ip:10.0.0.1');
    expect(ipCount.attempts).toBe(1);
  });

  test('fail-open handles database errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // create a fake db that throws
    const fakeDb = {
      prepare: () => {
        throw new Error('DB Lock');
      },
    };

    // should not throw
    const res = checkLoginRateLimit(fakeDb, 1, '127.0.0.1');
    expect(res.allowed).toBe(true); // Fail-open

    // should not throw
    expect(() => {
      recordFailedAttempt(fakeDb, 1, '127.0.0.1');
    }).not.toThrow();

    errorSpy.mockRestore();
  });
});
