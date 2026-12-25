// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-golive-w1-'));
const testAuditKey = crypto.createHash('sha256').update('golive-test-audit-key').digest('hex');

process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = path.join(tempRoot, 'live-server-db');
process.env.JWT_SECRET = crypto.createHash('sha256').update('golive-test-jwt-secret').digest('hex');
process.env.AUDIT_CHAIN_KEY = testAuditKey;

import serverModule from '../index.js';
import { runMigrations } from '../migrate.js';
import { appendAudit, verifyChain } from '../services/auditLog.service.js';
import goLiveService from '../services/goLiveResetService.js';

const { app, db: liveDb } = serverModule;
const {
  getGoLiveResetStatus,
  lockGoLiveReset,
  createPreGoLiveBackup,
  buildCleanGoLiveDatabase,
  cleanupUploadsForGoLive,
  pruneOldBackupsForFactoryWipe,
} = goLiveService;

function buildPopulatedSourceDb(dbPath, opts = {}) {
  const src = new Database(dbPath);
  src.pragma('journal_mode = WAL');
  src.pragma('foreign_keys = ON');
  runMigrations(src);

  // Store settings including lockDate (which MUST NOT be carried over)
  src
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('storeName', 'سوبرماركت يونس');
  src
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('lockDate', '2026-12-20');
  src
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('system_db_epoch', 'old-epoch-0001');

  // Add a cashier user alongside Admin
  src
    .prepare(
      `INSERT INTO users (full_name, username, pin_hash, role_id, is_active, must_change_credentials, token_version, created_at)
       VALUES ('كريم الكاشير', 'karim', '$argon2id$dummy', 1, 1, 0, 2, datetime('now'))`
    )
    .run();

  // Add active product with image + soft-deleted product
  const p1 = src
    .prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock, imageUrl, status)
       VALUES ('حليب كانديا', '6130001001', 110, 11000, 145, 14500, 130, 13000, 5, 40, 100, '/uploads/candia-keep.webp', 'active')`
    )
    .run();

  src
    .prepare(
      `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock, status)
       VALUES ('منتج محذوف', '6130009999', 10, 1000, 20, 2000, 15, 1500, 1, 5, 0, 'deleted')`
    )
    .run();

  // Customer with debt, creditBalance, LTV, loyaltyPoints
  src
    .prepare(
      `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue, lifetimeValueCents, loyaltyPoints)
       VALUES ('أحمد زبون', '0550112233', 2500, 250000, 300, 30000, 15000, 1500000, 120)`
    )
    .run();

  // Supplier with debt
  src
    .prepare(
      `INSERT INTO suppliers (id, name, phone, balanceCents)
       VALUES ('SUP-1', 'مؤسسة البركة', '0661112233', 9000000)`
    )
    .run();

  // OCR aliases, promotions, expense templates
  src
    .prepare(
      `INSERT INTO item_aliases (supplier_item_name, supplier_id, normalized_name, internal_product_id)
       VALUES ('LAIT CANDIA 1L', 'SUP-1', 'lait candia 1l', ?)`
    )
    .run(p1.lastInsertRowid);
  src
    .prepare(
      `INSERT INTO supplier_aliases (raw_supplier_name, normalized_name, internal_supplier_id)
       VALUES ('SARL BARAKA', 'sarl baraka', 'SUP-1')`
    )
    .run();
  src
    .prepare(
      `INSERT INTO expense_templates (id, name, category, amount, amountCents)
       VALUES ('TPL-1', 'الكهرباء', 'utilities', 5000, 500000)`
    )
    .run();

  // Operational data: sales, ledger, shift, expense, mobile_devices, stock_ledger, audit_log
  const saleDays = opts.saleDays || 2;
  for (let i = 1; i <= saleDays; i++) {
    const dayStr = `2026-12-${String(i).padStart(2, '0')} 10:00:00`;
    src
      .prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details)
         VALUES (?, 'sale', ?, 145, 14500, 'posted', '{}')`
      )
      .run(`DOC-SALE-${i}`, dayStr);
  }

  src
    .prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
       VALUES ('LED-1', '2026-12-01 10:00:00', 'Cash', 145, 0, 14500, 0, 'Test sale', 'DOC-SALE-1')`
    )
    .run();

  src
    .prepare(
      `INSERT INTO shifts (cashier_user_id, status, opening_float_cents, opened_at)
       VALUES (1, ?, 100000, datetime('now'))`
    )
    .run(opts.openShift ? 'open' : 'closed');

  src
    .prepare(
      `INSERT INTO expenses (id, amount, amountCents, date, category, notes)
       VALUES ('EXP-1', 1000, 100000, '2026-12-01 12:00:00', 'ops', 'test')`
    )
    .run();

  src
    .prepare(
      `INSERT INTO mobile_devices (device_id, device_name, auth_token_hash, is_active)
       VALUES ('dev-phone-1', 'هاتف المخزن', 'hmac1:deadbeef', 1)`
    )
    .run();

  src
    .prepare(
      `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, valuationRateCents, voucher_type, voucher_ref)
       VALUES (?, 'shop', -1, 110, 11000, 'Sales Invoice', 'DOC-SALE-1')`
    )
    .run(p1.lastInsertRowid);

  appendAudit(src, {
    actorId: 1,
    actorRole: 'admin',
    action: 'TEST_PRE_RESET_ENTRY',
    entity: 'system',
    entityId: '1',
    chainKey: testAuditKey,
    payload: { note: 'old test trail' },
  });

  src.pragma('wal_checkpoint(TRUNCATE)');
  src.close();
}

describe('Wave GL-W1: Atomic Go-Live & Factory Reset Engine + Endpoints', () => {
  let testServer;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const { port } = testServer.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempRoot)) {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      }
    } catch {
      /* ignore cleanup */
    }
  });

  it('Mode 1 (operational_reset): wipes all transactions/ledger/mobile/audit, zeroes debts & optional stock, keeps catalog/setup, seals Genesis audit row #1', () => {
    const srcPath = path.join(tempRoot, 'mode1-src.sqlite');
    const outPath = path.join(tempRoot, 'mode1-fresh.sqlite');
    buildPopulatedSourceDb(srcPath, { saleDays: 3, openShift: false });

    const res = buildCleanGoLiveDatabase({
      sourceDbPath: srcPath,
      targetDbPath: outPath,
      mode: 'operational_reset',
      options: {
        keepProducts: true,
        zeroProductStock: true,
        keepCustomers: true,
        keepSuppliers: true,
        keepOcrAliases: true,
        keepExpenseTemplates: true,
      },
      actor: 'Admin',
      actorId: 1,
      preResetBackupFile: 'pre-golive-reset-2026-12-25.db',
      auditChainKey: testAuditKey,
    });

    expect(res.success).toBe(true);
    expect(res.dbEpoch).toBeTruthy();
    expect(res.dbEpoch).not.toBe('old-epoch-0001');
    expect(res.keptImageNames).toEqual(['candia-keep.webp']);

    const fresh = new Database(outPath, { readonly: true });
    try {
      // Operational tables 100% empty
      expect(fresh.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM shifts').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM expenses').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM mobile_devices').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM stock_ledger').get().c).toBe(0);

      // Setup preserved: 2 users with bumped token_version, storeName kept, lockDate removed
      const users = fresh.prepare('SELECT username, token_version FROM users ORDER BY id').all();
      expect(users).toHaveLength(2);
      expect(users[1].token_version).toBe(3);

      const storeName = fresh
        .prepare("SELECT value FROM settings WHERE key = 'storeName'")
        .get()?.value;
      const lockDate = fresh.prepare("SELECT value FROM settings WHERE key = 'lockDate'").get();
      const dbEpoch = fresh
        .prepare("SELECT value FROM settings WHERE key = 'system_db_epoch'")
        .get()?.value;
      expect(storeName).toBe('سوبرماركت يونس');
      expect(lockDate).toBeUndefined();
      expect(dbEpoch).toBe(res.dbEpoch);

      // Active product kept with zeroed stock; deleted product dropped
      const products = fresh.prepare('SELECT name, shopStock, warehouseStock FROM products').all();
      expect(products).toHaveLength(1);
      expect(products[0]).toEqual({ name: 'حليب كانديا', shopStock: 0, warehouseStock: 0 });

      // Customer & supplier preserved with ZEROED debts/balances/loyalty
      const cust = fresh
        .prepare(
          'SELECT name, currentDebt, currentDebtCents, creditBalanceCents, lifetimeValueCents, loyaltyPoints FROM customers'
        )
        .get();
      expect(cust).toEqual({
        name: 'أحمد زبون',
        currentDebt: 0,
        currentDebtCents: 0,
        creditBalanceCents: 0,
        lifetimeValueCents: 0,
        loyaltyPoints: 0,
      });

      const sup = fresh.prepare('SELECT id, name, balanceCents FROM suppliers').get();
      expect(sup).toEqual({
        id: 'SUP-1',
        name: 'مؤسسة البركة',
        balanceCents: 0,
      });

      // Aliases & expense templates carried over cleanly
      expect(fresh.prepare('SELECT COUNT(*) as c FROM item_aliases').get().c).toBe(1);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM supplier_aliases').get().c).toBe(1);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM expense_templates').get().c).toBe(1);

      // Sealed audit_log starts cleanly at Genesis row #1 and verifies intact
      const chain = verifyChain(fresh, { chainKey: testAuditKey });
      expect(chain.ok).toBe(true);
      expect(chain.checked).toBe(1);
      const genesis = fresh.prepare('SELECT id, action FROM audit_log').get();
      expect(genesis).toEqual({ id: 1, action: 'SYSTEM_GOLIVE_RESET' });
    } finally {
      fresh.close();
    }
  });

  it('Mode 2 (clean_slate_keep_setup): wipes products/customers/suppliers/transactions while preserving users and store settings', () => {
    const srcPath = path.join(tempRoot, 'mode2-src.sqlite');
    const outPath = path.join(tempRoot, 'mode2-fresh.sqlite');
    buildPopulatedSourceDb(srcPath, { saleDays: 2, openShift: false });

    const res = buildCleanGoLiveDatabase({
      sourceDbPath: srcPath,
      targetDbPath: outPath,
      mode: 'clean_slate_keep_setup',
      auditChainKey: testAuditKey,
    });

    expect(res.keptImageNames).toEqual([]);
    const fresh = new Database(outPath, { readonly: true });
    try {
      expect(fresh.prepare('SELECT COUNT(*) as c FROM products').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM customers').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM suppliers').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM users').get().c).toBe(2);
      expect(fresh.prepare("SELECT value FROM settings WHERE key = 'storeName'").get()?.value).toBe(
        'سوبرماركت يونس'
      );
      expect(verifyChain(fresh, { chainKey: testAuditKey })).toMatchObject({
        ok: true,
        checked: 1,
      });
    } finally {
      fresh.close();
    }
  });

  it('Mode 3 (factory_wipe): wipes EVERYTHING back to fresh default Admin with must_change_credentials=1', () => {
    const srcPath = path.join(tempRoot, 'mode3-src.sqlite');
    const outPath = path.join(tempRoot, 'mode3-fresh.sqlite');
    buildPopulatedSourceDb(srcPath, { saleDays: 2, openShift: false });

    buildCleanGoLiveDatabase({
      sourceDbPath: srcPath,
      targetDbPath: outPath,
      mode: 'factory_wipe',
      auditChainKey: testAuditKey,
    });

    const fresh = new Database(outPath, { readonly: true });
    try {
      expect(fresh.prepare('SELECT COUNT(*) as c FROM products').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM customers').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM suppliers').get().c).toBe(0);
      expect(fresh.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(0);
      expect(
        fresh.prepare("SELECT value FROM settings WHERE key = 'storeName'").get()
      ).toBeUndefined();

      const users = fresh
        .prepare('SELECT id, username, must_change_credentials, role_id FROM users')
        .all();
      expect(users).toHaveLength(1);
      expect(users[0]).toMatchObject({
        id: 1,
        username: 'admin',
        must_change_credentials: 1,
        role_id: 3,
      });
      expect(verifyChain(fresh, { chainKey: testAuditKey })).toMatchObject({
        ok: true,
        checked: 1,
      });
    } finally {
      fresh.close();
    }
  });

  it('blocks reset fail-closed when an open shift exists OR when auto-locked (>7 sale days) OR manually locked', () => {
    const openShiftPath = path.join(tempRoot, 'open-shift.sqlite');
    buildPopulatedSourceDb(openShiftPath, { saleDays: 1, openShift: true });
    expect(() =>
      buildCleanGoLiveDatabase({
        sourceDbPath: openShiftPath,
        targetDbPath: path.join(tempRoot, 'should-not-exist-1.sqlite'),
        mode: 'operational_reset',
        auditChainKey: testAuditKey,
      })
    ).toThrow(/توجد وردية كاشير مفتوحة/);

    const eightDaysPath = path.join(tempRoot, 'eight-days.sqlite');
    buildPopulatedSourceDb(eightDaysPath, { saleDays: 8, openShift: false });
    expect(() =>
      buildCleanGoLiveDatabase({
        sourceDbPath: eightDaysPath,
        targetDbPath: path.join(tempRoot, 'should-not-exist-2.sqlite'),
        mode: 'factory_wipe',
        auditChainKey: testAuditKey,
      })
    ).toThrow(/مقفلة تلقائياً/);

    const manualLockPath = path.join(tempRoot, 'manual-lock.sqlite');
    buildPopulatedSourceDb(manualLockPath, { saleDays: 1, openShift: false });
    const lockDb = new Database(manualLockPath);
    try {
      const statusAfterLock = lockGoLiveReset(lockDb, { actor: 'Owner', actorId: 1 });
      expect(statusAfterLock.isLocked).toBe(true);
      expect(statusAfterLock.lockReason).toBe('manual');
    } finally {
      lockDb.close();
    }
    expect(() =>
      buildCleanGoLiveDatabase({
        sourceDbPath: manualLockPath,
        targetDbPath: path.join(tempRoot, 'should-not-exist-3.sqlite'),
        mode: 'operational_reset',
        auditChainKey: testAuditKey,
      })
    ).toThrow(/مقفلة نهائياً/);
  });

  it('creates verified pre-reset backup with companions, cleans orphan uploads safely, and preserves fresh backup when pruning old test backups', () => {
    const srcPath = path.join(tempRoot, 'backup-src.sqlite');
    const backupsDir = path.join(tempRoot, 'backups');
    const uploadsDir = path.join(tempRoot, 'uploads');
    fs.mkdirSync(path.join(uploadsDir, 'attachments'), { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, 'candia-keep.webp'), 'keep-me');
    fs.writeFileSync(path.join(uploadsDir, 'orphan-test.webp'), 'delete-me');
    fs.writeFileSync(path.join(uploadsDir, 'attachments', 'ocr-scan-1.jpg'), 'delete-ocr');
    fs.writeFileSync(path.join(backupsDir, 'superpos-2026-12-01-090000.db'), 'old-backup');

    buildPopulatedSourceDb(srcPath, { saleDays: 1, openShift: false });

    const bk = createPreGoLiveBackup({ sourceDbPath: srcPath, backupsDir, uploadsDir });
    expect(fs.existsSync(bk.backupPath)).toBe(true);
    expect(fs.existsSync(bk.manifestPath)).toBe(true);
    expect(fs.existsSync(`${bk.backupPath}.attachments`)).toBe(true);
    expect(fs.existsSync(`${bk.backupPath}.uploads`)).toBe(true);

    // Mode 1 cleanup: keeps candia-keep.webp, removes orphan-test.webp and attachments/*
    const upClean = cleanupUploadsForGoLive({
      uploadsDir,
      mode: 'operational_reset',
      keepProducts: true,
      keptImageNames: ['candia-keep.webp'],
    });
    expect(upClean).toEqual({ removedAttachments: 1, removedImages: 1, keptImages: 1 });
    expect(fs.existsSync(path.join(uploadsDir, 'candia-keep.webp'))).toBe(true);
    expect(fs.existsSync(path.join(uploadsDir, 'orphan-test.webp'))).toBe(false);

    // Optional old backup pruning in Mode 3 MUST keep the fresh pre-golive-reset safety backup!
    const pruned = pruneOldBackupsForFactoryWipe({ backupsDir, keepBackupPath: bk.backupPath });
    expect(pruned.removedCount).toBe(1);
    expect(fs.existsSync(path.join(backupsDir, 'superpos-2026-12-01-090000.db'))).toBe(false);
    expect(fs.existsSync(bk.backupPath)).toBe(true);
    expect(fs.existsSync(bk.manifestPath)).toBe(true);
  });

  it('HTTP endpoints expose dbEpoch on /api/health, enforce admin RBAC on /api/system/golive-reset/*, and report live status', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const healthBody = await healthRes.json();
    expect(typeof healthBody.dbEpoch).toBe('string');
    expect(healthBody.dbEpoch.length).toBeGreaterThan(10);

    const cashierRes = await fetch(`${baseUrl}/api/system/golive-reset/status`, {
      headers: { 'x-test-role': 'cashier' },
    });
    expect(cashierRes.status).toBe(403);

    const adminRes = await fetch(`${baseUrl}/api/system/golive-reset/status`, {
      headers: { 'x-test-role': 'admin' },
    });
    expect(adminRes.status).toBe(200);
    const statusBody = await adminRes.json();
    expect(statusBody.success).toBe(true);
    expect(statusBody.dbEpoch).toBe(healthBody.dbEpoch);
    expect(statusBody.confirmationPhrase).toBe('تأكيد الانطلاق');
    expect(statusBody.autoLockThresholdDays).toBe(7);

    // Verify status helper directly against liveDb
    expect(getGoLiveResetStatus(liveDb).dbEpoch).toBe(healthBody.dbEpoch);
  });
});
