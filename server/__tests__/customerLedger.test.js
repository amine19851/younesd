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
});
