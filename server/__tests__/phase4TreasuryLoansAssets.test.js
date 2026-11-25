const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, db } = require('../index');

describe('Phase-4 Enhanced — Server Loans, Assets Batch Depreciation & Disposal Integration', () => {
  let adminToken;
  let cashierToken;
  const cashierId = 9444;

  beforeAll(() => {
    adminToken = jwt.sign(
      { id: 1, role: 'admin', username: 'admin_p4', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
    cashierToken = jwt.sign(
      { id: cashierId, role: 'cashier', username: 'cashier_p4', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );

    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at)
       VALUES (?, 'Cashier P4', 'pin', 3, datetime('now'))`
    ).run(cashierId);
  });

  beforeEach(() => {
    db.prepare("DELETE FROM loan_payments WHERE loan_id LIKE 'p4-%'").run();
    db.prepare("DELETE FROM loans WHERE id LIKE 'p4-%'").run();
    db.prepare("DELETE FROM fixed_assets WHERE id LIKE 'p4-%'").run();
    db.prepare("DELETE FROM documents WHERE id LIKE 'p4-%' OR id LIKE 'DOC-LPAY-p4-%'").run();
    db.prepare(
      "DELETE FROM ledger WHERE id LIKE 'p4-%' OR documentRef LIKE 'p4-%' OR documentRef LIKE 'DOC-LPAY-p4-%'"
    ).run();
    db.prepare("DELETE FROM shifts WHERE id LIKE 'p4-shift-%'").run();
  });

  it('executes atomic batch depreciation, validates book limits, updates assets, and rejects duplicates', async () => {
    await request(app).post('/api/assets').set('Authorization', `Bearer ${adminToken}`).send({
      id: 'p4-ast-1',
      name: 'ثلاجة تبريد',
      category: 'معدات وأجهزة',
      purchaseDate: '2025-01-01',
      purchaseValue: 120000,
      salvageValue: 0,
      usefulLifeMonths: 60,
      accumulatedDepreciation: 0,
      lastDepreciationDate: '2025-01-01',
      status: 'active',
      paymentSource: 'safe',
      idempotencyKey: 'p4-idem-ast-1',
    });

    await request(app).post('/api/assets').set('Authorization', `Bearer ${adminToken}`).send({
      id: 'p4-ast-2',
      name: 'كمبيوتر كاشير',
      category: 'معدات وأجهزة',
      purchaseDate: '2025-01-01',
      purchaseValue: 60000,
      salvageValue: 0,
      usefulLifeMonths: 60,
      accumulatedDepreciation: 0,
      lastDepreciationDate: '2025-01-01',
      status: 'active',
      paymentSource: 'bank',
      idempotencyKey: 'p4-idem-ast-2',
    });

    // Reject exceeding remaining depreciable amount
    const overRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        idempotencyKey: 'p4-idem-dep-over',
        date: '2026-01-01',
        totalDepreciationAmount: 130000,
        items: [
          {
            assetId: 'p4-ast-1',
            depreciationForPeriod: 130000,
            newAccumulated: 130000,
            newStatus: 'disposed',
          },
        ],
      });
    expect(overRes.status).toBe(400);
    expect(overRes.body.code).toBe('DEPRECIATION_EXCEEDS_BOOK_VALUE');

    // Valid atomic batch depreciation
    const batchRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        idempotencyKey: 'p4-idem-dep-1',
        date: '2026-01-01',
        totalDepreciationAmount: 36000,
        items: [
          {
            assetId: 'p4-ast-1',
            depreciationForPeriod: 24000,
            newAccumulated: 24000,
            newStatus: 'active',
          },
          {
            assetId: 'p4-ast-2',
            depreciationForPeriod: 12000,
            newAccumulated: 12000,
            newStatus: 'active',
          },
        ],
        newDoc: {
          id: 'p4-doc-dep-1',
          type: 'depreciation',
          date: '2026-01-01',
          amount: 36000,
          amountCents: 3600000,
          status: 'posted',
          reference: 'إهلاك سنوي',
        },
        entries: [
          {
            id: 'p4-led-dep-1',
            date: '2026-01-01',
            account: 'depreciation_expense',
            debit: 36000,
            debitCents: 3600000,
            credit: 0,
            creditCents: 0,
            description: 'مصروف إهلاك',
            documentRef: 'p4-doc-dep-1',
          },
          {
            id: 'p4-led-dep-2',
            date: '2026-01-01',
            account: 'fixed_assets',
            debit: 0,
            debitCents: 0,
            credit: 36000,
            creditCents: 3600000,
            description: 'مجمع إهلاك',
            documentRef: 'p4-doc-dep-1',
          },
        ],
      });

    expect(batchRes.status).toBe(200);
    expect(batchRes.body.success).toBe(true);
    expect(batchRes.body.count).toBe(2);
    expect(batchRes.body.updatedAssets).toHaveLength(2);
    expect(batchRes.body.updatedAssets[0].accumulatedDepreciationCents).toBe(2400000);

    // Idempotent replay
    const dupRes = await request(app)
      .post('/api/assets/depreciation/batch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        idempotencyKey: 'p4-idem-dep-1',
        date: '2026-01-01',
        totalDepreciationAmount: 36000,
        items: [
          {
            assetId: 'p4-ast-1',
            depreciationForPeriod: 24000,
            newAccumulated: 24000,
            newStatus: 'active',
          },
        ],
      });
    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicate).toBe(true);

    // Dispose asset with remaining book write-off
    const disposeRes = await request(app)
      .post('/api/assets/p4-ast-2/dispose')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        idempotencyKey: 'p4-idem-dispose-2',
        date: '2026-02-01',
        reason: 'تلف غير قابل للإصلاح',
        writeOffAmount: 48000,
        newDoc: {
          id: 'p4-doc-disp-2',
          type: 'depreciation',
          date: '2026-02-01',
          amount: 48000,
          amountCents: 4800000,
          status: 'posted',
          reference: 'تكهين كمبيوتر كاشير',
        },
        entries: [
          {
            id: 'p4-led-disp-1',
            date: '2026-02-01',
            account: 'depreciation_expense',
            debit: 48000,
            debitCents: 4800000,
            credit: 0,
            creditCents: 0,
            description: 'شطب أصل',
            documentRef: 'p4-doc-disp-2',
          },
          {
            id: 'p4-led-disp-2',
            date: '2026-02-01',
            account: 'fixed_assets',
            debit: 0,
            debitCents: 0,
            credit: 48000,
            creditCents: 4800000,
            description: 'إقفال أصل',
            documentRef: 'p4-doc-disp-2',
          },
        ],
      });

    expect(disposeRes.status).toBe(200);
    expect(disposeRes.body.asset.status).toBe('disposed');
    expect(disposeRes.body.asset.accumulatedDepreciationCents).toBe(6000000);
  });

  it('supports loan issuance from safe without touching cashier shift, fallback paymentSource, and payments history endpoint', async () => {
    db.prepare(
      `INSERT INTO shifts (id, cashier_user_id, opened_at, opening_float_cents, status)
       VALUES ('p4-shift-1', ?, datetime('now'), 50000, 'open')`
    ).run(cashierId);

    const issueRes = await request(app)
      .post('/api/loans')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        id: 'p4-loan-1',
        employeeName: 'حسام عوار',
        issueDate: '2026-11-10',
        totalAmount: 20000,
        paidAmount: 0,
        status: 'active',
        notes: 'سلفة من الخزنة',
        paymentSource: 'safe',
        idempotencyKey: 'p4-idem-loan-1',
        newDoc: {
          id: 'p4-doc-loan-1',
          type: 'loan_issue',
          date: '2026-11-10',
          amount: 20000,
          amountCents: 2000000,
          status: 'posted',
          reference: 'سلفة حسام',
        },
        entries: [
          {
            id: 'p4-led-l1',
            date: '2026-11-10',
            account: 'loans_receivable',
            debit: 20000,
            debitCents: 2000000,
            credit: 0,
            creditCents: 0,
            description: 'سلفة',
            documentRef: 'p4-doc-loan-1',
          },
          {
            id: 'p4-led-l2',
            date: '2026-11-10',
            account: 'safe',
            debit: 0,
            debitCents: 0,
            credit: 20000,
            creditCents: 2000000,
            description: 'خروج من الخزنة',
            documentRef: 'p4-doc-loan-1',
          },
        ],
      });

    expect(issueRes.status).toBe(200);
    expect(issueRes.body.loan.totalAmountCents).toBe(2000000);

    const docMeta = JSON.parse(
      db.prepare("SELECT metadata FROM documents WHERE id = 'p4-doc-loan-1'").get().metadata
    );
    expect(docMeta.paymentSource).toBe('safe');
    expect(docMeta.shiftId).toBeUndefined();

    // Payment routed to bank (fallback entries path)
    const payRes = await request(app)
      .post('/api/loans/p4-loan-1/payment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        idempotencyKey: 'p4-idem-lpay-1',
        paymentSource: 'bank',
        payment: {
          id: 'p4-pay-1',
          amount: 5000,
          date: '2026-11-15',
          notes: 'تحويل بنكي',
        },
      });
    expect(payRes.status).toBe(200);
    expect(payRes.body.loan.paidAmountCents).toBe(500000);

    const bankEntry = db
      .prepare("SELECT * FROM ledger WHERE documentRef = 'DOC-LPAY-p4-pay-1' AND account = 'bank'")
      .get();
    expect(bankEntry).toBeDefined();
    expect(bankEntry.debitCents).toBe(500000);

    const histRes = await request(app)
      .get('/api/loans/p4-loan-1/payments')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.payments).toHaveLength(1);
    expect(histRes.body.payments[0].amountCents).toBe(500000);

    // Ensure cashier cannot access admin loan payments endpoint
    const forbiddenRes = await request(app)
      .get('/api/loans/p4-loan-1/payments')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('x-test-role', 'cashier');
    expect(forbiddenRes.status).toBe(403);
  });
});
