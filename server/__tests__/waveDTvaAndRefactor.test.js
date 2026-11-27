import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-waved-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'waved_tva_and_refactor_secret_key_12345';

const { db } = require('../db');
const posRoutes = require('../routes/posRoutes');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { calculateProfit } = require('../services/profitService');

describe('Wave D: Optional TVA Tax Engine (Inclusive TTC / Exclusive HT) & Decomposed POS Router', () => {
  let app;
  let taxedProductId;
  let exemptProductId;

  const withRole = role => (req, res, next) => {
    req.user = { id: 1, username: `tester-${role}`, role };
    next();
  };

  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin WaveD', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();
    const shiftsRepo = new ShiftsRepository(db);
    if (!shiftsRepo.findOpenShiftForCashier(1)) {
      shiftsRepo.openShift('SHIFT-WAVED-1', 1, 500000, '2026-11-27T08:00:00Z');
    }

    app = express();
    app.use(express.json());
    app.use('/api', withRole('admin'), posRoutes.router);

    const prodStmt = db.prepare(
      `INSERT INTO products (name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    taxedProductId = Number(
      prodStmt.run(
        'جهاز منزلي',
        '6130000200018',
        'إلكترونيات',
        800,
        1190,
        80000,
        119000,
        50,
        0,
        5,
        '{}'
      ).lastInsertRowid
    );
    exemptProductId = Number(
      prodStmt.run(
        'حليب مدعم 1 لتر',
        '6130000200025',
        'ألبان',
        20,
        25,
        2000,
        2500,
        50,
        0,
        5,
        JSON.stringify({ taxRatePct: 0 })
      ).lastInsertRowid
    );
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
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare("DELETE FROM settings WHERE key IN ('tvaEnabled', 'taxPercent', 'tvaMode')").run();
  });

  it('defaults to 0% TVA when tvaEnabled is disabled even if taxPercent is set', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('taxPercent', '19')").run();

    const saleRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'waved-sale-default-off',
        paymentMethod: 'cash',
        amountPaid: 1190,
        cart: [{ id: taxedProductId, qty: 1 }],
      });
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.document.details.tvaEnabled).toBe(false);
    expect(saleRes.body.document.details.taxAmountCents).toBeUndefined();

    const taxRows = db
      .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'TaxPayable'")
      .all(saleRes.body.document.id);
    expect(taxRows).toHaveLength(0);
  });

  it('extracts inclusive TTC TVA cleanly, balances ledger, excludes TVA from profit, and reverses on return', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaEnabled', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('taxPercent', '19')").run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaMode', 'inclusive')"
    ).run();

    const saleRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'waved-sale-inclusive',
        paymentMethod: 'cash',
        amountPaid: 1190,
        cart: [{ id: taxedProductId, qty: 1 }],
      });
    expect(saleRes.status).toBe(200);
    // 1190 TTC with 19% inclusive => 1000 HT + 190 TVA
    expect(saleRes.body.document.amount).toBe(1190);
    expect(saleRes.body.document.details.taxAmountCents).toBe(19000);

    const ledgerRows = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(saleRes.body.document.id);
    const totalDebit = ledgerRows.reduce((s, r) => s + r.debitCents, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.creditCents, 0);
    expect(totalDebit).toBe(totalCredit);

    const taxRow = ledgerRows.find(r => r.account === 'TaxPayable');
    const srRow = ledgerRows.find(r => r.account === 'SalesRevenue');
    expect(taxRow.creditCents).toBe(19000);
    expect(srRow.creditCents).toBe(100000);

    // Real revenue in profit report must exclude TVA collected for treasury: 1000 DA revenue - 800 DA COGS = 200 DA profit
    const summary = calculateProfit({ db });
    expect(summary.revenue).toBe(1000);
    expect(summary.grossProfit).toBe(200);

    // Return via decomposed posReturnsRoutes reverses both SalesRevenue and TaxPayable cleanly
    const retRes = await request(app)
      .post('/api/returns')
      .send({
        idempotencyKey: 'waved-ret-inclusive',
        originalDocId: saleRes.body.document.id,
        refundMethod: 'cash',
        items: [{ productId: taxedProductId, returnQty: 1 }],
      });
    expect(retRes.status).toBe(200);

    const retTaxRow = db
      .prepare("SELECT debitCents FROM ledger WHERE documentRef = ? AND account = 'TaxPayable'")
      .get(retRes.body.document.id);
    expect(retTaxRow.debitCents).toBe(19000);
  });

  it('supports exclusive HT + TVA mode while honoring 0% product-level tax exemptions', async () => {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaEnabled', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('taxPercent', '19')").run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('tvaMode', 'exclusive')"
    ).run();

    // 4 * 25 DA = 100 DA exempt milk (0% per product metadata -> 0 DA TVA)
    const exemptRes = await request(app)
      .post('/api/checkout')
      .send({
        idempotencyKey: 'waved-sale-exempt',
        paymentMethod: 'cash',
        amountPaid: 100,
        cart: [{ id: exemptProductId, qty: 4 }],
      });
    expect(exemptRes.status).toBe(200);
    expect(exemptRes.body.document.amount).toBe(100);
    expect(exemptRes.body.document.details.taxAmountCents).toBe(0);
  });
});
