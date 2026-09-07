const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const jwt = require('jsonwebtoken');

describe('Supplier Purchases Link', () => {
  let token;
  let supplierId = 'SUP-TEST-123';

  beforeAll(() => {
    token = jwt.sign({ id: 'admin', role: 'admin' }, process.env.JWT_SECRET || 'testsecret');
  });

  beforeEach(() => {
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM products').run();

    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      supplierId,
      'Test Vendor Co',
      0
    );

    db.prepare(
      `
      INSERT INTO products (id, name, buyPrice, sellPrice, shopStock)
      VALUES (?, ?, ?, ?, ?)
    `
    ).run(1, 'Item 1', 10, 15, 0);
  });

  it('updates supplier balance and sets ledger description when supplierId is provided', async () => {
    const res = await request(app)
      .post('/api/purchase')
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: 'test-purchase-link-1',
        supplierId: supplierId,
        products: [{ id: 1, qtyAdded: 50, buyPrice: 10.25 }],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.document).toBeDefined();
    const docId = res.body.document.id;

    const supplierRow = db
      .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
      .get(supplierId);
    expect(supplierRow.balanceCents).toBe(51300);

    const doc = db.prepare('SELECT metadata FROM documents WHERE id = ?').get(docId);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: supplierId });

    const apLedger = db
      .prepare('SELECT description FROM ledger WHERE documentRef = ? AND account = ?')
      .get(docId, 'AccountsPayable');
    expect(apLedger.description).toContain('Test Vendor Co');
  });
});
