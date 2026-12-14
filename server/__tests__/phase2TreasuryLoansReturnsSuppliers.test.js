import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-phase2-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'phase2_treasury_loans_returns_secret_12345';

const { app } = require('../index');
const { db } = require('../db');
const { openShift, closeShift } = require('../services/shift.service');

describe('Phase 2 Audit Regressions: Loans, Assets Batch, Returns, Suppliers & Customers', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'admin', 'Admin P2', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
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
    db.prepare('DELETE FROM loan_payments').run();
    db.prepare('DELETE FROM loans').run();
    db.prepare('DELETE FROM fixed_assets').run();
    db.prepare('DELETE FROM supplier_invoice_items').run();
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
  });

  it('1. Rejects paying an already-paid loan (remainingCents === 0) and ignores replayed payment.id ledger entries', async () => {
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
       VALUES ('L-PAID-1', 'فريد', '2026-11-01', 500, 50000, 500, 50000, 'paid')`
    ).run();

    const paidRes = await request(app)
      .post('/api/loans/L-PAID-1/payment')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'p2-loan-already-paid',
        payment: { id: 'lp-over', amount: 100, date: '2026-11-28' },
      });
    expect(paidRes.status).toBe(409);
    expect(paidRes.body.code).toBe('LOAN_ALREADY_PAID');

    // Replay same payment.id under a different idempotencyKey must NOT insert duplicate docs/ledger entries
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
       VALUES ('L-ACT-1', 'كمال', '2026-11-01', 1000, 100000, 0, 0, 'active')`
    ).run();

    const firstRes = await request(app)
      .post('/api/loans/L-ACT-1/payment')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'p2-loan-first',
        payment: { id: 'lp-same-id', amount: 200, date: '2026-11-28' },
      });
    expect(firstRes.status).toBe(200);
    expect(firstRes.body.applied).toBe(true);

    const replaySamePayId = await request(app)
      .post('/api/loans/L-ACT-1/payment')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'p2-loan-different-idem',
        payment: { id: 'lp-same-id', amount: 200, date: '2026-11-28' },
        newDoc: {
          id: 'DOC-SHOULD-NOT-INSERT',
          type: 'loan_payment',
          date: '2026-11-28',
          amount: 200,
        },
        entries: [
          { id: 'LED-BAD-1', date: '2026-11-28', account: 'Cash', debit: 200, credit: 0 },
          {
            id: 'LED-BAD-2',
            date: '2026-11-28',
            account: 'loans_receivable',
            debit: 0,
            credit: 200,
          },
        ],
      });
    expect(replaySamePayId.status).toBe(200);
    expect(replaySamePayId.body.applied).toBe(false);
    expect(
      db.prepare('SELECT id FROM documents WHERE id = ?').get('DOC-SHOULD-NOT-INSERT')
    ).toBeUndefined();
    expect(db.prepare('SELECT id FROM ledger WHERE id = ?').get('LED-BAD-1')).toBeUndefined();
  });

  it('2. Rejects duplicate assetIds in batch depreciation and double depreciation in the same period', async () => {
    db.prepare(
      `INSERT INTO fixed_assets (id, name, category, purchaseDate, purchaseValue, purchaseValueCents, salvageValue, salvageValueCents, usefulLifeMonths, accumulatedDepreciation, accumulatedDepreciationCents, lastDepreciationDate, status)
       VALUES ('AST-P2-1', 'أصل اختبار', 'أجهزة', '2026-01-01', 10000, 1000000, 0, 0, 12, 1000, 100000, '2026-11-15', 'active')`
    ).run();

    const dupAssetRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'p2-dep-dup-asset',
        date: '2026-11-30',
        totalDepreciationAmount: 1000,
        items: [
          {
            assetId: 'AST-P2-1',
            depreciationForPeriod: 500,
            newAccumulated: 1500,
            newStatus: 'active',
          },
          {
            assetId: 'AST-P2-1',
            depreciationForPeriod: 500,
            newAccumulated: 2000,
            newStatus: 'active',
          },
        ],
      });
    expect(dupAssetRes.status).toBe(400);
    expect(dupAssetRes.body.code).toBe('DUPLICATE_ASSET_IN_BATCH');

    const samePeriodRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'p2-dep-same-period',
        date: '2026-11-15',
        totalDepreciationAmount: 500,
        items: [
          {
            assetId: 'AST-P2-1',
            depreciationForPeriod: 500,
            newAccumulated: 1500,
            newStatus: 'active',
          },
        ],
      });
    expect(samePeriodRes.status).toBe(409);
    expect(samePeriodRes.body.code).toBe('ASSET_ALREADY_DEPRECIATED_FOR_PERIOD');
  });

  it('3. Bounds supplier invoice payment allocations and blocks cancelled invoices & non-whole dinars', async () => {
    db.prepare(
      `INSERT INTO suppliers (id, name, balanceCents) VALUES ('SUP-P2', 'مورد 2', 100000)`
    ).run();
    db.prepare(
      `INSERT INTO supplier_invoices (id, supplierId, date, totalAmountCents, paidAmountCents, dueAmountCents, status)
       VALUES ('INV-P2-1', 'SUP-P2', '2026-11-28', 100000, 20000, 80000, 'دفع جزئي'),
              ('INV-P2-CAN', 'SUP-P2', '2026-11-28', 50000, 0, 50000, 'cancelled')`
    ).run();

    const overRes = await request(app)
      .post('/api/supplier-invoices/INV-P2-1/payment')
      .set('x-test-role', 'manager')
      .send({ allocatedAmount: 900, idempotencyKey: 'p2-inv-over' });
    expect(overRes.status).toBe(409);
    expect(overRes.body.code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
    expect(overRes.body.outstandingCents).toBe(80000);
    expect(overRes.body.requestedCents).toBe(90000);

    const canRes = await request(app)
      .post('/api/supplier-invoices/INV-P2-CAN/payment')
      .set('x-test-role', 'manager')
      .send({ allocatedAmount: 100, idempotencyKey: 'p2-inv-can' });
    expect(canRes.status).toBe(409);
    expect(canRes.body.code).toBe('INVOICE_CANCELLED');

    const decRes = await request(app)
      .post('/api/supplier-invoices/INV-P2-1/payment')
      .set('x-test-role', 'manager')
      .send({ allocatedAmount: 100.5, idempotencyKey: 'p2-inv-dec' });
    expect(decRes.status).toBe(400);
    expect(decRes.body.code).toBe('NON_WHOLE_DINARS');
  });

  it('4. Protects customer loyaltyPoints & archive balance via PUT, supports bank/safe customer payments in Algiers time, and avoids shiftId on supplier returns', async () => {
    const openRes = openShift(
      db,
      { id: 1, fullName: 'Admin P2', role: { name: 'admin', permissions: ['*'] } },
      10000
    );
    expect(openRes.ok).toBe(true);
    const shiftRow = db.prepare('SELECT opened_at FROM shifts WHERE id = ?').get(openRes.shiftId);
    expect(shiftRow.opened_at).toMatch(/\+01:00$/);

    db.prepare(
      `INSERT INTO suppliers (id, name, balanceCents) VALUES ('SUP-P2-RET', 'مورد مرتجع', 50000)`
    ).run();
    const sRetRes = await request(app)
      .post('/api/suppliers/SUP-P2-RET/return')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ amount: 200, idempotencyKey: 'p2-sret-1' });
    expect(sRetRes.status).toBe(200);
    const sRetMeta = JSON.parse(
      db.prepare('SELECT metadata FROM documents WHERE id = ?').get(sRetRes.body.docId).metadata
    );
    expect(sRetMeta.shiftId).toBeUndefined();

    // Customer checks
    db.prepare(
      `INSERT INTO customers (id, name, currentDebt, currentDebtCents, loyaltyPoints, status)
       VALUES (501, 'زبون اختبار', 500, 50000, 42, 'active')`
    ).run();

    // Archiving customer with debt via PUT must fail
    const archivePutRes = await request(app)
      .put('/api/customers/501')
      .set('x-test-role', 'admin')
      .send({ status: 'archived', loyaltyPoints: 9999 });
    expect(archivePutRes.status).toBe(400);
    expect(archivePutRes.body.code).toBe('CUSTOMER_HAS_BALANCE');

    // Editing name while passing loyaltyPoints must NOT overwrite loyaltyPoints
    const editPutRes = await request(app)
      .put('/api/customers/501')
      .set('x-test-role', 'admin')
      .send({ name: 'زبون محدث', loyaltyPoints: 9999 });
    expect(editPutRes.status).toBe(200);
    expect(editPutRes.body.customer.loyaltyPoints).toBe(42);

    // Paying via bank writes Algiers timestamp, Bank ledger debit, and does NOT bind shiftId
    const custPayBank = await request(app)
      .post('/api/customers/501/payment')
      .set('x-test-role', 'cashier')
      .set('x-test-uid', '1')
      .send({ amount: 200, paymentMethod: 'bank', idempotencyKey: 'p2-cpay-bank' });
    expect(custPayBank.status).toBe(200);
    expect(custPayBank.body.document.date).toMatch(/\+01:00$/);
    expect(custPayBank.body.document.metadata.shiftId).toBeUndefined();

    const bankLed = db
      .prepare('SELECT account, debitCents FROM ledger WHERE documentRef = ? AND debitCents > 0')
      .get(custPayBank.body.document.id);
    expect(bankLed.account).toBe('Bank');
    expect(bankLed.debitCents).toBe(20000);

    const closeRes = closeShift(
      db,
      { id: 1, fullName: 'Admin P2', role: { name: 'admin', permissions: ['*'] } },
      openRes.shiftId,
      0,
      10000
    );
    expect(closeRes.ok).toBe(true);
    expect(closeRes.zReport.closedAt).toMatch(/\+01:00$/);
  });
});
