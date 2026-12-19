// globals: true in vitest config provides describe, it, expect, beforeEach, afterEach
const { calculateCheckout, buildLedgerEntries } = require('../checkoutLogic');
const { toCents, fromCents } = require('../money');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { cancelSaleInvoice } = require('../services/invoiceCancellationService');
const posService = require('../services/posService');
const { app } = require('../index');
const { db } = require('../db');
const request = require('supertest');

describe('CREDIT-MARKUP-1: Server-Authoritative Credit Markup on Unpaid Principal', () => {
  describe('checkoutLogic.calculateCheckout unit tests (Acceptance Matrix)', () => {
    it('TC-01: total 1000, paid 1000, cash or credit => markup 0, new debt 0', () => {
      // Credit payment method with 100% paid
      const resCredit = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(1000),
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(resCredit.markupAmount)).toBe(0);
      expect(fromCents(resCredit.effectiveTotal)).toBe(1000);
      expect(fromCents(resCredit.newDebtFromSale)).toBe(0);
      expect(fromCents(resCredit.finalDebt)).toBe(0);

      // Cash payment method with 100% paid
      const resCash = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(1000),
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(resCash.markupAmount)).toBe(0);
      expect(fromCents(resCash.effectiveTotal)).toBe(1000);
      expect(fromCents(resCash.newDebtFromSale)).toBe(0);
      expect(fromCents(resCash.finalDebt)).toBe(0);
    });

    it('TC-02: total 1000, paid 400, credit => markup 30, final total 1030, new debt 630', () => {
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(400),
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(30);
      expect(fromCents(res.effectiveTotal)).toBe(1030);
      expect(fromCents(res.newDebtFromSale)).toBe(630);
      expect(fromCents(res.finalDebt)).toBe(630);
    });

    it('TC-03: total 1000, paid 0, credit => markup 50, total 1050, debt 1050', () => {
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(50);
      expect(fromCents(res.effectiveTotal)).toBe(1050);
      expect(fromCents(res.newDebtFromSale)).toBe(1050);
      expect(fromCents(res.finalDebt)).toBe(1050);
    });

    it('TC-04: total 1000, paid 400, cash => markup 30, debt 630', () => {
      // Under owner-approved rule: markup applies whenever sale leaves new debt > 0, regardless of paymentMethod
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(400),
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(30);
      expect(fromCents(res.effectiveTotal)).toBe(1030);
      expect(fromCents(res.newDebtFromSale)).toBe(630);
      expect(fromCents(res.finalDebt)).toBe(630);
    });

    it('TC-05: total 1000, paid 400, split => markup 30, debt 630', () => {
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: toCents(400),
        hasCustomer: true,
        paymentMethod: 'split',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(30);
      expect(fromCents(res.effectiveTotal)).toBe(1030);
      expect(fromCents(res.newDebtFromSale)).toBe(630);
      expect(fromCents(res.finalDebt)).toBe(630);
    });

    it('TC-06: pct=0, paid 0 => markup 0, debt 1000', () => {
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 0,
        customerDebt: 0,
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(0);
      expect(fromCents(res.effectiveTotal)).toBe(1000);
      expect(fromCents(res.newDebtFromSale)).toBe(1000);
      expect(fromCents(res.finalDebt)).toBe(1000);
    });

    it('TC-07: debt settlement of 500 cash => markup 0, debt -500', () => {
      const res = calculateCheckout({
        cartTotal: 0,
        amountPaid: toCents(500),
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct: 5,
        customerDebt: toCents(1000),
        customerCreditBalance: 0,
        isReturn: false,
      });
      expect(fromCents(res.markupAmount)).toBe(0);
      expect(fromCents(res.effectiveTotal)).toBe(0);
      expect(fromCents(res.newDebtFromSale)).toBe(0);
      expect(fromCents(res.surplusToCredit)).toBe(500);
      expect(fromCents(res.finalDebt)).toBe(500); // 1000 - 500 = 500
    });

    it('prepaid balance 400 + total 1000 + paid 0 => base 600, markup 30, debt 630', () => {
      const res = calculateCheckout({
        cartTotal: toCents(1000),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5,
        customerDebt: 0,
        customerCreditBalance: toCents(400),
        isReturn: false,
      });
      expect(fromCents(res.usedCreditBalance)).toBe(400);
      expect(fromCents(res.markupAmount)).toBe(30);
      expect(fromCents(res.effectiveTotal)).toBe(1030);
      expect(fromCents(res.newDebtFromSale)).toBe(630);
      expect(fromCents(res.finalDebt)).toBe(630);
      expect(fromCents(res.finalCredit)).toBe(0);
    });

    it('missing/invalid setting => 0% markup (fail-closed)', () => {
      for (const invalidPct of [null, undefined, -5, NaN, 'invalid']) {
        const res = calculateCheckout({
          cartTotal: toCents(1000),
          amountPaid: 0,
          hasCustomer: true,
          paymentMethod: 'credit',
          creditMarkupPct: invalidPct,
          customerDebt: 0,
          customerCreditBalance: 0,
          isReturn: false,
        });
        expect(fromCents(res.markupAmount)).toBe(0);
        expect(fromCents(res.effectiveTotal)).toBe(1000);
        expect(fromCents(res.newDebtFromSale)).toBe(1000);
      }
    });
  });

  describe('buildLedgerEntries: separate markup entry and balance', () => {
    it('creates dedicated CreditMarkup ledger line and balances debits and credits', () => {
      const now = Date.now();
      const entries = buildLedgerEntries({
        now,
        newDocId: 'DOC-TEST-MKP-1',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 400,
        cardAmount: 0,
        paymentMethod: 'credit',
        addChangeToCredit: false,
        effectiveTotal: 1030,
        newDebtFromSale: 630,
        usedCreditBalance: 0,
        surplusToCredit: 0,
        markupAmount: 30,
      });

      const totalDebit = entries.reduce((s, e) => s + toCents(e.debit), 0);
      const totalCredit = entries.reduce((s, e) => s + toCents(e.credit), 0);
      expect(totalDebit).toBe(totalCredit);

      const cashEntry = entries.find(e => e.account === 'Cash');
      const arEntry = entries.find(e => e.account === 'AccountsReceivable');
      const srEntry = entries.find(e => e.account === 'SalesRevenue');
      const mkpEntry = entries.find(e => e.account === 'CreditMarkup');

      expect(cashEntry.debit).toBe(400);
      expect(arEntry.debit).toBe(630);
      expect(srEntry.credit).toBe(1000); // Base catalog price
      expect(mkpEntry).toBeDefined();
      expect(mkpEntry.credit).toBe(30); // Dedicated markup entry
      expect(mkpEntry.description).toBe('هامش بيع آجل');
    });
  });

  describe('Server authoritative POS checkout and cancellation reversal', () => {
    let testProductId;
    let testCustomerId;

    beforeEach(() => {
      db.prepare("DELETE FROM document_items WHERE document_id LIKE 'DOC-TEST-MKP%'").run();
      db.prepare('DELETE FROM invoice_cancellations WHERE invoiceId LIKE ?').run('DOC-TEST-MKP%');
      db.prepare('DELETE FROM documents WHERE id LIKE ?').run('DOC-TEST-MKP%');
      db.prepare('DELETE FROM ledger WHERE documentRef LIKE ?').run('DOC-TEST-MKP%');
      db.prepare('DELETE FROM settings WHERE key = ?').run('creditMarkupPct');
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('creditMarkupPct', '5');

      const pRes = db
        .prepare(
          `
        INSERT INTO products (name, buyPriceCents, sellPriceCents, shopStock, minStock)
        VALUES ('Markup Test Item', 50000, 100000, 100, 5)
      `
        )
        .run();
      testProductId = pRes.lastInsertRowid;

      const cRes = db
        .prepare(
          `
        INSERT INTO customers (name, phone, currentDebtCents, creditBalanceCents)
        VALUES ('Credit Markup Customer', '0555000111', 0, 0)
      `
        )
        .run();
      testCustomerId = cRes.lastInsertRowid;
    });

    afterEach(() => {
      if (testProductId) {
        db.prepare('DELETE FROM document_items WHERE product_id = ?').run(testProductId);
        db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(testProductId);
        db.prepare('DELETE FROM product_daily_sales WHERE productId = ?').run(testProductId);
        db.prepare('DELETE FROM products WHERE id = ?').run(testProductId);
      }
      if (testCustomerId) {
        db.prepare('DELETE FROM customers WHERE id = ?').run(testCustomerId);
      }
    });

    it('ignores client payload markup percentage (client sends 20%, DB has 5% => applies 5%)', async () => {
      const idempotencyKey = 'IDEM-MKP-' + Date.now();
      const res = await request(app)
        .post('/api/checkout')
        .send({
          cart: [{ id: testProductId, qty: 1 }],
          paymentMethod: 'credit',
          customerId: testCustomerId,
          amountPaid: 400,
          amountPaidCents: 40000,
          idempotencyKey,
          creditMarkupPct: 20, // Client tries to send 20%, server must ignore and use 5% from DB
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const doc = db
        .prepare('SELECT * FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      expect(doc).toBeDefined();

      const details = JSON.parse(doc.details);
      expect(details.markupPct).toBe(5);
      expect(details.markupAmountCents).toBe(3000); // 5% of (1000 - 400) = 30 DZD = 3000 cents
      expect(details.effectiveTotalCents).toBe(103000); // 1030 DZD
      expect(doc.amount).toBe(1030);

      const cust = db
        .prepare('SELECT currentDebtCents, currentDebt FROM customers WHERE id = ?')
        .get(testCustomerId);
      expect(cust.currentDebtCents).toBe(63000); // 630 DZD
      expect(cust.currentDebt).toBe(630);

      const mkpLedger = db
        .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'CreditMarkup'")
        .get(doc.id);
      expect(mkpLedger).toBeDefined();
      expect(mkpLedger.credit).toBe(30);
    });

    it('full invoice cancellation reverses the markup line and the customer debt atomically', async () => {
      const shiftsRepo = new ShiftsRepository(db);
      const shiftId = 'SHIFT-TEST-' + Date.now();
      let shift = shiftsRepo.findOpenShiftForCashier(1);
      if (!shift) {
        shiftsRepo.openShift(shiftId, 1, 10000, new Date().toISOString());
        shift = shiftsRepo.findById(shiftId);
      }

      const idempotencyKey = 'IDEM-MKP-CANCEL-' + Date.now();
      const res = await request(app)
        .post('/api/checkout')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          cart: [{ id: testProductId, qty: 1 }],
          paymentMethod: 'credit',
          customerId: testCustomerId,
          amountPaid: 400,
          amountPaidCents: 40000,
          idempotencyKey,
          creditMarkupPct: 20,
        });

      expect(res.status).toBe(200);
      const doc = db
        .prepare('SELECT * FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);

      // Verify customer has 630 DZD debt
      let cust = db
        .prepare('SELECT currentDebtCents FROM customers WHERE id = ?')
        .get(testCustomerId);
      expect(cust.currentDebtCents).toBe(63000);

      // Now cancel the invoice
      const cancelRes = await request(app)
        .post(`/api/invoices/${doc.id}/cancel`)
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          idempotencyKey: 'CANCEL-' + idempotencyKey,
          reason: 'Customer cancelled credit order',
        });

      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.success).toBe(true);

      // Customer debt must be fully restored to 0
      cust = db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(testCustomerId);
      expect(cust.currentDebtCents).toBe(0);

      // CreditMarkup reversal entry must exist in ledger
      const cancelLedger = db
        .prepare(
          "SELECT * FROM ledger WHERE documentRef = ? AND account = 'CreditMarkup' AND debit = 30"
        )
        .get(doc.id);
      expect(cancelLedger).toBeDefined();
    });

    it('cancelSaleInvoice reverses AccountsReceivable, SalesRevenue and CreditMarkup ledger balances to 0 and restores customer debt and lifetimeValue', () => {
      const shiftsRepo = new ShiftsRepository(db);
      const shiftId = 'SHIFT-REV-' + Date.now();
      let shift = shiftsRepo.findOpenShiftForCashier(1);
      if (!shift) {
        shiftsRepo.openShift(shiftId, 1, 10000, new Date().toISOString());
        shift = shiftsRepo.findById(shiftId);
      }

      // Ensure authoritative creditMarkupPct is set to 5%
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('creditMarkupPct', '5')"
      ).run();

      // Ensure known baseline customer debt and lifetimeValue
      const initialDebtCents = 15000; // 150 DZD
      const initialLtv = 500; // 500 DZD
      db.prepare(
        `
        UPDATE customers 
        SET currentDebtCents = ?, currentDebt = ?, creditBalanceCents = 0, creditBalance = 0, lifetimeValue = ?
        WHERE id = ?
      `
      ).run(initialDebtCents, fromCents(initialDebtCents), initialLtv, testCustomerId);

      const customerBefore = db
        .prepare('SELECT currentDebtCents, lifetimeValue FROM customers WHERE id = ?')
        .get(testCustomerId);
      expect(customerBefore.currentDebtCents).toBe(initialDebtCents);
      expect(customerBefore.lifetimeValue).toBe(initialLtv);

      // Create credit sale via real posService path
      // Product price: 1000 DZD (100000 cents). Partial payment: 400 DZD (40000 cents).
      // Unpaid principal: 600 DZD. Markup (5%): 30 DZD. Total: 1030 DZD. New debt: 630 DZD.
      const idempotencyKey = 'IDEM-REV-' + Date.now();
      const saleResult = posService.createSale(
        {
          cart: [{ id: testProductId, qty: 1 }],
          paymentMethod: 'credit',
          customerId: testCustomerId,
          amountPaid: 400,
          amountPaidCents: 40000,
          idempotencyKey,
        },
        {
          db,
          req: { user: { id: 1, username: 'admin' }, ip: '127.0.0.1' },
          io: { emit: () => {} },
          broadcastLiveTicker: () => {},
        }
      );

      const doc = saleResult.document;
      expect(doc).toBeDefined();
      expect(doc.id).toBeDefined();

      // Verify customer debt and LTV after sale
      const customerAfterSale = db
        .prepare('SELECT currentDebtCents, lifetimeValue FROM customers WHERE id = ?')
        .get(testCustomerId);
      expect(customerAfterSale.currentDebtCents).toBe(initialDebtCents + 63000);
      expect(customerAfterSale.lifetimeValue).toBe(initialLtv + 1030);

      // Verify CreditMarkup line was created
      const mkpRow = db
        .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'CreditMarkup'")
        .get(doc.id);
      expect(mkpRow).toBeDefined();
      expect(mkpRow.credit).toBe(30);

      // Cancel the invoice using real cancelSaleInvoice in invoiceCancellationService
      let cancelResult;
      db.transaction(() => {
        cancelResult = cancelSaleInvoice(db, {
          invoiceId: doc.id,
          idempotencyKey: 'CANCEL-' + idempotencyKey,
          reason: 'Customer dispute credit order',
          actor: 'admin',
          reqUser: { id: 1, role: 'admin' },
        });
      })();

      expect(cancelResult).toBeDefined();

      // (a) Assert net balance per ledger account is 0 for AccountsReceivable, SalesRevenue AND CreditMarkup
      const accountsToCheck = ['AccountsReceivable', 'SalesRevenue', 'CreditMarkup'];
      for (const account of accountsToCheck) {
        const rows = db
          .prepare('SELECT debit, credit FROM ledger WHERE documentRef = ? AND account = ?')
          .all(doc.id, account);

        expect(rows.length).toBeGreaterThan(0);
        const totalDebit = rows.reduce((sum, r) => sum + (Number(r.debit) || 0), 0);
        const totalCredit = rows.reduce((sum, r) => sum + (Number(r.credit) || 0), 0);
        const netDifference = Math.round((totalDebit - totalCredit) * 100) / 100;
        expect(netDifference).toBe(0);
      }

      // (b) Assert customer debt and lifetimeValue return to their pre-sale values
      const customerAfterCancel = db
        .prepare('SELECT currentDebtCents, lifetimeValue FROM customers WHERE id = ?')
        .get(testCustomerId);
      expect(customerAfterCancel.currentDebtCents).toBe(initialDebtCents);
      expect(customerAfterCancel.lifetimeValue).toBe(initialLtv);
    });

    it('updating creditMarkupPct via POST /api/settings requires admin and writes an audit log', async () => {
      const res = await request(app)
        .post('/api/settings')
        .set('x-role', 'admin')
        .send({ creditMarkupPct: 8 });

      expect(res.status).toBe(200);

      const auditRow = db
        .prepare(
          "SELECT * FROM audit_logs WHERE action = 'UPDATE_CREDIT_MARKUP_SETTING' ORDER BY timestamp DESC LIMIT 1"
        )
        .get();
      expect(auditRow).toBeDefined();
      expect(auditRow.entity_id).toBe('creditMarkupPct');
      const details = JSON.parse(auditRow.details);
      expect(details.newValue).toBe(8);
    });
  });
});
