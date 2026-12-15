const Database = require('better-sqlite3');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
  cleanupOldAttempts,
  normalizeIp,
} = require('../services/loginThrottle');

let db;
let migrationSql;

beforeAll(() => {
  migrationSql = fs.readFileSync(
    path.join(__dirname, '../migrations/0030_login_throttle.sql'),
    'utf-8'
  );
  db = new Database(':memory:');
  db.exec(migrationSql);
});

afterAll(() => {
  db.close();
});

beforeEach(() => {
  db.prepare('DELETE FROM login_attempts').run();
});

describe('loginThrottle service', () => {
  test('normalizeIp handles cases correctly', () => {
    expect(normalizeIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(normalizeIp(null)).toBe('unknown');
    expect(normalizeIp(undefined)).toBe('unknown');
    expect(normalizeIp('')).toBe('unknown');
    expect(normalizeIp('10.0.0.1')).toBe('10.0.0.1');
  });

  test('user escalation: 5th failure -> 30s lock, 6th -> 60s, up to 900s cap', () => {
    let now = 1000000;
    // 4 failures allowed
    for (let i = 0; i < 4; i++) {
      recordFailedAttempt(db, 1, '127.0.0.1', now);
      expect(checkLoginRateLimit(db, 1, '127.0.0.1', now).allowed).toBe(true);
    }
    // 5th -> 30s
    recordFailedAttempt(db, 1, '127.0.0.1', now);
    let res = checkLoginRateLimit(db, 1, '127.0.0.1', now);
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBe(30000);

    // failure while locked doesn't extend
    now += 5000;
    recordFailedAttempt(db, 1, '127.0.0.1', now);
    res = checkLoginRateLimit(db, 1, '127.0.0.1', now);
    expect(res.retryAfterMs).toBe(25000); // lock didn't extend, just decremented by elapsed time

    // after lock expiry, 6th failure -> 60s
    now += 30000;
    recordFailedAttempt(db, 1, '127.0.0.1', now);
    res = checkLoginRateLimit(db, 1, '127.0.0.1', now);
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBe(60000);

    // 7th -> 120s
    now += 60000;
    recordFailedAttempt(db, 1, '127.0.0.1', now);
    res = checkLoginRateLimit(db, 1, '127.0.0.1', now);
    expect(res.retryAfterMs).toBe(120000);

    // … cap 900s (we just skip to it)
    now += 120000;
    for (let i = 0; i < 5; i++) {
      now += 900000;
      recordFailedAttempt(db, 1, '127.0.0.1', now);
    }
    res = checkLoginRateLimit(db, 1, '127.0.0.1', now);
    expect(res.retryAfterMs).toBe(900000);
  });

  test('user idle >30 min resets count', () => {
    let now = 1000000;
    recordFailedAttempt(db, 2, '127.0.0.1', now);
    recordFailedAttempt(db, 2, '127.0.0.1', now);

    now += 1800001; // >30m
    recordFailedAttempt(db, 2, '127.0.0.1', now);
    // count is reset, so this is failure 1 again
    for (let i = 0; i < 3; i++) {
      recordFailedAttempt(db, 2, '127.0.0.1', now);
    }
    // 4 failures total in new window
    expect(checkLoginRateLimit(db, 2, '127.0.0.1', now).allowed).toBe(true);
  });

  test('IP window: 20 failures across users within 10 min locks IP for 15m', () => {
    let now = 1000000;
    for (let i = 0; i < 20; i++) {
      recordFailedAttempt(db, 100 + i, '10.0.0.1', now);
    }
    const res = checkLoginRateLimit(db, 999, '10.0.0.1', now);
    expect(res.allowed).toBe(false);
    expect(res.retryAfterMs).toBe(900000); // 15m

    // another IP is free
    expect(checkLoginRateLimit(db, 999, '10.0.0.2', now).allowed).toBe(true);
  });

  test('IP window: 20 failures spread so window expires -> NOT locked', () => {
    let now = 1000000;
    for (let i = 0; i < 19; i++) {
      recordFailedAttempt(db, 200 + i, '10.0.0.3', now);
    }
    now += 600001; // >10m
    recordFailedAttempt(db, 250, '10.0.0.3', now); // 20th failure

    // window expired on the 20th, so it reset and this became the 1st
    const res = checkLoginRateLimit(db, 999, '10.0.0.3', now);
    expect(res.allowed).toBe(true);
  });

  test('IP lock expiry restarts count', () => {
    let now = 1000000;
    for (let i = 0; i < 20; i++) {
      recordFailedAttempt(db, 300 + i, '10.0.0.4', now);
    }
    expect(checkLoginRateLimit(db, 999, '10.0.0.4', now).allowed).toBe(false);

    now += 900001; // lock expired
    // should be free
    expect(checkLoginRateLimit(db, 999, '10.0.0.4', now).allowed).toBe(true);
    // next failure restarts count
    recordFailedAttempt(db, 999, '10.0.0.4', now);
    expect(checkLoginRateLimit(db, 999, '10.0.0.4', now).allowed).toBe(true);
  });

  test('clearAttempts removes user throttle but keeps IP throttle', () => {
    let now = 1000000;
    recordFailedAttempt(db, 1, '10.0.0.5', now);
    clearAttempts(db, 1, '10.0.0.5');

    const count = db
      .prepare('SELECT fail_count FROM login_attempts WHERE key = ?')
      .get('u:1|10.0.0.5');
    expect(count).toBeUndefined();

    const ipCount = db
      .prepare('SELECT fail_count FROM login_attempts WHERE key = ?')
      .get('ip:10.0.0.5');
    expect(ipCount.fail_count).toBe(1);
  });

  test('cleanupOldAttempts removes rows older than 24h', () => {
    let now = 1000000;
    recordFailedAttempt(db, 1, '10.0.0.6', now); // creates 3 rows (u:, user:, ip:)
    recordFailedAttempt(db, 2, '10.0.0.7', now + 86400000); // 3 more rows, 24h later

    // simulate now being 24h + 1ms after first
    const changes = cleanupOldAttempts(db, now + 86400001);
    expect(changes).toBe(3); // should remove the 3 rows from the first attempt

    const remaining = db.prepare('SELECT COUNT(*) as c FROM login_attempts').get();
    expect(remaining.c).toBe(3);
  });

  test('fail-closed handles database errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fakeDb = {
      prepare: () => {
        throw new Error('DB Lock');
      },
      transaction: () => {
        throw new Error('DB Lock');
      },
    };

    const res = checkLoginRateLimit(fakeDb, 1, '127.0.0.1', 1000);
    expect(res.allowed).toBe(false); // Fail-closed per security hardening
    expect(res.retryAfterMs).toBeGreaterThan(0);

    expect(() => {
      recordFailedAttempt(fakeDb, 1, '127.0.0.1', 1000);
    }).not.toThrow();

    errorSpy.mockRestore();
  });

  test('persistence: saves to temp DB, closes, reopens, still locked', () => {
    const tempFile = path.join(os.tmpdir(), `throttle_test_${Date.now()}.db`);
    let tempDb = new Database(tempFile);
    tempDb.exec(migrationSql);

    let now = 1000000;
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(tempDb, 99, '10.0.0.8', now);
    }
    expect(checkLoginRateLimit(tempDb, 99, '10.0.0.8', now).allowed).toBe(false);
    tempDb.close();

    // reopen
    tempDb = new Database(tempFile);
    expect(checkLoginRateLimit(tempDb, 99, '10.0.0.8', now).allowed).toBe(false);
    tempDb.close();

    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
  });
});
