const request = require('supertest');
const { app, db } = require('../index');
const jwt = require('jsonwebtoken');
const { mergeProducts } = require('../services/productMergeService');

describe('Wave 22: Supplier, Treasury, Shifts and System Doctor Security Suite', () => {
  let adminToken;
  let cashierToken;
  const cashierId = 9876;

  beforeAll(() => {
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
    cashierToken = jwt.sign(
      { id: cashierId, role: 'cashier', username: 'cashier_w22', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
  });

  beforeEach(() => {
    db.prepare(
      "DELETE FROM stock_ledger WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'W22-%')"
    ).run();
    db.prepare(
      "DELETE FROM product_daily_sales WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W22-%')"
    ).run();
    db.prepare(
      "DELETE FROM product_batches WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W22-%')"
    ).run();
    db.prepare(
      "DELETE FROM document_items WHERE product_id IN (SELECT id FROM products WHERE barcode LIKE 'W22-%')"
    ).run();
    db.prepare(
      "DELETE FROM item_aliases WHERE internal_product_id IN (SELECT id FROM products WHERE barcode LIKE 'W22-%')"
    ).run();
    db.prepare("DELETE FROM products WHERE barcode LIKE 'W22-%'").run();
    db.prepare('DELETE FROM loan_payments WHERE loan_id LIKE ?').run('w22-%');
    db.prepare('DELETE FROM loans WHERE id LIKE ?').run('w22-%');
    db.prepare('DELETE FROM suppliers WHERE id LIKE ?').run('w22-%');
    db.prepare(
      "DELETE FROM documents WHERE id LIKE 'DOC-SPAY-w22-%' OR id LIKE 'DOC-SRET-w22-%' OR id LIKE 'DOC-LPAY-w22-%' OR id LIKE 'w22-%'"
    ).run();
    db.prepare(
      "DELETE FROM ledger WHERE documentRef LIKE 'DOC-SPAY-w22-%' OR documentRef LIKE 'DOC-SRET-w22-%' OR documentRef LIKE 'DOC-LPAY-w22-%' OR documentRef LIKE 'w22-%'"
    ).run();
  });

  describe('1. Supplier Financials & Payment Guards', () => {
    it('rejects recording payments for archived suppliers with SUPPLIER_ARCHIVED', async () => {
      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-archived', 'Archived Supplier', 50000, 1, 'archived')
      `
      ).run();

      const res = await request(app)
        .post('/api/suppliers/w22-supp-archived/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-pay-archived-1',
          amountCents: 10000,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('SUPPLIER_ARCHIVED');
      expect(res.body.error).toContain('مؤرشف');
    });

    it('rejects payments exceeding supplier balance without allowAdvancePayment', async () => {
      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-balance', 'Normal Supplier', 20000, 0, 'active')
      `
      ).run();

      const res = await request(app)
        .post('/api/suppliers/w22-supp-balance/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-pay-exceed-1',
          amountCents: 50000,
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
      expect(res.body.outstandingCents).toBe(20000);
      expect(res.body.requestedCents).toBe(50000);
      expect(res.body.error).toContain('يتجاوز رصيد المورد المستحق');
    });

    it('allows payments exceeding balance when allowAdvancePayment: true is explicitly passed', async () => {
      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-advance', 'Advance Supplier', 20000, 0, 'active')
      `
      ).run();

      const res = await request(app)
        .post('/api/suppliers/w22-supp-advance/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-pay-advance-1',
          amountCents: 50000,
          allowAdvancePayment: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const supplier = db
        .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
        .get('w22-supp-advance');
      expect(supplier.balanceCents).toBe(-30000); // 20,000 - 50,000
      const advAudit = db
        .prepare(
          "SELECT * FROM audit_logs WHERE action = 'SUPPLIER_ADVANCE_PAYMENT_OVERRIDE' AND entity_id = 'w22-supp-advance'"
        )
        .get();
      expect(advAudit).toBeTruthy();
    });

    it('rejects recording returns for archived suppliers with SUPPLIER_ARCHIVED', async () => {
      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-ret-archived', 'Archived Supplier 2', 50000, 1, 'archived')
      `
      ).run();

      const res = await request(app)
        .post('/api/suppliers/w22-supp-ret-archived/return')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-ret-archived-1',
          amountCents: 10000,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('SUPPLIER_ARCHIVED');
    });

    it('deducts physical inventory in shopStock and writes stock_ledger on itemized return', async () => {
      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-ret-items', 'Itemized Return Supplier', 80000, 0, 'active')
      `
      ).run();

      const prodRes = db
        .prepare(
          `
        INSERT INTO products (name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
        VALUES ('Returnable Item', 'W22-RET-PROD-1', 'general', 100, 150, 10000, 15000, 25, 0)
      `
        )
        .run();
      const productId = prodRes.lastInsertRowid;

      const res = await request(app)
        .post('/api/suppliers/w22-supp-ret-items/return')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-ret-items-1',
          amountCents: 50000,
          items: [{ productId, qty: 5, buyPrice: 100 }],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const updatedProd = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(productId);
      expect(updatedProd.shopStock).toBe(20); // 25 - 5

      const stockEntry = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ? AND voucher_type = ?')
        .get(productId, 'Purchase Return');
      expect(stockEntry).toBeDefined();
      expect(stockEntry.qty_change).toBe(-5);
    });
  });

  describe('2. Treasury & Loans Security', () => {
    it('rejects loan payment with zero or negative amount', async () => {
      db.prepare(
        `
        INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
        VALUES ('w22-loan-1', 'Ahmad Employee', '2026-11-01', 10000, 1000000, 0, 0, 'active')
      `
      ).run();

      const resZero = await request(app)
        .post('/api/loans/w22-loan-1/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-loan-zero-1',
          payment: { id: 'p0', amount: 0, date: '2026-11-14' },
        });

      expect(resZero.status).toBe(400);
      expect(resZero.body.code).toBe('INVALID_AMOUNT');

      const resNeg = await request(app)
        .post('/api/loans/w22-loan-1/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-loan-neg-1',
          payment: { id: 'pneg', amount: -500, date: '2026-11-14' },
        });

      expect(resNeg.status).toBe(400);
      expect(resNeg.body.code).toBe('INVALID_AMOUNT');
    });

    it('rejects loan payment exceeding remaining loan balance with OVERPAYMENT_NOT_ALLOWED', async () => {
      db.prepare(
        `
        INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
        VALUES ('w22-loan-2', 'Karim Employee', '2026-11-01', 10000, 1000000, 8000, 800000, 'active')
      `
      ).run();

      // Remaining is 2,000 DZD (200,000 cents). Attempt paying 3,000 DZD.
      const res = await request(app)
        .post('/api/loans/w22-loan-2/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-loan-overpay-1',
          payment: { id: 'p-over', amount: 3000, date: '2026-11-14' },
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('OVERPAYMENT_NOT_ALLOWED');
      expect(res.body.error).toContain('يتجاوز الرصيد المتبقي للقرض');

      const loan = db.prepare('SELECT paidAmountCents FROM loans WHERE id = ?').get('w22-loan-2');
      expect(loan.paidAmountCents).toBe(800000); // Unchanged!
    });

    it('auto-generates balanced ledger entries on loan payment when entries array is omitted', async () => {
      db.prepare(
        `
        INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status)
        VALUES ('w22-loan-3', 'Samir Employee', '2026-11-01', 5000, 500000, 0, 0, 'active')
      `
      ).run();

      const res = await request(app)
        .post('/api/loans/w22-loan-3/payment')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          idempotencyKey: 'w22-loan-sync-1',
          payment: { id: 'p-sync-1', amount: 2000, date: '2026-11-14' },
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const ledgerEntries = db
        .prepare('SELECT * FROM ledger WHERE documentRef = ?')
        .all('DOC-LPAY-p-sync-1');
      expect(ledgerEntries).toHaveLength(2);

      const cashEntry = ledgerEntries.find(e => e.account === 'Cash');
      const loanEntry = ledgerEntries.find(e => e.account === 'loans_receivable');

      expect(cashEntry.debitCents).toBe(200000);
      expect(cashEntry.creditCents).toBe(0);
      expect(loanEntry.debitCents).toBe(0);
      expect(loanEntry.creditCents).toBe(200000);
    });
  });

  describe('3. Shift Binding in Expenses & Supplier Payments', () => {
    it('binds open cashier shift to supplier payment document metadata', async () => {
      const shiftId = 'w22-shift-cashier-1';
      db.prepare(
        `
        INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at)
        VALUES (?, 'Cashier Wave 22', 'pin', 3, datetime('now'))
      `
      ).run(cashierId);

      db.prepare(
        `
        INSERT INTO shifts (id, cashier_user_id, opened_at, opening_float_cents, status)
        VALUES (?, ?, datetime('now'), 100000, 'open')
      `
      ).run(shiftId, cashierId);

      db.prepare(
        `
        INSERT INTO suppliers (id, name, balanceCents, isArchived, status)
        VALUES ('w22-supp-shift', 'Shift Supplier', 50000, 0, 'active')
      `
      ).run();

      const res = await request(app)
        .post('/api/suppliers/w22-supp-shift/payment')
        .set('Authorization', `Bearer ${cashierToken}`)
        .set('x-test-uid', String(cashierId))
        .send({
          idempotencyKey: 'w22-pay-shift-1',
          amountCents: 15000,
        });

      expect(res.status).toBe(200);
      const doc = db.prepare('SELECT metadata FROM documents WHERE id = ?').get(res.body.docId);
      const meta = JSON.parse(doc.metadata);
      expect(meta.shiftId).toBe(shiftId);
      expect(meta.supplierId).toBe('w22-supp-shift');

      db.prepare('DELETE FROM shifts WHERE id = ?').run(shiftId);
    });
  });

  describe('4. System Doctor & Product Merge Security', () => {
    it('uses true buyPriceCents instead of 0 when fixing negative stock', async () => {
      const prodRes = db
        .prepare(
          `
        INSERT INTO products (name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
        VALUES ('Negative Stock Prod', 'W22-NEG-PROD-1', 'general', 250, 350, 25000, 35000, -8, 0)
      `
        )
        .run();
      const pId = prodRes.lastInsertRowid;

      const res = await request(app)
        .post('/api/system/doctor/fix')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', 'w22-fix-neg-1')
        .send({
          type: 'negativeStock',
        });

      expect(res.status).toBe(200);
      const updated = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(pId);
      expect(updated.shopStock).toBe(0);

      const entry = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ? AND voucher_type = ?')
        .get(pId, 'تصحيح');
      expect(entry).toBeDefined();
      expect(entry.qty_change).toBe(8);
      expect(entry.valuationRateCents).toBe(25000); // True cost, not 0!
    });

    it('safely merges products that share product_daily_sales records without unique constraint failure', () => {
      const p1 = db
        .prepare(
          `
        INSERT INTO products (name, barcode, category, buyPrice, sellPrice, shopStock, warehouseStock)
        VALUES ('Target Prod', 'W22-MRG-1', 'general', 100, 150, 10, 0)
      `
        )
        .run().lastInsertRowid;

      const p2 = db
        .prepare(
          `
        INSERT INTO products (name, barcode, category, buyPrice, sellPrice, shopStock, warehouseStock)
        VALUES ('Source Prod', 'W22-MRG-2', 'general', 100, 150, 5, 0)
      `
        )
        .run().lastInsertRowid;

      // Seed product_daily_sales for same date
      const today = '2026-11-14';
      db.prepare(
        'INSERT OR REPLACE INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?)'
      ).run(p1, today, 4);
      db.prepare(
        'INSERT OR REPLACE INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?)'
      ).run(p2, today, 6);

      const result = mergeProducts(db, { targetProductId: p1, sourceProductIds: [p2] });
      expect(result.merged).toBe(1);

      const mergedSales = db
        .prepare('SELECT qty FROM product_daily_sales WHERE productId = ? AND date = ?')
        .get(p1, today);
      expect(mergedSales.qty).toBe(10); // 4 + 6

      const oldProd = db.prepare('SELECT * FROM products WHERE id = ?').get(p2);
      expect(oldProd).toBeUndefined();
    });
  });
});
