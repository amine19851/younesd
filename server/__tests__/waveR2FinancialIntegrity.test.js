// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import request from 'supertest';

const require = createRequire(import.meta.url);
const { app, db } = require('../index');
const { recordSupplierInvoicePayment } = require('../services/purchaseService');
const { recordInvoiceItems } = require('../services/supplierDetail.service');
const { approvePendingTransfer } = require('../services/mobileWarehouseApprovalService');
const { appendFromActor, verifyChain, ledgerHealth } = require('../services/auditLog.service');

describe('Wave R2 Financial Integrity, General Ledger & FEFO Protection', () => {
  const ADMIN_ID = 9821;
  const CASHIER_ID = 9822;
  const PROD_ID = 98201;

  beforeAll(() => {
    const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get().id;
    const cashierRoleId = db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get().id;
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at)
       VALUES (?, 'Admin R2', 'r2_admin', 'hash', ?, 1, '2026-01-01T00:00:00Z')`
    ).run(ADMIN_ID, adminRoleId);
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, username, pin_hash, role_id, is_active, created_at)
       VALUES (?, 'Cashier R2', 'r2_cashier', 'hash', ?, 1, '2026-01-01T00:00:00Z')`
    ).run(CASHIER_ID, cashierRoleId);
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('requirePinForVoid', 'false')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('returnWindowHours', '720')"
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM product_batches WHERE productId = ?').run(PROD_ID);
    const exists = db.prepare('SELECT id FROM products WHERE id = ?').get(PROD_ID);
    if (exists) {
      db.prepare(
        `UPDATE products SET shopStock = 10, warehouseStock = 10, status = 'active' WHERE id = ?`
      ).run(PROD_ID);
    } else {
      db.prepare(
        `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, status)
         VALUES (?, 'R2 Product', 'BAR-R2-001', 100, 10000, 200, 20000, 10, 10, 'active')`
      ).run(PROD_ID);
    }
  });

  describe('[P0-FIN-1] Treasury ledger validation: no negative lines, debit/cents parity, forced documentRef & allowlist', () => {
    it('rejects negative algebraically-balanced ledger lines, dual-sided lines, debit/debitCents mismatch, and disallowed accounts', async () => {
      const baseExpense = {
        id: `EXP-R2-NEG-${Date.now()}`,
        amount: 1000,
        date: '2026-12-19',
        category: 'كهرباء',
        paymentSource: 'cash',
      };

      // 1. Negative debit line that algebraically sums to 1000
      const negRes = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          ...baseExpense,
          idempotencyKey: `r2-exp-neg-${Date.now()}`,
          newDoc: {
            id: `DOC-R2-NEG-${Date.now()}`,
            type: 'expense',
            date: '2026-12-19',
            amount: 1000,
            status: 'posted',
          },
          entries: [
            {
              id: `LED-R2-N1-${Date.now()}`,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 2000,
              credit: 0,
              debitCents: 200000,
              creditCents: 0,
              description: 'a',
            },
            {
              id: `LED-R2-N2-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: -1000,
              credit: 0,
              debitCents: -100000,
              creditCents: 0,
              description: 'b',
            },
            {
              id: `LED-R2-N3-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 1000,
              debitCents: 0,
              creditCents: 100000,
              description: 'c',
            },
          ],
        });
      expect(negRes.status).toBe(400);

      // 2. Mismatched debit vs debitCents
      const mismatchRes = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          ...baseExpense,
          id: `EXP-R2-MIS-${Date.now()}`,
          idempotencyKey: `r2-exp-mis-${Date.now()}`,
          newDoc: {
            id: `DOC-R2-MIS-${Date.now()}`,
            type: 'expense',
            date: '2026-12-19',
            amount: 1000,
            status: 'posted',
          },
          entries: [
            {
              id: `LED-R2-M1-${Date.now()}`,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 9999,
              credit: 0,
              debitCents: 100000,
              creditCents: 0,
              description: 'a',
            },
            {
              id: `LED-R2-M2-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 1000,
              debitCents: 0,
              creditCents: 100000,
              description: 'b',
            },
          ],
        });
      expect(mismatchRes.status).toBe(400);

      // 3. Disallowed sensitive account (SalesRevenue) injected via expense
      const badAccRes = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          ...baseExpense,
          id: `EXP-R2-ACC-${Date.now()}`,
          idempotencyKey: `r2-exp-acc-${Date.now()}`,
          newDoc: {
            id: `DOC-R2-ACC-${Date.now()}`,
            type: 'expense',
            date: '2026-12-19',
            amount: 1000,
            status: 'posted',
          },
          entries: [
            {
              id: `LED-R2-A1-${Date.now()}`,
              date: '2026-12-19',
              account: 'SalesRevenue',
              debit: 1000,
              credit: 0,
              debitCents: 100000,
              creditCents: 0,
              description: 'a',
            },
            {
              id: `LED-R2-A2-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 1000,
              debitCents: 0,
              creditCents: 100000,
              description: 'b',
            },
          ],
        });
      expect(badAccRes.status).toBe(400);

      // 4. Valid expense forces documentRef = newDoc.id even if client passes spoofed documentRef
      const realDocId = `DOC-R2-OK-${Date.now()}`;
      const led1 = `LED-R2-OK1-${Date.now()}`;
      const led2 = `LED-R2-OK2-${Date.now()}`;
      const okRes = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          ...baseExpense,
          id: `EXP-R2-OK-${Date.now()}`,
          idempotencyKey: `r2-exp-ok-${Date.now()}`,
          newDoc: {
            id: realDocId,
            type: 'expense',
            date: '2026-12-19',
            amount: 1000,
            status: 'posted',
          },
          entries: [
            {
              id: led1,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 1000,
              credit: 0,
              debitCents: 100000,
              creditCents: 0,
              description: 'ok',
              documentRef: 'SPOOFED-DOC',
            },
            {
              id: led2,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 1000,
              debitCents: 0,
              creditCents: 100000,
              description: 'ok',
              documentRef: 'SPOOFED-DOC',
            },
          ],
        });
      expect(okRes.status).toBe(200);
      const refs = db
        .prepare('SELECT documentRef FROM ledger WHERE id IN (?, ?)')
        .all(led1, led2)
        .map(r => r.documentRef);
      expect(refs).toEqual([realDocId, realDocId]);
    });
  });

  describe('[P0-FIN-2] Supplier invoice payment posts double-entry ledger, updates supplier balance, and blocks negative deltas', () => {
    it('creates balanced ledger entries + payment doc + decrements supplier balance and rejects negative payDeltaCents', () => {
      const supId = `SUP-R2-PAY-${Date.now()}`;
      const invId = `INV-R2-PAY-${Date.now()}`;
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES (?, 'Sup R2', 50000, 5000000)`
      ).run(supId);
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
         VALUES (?, ?, '2026-12-19', 'غير مدفوعة', 50000, 0, 50000)`
      ).run(invId, supId);

      const res = recordSupplierInvoicePayment({
        invoiceId: invId,
        idempotencyKey: `r2-invpay-1-${Date.now()}`,
        actor: { id: ADMIN_ID, username: 'r2_admin', role: { name: 'admin' } },
        body: { allocatedAmount: 200, paymentMethod: 'cash' },
      });
      expect(res.duplicate).toBe(false);
      expect(res.invoice.paidAmountCents).toBe(20000);
      expect(res.paymentDocId).toBeTruthy();

      const supAfter = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get(supId);
      expect(supAfter.balanceCents).toBe(30000);

      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(res.paymentDocId);
      expect(doc).toBeTruthy();
      expect(doc.type).toBe('payment');
      expect(doc.amountCents).toBe(20000);

      const ledRows = db
        .prepare('SELECT * FROM ledger WHERE documentRef = ?')
        .all(res.paymentDocId);
      expect(ledRows.length).toBe(2);
      const sumDebit = ledRows.reduce((s, r) => s + r.debitCents, 0);
      const sumCredit = ledRows.reduce((s, r) => s + r.creditCents, 0);
      expect(sumDebit).toBe(20000);
      expect(sumCredit).toBe(20000);
      expect(ledRows.find(r => r.account === 'AccountsPayable')?.debitCents).toBe(20000);
      expect(ledRows.find(r => r.account === 'Cash')?.creditCents).toBe(20000);

      // Attempting to reduce paidAmount via newPaidAmount < currentPaid must fail 400
      expect(() =>
        recordSupplierInvoicePayment({
          invoiceId: invId,
          idempotencyKey: `r2-invpay-neg-${Date.now()}`,
          actor: { id: ADMIN_ID, username: 'r2_admin', role: { name: 'admin' } },
          body: { newPaidAmount: 100 },
        })
      ).toThrow(expect.objectContaining({ statusCode: 400 }));
    });
  });

  describe('[P1-FIN-1] Prevent silent document/record overwrite & GL drift in treasury', () => {
    it('rejects duplicate expense ID and duplicate document ID with 409 without writing orphan ledger rows', async () => {
      const expId = `EXP-R2-DUP-${Date.now()}`;
      const docId = `DOC-R2-DUP-${Date.now()}`;
      const r1 = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 500,
          date: '2026-12-19',
          category: 'إيجار',
          paymentSource: 'cash',
          idempotencyKey: `r2-dup-1-${Date.now()}`,
          newDoc: { id: docId, type: 'expense', date: '2026-12-19', amount: 500, status: 'posted' },
          entries: [
            {
              id: `LED-D1-${Date.now()}`,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 500,
              credit: 0,
              debitCents: 50000,
              creditCents: 0,
              description: '1',
            },
            {
              id: `LED-D2-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 500,
              debitCents: 0,
              creditCents: 50000,
              description: '2',
            },
          ],
        });
      expect(r1.status).toBe(200);

      // Reusing same expense ID with a DIFFERENT idempotencyKey must fail 409
      const r2 = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          id: expId,
          amount: 700,
          date: '2026-12-19',
          category: 'إيجار',
          paymentSource: 'cash',
          idempotencyKey: `r2-dup-2-${Date.now()}`,
          newDoc: {
            id: `DOC-R2-DUP-B-${Date.now()}`,
            type: 'expense',
            date: '2026-12-19',
            amount: 700,
            status: 'posted',
          },
          entries: [
            {
              id: `LED-D3-${Date.now()}`,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 700,
              credit: 0,
              debitCents: 70000,
              creditCents: 0,
              description: '3',
            },
            {
              id: `LED-D4-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 700,
              debitCents: 0,
              creditCents: 70000,
              description: '4',
            },
          ],
        });
      expect(r2.status).toBe(409);

      // Reusing same docId with a new expense ID must fail 409 and write 0 new ledger rows
      const ledBefore = db
        .prepare('SELECT COUNT(*) AS c FROM ledger WHERE documentRef = ?')
        .get(docId).c;
      const r3 = await request(app)
        .post('/api/expenses')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          id: `EXP-R2-DUP-C-${Date.now()}`,
          amount: 500,
          date: '2026-12-19',
          category: 'إيجار',
          paymentSource: 'cash',
          idempotencyKey: `r2-dup-3-${Date.now()}`,
          newDoc: { id: docId, type: 'expense', date: '2026-12-19', amount: 500, status: 'posted' },
          entries: [
            {
              id: `LED-D5-${Date.now()}`,
              date: '2026-12-19',
              account: 'Expenses',
              debit: 500,
              credit: 0,
              debitCents: 50000,
              creditCents: 0,
              description: '5',
            },
            {
              id: `LED-D6-${Date.now()}`,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 500,
              debitCents: 0,
              creditCents: 50000,
              description: '6',
            },
          ],
        });
      expect(r3.status).toBe(409);
      const ledAfter = db
        .prepare('SELECT COUNT(*) AS c FROM ledger WHERE documentRef = ?')
        .get(docId).c;
      expect(ledAfter).toBe(ledBefore);
    });
  });

  describe('[P1-FIN-2] POS cashflow intercept sealing & split cardPaid whole-dinar check', () => {
    it('seals POS cashflow intercept into audit_log and forces documentRef = newDoc.id', async () => {
      const docId = `DOC-CF-R2-${Date.now()}`;
      const led1 = `LED-CF1-${Date.now()}`;
      const led2 = `LED-CF2-${Date.now()}`;
      const res = await request(app)
        .post('/api/checkout')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          cart: [],
          idempotencyKey: `r2-cf-${Date.now()}`,
          newDoc: {
            id: docId,
            type: 'cashflow',
            date: '2026-12-19T12:00:00Z',
            amount: 500,
            status: 'posted',
          },
          entries: [
            {
              id: led1,
              date: '2026-12-19',
              account: 'Safe',
              debit: 500,
              credit: 0,
              debitCents: 50000,
              creditCents: 0,
              description: 'transfer',
              documentRef: 'WRONG-REF',
            },
            {
              id: led2,
              date: '2026-12-19',
              account: 'Cash',
              debit: 0,
              credit: 500,
              debitCents: 0,
              creditCents: 50000,
              description: 'transfer',
              documentRef: 'WRONG-REF',
            },
          ],
        });
      expect(res.status).toBe(200);
      const sealed = db
        .prepare("SELECT * FROM audit_log WHERE action = 'POS_CASHFLOW_CREATED' AND entity_id = ?")
        .get(docId);
      expect(sealed).toBeTruthy();
      const refs = db
        .prepare('SELECT documentRef FROM ledger WHERE id IN (?, ?)')
        .all(led1, led2)
        .map(r => r.documentRef);
      expect(refs).toEqual([docId, docId]);
    });

    it('rejects fractional cardPaid on split payment with 400 NON_WHOLE_DINARS instead of 500', async () => {
      const res = await request(app)
        .post('/api/checkout')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          cart: [{ id: PROD_ID, qty: 1, price: 200 }],
          paymentMethod: 'split',
          amountPaid: 100,
          cardPaid: 100.5,
          idempotencyKey: `r2-split-frac-${Date.now()}`,
        });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('NON_WHOLE_DINARS');
    });
  });

  describe('[P1-FIN-3] Quick return bank refund parity, supplier creditLimitCents validation, creditMemoOnly account & invoice items guard', () => {
    it('preserves refundMethod="bank" in metadata on POST /api/returns/quick instead of coercing to cash', async () => {
      const res = await request(app)
        .post('/api/returns/quick')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({
          cart: [{ id: PROD_ID, qty: 1, price: 200, priceCents: 20000 }],
          paymentMethod: 'bank',
          refundMethod: 'bank',
          reason: 'bank return test',
          idempotencyKey: `r2-qret-bank-${Date.now()}`,
        });
      expect(res.status).toBe(200);
      expect(res.body.document.metadata.refundMethod).toBe('bank');
    });

    it('rejects quickReturnMaxCashDzd > 50000 in POST /api/settings (aligned with hard cap)', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ quickReturnMaxCashDzd: 100000 });
      expect(res.status).toBe(400);
    });

    it('validates creditLimitCents on POST/PUT /api/suppliers and seals limit changes', async () => {
      const badPost = await request(app)
        .post('/api/suppliers')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ name: 'Bad Sup', creditLimitCents: 'unlimited' });
      expect(badPost.status).toBe(400);
      expect(badPost.body.code).toBe('INVALID_CREDIT_LIMIT');

      const supId = `SUP-R2-LIM-${Date.now()}`;
      const okPost = await request(app)
        .post('/api/suppliers')
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ id: supId, name: 'Good Sup', creditLimitCents: 100000 });
      expect(okPost.status).toBe(200);

      const badPut = await request(app)
        .put(`/api/suppliers/${supId}`)
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ creditLimitCents: -500 });
      expect(badPut.status).toBe(400);
      expect(badPut.body.code).toBe('INVALID_CREDIT_LIMIT');

      const okPut = await request(app)
        .put(`/api/suppliers/${supId}`)
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ creditLimitCents: 200000 });
      expect(okPut.status).toBe(200);
      const sealed = db
        .prepare("SELECT * FROM audit_log WHERE action = 'SUPPLIER_UPDATED' AND entity_id = ?")
        .get(supId);
      expect(sealed).toBeTruthy();
    });

    it('credits PurchaseDiscounts (not Inventory) for creditMemoOnly supplier return and blocks exceeding supplier balance unless allowNegativeBalance', async () => {
      const supId = `SUP-R2-RET-${Date.now()}`;
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES (?, 'Sup Ret', 20000, 5000000)`
      ).run(supId);

      // Over-balance return rejected 409
      const overRes = await request(app)
        .post(`/api/suppliers/${supId}/return`)
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ amount: 300, idempotencyKey: `r2-sret-over-${Date.now()}` });
      expect(overRes.status).toBe(409);
      expect(overRes.body.code).toBe('SUPPLIER_RETURN_EXCEEDS_BALANCE');

      // Credit-memo-only within balance credits PurchaseDiscounts, not Inventory, and uses independent docId
      const idemKey = `r2-sret-memo-${Date.now()}`;
      const memoRes = await request(app)
        .post(`/api/suppliers/${supId}/return`)
        .set('x-test-uid', String(ADMIN_ID))
        .set('x-test-role', 'admin')
        .send({ amount: 100, idempotencyKey: idemKey });
      expect(memoRes.status).toBe(200);
      expect(memoRes.body.docId).not.toBe(idemKey);
      const led = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(memoRes.body.docId);
      expect(led.find(l => l.account === 'PurchaseDiscounts')?.creditCents).toBe(10000);
      expect(led.find(l => l.account === 'Inventory')).toBeUndefined();
    });

    it('blocks recordInvoiceItems when total would fall below paidAmountCents', () => {
      const supId = `SUP-R2-IT-${Date.now()}`;
      const invId = `INV-R2-IT-${Date.now()}`;
      db.prepare(`INSERT INTO suppliers (id, name, balanceCents) VALUES (?, 'Sup It', 0)`).run(
        supId
      );
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
         VALUES (?, ?, '2026-12-19', 'مدفوعة', 50000, 50000, 0)`
      ).run(invId, supId);

      const res = recordInvoiceItems(db, invId, [
        { productId: PROD_ID, productName: 'R2 Product', quantity: 1, unitPriceCents: 10000 },
      ]);
      expect(res.ok).toBe(false);
      expect(res.code).toBe('TOTAL_BELOW_PAID');
    });
  });

  describe('[P1-FIN-4] Warehouse transfer FEFO expired-batch guard & idempotency replay', () => {
    it('blocks transfer that encroaches on expired batches when allowExpired is false, and supports idempotent replay on approvePendingTransfer', () => {
      db.prepare(
        `INSERT INTO product_batches (productId, batchNumber, expiryDate, quantityCents, location, createdAt)
         VALUES (?, 'BATCH-VALID', '2030-01-01', 500, 'warehouse', '2026-01-01T00:00:00Z'),
                (?, 'BATCH-EXP', '2020-01-01', 500, 'warehouse', '2026-01-01T00:00:00Z')`
      ).run(PROD_ID, PROD_ID);

      const trExpInfo = db
        .prepare(
          `INSERT INTO pending_mobile_transfers (event_id, device_id, product_id, barcode, from_location, to_location, requested_quantity, status, created_at)
           VALUES (?, 'dev-r2', ?, 'BAR-R2-001', 'warehouse', 'shop', 8, 'pending', ?)`
        )
        .run(`ev-exp-${Date.now()}`, PROD_ID, Math.floor(Date.now() / 1000));
      const trExpId = Number(trExpInfo.lastInsertRowid);

      expect(() =>
        approvePendingTransfer({
          db,
          transferId: trExpId,
          body: { allowExpired: false },
          actor: { id: ADMIN_ID, username: 'r2_admin', role: { name: 'admin' } },
        })
      ).toThrow(expect.objectContaining({ code: 'EXPIRED_BATCH_TRANSFER_BLOCKED', status: 409 }));

      // Valid transfer of 4 units with idempotencyKey replays cleanly
      const idemKey = `r2-tr-idem-${Date.now()}`;
      const trOkInfo = db
        .prepare(
          `INSERT INTO pending_mobile_transfers (event_id, device_id, product_id, barcode, from_location, to_location, requested_quantity, status, created_at)
           VALUES (?, 'dev-r2', ?, 'BAR-R2-001', 'warehouse', 'shop', 4, 'pending', ?)`
        )
        .run(`ev-ok-${Date.now()}`, PROD_ID, Math.floor(Date.now() / 1000));
      const trOkId = Number(trOkInfo.lastInsertRowid);

      const first = approvePendingTransfer({
        db,
        transferId: trOkId,
        body: { idempotencyKey: idemKey },
        actor: { id: ADMIN_ID, username: 'r2_admin', role: { name: 'admin' } },
      });
      expect(first.success).toBe(true);

      const replay = approvePendingTransfer({
        db,
        transferId: trOkId,
        body: { idempotencyKey: idemKey },
        actor: { id: ADMIN_ID, username: 'r2_admin', role: { name: 'admin' } },
      });
      expect(replay.success).toBe(true);
      expect(replay.duplicate).toBe(true);
    });
  });

  describe('[P1-FIN-5 & P1-PERF-2] Sealed audit_log actorId/actorRole embedding & bounded ledgerHealth', () => {
    it('stores actorId and actorRole in columns and HMAC-protected payload and keeps verifyChain & ledgerHealth ok', () => {
      const entId = `AUD-R2-${Date.now()}`;
      appendFromActor(db, {
        actor: 'r2_admin',
        actorId: ADMIN_ID,
        actorRole: 'admin',
        action: 'R2_TEST_SEAL',
        entityType: 'test',
        entityId: entId,
        details: { ok: true },
      });
      const row = db
        .prepare(
          "SELECT actor_id, actor_role, payload_json FROM audit_log WHERE action = 'R2_TEST_SEAL' AND entity_id = ?"
        )
        .get(entId);
      expect(row.actor_id).toBe(ADMIN_ID);
      expect(row.actor_role).toBe('admin');
      const payload = JSON.parse(row.payload_json);
      expect(payload.actorId).toBe(ADMIN_ID);
      expect(payload.actorRole).toBe('admin');
      expect(verifyChain(db).ok).toBe(true);
      expect(ledgerHealth(db)).toBe('ok');
    });
  });
});
