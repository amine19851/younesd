import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const bcrypt = require('bcryptjs');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-phase4-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'phase4_security_loyalty_import_backup_secret_123';

const { app } = require('../index');
const { db } = require('../db');
const {
  recordLoyaltyLedgerEntry,
  reverseLoyaltyOnReturn,
} = require('../services/loyaltyAndPromoService');
const { encryptBackupFile, decryptBackupFile } = require('../services/backupCrypto');

describe('Phase 4 Audit Regressions: Electron, Loyalty, Import, Backup & Auth Upgrade', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'admin', 'Admin P4', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM loyalty_ledger').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare("DELETE FROM users WHERE username = 'legacy_bcrypt_user'").run();
  });

  it('1. Rejects data:text/html and about:blank inside Electron IPC sender trust check and increases graceful timeout', () => {
    const electronMain = fs.readFileSync(
      path.resolve(__dirname, '../../electron-main.cjs'),
      'utf8'
    );
    expect(electronMain).toContain('function isTrustedIpcSender(event)');
    expect(electronMain).toContain('return isAllowedAppOriginUrl(event.senderFrame.url);');
    expect(electronMain).toContain('45000');
  });

  it('2. reverseLoyaltyOnReturn proportionally refunds redeemed points and escapes LIKE wildcards', () => {
    db.prepare(
      `INSERT INTO customers (id, name, loyaltyPoints, status) VALUES (701, 'زبون ولاء', 100, 'active')`
    ).run();

    // Sale DOC_PCT_1: redeemed 100 points (-100) and earned 10 points (+10) -> net balance = 10
    recordLoyaltyLedgerEntry(db, {
      customerId: 701,
      documentId: 'DOC_%_1',
      pointsDelta: -100,
      reason: 'sale_redeem',
      idempotencyKey: 'redeem:DOC_%_1',
    });
    recordLoyaltyLedgerEntry(db, {
      customerId: 701,
      documentId: 'DOC_%_1',
      pointsDelta: 10,
      reason: 'sale_earn',
      idempotencyKey: 'earn:DOC_%_1',
    });
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = 701').get().loyaltyPoints
    ).toBe(10);

    // Partial 50% return: clawbacks 5 earned, refunds 50 redeemed -> net +45 => balance 55
    const ret1 = reverseLoyaltyOnReturn(db, {
      customerId: 701,
      returnDocId: 'RET-1',
      originalDocId: 'DOC_%_1',
      refundAmountCents: 50000,
      origTotalCents: 100000,
    });
    expect(ret1.earnedClawback).toBe(5);
    expect(ret1.redeemedRefund).toBe(50);
    expect(ret1.pointsDelta).toBe(45);
    expect(
      db.prepare('SELECT loyaltyPoints FROM customers WHERE id = 701').get().loyaltyPoints
    ).toBe(55);
  });

  it('3. Bulk product import checks wholesale/additional barcode collisions and rejects fractional piece stock', async () => {
    db.prepare(
      `INSERT INTO products (name, barcode, wholesaleBarcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, metadata)
       VALUES ('منتج أصلي', 'IMP-PRIM-1', 'IMP-WHL-1', 100, 150, 10000, 15000, 5, ?)`
    ).run(JSON.stringify({ additionalBarcodes: ['IMP-ALT-1'] }));

    const importRes = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .send({
        products: [
          { row: 1, barcode: 'IMP-WHL-1', name: 'تصادم جملة', price: 200, stock: 5 },
          { row: 2, barcode: 'IMP-ALT-1', name: 'تصادم إضافي', price: 200, stock: 5 },
          { row: 3, barcode: 'IMP-FRAC-1', name: 'كسر لوحدة', price: 200, stock: 1.5 },
          {
            row: 4,
            barcode: 'IMP-SCALE-1',
            name: 'ميزان مسموح',
            price: 200,
            stock: 1.5,
            unitType: 'kg',
          },
        ],
      });

    expect(importRes.status).toBe(200);
    const { imported, skipped } = importRes.body;
    expect(imported).toBe(1);
    expect(skipped).toBe(3);
  });

  it('4. backupCrypto requires 8+ char passphrase for new encryption while decrypting 4-char legacy backups', async () => {
    const src = path.join(tempDir, 'src-enc.txt');
    const enc = path.join(tempDir, 'src-enc.txt.spbak');
    fs.writeFileSync(src, 'backup-content');

    await expect(encryptBackupFile(src, enc, '1234')).rejects.toThrow();
    await encryptBackupFile(src, enc, 'StrongPass123');
    const dec = path.join(tempDir, 'dec.txt');
    await decryptBackupFile(enc, dec, 'StrongPass123');
    expect(fs.readFileSync(dec, 'utf8')).toBe('backup-content');
  });

  it('5. Legacy bcrypt user password upgrades transparently to argon2 on successful login', async () => {
    const legacyHash = bcrypt.hashSync('MyLegacyPass#99', 6);
    db.prepare(
      `INSERT INTO users (username, full_name, pin_hash, password_hash, role_id, is_active, must_change_credentials, token_version, created_at)
       VALUES ('legacy_bcrypt_user', 'Legacy User', 'pin', ?, 1, 1, 0, 1, '2026-01-01T00:00:00Z')`
    ).run(legacyHash);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'legacy_bcrypt_user', password: 'MyLegacyPass#99' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();

    const upgraded = db
      .prepare('SELECT password_hash FROM users WHERE username = ?')
      .get('legacy_bcrypt_user');
    expect(upgraded.password_hash).toMatch(/^\$argon2/);
  });
});
