import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import net from 'net';
import jwt from 'jsonwebtoken';
import { io as Client } from 'socket.io-client';
import WebSocket from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wave1-sec-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_wave1_security_test_secret_12345';

const serverModule = (await import('../index.js')).default;
const { server, db } = serverModule;
const socketService = require('../services/socketService');
const { authMiddleware } = require('../middleware/auth');
const {
  createSession,
  validateSession,
  revokeSession,
  extractSessionTokenFromCookie,
  isHttpsRequest,
  getSessionCookieOptions,
} = require('../services/session.service');
const {
  checkLoginRateLimit,
  recordFailedAttempt,
  clearAttempts,
  normalizeUserKey,
} = require('../services/loginThrottle');
const { recordCashEvent, closeShift } = require('../services/shift.service');
const { isSafeExternalUrl, downloadFile, ssrfSafeLookup } = require('../routes/aiRoutes');

describe('Wave 1 Security & Identity Hardening Suite', () => {
  let testServer;
  let port;
  let baseUrl;
  let adminToken;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = server.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    db.prepare(
      'UPDATE users SET is_active = 1, must_change_credentials = 0, token_version = 1 WHERE id = 1'
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (2, 'Cashier A', 'cashier_a', '!bcrypt-only!', 1, 1, datetime('now'), 0, 1)`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (3, 'Cashier B', 'cashier_b', '!bcrypt-only!', 1, 1, datetime('now'), 0, 1)`
    ).run();

    adminToken = jwt.sign(
      { id: 1, uid: 1, username: 'admin', role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      db.close();
    } catch {
      /* ignore */
    }
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. Migration 0034 drops test & app_users, points idempotency_log FK to users, and seeds shift:cash_event', () => {
    const testTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='test'")
      .get();
    const appUsersTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_users'")
      .get();
    expect(testTable).toBeUndefined();
    expect(appUsersTable).toBeUndefined();

    const fkList = db.pragma('foreign_key_list(idempotency_log)');
    expect(fkList.some(fk => fk.table === 'users' && fk.from === 'user_id')).toBe(true);

    const cashierRole = db.prepare("SELECT permissions FROM roles WHERE name='cashier'").get();
    const managerRole = db.prepare("SELECT permissions FROM roles WHERE name='manager'").get();
    expect(JSON.parse(cashierRole.permissions)).toContain('shift:cash_event');
    expect(JSON.parse(managerRole.permissions)).toContain('shift:cash_event');
  });

  it('2. PUBLIC_PATHS uses exact match (no prefix bypass on /health/extra or /auth/users/extra)', () => {
    const savedVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      for (const badPath of ['/health/extra', '/auth/users/secret', '/mobile/pull/admin']) {
        let statusCode = null;
        let nextCalled = false;
        const req = { path: badPath, headers: {} };
        const res = {
          clearCookie: () => {},
          status(code) {
            statusCode = code;
            return { json: () => {} };
          },
        };
        authMiddleware(req, res, () => {
          nextCalled = true;
        });
        expect(nextCalled).toBe(false);
        expect(statusCode).toBe(401);
      }
    } finally {
      process.env.VITEST = savedVitest;
    }
  });

  it('3. Session cookie secure flag follows HTTPS transport rather than breaking plain HTTP LAN', () => {
    const httpCookie = getSessionCookieOptions({ secure: false, headers: {} }, Date.now() + 60000);
    expect(httpCookie.httpOnly).toBe(true);
    expect(httpCookie.sameSite).toBe('strict');
    expect(httpCookie.secure).toBe(false);

    expect(isHttpsRequest({ secure: true, headers: {} })).toBe(true);
    const spoofedHttpsCookie = getSessionCookieOptions(
      { secure: false, headers: { 'x-forwarded-proto': 'https' }, app: { get: () => false } },
      Date.now() + 60000
    );
    expect(spoofedHttpsCookie.secure).toBe(false);

    const httpsCookie = getSessionCookieOptions(
      {
        secure: false,
        headers: { 'x-forwarded-proto': 'https' },
        app: { get: key => key === 'trust proxy' },
      },
      Date.now() + 60000
    );
    expect(httpsCookie.secure).toBe(true);

    expect(extractSessionTokenFromCookie('foo=bar; session_token=tok123; baz=1')).toBe('tok123');
    expect(extractSessionTokenFromCookie('')).toBeUndefined();

    const created = createSession(db, { id: 1 });
    expect(validateSession(db, created.token).ok).toBe(true);
    revokeSession(db, created.token);
    expect(validateSession(db, created.token).ok).toBe(false);
  });

  it('4. loginThrottle canonicalizes padded numeric user IDs ("01" vs 1)', () => {
    expect(normalizeUserKey('01')).toBe('1');
    expect(normalizeUserKey(1)).toBe('1');

    const ip = '10.20.30.40';
    clearAttempts(db, 1, ip);
    for (let i = 0; i < 5; i++) {
      recordFailedAttempt(db, '01', ip, 100000 + i);
    }
    const check = checkLoginRateLimit(db, 1, ip, 100010);
    expect(check.allowed).toBe(false);
    clearAttempts(db, 1, ip);
  });

  it('5. Shift ownership IDOR blocked for cross-cashier cash-event, close, and sales/today?shiftId', async () => {
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opened_at, opening_float_cents, status)
       VALUES ('shift-owned-by-2', 2, datetime('now'), 50000, 'open')`
    ).run();

    const cashierB = {
      id: 3,
      role: {
        name: 'cashier',
        permissions: ['sale:create', 'shift:open', 'shift:close', 'shift:cash_event'],
      },
    };
    const supervisor = {
      id: 1,
      role: { name: 'manager', permissions: ['shift:close', 'shift:cash_event'] },
    };

    const cashEventDenied = recordCashEvent(
      db,
      cashierB,
      'shift-owned-by-2',
      'cash_in',
      1000,
      'idor'
    );
    expect(cashEventDenied).toEqual({ ok: false, code: 'FORBIDDEN' });

    const closeDenied = closeShift(db, cashierB, 'shift-owned-by-2', 50000, 50000);
    expect(closeDenied).toEqual({ ok: false, code: 'FORBIDDEN' });

    const salesRes = await fetch(`${baseUrl}/api/sales/today?shiftId=shift-owned-by-2`, {
      headers: { 'x-test-role': 'cashier', 'x-test-uid': '3' },
    });
    expect(salesRes.status).toBe(403);

    const closeAllowed = closeShift(db, supervisor, 'shift-owned-by-2', 50000, 50000);
    expect(closeAllowed.ok).toBe(true);
  });

  it('6. CASHFLOW INTERCEPT blocks cashier from submitting non-cashflow doc types or sensitive GL accounts', async () => {
    const badTypeRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
        'x-test-uid': '2',
      },
      body: JSON.stringify({
        cart: [],
        idempotencyKey: 'w1-bad-type-1',
        newDoc: {
          id: 'DOC-BAD-1',
          type: 'sale',
          date: '2026-11-18',
          amount: 100,
          status: 'posted',
        },
        entries: [
          {
            id: 'L1',
            account: 'cash',
            debit: 100,
            credit: 0,
            description: 'x',
            documentRef: 'DOC-BAD-1',
          },
          {
            id: 'L2',
            account: 'revenue',
            debit: 0,
            credit: 100,
            description: 'x',
            documentRef: 'DOC-BAD-1',
          },
        ],
      }),
    });
    expect(badTypeRes.status).toBe(403);

    const badAccountRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
        'x-test-uid': '2',
      },
      body: JSON.stringify({
        cart: [],
        idempotencyKey: 'w1-bad-acct-1',
        newDoc: {
          id: 'DOC-BAD-2',
          type: 'cashflow',
          date: '2026-11-18',
          amount: 100,
          status: 'posted',
        },
        entries: [
          {
            id: 'L3',
            account: 'Inventory',
            debit: 100,
            credit: 0,
            description: 'x',
            documentRef: 'DOC-BAD-2',
          },
          {
            id: 'L4',
            account: 'COGS',
            debit: 0,
            credit: 100,
            description: 'x',
            documentRef: 'DOC-BAD-2',
          },
        ],
      }),
    });
    expect(badAccountRes.status).toBe(403);
  });

  it('7. Socket.IO isolates customer_display & roles; WS /api/live-ticker blocks cashier with 403 in production', async () => {
    const currentCashierVer =
      db.prepare('SELECT token_version FROM users WHERE id = 2').get()?.token_version ?? 1;
    const activeCashierToken = jwt.sign(
      { id: 2, uid: 2, username: 'cashier_a', role: 'cashier', tokenVersion: currentCashierVer },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    process.env.NODE_ENV = 'production';
    try {
      // /api/live-ticker denies cashier with 403
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/api/live-ticker?token=${activeCashierToken}`
        );
        ws.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(403);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          reject(new Error('Cashier should not connect to /api/live-ticker'));
        });
        ws.on('error', () => resolve());
      });

      const displayClient = Client(baseUrl, {
        reconnection: false,
        auth: {
          isCustomerDisplay: true,
          pairToken: socketService.computeDisplayPairToken(),
        },
        query: { role: 'customer_display' },
      });
      const cashierClient = Client(baseUrl, {
        reconnection: false,
        auth: { token: activeCashierToken },
      });
      const adminClient = Client(baseUrl, {
        reconnection: false,
        auth: { token: adminToken },
      });

      await Promise.all([
        new Promise(res => displayClient.on('connect', res)),
        new Promise(res => cashierClient.on('connect', res)),
        new Promise(res => adminClient.on('connect', res)),
      ]);

      const receivedByDisplay = [];
      const receivedByCashier = [];
      const receivedByAdmin = [];

      displayClient.on('products_delta', d => receivedByDisplay.push(['products_delta', d]));
      displayClient.on('ledger_updated', d => receivedByDisplay.push(['ledger_updated', d]));
      cashierClient.on('products_delta', d => receivedByCashier.push(['products_delta', d]));
      cashierClient.on('ledger_updated', d => receivedByCashier.push(['ledger_updated', d]));
      adminClient.on('ledger_updated', d => receivedByAdmin.push(['ledger_updated', d]));

      socketService.emit('products_delta', [{ id: 1 }]);
      socketService.emit('ledger_updated', [{ id: 'L1' }]);

      await new Promise(r => setTimeout(r, 150));

      expect(receivedByDisplay.length).toBe(0);
      expect(receivedByCashier.map(x => x[0])).toEqual(['products_delta']);
      expect(receivedByAdmin.map(x => x[0])).toEqual(['ledger_updated']);

      displayClient.disconnect();
      cashierClient.disconnect();
      adminClient.disconnect();

      // Also verify WS session cookie authentication (manager/admin) & customer display helpers
      const adminSess = createSession(db, { id: 1 });
      await new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live-ticker`, {
          headers: { cookie: `session_token=${adminSess.token}` },
        });
        ws.on('open', () => {
          socketService.broadcastWs({ type: 'wave1_ping' });
          socketService.updateCustomerDisplay({ items: [], total: 0 });
          expect(socketService.getLatestCustomerDisplayState()).toBeDefined();
          ws.close();
          resolve();
        });
        ws.on('unexpected-response', (_r, res) =>
          reject(new Error(`Unexpected HTTP ${res.statusCode}`))
        );
        ws.on('error', reject);
      });
      revokeSession(db, adminSess.token);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('8. hardwareRoutes blocks metadata/public IPs and malformed ports, and audits /print and /test-connection', async () => {
    for (const badHost of ['169.254.169.254', '8.8.8.8', '0.0.0.0', '999.1.1.1', 'evil.com']) {
      const res = await fetch(`${baseUrl}/api/hardware/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ ip: badHost, port: 9100 }),
      });
      expect(res.status).toBe(400);
    }

    const badPortRes = await fetch(`${baseUrl}/api/hardware/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
      body: JSON.stringify({ ip: '127.0.0.1', port: '22abc', data: 'dGVzdA==' }),
    });
    expect(badPortRes.status).toBe(400);

    let srv;
    await new Promise(resolve => {
      srv = net.createServer(sock => {
        sock.resume();
        sock.on('end', () => sock.end());
      });
      srv.listen(0, '127.0.0.1', resolve);
    });
    const mockPort = srv.address().port;
    try {
      const testRes = await fetch(`${baseUrl}/api/hardware/test-connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ ip: '127.0.0.1', port: mockPort }),
      });
      expect(testRes.status).toBe(200);
      const printRes = await fetch(`${baseUrl}/api/hardware/print`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ ip: '127.0.0.1', port: mockPort, data: 'dGVzdA==' }),
      });
      expect(printRes.status).toBe(200);
    } finally {
      srv.closeAllConnections?.();
      await new Promise(resolve => srv.close(resolve));
    }

    const logs = db
      .prepare(
        "SELECT action FROM audit_logs WHERE action IN ('HARDWARE_TEST_CONNECTION', 'HARDWARE_PRINT')"
      )
      .all()
      .map(r => r.action);
    expect(logs).toContain('HARDWARE_TEST_CONNECTION');
    expect(logs).toContain('HARDWARE_PRINT');
  });

  it('9. isSafeExternalUrl & ssrfSafeLookup block IPv6 private/mapped, octal/hex/int IPs, CGNAT, and unsafe downloads', async () => {
    expect(isSafeExternalUrl('http://[::1]:8080/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:127.0.0.1]/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://2130706433/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://0x7f000001/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://0177.0.0.1/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://100.64.0.1/a.png')).toBe(false);
    expect(isSafeExternalUrl('http://localhost./a.png')).toBe(false);
    expect(isSafeExternalUrl('https://cdn.example.com/item.png')).toBe(true);

    await expect(downloadFile('http://127.0.0.1/evil.png', 'ignored.png')).rejects.toThrow(
      /Unsafe or internal image URL blocked/
    );
    await expect(
      downloadFile('https://cdn.example.com/item.png', 'ignored.png', 10)
    ).rejects.toThrow(/Too many redirects/);

    await new Promise(resolve => {
      ssrfSafeLookup('127.0.0.1', {}, err => {
        expect(err).toBeInstanceOf(Error);
        expect(err.message).toMatch(/SSRF protection/);
        resolve();
      });
    });
  });

  it('10. importRoutes fixes logAudit argument order and /api/system/audit-logs handles corrupt details & limit bounds', async () => {
    const impRes = await fetch(`${baseUrl}/api/import/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin', 'x-test-uid': '1' },
      body: JSON.stringify({ customers: [{ name: 'Wave1 Import Client', phone: '0550998877' }] }),
    });
    expect(impRes.status).toBe(200);

    const impLog = db
      .prepare(
        "SELECT * FROM audit_logs WHERE action = 'IMPORT_CUSTOMERS' ORDER BY id DESC LIMIT 1"
      )
      .get();
    expect(impLog).toBeDefined();
    expect(impLog.actor).toBe('test_user');

    db.prepare(
      "INSERT INTO audit_logs (actor, action, entity_type, details) VALUES ('tester', 'CORRUPT_TEST', 'system', '{bad-json')"
    ).run();

    const auditRes = await fetch(`${baseUrl}/api/system/audit-logs?limit=-5`, {
      headers: { 'x-test-role': 'admin' },
    });
    expect(auditRes.status).toBe(200);
    const logs = await auditRes.json();
    expect(Array.isArray(logs)).toBe(true);
    expect(logs.length).toBeGreaterThan(0);
  });

  it('11. socketService does not bypass Socket.IO or /api/live-ticker auth when NODE_ENV=test outside VITEST', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevVitest = process.env.VITEST;
    process.env.NODE_ENV = 'test';
    delete process.env.VITEST;
    try {
      await new Promise((resolve, reject) => {
        const client = Client(baseUrl, {
          auth: { role: 'admin' },
          transports: ['websocket'],
          reconnection: false,
        });
        client.on('connect', () => {
          client.disconnect();
          reject(new Error('Should not allow unauthenticated Socket.IO connection without VITEST'));
        });
        client.on('connect_error', err => {
          expect(err.message).toMatch(/Authentication token required/i);
          client.disconnect();
          resolve();
        });
      });

      await new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live-ticker`);
        ws.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          reject(new Error('Should not allow unauthenticated /api/live-ticker WS without VITEST'));
        });
        ws.on('error', () => resolve());
      });
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevVitest !== undefined) process.env.VITEST = prevVitest;
    }
  });
});
