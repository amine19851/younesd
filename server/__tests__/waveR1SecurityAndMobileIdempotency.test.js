// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const { app, db, resolveServerBindHost } = require('../index');
const envConfig = require('../config/env');
const {
  assertDistinctApprover,
  SELF_APPROVAL_FORBIDDEN,
} = require('../services/approvalPolicy.service');
const { hashDeviceToken } = require('../services/mobileDeviceService');
const {
  fetchAndLockPendingEvents,
  processSyncEvent,
} = require('../services/mobileSyncProcessorService');
const ocrService = require('../services/ocrService');

async function withoutTestSession(run) {
  const saved = process.env.VITEST;
  delete process.env.VITEST;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.VITEST = saved;
  }
}

describe('Wave R1 Security, Electron IPC, Self-Approval & Mobile Idempotency', () => {
  const DEVICE_ID = 'dev-wave-r1-001';
  const DEVICE_TOKEN = 'tok-wave-r1-secret-9876543210';
  const CASHIER_R1 = 9811;
  const MANAGER_R1 = 9812;
  const PROD_R1 = 98101;

  beforeAll(() => {
    const cashierRoleId = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get().id;
    const managerRoleId = db.prepare("SELECT id FROM roles WHERE name = 'manager'").get().id;
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at)
       VALUES (?, 'Cashier R1', 'r1_cashier', 'hash', ?, 1, '2026-01-01T00:00:00Z')`
    ).run(CASHIER_R1, cashierRoleId);
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at)
       VALUES (?, 'Manager R1', 'r1_manager', 'hash', ?, 1, '2026-01-01T00:00:00Z')`
    ).run(MANAGER_R1, managerRoleId);

    db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(DEVICE_ID);
    db.prepare(
      `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
       VALUES (?, 'Scanner R1', ?, 1, ?)`
    ).run(DEVICE_ID, hashDeviceToken(DEVICE_TOKEN), Math.floor(Date.now() / 1000));

    db.prepare('DELETE FROM products WHERE id = ?').run(PROD_R1);
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, sellPrice, shopStock, warehouseStock)
       VALUES (?, 'R1 Product', 'BAR-R1-001', 50, 100, 20, 0)`
    ).run(PROD_R1);
    db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('requirePinForVoid', 'false')"
    ).run();
    db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('returnWindowHours', '720')"
    ).run();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  describe('[P0-SEC] Electron IPC admin session enforcement', () => {
    let mockServer;
    let mockPort;
    let mockSessionResponse = { status: 401, body: { code: 'UNAUTHENTICATED' } };

    beforeAll(async () => {
      mockServer = http.createServer((req, res) => {
        if (req.url === '/api/auth/session') {
          res.writeHead(mockSessionResponse.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(mockSessionResponse.body));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
      mockPort = mockServer.address().port;
    });

    afterAll(async () => {
      if (mockServer) {
        await new Promise(resolve => mockServer.close(resolve));
      }
    });

    function makeIpcEvent(cookieValue) {
      return {
        sender: {
          session: {
            cookies: {
              get: async () => (cookieValue ? [{ name: 'session_token', value: cookieValue }] : []),
            },
          },
        },
      };
    }

    it('rejects missing cookie, non-admin role, and un-changed admin credentials, and allows clean admin', async () => {
      const helperPath = path.resolve(__dirname, '../../electron-ipc-auth-helper.cjs');
      expect(fs.existsSync(helperPath)).toBe(true);
      const { assertAdminIpcSession } = require(helperPath);

      await expect(
        assertAdminIpcSession(makeIpcEvent(null), { backendPort: mockPort, httpModule: http })
      ).rejects.toThrow(/IPC_ADMIN_SESSION_REQUIRED/);

      mockSessionResponse = {
        status: 200,
        body: {
          user: {
            id: 2,
            fullName: 'Cashier',
            mustChangeCredentials: false,
            role: { name: 'cashier' },
          },
        },
      };
      await expect(
        assertAdminIpcSession(makeIpcEvent('tok-cashier'), {
          backendPort: mockPort,
          httpModule: http,
        })
      ).rejects.toThrow(/IPC_ADMIN_ROLE_REQUIRED/);

      mockSessionResponse = {
        status: 200,
        body: {
          user: { id: 1, fullName: 'Admin', mustChangeCredentials: true, role: { name: 'admin' } },
        },
      };
      await expect(
        assertAdminIpcSession(makeIpcEvent('tok-admin-init'), {
          backendPort: mockPort,
          httpModule: http,
        })
      ).rejects.toThrow(/IPC_INITIAL_CREDENTIALS_MUST_BE_CHANGED/);

      mockSessionResponse = {
        status: 200,
        body: {
          user: { id: 1, fullName: 'Admin', mustChangeCredentials: false, role: { name: 'admin' } },
        },
      };
      const verified = await assertAdminIpcSession(makeIpcEvent('tok-admin-ok'), {
        backendPort: mockPort,
        httpModule: http,
      });
      expect(verified.id).toBe(1);
      expect(verified.roleName).toBe('admin');
    });

    it('wires assertAdminIpcSession on all 4 sensitive IPC channels and packages helper in electron-builder.yml', () => {
      const electronMain = fs.readFileSync(
        path.resolve(__dirname, '../../electron-main.cjs'),
        'utf8'
      );
      const builderYml = fs.readFileSync(
        path.resolve(__dirname, '../../electron-builder.yml'),
        'utf8'
      );
      expect(electronMain).toContain('electron-ipc-auth-helper.cjs');
      expect(builderYml).toContain('electron-ipc-auth-helper.cjs');
      for (const ch of [
        'dialog:select-backup-file',
        'dialog:select-backup-directory',
        'database:restore',
        'system:set-network-config',
      ]) {
        const idx = electronMain.indexOf(`ipcMain.handle('${ch}'`);
        expect(idx).toBeGreaterThan(-1);
        const snippet = electronMain.slice(idx, idx + 450);
        expect(snippet).toContain('requireAdminIpcSession');
      }
    });
  });

  describe('[P1-SEC-1] Self-approval fail-closed on null creator & mobile order creator tracking', () => {
    it('blocks cashier when creatorId is null while still exempting manager/admin', () => {
      expect(() =>
        assertDistinctApprover({
          actor: { id: CASHIER_R1, role: 'cashier' },
          creatorId: null,
          action: 'cash refund',
        })
      ).toThrow(expect.objectContaining({ code: SELF_APPROVAL_FORBIDDEN, status: 403 }));

      const mgr = assertDistinctApprover({
        actor: { id: MANAGER_R1, role: 'manager' },
        creatorId: null,
        action: 'cash refund',
      });
      expect(mgr.allowed).toBe(true);
      expect(mgr.exempt).toBe(true);
    });

    it('blocks cashier from quick-returning a legacy sale with NULL cashier_user_id', async () => {
      const docId = `SALE-R1-NULL-${Date.now()}`;
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
         VALUES (?, 'sale', ?, 100, 10000, 'posted', 'legacy sale', ?, NULL)`
      ).run(
        docId,
        new Date().toISOString(),
        JSON.stringify({
          items: [{ id: PROD_R1, name: 'R1 Product', qty: 1, price: 100, priceCents: 10000 }],
          amountPaidCents: 10000,
          paymentMethod: 'cash',
        })
      );

      const res = await request(app)
        .post('/api/returns/quick')
        .set('x-test-uid', String(CASHIER_R1))
        .set('x-test-role', 'cashier')
        .send({
          cart: [{ id: PROD_R1, qty: 1, price: 100 }],
          paymentMethod: 'cash',
          refundMethod: 'cash',
          reason: 'legacy test',
          originalDocId: docId,
          idempotencyKey: `r1-qret-${Date.now()}`,
        });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe(SELF_APPROVAL_FORBIDDEN);
    });

    it('records cashier_user_id when creating a mobile order', async () => {
      const res = await request(app)
        .post('/api/mobile/orders')
        .set('x-test-uid', String(CASHIER_R1))
        .set('x-test-role', 'cashier')
        .set('x-idempotency-key', `r1-mord-${Date.now()}`)
        .send({
          items: [{ productId: PROD_R1, quantity: 1 }],
        });
      expect(res.status).toBe(201);
      const row = db.prepare('SELECT cashier_user_id FROM documents WHERE id = ?').get(res.body.id);
      expect(row.cashier_user_id).toBe(CASHIER_R1);
    });
  });

  describe('[P1-SEC-2] Mandatory event_id, ghost_items/OCR idempotency, image cap & migration 0057', () => {
    it('rejects /api/mobile/push events missing event_id/id with 400 INVALID_EVENT_PAYLOAD', async () => {
      const res = await request(app)
        .post('/api/mobile/push')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .send({
          events: [
            {
              entity_type: 'inventory_count',
              entity_id: 'BAR-R1-001',
              action: 'INSERT',
              payload: { counted: 3 },
            },
          ],
        });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_EVENT_PAYLOAD');
    });

    it('deduplicates POST /api/ghost-items by event_id and rejects oversized imageBase64 (413)', async () => {
      const eventId = `ghost-r1-${Date.now()}`;
      const body = {
        barcode: '6139991112223',
        event_id: eventId,
        notes: 'R1 ghost',
      };
      const first = await request(app)
        .post('/api/ghost-items')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .send(body);
      expect(first.status).toBe(200);
      expect(first.body.duplicate).toBeFalsy();

      const second = await request(app)
        .post('/api/ghost-items')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .send(body);
      expect(second.status).toBe(200);
      expect(second.body.duplicate).toBe(true);
      expect(second.body.id).toBe(first.body.id);

      const count = db
        .prepare('SELECT COUNT(*) AS c FROM ghost_items WHERE event_id = ?')
        .get(eventId).c;
      expect(count).toBe(1);

      const huge = await request(app)
        .post('/api/ghost-items')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .send({
          barcode: '6139991112224',
          event_id: `ghost-huge-${Date.now()}`,
          imageBase64: 'A'.repeat(1_600_000),
        });
      expect(huge.status).toBe(413);
      expect(huge.body.code).toBe('GHOST_IMAGE_TOO_LARGE');
    });

    it('deduplicates ghost_item pushed via /api/mobile/push even if sync_event is reprocessed', async () => {
      const eventId = `ghost-sync-r1-${Date.now()}`;
      const pushRes = await request(app)
        .post('/api/mobile/push')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .send({
          events: [
            {
              event_id: eventId,
              entity_type: 'ghost_item',
              entity_id: '6138887776661',
              action: 'INSERT',
              payload: { suggestedName: 'صنف تجريبي' },
            },
          ],
        });
      expect(pushRes.status).toBe(200);
      for (const ev of fetchAndLockPendingEvents(50)) processSyncEvent(ev);

      // Force a retry of the same sync_event
      db.prepare("UPDATE sync_events SET sync_status = 'pending' WHERE event_id = ?").run(eventId);
      for (const ev of fetchAndLockPendingEvents(50)) processSyncEvent(ev);

      const count = db
        .prepare('SELECT COUNT(*) AS c FROM ghost_items WHERE event_id = ?')
        .get(eventId).c;
      expect(count).toBe(1);
    });

    it('deduplicates POST /api/phone/ocr by x-idempotency-key without invoking OCR twice', async () => {
      const spy = vi.spyOn(ocrService, 'scanSupplierInvoiceText').mockResolvedValue({
        success: true,
        meta: { supplierName: 'مورد R1' },
        products: [{ name: 'منتج 1', qty: 2, buyPrice: 100 }],
        usedModel: 'mock-r1',
      });

      const key = `ocr-r1-${Date.now()}`;
      const r1 = await request(app)
        .post('/api/phone/ocr')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .set('x-idempotency-key', key)
        .send({ text: 'فاتورة مورد R1 منتج 1' });
      expect(r1.status).toBe(200);
      expect(r1.body.draftId).toBeTruthy();

      const r2 = await request(app)
        .post('/api/phone/ocr')
        .set('x-device-id', DEVICE_ID)
        .set('x-device-token', DEVICE_TOKEN)
        .set('x-idempotency-key', key)
        .send({ text: 'فاتورة مورد R1 منتج 1' });
      expect(r2.status).toBe(200);
      expect(r2.body.duplicate).toBe(true);
      expect(r2.body.draftId).toBe(r1.body.draftId);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('migration 0057 replaces COUNT(*) with EXISTS in trg_audit_log_chain_continuity and still blocks forks', () => {
      const trig = db
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_audit_log_chain_continuity'"
        )
        .get();
      expect(trig?.sql).toBeTruthy();
      expect(trig.sql).toMatch(/EXISTS\s*\(\s*SELECT 1 FROM audit_log\s*\)/i);
      expect(trig.sql).not.toMatch(/COUNT\(\*\)/i);

      // Ensure chain continuity guard still aborts forged prev_hash
      const rowCount = db.prepare('SELECT COUNT(*) AS c FROM audit_log').get().c;
      if (rowCount === 0) {
        db.prepare(
          `INSERT INTO audit_log (at, action, entity, entity_id, payload_json, prev_hash, hash)
           VALUES ('2026-01-01T00:00:00Z', 'SEED', 'test', '1', '{}', '', 'h1:seed')`
        ).run();
      }
      expect(() =>
        db
          .prepare(
            `INSERT INTO audit_log (at, action, entity, entity_id, payload_json, prev_hash, hash)
             VALUES ('2026-01-01T00:00:01Z', 'FORGE', 'test', '2', '{}', 'wrong_prev_hash', 'h1:bad')`
          )
          .run()
      ).toThrow(/append-only chained/i);
    });
  });

  describe('[P1-SEC-3 & P2] Bind host, VITEST production guard, JWT mobile pull & explicit roles', () => {
    it('defaults standalone production bind host to 127.0.0.1 unless HOST or SUPERPOS_ALLOW_LAN=1 is set', () => {
      expect(typeof resolveServerBindHost).toBe('function');
      expect(resolveServerBindHost({ NODE_ENV: 'production' })).toBe('127.0.0.1');
      expect(resolveServerBindHost({ NODE_ENV: 'production', SUPERPOS_ALLOW_LAN: '1' })).toBe(
        '0.0.0.0'
      );
      expect(resolveServerBindHost({ NODE_ENV: 'production', HOST: '192.168.1.50' })).toBe(
        '192.168.1.50'
      );
      expect(resolveServerBindHost({ NODE_ENV: 'development' })).toBe('0.0.0.0');
    });

    it('rejects VITEST env variable in production', () => {
      expect(typeof envConfig.assertNotVitestInProduction).toBe('function');
      expect(envConfig.assertNotVitestInProduction('production', 'true')).toEqual({
        ok: false,
        reason: 'VITEST_IN_PRODUCTION',
      });
      expect(envConfig.assertNotVitestInProduction('test', 'true')).toEqual({ ok: true });
      expect(envConfig.assertNotVitestInProduction('production', undefined)).toEqual({ ok: true });
    });

    it('restricts GET /api/auth/users to admin/manager and POST /api/auth/recovery/enroll to admin', async () => {
      const cashierUsers = await request(app)
        .get('/api/auth/users')
        .set('x-test-uid', String(CASHIER_R1))
        .set('x-test-role', 'cashier');
      expect(cashierUsers.status).toBe(403);

      const managerUsers = await request(app)
        .get('/api/auth/users')
        .set('x-test-uid', String(MANAGER_R1))
        .set('x-test-role', 'manager');
      expect(managerUsers.status).toBe(200);

      const cashierEnroll = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('x-test-uid', String(CASHIER_R1))
        .set('x-test-role', 'cashier')
        .send({ currentPin: '123456' });
      expect(cashierEnroll.status).toBe(403);

      const unknownSettings = await request(app)
        .get('/api/settings')
        .set('x-test-uid', String(CASHIER_R1))
        .set('x-test-role', 'viewer');
      expect(unknownSettings.status).toBe(403);
    });

    it('does not skip JWT auth on GET /api/mobile/pull when Bearer JWT is sent alongside ?device_id', async () => {
      const userRow = db.prepare('SELECT token_version FROM users WHERE id = ?').get(MANAGER_R1);
      const token = jwt.sign(
        {
          id: MANAGER_R1,
          uid: MANAGER_R1,
          username: 'r1_manager',
          role: 'manager',
          tokenVersion: userRow?.token_version ?? 0,
        },
        envConfig.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const res = await withoutTestSession(() =>
        request(app)
          .get('/api/mobile/pull?device_id=nonexistent-ignored')
          .set('Authorization', `Bearer ${token}`)
      );
      expect(res.status).toBe(200);
    });
  });
});
