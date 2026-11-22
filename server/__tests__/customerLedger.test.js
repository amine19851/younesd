const request = require('supertest');
const { app, db } = require('../index');

describe('Customer Ledger & Payments', () => {
  let adminToken;
  let testCustomer;

  beforeAll(async () => {
    const jwt = require('jsonwebtoken');
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret',
      { expiresIn: '1h' }
    );
  });

  beforeEach(() => {
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();

    // Create initial customer and an initial debt ledger entry so reconcile works
    testCustomer = db
      .prepare(
        "INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit) VALUES ('Ledger Test', '123', 50, 5000, 1000) RETURNING *"
      )
      .get();

    const docId = 'DOC-INIT';
    db.prepare(
      'INSERT INTO documents (id, type, date, amount, amountCents, status, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      docId,
      'credit_sale',
      new Date().toISOString(),
      50,
      5000,
      'posted',
      JSON.stringify({ customerId: testCustomer.id })
    );

    db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('LED-INIT', new Date().toISOString(), 'AccountsReceivable', 50, 0, 5000, 0, docId);
  });

  test('Overpayment accurately applies surplus to creditBalanceCents and resets currentDebtCents', async () => {
    const paymentReq = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 7000,
        idempotencyKey: 'test-pay-1',
      });

    expect(paymentReq.statusCode).toBe(200);
    expect(paymentReq.body.success).toBe(true);

    const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(updatedCustomer.currentDebtCents).toBe(0);
    expect(updatedCustomer.creditBalanceCents).toBe(2000);

    const reconcileReq = await request(app)
      .get(`/api/customers/${testCustomer.id}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(reconcileReq.statusCode).toBe(200);
    expect(reconcileReq.body.reconciled).toBe(true);
    expect(reconcileReq.body.calculated.debtCents).toBe(0);
    expect(reconcileReq.body.calculated.creditCents).toBe(2000);
  });

  test('Exact payment resets currentDebtCents to 0', async () => {
    const paymentReq = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 5000,
        idempotencyKey: 'test-pay-2',
      });

    expect(paymentReq.statusCode).toBe(200);

    const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(updatedCustomer.currentDebtCents).toBe(0);
    expect(updatedCustomer.creditBalanceCents || 0).toBe(0);

    const reconcileReq = await request(app)
      .get(`/api/customers/${testCustomer.id}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(reconcileReq.body.reconciled).toBe(true);
  });

  test('DELETE /api/customers/:id rejects deletion when customer has debt or credit balance', async () => {
    // testCustomer has debt 5000 cents
    const delRes = await request(app)
      .delete(`/api/customers/${testCustomer.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(delRes.statusCode).toBe(400);
    expect(delRes.body.code).toBe('CUSTOMER_HAS_BALANCE');

    // Customer still exists
    const checkCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(checkCust).toBeDefined();
  });

  test('DELETE /api/customers/:id archives customer with transaction history when debt is zero', async () => {
    // Clear debt
    db.prepare('UPDATE customers SET currentDebtCents = 0, currentDebt = 0 WHERE id = ?').run(
      testCustomer.id
    );

    const delRes = await request(app)
      .delete(`/api/customers/${testCustomer.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(delRes.statusCode).toBe(200);
    expect(delRes.body.archived).toBe(true);

    // Customer record is preserved with status='archived'
    const archivedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(archivedCust).toBeDefined();
    expect(archivedCust.status).toBe('archived');
  });

  test('DELETE /api/customers/:id physically deletes fresh customer without history or balance', async () => {
    const freshCust = db
      .prepare(
        "INSERT INTO customers (name, phone, currentDebtCents) VALUES ('Fresh User', '999', 0) RETURNING *"
      )
      .get();

    const delRes = await request(app)
      .delete(`/api/customers/${freshCust.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(delRes.statusCode).toBe(200);
    expect(delRes.body.archived).toBe(false);

    const check = db.prepare('SELECT * FROM customers WHERE id = ?').get(freshCust.id);
    expect(check).toBeUndefined();
  });

  test('POST /api/customers persists creditLimitCents accurately matching creditLimit', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Credit Limit Test Customer',
        phone: '0555998877',
        creditLimit: 25000,
        debt: 0,
      });

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);

    const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(res.body.customer.id);
    expect(created.creditLimit).toBe(25000);
    expect(created.creditLimitCents).toBe(2500000);
  });

  test('POST /api/customers handles zero credit limit correctly', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Zero Credit Customer',
        creditLimit: 0,
        debt: 0,
      });

    expect(res.statusCode).toBe(200);
    const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(res.body.customer.id);
    expect(created.creditLimit).toBe(0);
    expect(created.creditLimitCents).toBe(0);
  });

  test('POST /api/customers rejects negative creditLimit or debt', async () => {
    const res1 = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Negative Credit Customer',
        creditLimit: -5000,
      });
    expect(res1.statusCode).toBe(400);

    const res2 = await request(app)
      .post('/api/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Negative Debt Customer',
        debt: -1000,
      });
    expect(res2.statusCode).toBe(400);
  });

  test('POST /api/customers/:id/payment returns 404 with CUSTOMER_NOT_FOUND when customer does not exist', async () => {
    const res = await request(app)
      .post('/api/customers/999999/payment')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 1000,
        idempotencyKey: 'test-pay-notfound-1',
      });

    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('CUSTOMER_NOT_FOUND');
    expect(res.body.error).toBe('Customer not found');
  });

  test('POST /api/customers/:id/payment generates unique LED-PAY-* ledger entries without collision', async () => {
    const res1 = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 1000,
        idempotencyKey: 'test-pay-unique-1',
      });
    expect(res1.statusCode).toBe(200);

    const res2 = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 1000,
        idempotencyKey: 'test-pay-unique-2',
      });
    expect(res2.statusCode).toBe(200);

    const ledgerEntries = db
      .prepare("SELECT id FROM ledger WHERE id LIKE 'LED-PAY-%' ORDER BY id ASC")
      .all();
    expect(ledgerEntries.length).toBe(4); // 2 entries per payment (Cash + AR)
    const uniqueIds = new Set(ledgerEntries.map(e => e.id));
    expect(uniqueIds.size).toBe(4);
  });

  test('PUT /api/customers/:id rejects modifying an archived customer', async () => {
    // Archive customer
    db.prepare("UPDATE customers SET status = 'archived' WHERE id = ?").run(testCustomer.id);

    const updateRes = await request(app)
      .put(`/api/customers/${testCustomer.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Should Not Update',
      });

    expect(updateRes.statusCode).toBe(400);
    expect(updateRes.body.code).toBe('CUSTOMER_ARCHIVED');
  });

  test('GET /api/customers/:id/ledger and reconcile support string metadata customerId', async () => {
    // Insert document where customerId in metadata is a string
    const stringDocId = 'DOC-STR-METADATA';
    db.prepare(
      'INSERT INTO documents (id, type, date, amount, amountCents, status, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      stringDocId,
      'credit_sale',
      new Date().toISOString(),
      20,
      2000,
      'posted',
      JSON.stringify({ customerId: String(testCustomer.id) })
    );

    db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('LED-STR-1', new Date().toISOString(), 'AccountsReceivable', 20, 0, 2000, 0, stringDocId);

    const ledgerRes = await request(app)
      .get(`/api/customers/${testCustomer.id}/ledger`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(ledgerRes.statusCode).toBe(200);
    const hasStringEntry = ledgerRes.body.some(e => e.documentRef === stringDocId);
    expect(hasStringEntry).toBe(true);

    const reconcileRes = await request(app)
      .get(`/api/customers/${testCustomer.id}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(reconcileRes.statusCode).toBe(200);
    expect(reconcileRes.body.calculated.debtCents).toBe(7000); // 5000 initial + 2000 string metadata
  });
});
