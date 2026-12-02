import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-phase1-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'test';
process.env.E2E_TEST = '1';
process.env.JWT_SECRET = 'phase1_lock_date_guard_test_secret_12345';

const { app } = require('../index');
const { db } = require('../db');

describe('Phase 1 Audit Regressions: lockDateGuard, Customers Opening Debt & Mobile Approve', () => {
  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'admin', 'Admin User', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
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
    db.prepare('DELETE FROM settings WHERE key = ?').run('lockDate');
    db.prepare('DELETE FROM loans').run();
    db.prepare('DELETE FROM shifts').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM pending_mobile_counts').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
  });

  it('allows closing an overnight shift opened before lockDate and repaying a loan issued before lockDate on an open date', async () => {
    const pastLockDate = '2025-01-10';
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', ?)").run(
      pastLockDate
    );

    // 1. Loan issued BEFORE lockDate (2025-01-05), repayment dated AFTER lockDate (today)
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
       VALUES ('LOAN-OLD-1', 'سعيد', '2025-01-05', 1000, 100000, 0, 0, 'active')`
    ).run();

    const payRes = await request(app)
      .post('/api/loans/LOAN-OLD-1/payment')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: 'phase1-loan-pay-1',
        payment: { amount: 200, date: '2026-11-28' },
        newDoc: {
          id: 'DOC-LP-1',
          type: 'payment',
          date: '2026-11-28',
          amount: 200,
          status: 'posted',
        },
        entries: [
          { id: 'LED-LP-1', date: '2026-11-28', account: 'Cash', debit: 200, credit: 0 },
          {
            id: 'LED-LP-2',
            date: '2026-11-28',
            account: 'loans_receivable',
            debit: 0,
            credit: 200,
          },
        ],
      });
    expect(payRes.status).toBe(200);

    // Backdated loan repayment on locked date MUST still be blocked
    const backdatedPay = await request(app)
      .post('/api/loans/LOAN-OLD-1/payment')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'phase1-loan-pay-backdated',
        payment: { amount: 100, date: '2025-01-09' },
      });
    expect(backdatedPay.status).toBe(403);
    expect(backdatedPay.body.code).toBe('LOCK_DATE_VIOLATION');

    // 2. Overnight shift opened BEFORE lockDate can still be closed today (after lockDate)
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at)
       VALUES ('SHIFT-OVERNIGHT', 1, 50000, 'open', '2025-01-09T22:00:00Z')`
    ).run();

    const closeRes = await request(app)
      .post('/api/shifts/SHIFT-OVERNIGHT/close')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ actualCashCents: 50000 });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.success).toBe(true);
  });

  it('enforces lockDateGuard on POST /api/customers with opening debt and on /api/mobile/counts/bulk-approve, plus flat issueDate/purchaseDate', async () => {
    // Lock date set in the future to block today's Algiers transactions
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('lockDate', '2099-12-31')"
    ).run();

    // Opening debt customer creation is blocked
    const lockedCustRes = await request(app)
      .post('/api/customers')
      .set('x-test-role', 'admin')
      .send({ name: 'زبون بدين مقفل', debt: 500 });
    expect(lockedCustRes.status).toBe(403);
    expect(lockedCustRes.body.code).toBe('LOCK_DATE_VIOLATION');

    // Zero-debt non-financial customer creation still succeeds
    const zeroDebtCustRes = await request(app)
      .post('/api/customers')
      .set('x-test-role', 'admin')
      .send({ name: 'زبون بدون دين', debt: 0 });
    expect(zeroDebtCustRes.status).toBe(200);

    // Mobile bulk-approve is blocked during locked period
    const lockedApproveRes = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('x-test-role', 'admin')
      .send({});
    expect(lockedApproveRes.status).toBe(403);
    expect(lockedApproveRes.body.code).toBe('LOCK_DATE_VIOLATION');

    // Flat issueDate inside locked period is caught
    const flatDateAssetRes = await request(app)
      .post('/api/assets')
      .set('x-test-role', 'admin')
      .send({ purchaseDate: '2025-01-01', name: 'Ref', purchaseValue: 1000 });
    expect(flatDateAssetRes.status).toBe(403);
    expect(flatDateAssetRes.body.code).toBe('LOCK_DATE_VIOLATION');
  });
});
