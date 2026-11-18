import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-wave20-integrity-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Wave 20: Financial & Inventory Integrity Security Suite', () => {
  let testServer;
  let baseUrl;
  let adminToken;

  beforeAll(async () => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Create admin user in users
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('Wave20TestPass123!', 10);
    db.prepare(
      `INSERT INTO users (id, full_name, username, pin_hash, password_hash, role_id, is_active, created_at, must_change_credentials, token_version)
       VALUES (1, ?, ?, '!bcrypt-only!', ?, 3, 1, datetime('now'), 0, 1)`
    ).run('Wave 20 Admin', 'wave20_admin', hash);

    adminToken = jwt.sign(
      { uid: 1, username: 'wave20_admin', role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET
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

  beforeEach(() => {
    db.prepare('DELETE FROM audit_logs').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM shift_cash_events').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM expense_templates').run();
  });

  describe('1. Customer Debt Integrity (FIN-01)', () => {
    it('prevents direct modification of customer debt in PUT /api/customers/:id', async () => {
      // Insert customer with initial debt 5,000 DZD (500,000 cents)
      const custInfo = db
        .prepare(
          `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit, creditLimitCents)
           VALUES ('Debtor John', '0555123456', 5000, 500000, 20000, 2000000)`
        )
        .run();
      const custId = custInfo.lastInsertRowid;

      // Attempt to tamper and wipe out debt via PUT
      const res = await fetch(`${baseUrl}/api/customers/${custId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: 'Debtor John Updated',
          phone: '0555999888',
          debt: 0,
          currentDebt: 0,
          currentDebtCents: 0,
          creditLimit: 25000,
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      // Verify in DB that name and creditLimit were updated, but currentDebt and currentDebtCents remained intact
      const updatedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(custId);
      expect(updatedCust.name).toBe('Debtor John Updated');
      expect(updatedCust.phone).toBe('0555999888');
      expect(updatedCust.creditLimit).toBe(25000);
      expect(updatedCust.creditLimitCents).toBe(2500000);

      // Debt MUST NOT be wiped out
      expect(updatedCust.currentDebtCents).toBe(500000);
      expect(updatedCust.currentDebt).toBe(5000);
    });
  });

  describe('2. Shift Cash Overdraft Guard (FIN-02)', () => {
    it('blocks cash_out exceeding available shift cash float', async () => {
      // Create user and open shift with float 2,000 DZD (200,000 cents)
      db.prepare(
        `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
         VALUES (201, 'Cashier User', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
      ).run();

      const shiftId = 'shift-wave20-1';
      db.prepare(
        `INSERT INTO shifts (id, cashier_user_id, opened_at, opening_float_cents, status)
         VALUES (?, 201, datetime('now'), 200000, 'open')`
      ).run(shiftId);

      // Attempt to withdraw 3,000 DZD (300,000 cents) > 200,000 cents
      const shiftService = require('../services/shift.service');
      const actor = { id: 201, role: { permissions: ['shift:cash_event'] } };

      const result = shiftService.recordCashEvent(
        db,
        actor,
        shiftId,
        'cash_out',
        300000,
        'Withdrawal exceeding float'
      );

      expect(result.ok).toBe(false);
      expect(result.code).toBe('INSUFFICIENT_CASH_FLOAT');
      expect(result.availableCashCents).toBe(200000);

      // Verify that withdrawing within available float succeeds
      const successResult = shiftService.recordCashEvent(
        db,
        actor,
        shiftId,
        'cash_out',
        50000,
        'Valid withdrawal'
      );
      expect(successResult.ok).toBe(true);
    });
  });

  describe('3. Treasury Ledger Centime Precision & Template Guards (FIN-03 & FIN-07)', () => {
    it('writes explicit debitCents and creditCents in treasury ledger insertions', async () => {
      const res = await fetch(`${baseUrl}/api/expenses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'exp-wave20-cents-1',
          id: 'EXP-1',
          amount: 1500,
          category: 'utilities',
          notes: 'Electricity Bill',
          date: '2026-11-14',
          newDoc: {
            id: 'DOC-EXP-1',
            type: 'expense',
            date: '2026-11-14',
            amount: 1500,
            status: 'posted',
          },
          entries: [
            {
              id: 'LED-EXP-1-1',
              date: '2026-11-14',
              account: 'OperatingExpense',
              debit: 1500,
              credit: 0,
              debitCents: 150000,
              creditCents: 0,
              description: 'Electricity Bill',
              documentRef: 'DOC-EXP-1',
            },
            {
              id: 'LED-EXP-1-2',
              date: '2026-11-14',
              account: 'Cash',
              debit: 0,
              credit: 1500,
              debitCents: 0,
              creditCents: 150000,
              description: 'Electricity Bill',
              documentRef: 'DOC-EXP-1',
            },
          ],
        }),
      });

      expect(res.status).toBe(200);
      const ledgerRows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all('DOC-EXP-1');
      expect(ledgerRows.length).toBe(2);
      expect(ledgerRows[0].debitCents).toBe(150000);
      expect(ledgerRows[1].creditCents).toBe(150000);
    });

    it('rejects non-positive amount in POST /api/expense-templates', async () => {
      const res = await fetch(`${baseUrl}/api/expense-templates`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'tmpl-wave20-neg-1',
          id: 'TMPL-NEG',
          name: 'Negative Template',
          amount: -500,
          category: 'rent',
        }),
      });

      expect(res.status).toBe(400);
    });
  });

  describe('4. Inventory Operations & Stock Transfer Security (INV-01, INV-02, INV-03, INV-04)', () => {
    let discreteProdId;
    let scaleProdId;

    beforeEach(() => {
      discreteProdId = db
        .prepare(
          `INSERT INTO products (name, barcode, unitType, buyPrice, buyPriceCents, shopStock, warehouseStock)
           VALUES ('Discrete Unit Prod', 'BAR-DISC-1', 'piece', 50, 5000, 30, 20)`
        )
        .run().lastInsertRowid;

      scaleProdId = db
        .prepare(
          `INSERT INTO products (name, barcode, unitType, buyPrice, buyPriceCents, shopStock, warehouseStock)
           VALUES ('Weighted Apple', '999999999', 'kg', 100, 10000, 15.5, 30)`
        )
        .run().lastInsertRowid;
    });

    it('rejects negative stock values in POST /api/inventory/pack-unpack', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          productId: discreteProdId,
          shopStock: -5,
          warehouseStock: 20,
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.error).toContain('non-negative');
    });

    it('records stock_ledger with correct valuationRateCents in pack-unpack', async () => {
      // Transfer 10 units from shop to warehouse: shop 30 -> 20 (-10), warehouse 20 -> 30 (+10)
      const res = await fetch(`${baseUrl}/api/inventory/pack-unpack`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'trf-wave20-1',
          productId: discreteProdId,
          shopStock: 20,
          warehouseStock: 30,
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      const prod = db
        .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
        .get(discreteProdId);
      expect(prod.shopStock).toBe(20);
      expect(prod.warehouseStock).toBe(30);

      // Check stock_ledger entries
      const ledgerRows = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ? AND voucher_type = ?')
        .all(discreteProdId, 'Manual Adjustment');
      expect(ledgerRows.length).toBe(2);
      expect(ledgerRows.find(r => r.location === 'shop')?.qty_change).toBe(-10);
      expect(ledgerRows.find(r => r.location === 'warehouse')?.qty_change).toBe(10);
      expect(ledgerRows[0].valuationRateCents).toBe(5000);
    });

    it('ignores client buyPrice tampering and uses server buyPriceCents in POST /api/inventory/reconcile', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/reconcile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          reconciliationItems: [
            {
              productId: discreteProdId,
              shopStock: 35, // +5 diff
              warehouseStock: 20,
              buyPrice: 999999, // Attempt to spoof valuation
            },
          ],
        }),
      });

      expect(res.status).toBe(200);
      const ledgerEntry = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ? AND voucher_type = ?')
        .get(discreteProdId, 'Stock Reconciliation');

      expect(ledgerEntry).toBeDefined();
      expect(ledgerEntry.qty_change).toBe(5);
      // Valuation rate cents MUST be 5000 from product row, NOT 999999!
      expect(ledgerEntry.valuationRateCents).toBe(5000);
    });

    it('rejects fractional quantity in adjust for piece-based products when isScale is not provided', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'adj-scale-spoof-1',
          productId: discreteProdId,
          countedShop: 25.5, // fractional
          countedWarehouse: 20,
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('INVALID_QTY');
    });

    it('accepts fractional quantity in adjust for scale / weighted products', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'adj-scale-valid-1',
          productId: scaleProdId,
          countedShop: 16.75,
          countedWarehouse: 30,
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.adjustment).toBeDefined();
    });
  });
});
