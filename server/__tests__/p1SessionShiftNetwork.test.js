// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-p1a-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_p1a_test_secret_at_least_32_chars';
process.env.AUDIT_CHAIN_KEY = 'superpos_p1a_audit_chain_key_at_least_32_chars';
process.env.AUTH_USERS_FOR_LOGIN_MAX = '3';
process.env.AUTH_USERS_FOR_LOGIN_WINDOW_MS = '60000';

const nodeRequire = createRequire(import.meta.url);
const argon2 = nodeRequire('argon2');
const jwt = nodeRequire('jsonwebtoken');

const { app, db, buildHealthPayload } = await import('../index.js');
const { __resetPublicUsersThrottle } = nodeRequire('../middleware/publicUsersThrottle.js');
const { isHttpsRequest } = nodeRequire('../services/session.service.js');

async function withoutTestSession(run) {
  const saved = process.env.VITEST;
  delete process.env.VITEST;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.VITEST = saved;
  }
}

function extractSessionCookie(setCookieHeaders) {
  const arr = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const raw = arr.find(c => String(c).startsWith('session_token='));
  return raw ? String(raw).split(';')[0] : null;
}

describe('P1-A: Shift session revocation, X-Forwarded hardening, owner throttle & health/allowLan guards', () => {
  let cashierId;
  let cashierPinHash;
  let managerId;
  let managerPinHash;
  let adminId;
  let adminPinHash;

  beforeAll(async () => {
    cashierPinHash = await argon2.hash('847291');
    managerPinHash = await argon2.hash('739152');
    adminPinHash = await argon2.hash('951753');

    const cashierRoleId = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get().id;
    const managerRoleId = db.prepare("SELECT id FROM roles WHERE name = 'manager'").get().id;
    const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get().id;

    const cRes = db
      .prepare(
        `INSERT INTO users (full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
         VALUES ('Cashier P1A', 'cashier_p1a', ?, ?, 1, datetime('now'), 0, 1)`
      )
      .run(cashierPinHash, cashierRoleId);
    cashierId = Number(cRes.lastInsertRowid);

    const mRes = db
      .prepare(
        `INSERT INTO users (full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
         VALUES ('Manager P1A', 'manager_p1a', ?, ?, 1, datetime('now'), 0, 1)`
      )
      .run(managerPinHash, managerRoleId);
    managerId = Number(mRes.lastInsertRowid);

    const existingAdmin = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    if (existingAdmin) {
      adminId = existingAdmin.id;
      db.prepare(
        'UPDATE users SET pin_hash = ?, role_id = ?, is_active = 1, must_change_credentials = 0 WHERE id = ?'
      ).run(adminPinHash, adminRoleId, adminId);
    } else {
      const aRes = db
        .prepare(
          `INSERT INTO users (full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
           VALUES ('Admin P1A', 'admin', ?, ?, 1, datetime('now'), 0, 1)`
        )
        .run(adminPinHash, adminRoleId);
      adminId = Number(aRes.lastInsertRowid);
    }
  });

  beforeEach(() => {
    __resetPublicUsersThrottle();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM login_attempts').run();
    db.prepare('UPDATE users SET must_change_credentials = 0, is_active = 1').run();
  });

  describe('P1-1: Closing a shift revokes active cashier sessions without locking out managers/owners', () => {
    it('revokes the cashier cookie session, bumps token_version, and rejects pre-close JWT when cashier closes own shift', async () => {
      const loginRes = await withoutTestSession(() =>
        request(app).post('/api/auth/login-pin').send({ userId: cashierId, pin: '847291' })
      );
      expect(loginRes.status).toBe(200);
      const cashierCookie = extractSessionCookie(loginRes.headers['set-cookie']);
      expect(cashierCookie).toBeTruthy();

      const verBefore = db
        .prepare('SELECT token_version FROM users WHERE id = ?')
        .get(cashierId).token_version;
      const cashierJwt = jwt.sign(
        { id: cashierId, uid: cashierId, role: 'cashier', tokenVersion: verBefore },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );

      // Session works before closing shift
      const beforeSession = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Cookie', cashierCookie)
      );
      expect(beforeSession.status).toBe(200);

      // Open shift -> close shift as cashier
      const openRes = await withoutTestSession(() =>
        request(app)
          .post('/api/shifts/open')
          .set('Cookie', cashierCookie)
          .send({ openingFloatCents: 100000 })
      );
      expect(openRes.status).toBe(201);
      const shiftId = openRes.body.shiftId;

      const closeRes = await withoutTestSession(() =>
        request(app)
          .post(`/api/shifts/${shiftId}/close`)
          .set('Cookie', cashierCookie)
          .send({ actualCashCents: 100000 })
      );
      expect(closeRes.status).toBe(200);
      expect(closeRes.body.success).toBe(true);
      expect(closeRes.body.zReport).toBeDefined();

      // Same cookie MUST now be revoked (401)
      const afterCookie = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Cookie', cashierCookie)
      );
      expect(afterCookie.status).toBe(401);

      // token_version MUST increment and old JWT MUST be rejected (401)
      const verAfter = db
        .prepare('SELECT token_version FROM users WHERE id = ?')
        .get(cashierId).token_version;
      expect(verAfter).toBeGreaterThan(verBefore);

      const afterJwt = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Authorization', `Bearer ${cashierJwt}`)
      );
      expect(afterJwt.status).toBe(401);

      // Re-closing already-closed shift is idempotent and does not bump token_version again
      const reclose = await request(app)
        .post(`/api/shifts/${shiftId}/close`)
        .set('x-test-role', 'manager')
        .set('x-test-uid', String(managerId))
        .send({ actualCashCents: 100000 });
      expect(reclose.status).toBe(200);
      expect(reclose.body.alreadyClosed).toBe(true);
      const verAfterReplay = db
        .prepare('SELECT token_version FROM users WHERE id = ?')
        .get(cashierId).token_version;
      expect(verAfterReplay).toBe(verAfter);
    });

    it('when a manager closes a cashier shift, revokes ONLY the cashier session and keeps the manager logged in', async () => {
      const cashierLogin = await withoutTestSession(() =>
        request(app).post('/api/auth/login-pin').send({ userId: cashierId, pin: '847291' })
      );
      const managerLogin = await withoutTestSession(() =>
        request(app).post('/api/auth/login-pin').send({ userId: managerId, pin: '739152' })
      );
      const cashierCookie = extractSessionCookie(cashierLogin.headers['set-cookie']);
      const managerCookie = extractSessionCookie(managerLogin.headers['set-cookie']);

      const openRes = await withoutTestSession(() =>
        request(app)
          .post('/api/shifts/open')
          .set('Cookie', cashierCookie)
          .send({ openingFloatCents: 50000 })
      );
      expect(openRes.status).toBe(201);

      const closeByManager = await withoutTestSession(() =>
        request(app)
          .post(`/api/shifts/${openRes.body.shiftId}/close`)
          .set('Cookie', managerCookie)
          .send({ actualCashCents: 50000 })
      );
      expect(closeByManager.status).toBe(200);

      const cashierAfter = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Cookie', cashierCookie)
      );
      expect(cashierAfter.status).toBe(401);

      const managerAfter = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Cookie', managerCookie)
      );
      expect(managerAfter.status).toBe(200);
    });

    it('keeps owner/admin session active when owner closes their own shift', async () => {
      const adminLogin = await withoutTestSession(() =>
        request(app).post('/api/auth/login-pin').send({ userId: adminId, pin: '951753' })
      );
      const adminCookie = extractSessionCookie(adminLogin.headers['set-cookie']);

      const openRes = await withoutTestSession(() =>
        request(app)
          .post('/api/shifts/open')
          .set('Cookie', adminCookie)
          .send({ openingFloatCents: 20000 })
      );
      expect(openRes.status).toBe(201);

      const closeRes = await withoutTestSession(() =>
        request(app)
          .post(`/api/shifts/${openRes.body.shiftId}/close`)
          .set('Cookie', adminCookie)
          .send({ actualCashCents: 20000 })
      );
      expect(closeRes.status).toBe(200);

      const adminAfter = await withoutTestSession(() =>
        request(app).get('/api/auth/session').set('Cookie', adminCookie)
      );
      expect(adminAfter.status).toBe(200);
    });
  });

  describe('P1-2: Proxy header spoofing, rate-limit log flooding, owner throttle, health exposure & allowLan guard', () => {
    it('does not log ERR_ERL_UNEXPECTED_X_FORWARDED_FOR when client sends X-Forwarded-For with trust proxy=false', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const res = await request(app)
          .get('/api/auth/users/for-login')
          .set('X-Forwarded-For', '203.0.113.99');
        expect(res.status).toBe(200);

        const combinedLogs = [
          ...errSpy.mock.calls.flat().map(String),
          ...warnSpy.mock.calls.flat().map(String),
        ].join('\n');
        expect(combinedLogs).not.toContain('ERR_ERL_UNEXPECTED_X_FORWARDED_FOR');
      } finally {
        errSpy.mockRestore();
        warnSpy.mockRestore();
      }
    });

    it('ignores X-Forwarded-Proto when trust proxy is disabled (unit + HTTP cookie)', async () => {
      expect(
        isHttpsRequest({
          secure: false,
          headers: { 'x-forwarded-proto': 'https' },
          app: { get: () => false },
        })
      ).toBe(false);

      expect(
        isHttpsRequest({
          secure: false,
          headers: { 'x-forwarded-proto': 'https' },
          app: { get: key => (key === 'trust proxy' ? true : false) },
        })
      ).toBe(true);

      const loginRes = await withoutTestSession(() =>
        request(app)
          .post('/api/auth/login-pin')
          .set('X-Forwarded-Proto', 'https')
          .send({ userId: cashierId, pin: '847291' })
      );
      expect(loginRes.status).toBe(200);
      const setCookies = Array.isArray(loginRes.headers['set-cookie'])
        ? loginRes.headers['set-cookie'].join(';')
        : String(loginRes.headers['set-cookie'] || '');
      expect(setCookies).toContain('session_token=');
      expect(setCookies).not.toMatch(/;\s*Secure\b/i);
    });

    it('throttles GET /api/auth/owner independently from /for-login per IP and sets Cache-Control: no-store', async () => {
      // Exhaust /for-login first; /owner MUST still keep its own independent quota
      for (let i = 0; i < 3; i += 1) {
        await withoutTestSession(() => request(app).get('/api/auth/users/for-login'));
      }
      const forLoginBlocked = await withoutTestSession(() =>
        request(app).get('/api/auth/users/for-login')
      );
      expect(forLoginBlocked.status).toBe(429);

      for (let i = 0; i < 3; i += 1) {
        const res = await withoutTestSession(() => request(app).get('/api/auth/owner'));
        expect(res.status).toBe(200);
        expect(String(res.headers['cache-control'] || '')).toContain('no-store');
      }
      const blocked = await withoutTestSession(() => request(app).get('/api/auth/owner'));
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');
    });

    it('omits ledger and version on unauthenticated non-loopback /api/health probes while keeping loopback and authenticated callers working', async () => {
      expect(typeof buildHealthPayload).toBe('function');

      const lanAnon = buildHealthPayload({
        ip: '192.168.1.55',
        headers: {},
      });
      expect(lanAnon.status).toBe('ok');
      expect(lanAnon.ledger).toBeUndefined();
      expect(lanAnon.version).toBeUndefined();
      expect(lanAnon.serverTime).toBeDefined();

      const loopback = buildHealthPayload({
        ip: '127.0.0.1',
        headers: {},
      });
      expect(loopback.status).toBe('ok');
      expect(loopback.ledger).toBeDefined();
      expect(loopback.version).toBeDefined();

      const loginRes = await withoutTestSession(() =>
        request(app).post('/api/auth/login-pin').send({ userId: adminId, pin: '951753' })
      );
      const adminCookie = extractSessionCookie(loginRes.headers['set-cookie']);
      const lanAuthed = buildHealthPayload({
        ip: '192.168.1.55',
        headers: { cookie: adminCookie },
      });
      expect(lanAuthed.ledger).toBeDefined();
      expect(lanAuthed.version).toBeDefined();
    });

    it('refuses enabling allowLan=true via POST /api/settings while any active admin still has must_change_credentials=1', async () => {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('allowLan', 'false')").run();
      db.prepare('UPDATE users SET must_change_credentials = 1 WHERE id = ?').run(adminId);

      const denied = await request(app)
        .post('/api/settings')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(adminId))
        .send({ allowLan: true });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('INITIAL_CREDENTIALS_MUST_BE_CHANGED');
      const stored = db.prepare("SELECT value FROM settings WHERE key = 'allowLan'").get();
      expect(stored?.value).toBe('false');

      db.prepare('UPDATE users SET must_change_credentials = 0 WHERE id = ?').run(adminId);
      const allowed = await request(app)
        .post('/api/settings')
        .set('x-test-role', 'admin')
        .set('x-test-uid', String(adminId))
        .send({ allowLan: true });
      expect(allowed.status).toBe(200);
      expect(allowed.body.success).toBe(true);
    });
  });
});
