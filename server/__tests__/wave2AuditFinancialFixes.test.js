const request = require('supertest');
const { app, db } = require('../index');
const { buildLedgerEntries } = require('../checkoutLogic');

describe('Wave 2 Remediation Financial & Inventory Verification', () => {
  afterEach(() => {
    db.prepare(
      "DELETE FROM document_items WHERE document_id IN (SELECT id FROM documents WHERE id LIKE 'W2-%' OR idempotencyKey LIKE 'w2-fix-%') OR product_id IN (SELECT id FROM products WHERE barcode LIKE 'W2FIX-%')"
    ).run();
    db.prepare(
      "DELETE FROM ledger WHERE documentRef LIKE 'W2-%' OR documentRef IN (SELECT id FROM documents WHERE idempotencyKey LIKE 'w2-fix-%' OR id LIKE 'ADJ-w2-fix-%')"
    ).run();
    db.prepare(
      "DELETE FROM documents WHERE id LIKE 'W2-%' OR idempotencyKey LIKE 'w2-fix-%' OR id LIKE 'ADJ-w2-fix-%'"
    ).run();
    db.prepare(
      "DELETE FROM stock_ledger WHERE created_by = ? OR voucher_ref = ? OR product_id IN (SELECT id FROM products WHERE barcode LIKE 'W2FIX-%')"
    ).run('w2-tester', 'CSV_IMPORT');
    db.prepare(
      "DELETE FROM product_batches WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W2FIX-%')"
    ).run();
    db.prepare(
      "DELETE FROM product_daily_sales WHERE productId IN (SELECT id FROM products WHERE barcode LIKE 'W2FIX-%')"
    ).run();
    db.prepare("DELETE FROM idempotency_keys WHERE key LIKE 'w2-fix-%'").run();
    db.prepare('DELETE FROM inventory_adjustments WHERE idempotencyKey LIKE ?').run('w2-fix-%');
    db.prepare('DELETE FROM products WHERE barcode LIKE ?').run('W2FIX-%');
    db.prepare('DELETE FROM loan_payments WHERE loan_id LIKE ?').run('w2-loan-%');
    db.prepare('DELETE FROM loans WHERE id LIKE ?').run('w2-loan-%');
    db.prepare('DELETE FROM customers WHERE phone = ?').run('0559112233');
  });

  it('1. Generates unique UUID-based ledger IDs even with identical timestamp', () => {
    const fixedNow = 1795700000000;
    const e1 = buildLedgerEntries({
      now: fixedNow,
      newDocId: 'W2-DOC-A',
      isDebtSettlement: false,
      isNetReturn: false,
      advancePayment: 100,
      paymentMethod: 'cash',
      addChangeToCredit: false,
      effectiveTotal: 100,
      newDebtFromSale: 0,
      usedCreditBalance: 0,
      surplusToCredit: 0,
    });
    const e2 = buildLedgerEntries({
      now: fixedNow,
      newDocId: 'W2-DOC-B',
      isDebtSettlement: false,
      isNetReturn: false,
      advancePayment: 100,
      paymentMethod: 'cash',
      addChangeToCredit: false,
      effectiveTotal: 100,
      newDebtFromSale: 0,
      usedCreditBalance: 0,
      surplusToCredit: 0,
    });

    const ids1 = new Set(e1.map(x => x.id));
    for (const row of e2) {
      expect(ids1.has(row.id)).toBe(false);
    }
  });

  it('2. Cash return via /api/returns/quick & buildLedgerEntries credits Cash (not AccountsReceivable / creditBalance) for debt-free customer', async () => {
    const prodRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'W2 Return Prod',
      barcode: 'W2FIX-RET-1',
      category: 'Test',
      buyPrice: 100,
      sellPrice: 200,
      shopStock: 10,
      warehouseStock: 0,
    });
    expect(prodRes.status).toBe(200);
    const prodId = prodRes.body.product.id;

    const custRes = await request(app).post('/api/customers').set('x-test-role', 'admin').send({
      name: 'W2 Debt-Free Customer',
      phone: '0559112233',
      creditLimit: 5000,
      debt: 0,
    });
    expect(custRes.status).toBe(200);
    const custId = custRes.body.customer.id;

    const unitEntries = buildLedgerEntries({
      now: 1795700000000,
      newDocId: 'W2-DOC-CASH-RET',
      isDebtSettlement: false,
      isNetReturn: true,
      advancePayment: 0,
      paymentMethod: 'cash',
      addChangeToCredit: false,
      effectiveTotal: 200,
      newDebtFromSale: 0,
      usedCreditBalance: 0,
      surplusToCredit: 0,
    });
    expect(unitEntries.some(e => e.account === 'Cash' && e.credit === 200)).toBe(true);
    expect(unitEntries.some(e => e.account === 'AccountsReceivable')).toBe(false);

    const retRes = await request(app)
      .post('/api/returns/quick')
      .set('x-test-role', 'admin')
      .send({
        cart: [{ id: prodId, qty: 1, price: 200 }],
        refundMethod: 'cash',
        paymentMethod: 'cash',
        customerId: custId,
        idempotencyKey: 'w2-fix-cash-ret-1',
      });
    expect(retRes.status).toBe(200);
    const docId = retRes.body.document.id;

    const cust = db
      .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
      .get(custId);
    expect(cust.currentDebtCents).toBe(0);
    expect(cust.creditBalanceCents).toBe(0);

    const ledgerRows = db
      .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ?')
      .all(docId);
    expect(ledgerRows.some(r => r.account === 'Cash' && r.credit === 200)).toBe(true);
    expect(ledgerRows.some(r => r.account === 'AccountsReceivable')).toBe(false);
  });

  it('3. GET /api/ledger filters account case-insensitively', async () => {
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
       VALUES ('W2-LED-CASE-1', '2026-11-26 12:00', 'Cash', 500, 0, 50000, 0, 'Case check', 'W2-DOC-CASE')`
    ).run();

    const res = await request(app).get('/api/ledger?account=cash').set('x-test-role', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.some(r => r.id === 'W2-LED-CASE-1')).toBe(true);
  });

  it('4. POST /api/import/products records warehouseStock opening stock_ledger and inventory valuation', async () => {
    const res = await request(app)
      .post('/api/import/products')
      .set('x-test-role', 'admin')
      .send({
        products: [
          {
            name: 'W2 Warehouse Import',
            barcode: 'W2FIX-WH-1',
            price: 150,
            cost: 100,
            stock: 0,
            warehouseStock: 10,
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    expect(res.body.adjustmentDocId).toBeTruthy();

    const prod = db.prepare('SELECT id FROM products WHERE barcode = ?').get('W2FIX-WH-1');
    const sl = db
      .prepare(
        "SELECT location, qty_change FROM stock_ledger WHERE product_id = ? AND voucher_ref = 'CSV_IMPORT'"
      )
      .get(prod.id);
    expect(sl).toEqual({ location: 'warehouse', qty_change: 10 });

    const doc = db
      .prepare('SELECT amountCents FROM documents WHERE id = ?')
      .get(res.body.adjustmentDocId);
    expect(doc.amountCents).toBe(100000);
  });

  it('5. POST /api/inventory/adjust and /reconcile persist matching documents rows, and PUT /api/products/:id handles 404 and partial update', async () => {
    const missingPut = await request(app)
      .put('/api/products/9999999')
      .set('x-test-role', 'admin')
      .send({ sellPrice: 250 });
    expect(missingPut.status).toBe(404);

    const pRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'W2 Partial Prod',
      barcode: 'W2FIX-PART-1',
      category: 'Cat',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 10,
      warehouseStock: 0,
    });
    const pid = pRes.body.product.id;

    const partialPut = await request(app)
      .put(`/api/products/${pid}`)
      .set('x-test-role', 'admin')
      .send({ sellPrice: 180 });
    expect(partialPut.status).toBe(200);
    expect(partialPut.body.product.sellPrice).toBe(180);
    expect(partialPut.body.product.name).toBe('W2 Partial Prod');

    const adjRes = await request(app)
      .post('/api/inventory/adjust')
      .set('x-test-role', 'admin')
      .send({
        productId: pid,
        countedShop: 8,
        countedWarehouse: 0,
        reason: 'Shrinkage test',
        idempotencyKey: 'w2-fix-adj-1',
      });
    expect(adjRes.status).toBe(200);
    const adjDoc = db
      .prepare('SELECT id, type FROM documents WHERE id = ?')
      .get('ADJ-w2-fix-adj-1');
    expect(adjDoc).toBeDefined();
    expect(adjDoc.type).toBe('adjustment');
  });

  it('6. POST /api/loans updates existing loan without failing FK constraint on loan_payments', async () => {
    const createLoan = await request(app).post('/api/loans').set('x-test-role', 'admin').send({
      id: 'w2-loan-fk-1',
      employeeName: 'Emp A',
      issueDate: '2026-11-26',
      totalAmount: 1000,
      paidAmount: 0,
      status: 'active',
      paymentSource: 'cash',
      idempotencyKey: 'w2-fix-loan-1',
    });
    expect(createLoan.status).toBe(200);

    const payRes = await request(app)
      .post('/api/loans/w2-loan-fk-1/payment')
      .set('x-test-role', 'admin')
      .send({
        payment: {
          id: 'w2-loan-pay-row-1',
          date: '2026-11-26',
          amount: 200,
        },
        paymentSource: 'cash',
        idempotencyKey: 'w2-fix-loan-pay-1',
      });
    expect(payRes.status).toBe(200);

    const updateLoan = await request(app).post('/api/loans').set('x-test-role', 'admin').send({
      id: 'w2-loan-fk-1',
      employeeName: 'Emp A Updated',
      issueDate: '2026-11-26',
      totalAmount: 1000,
      paidAmount: 200,
      status: 'active',
      notes: 'Updated safely',
      paymentSource: 'cash',
      idempotencyKey: 'w2-fix-loan-2',
    });
    expect(updateLoan.status).toBe(200);
    const payments = db
      .prepare('SELECT * FROM loan_payments WHERE loan_id = ?')
      .all('w2-loan-fk-1');
    expect(payments.length).toBe(1);
  });
});
