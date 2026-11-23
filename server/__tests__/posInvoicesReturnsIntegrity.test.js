const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Sales Invoices & Returns Integrity & Indexing (Phase 1)', () => {
  beforeAll(() => {
    // Ensure roles & users exist
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (2, 'cashier', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, created_at) VALUES (1, 'Admin User', 'hash', 1, '2026-01-01T00:00:00Z')`
    ).run();

    // Insert test product
    db.prepare(
      `INSERT OR IGNORE INTO products (id, name, sellPrice, buyPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
       VALUES (101, 'حليب معقم 1 لتر', 120, 100, 10000, 12000, 50, 0)`
    ).run();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM invoice_cancellations').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM shifts').run();
  });

  it('1. verifies expression index idx_documents_return_orig exists and is used by query planner', () => {
    const indexes = db.prepare(`PRAGMA index_list('documents')`).all();
    const hasReturnIndex = indexes.some(idx => idx.name === 'idx_documents_return_orig');
    expect(hasReturnIndex).toBe(true);

    const hasTypeStatusIndex = indexes.some(idx => idx.name === 'idx_documents_type_status_date');
    expect(hasTypeStatusIndex).toBe(true);

    // Verify EXPLAIN QUERY PLAN uses the index
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, status, amount, amountCents, details, metadata
         FROM documents
         WHERE type = 'return' AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?`
      )
      .all('DOC-SALE-TEST');

    const planDetail = plan.map(p => p.detail).join('; ');
    expect(planDetail).toContain('idx_documents_return_orig');
  });

  it('2. executes return on sale invoice and supports idempotency replay', async () => {
    // Open a shift first
    const shiftRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ openingFloatCents: 500000 });
    expect(shiftRes.body.shiftId).toBeDefined();

    // Create a sale document via checkout
    const checkoutRes = await request(app)
      .post('/api/checkout')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        cart: [{ id: 101, qty: 2, price: 120, cost: 100, isScale: false, subtotal: 240 }],
        amountPaid: 240,
        paymentMethod: 'cash',
        idempotencyKey: 'test-chk-p1-001',
      });
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutRes.body.document.id;

    // Return 1 item
    const idempotencyKey = 'idem-return-p1-001';
    const returnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: saleId,
        idempotencyKey,
        refundMethod: 'cash',
        reason: 'defective',
        items: [{ productId: 101, returnQty: 1 }],
      });

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.success).toBe(true);
    const returnDocId = returnRes.body.document?.id;
    expect(returnDocId).toBeDefined();

    // Replay same return request with same idempotency key -> duplicate: true
    const replayRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: saleId,
        idempotencyKey,
        refundMethod: 'cash',
        reason: 'defective',
        items: [{ productId: 101, returnQty: 1 }],
      });

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.duplicate).toBe(true);
    expect(replayRes.body.document?.id).toBe(returnDocId);
  });

  it('3. rejects return exceeding remaining purchased quantity', async () => {
    const saleId = 'DOC-SALE-P1-002';
    db.prepare(
      `INSERT INTO documents (id, type, status, amount, amountCents, date, details, metadata)
       VALUES (?, 'sale', 'posted', 120, 12000, datetime('now'), ?, ?)`
    ).run(
      saleId,
      JSON.stringify({
        cart: [{ productId: 101, name: 'حليب معقم', price: 120, qty: 1, lineTotal: 120 }],
      }),
      JSON.stringify({ paymentMethod: 'cash' })
    );

    const overReturnRes = await request(app)
      .post('/api/returns')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        originalDocId: saleId,
        idempotencyKey: 'idem-return-p1-over',
        refundMethod: 'cash',
        reason: 'defective',
        items: [{ productId: 101, returnQty: 5 }],
      });

    expect(overReturnRes.status).toBe(400);
    expect(overReturnRes.body.error).toContain('Cannot return more than sold');
  });

  it('4. prevents cancelling sale invoice when active return document exists (INVOICE_HAS_RETURNS)', async () => {
    // Open a shift
    const shiftRes = await request(app)
      .post('/api/shifts/open')
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({ openingFloatCents: 500000 });
    const shiftId = shiftRes.body.shiftId;

    const saleId = 'DOC-SALE-P1-003';
    db.prepare(
      `INSERT INTO documents (id, type, status, amount, amountCents, date, details, metadata)
       VALUES (?, 'sale', 'posted', 240, 24000, datetime('now'), ?, ?)`
    ).run(
      saleId,
      JSON.stringify({
        cart: [{ productId: 101, name: 'حليب معقم', price: 120, qty: 2, lineTotal: 240 }],
      }),
      JSON.stringify({ shiftId, paymentMethod: 'cash' })
    );

    // Create an active return document linked to this sale
    db.prepare(
      `INSERT INTO documents (id, type, status, amount, amountCents, date, details, metadata)
       VALUES ('DOC-RET-P1-003', 'return', 'posted', -120, -12000, datetime('now'), ?, ?)`
    ).run(
      JSON.stringify({ originalDocId: saleId, items: [{ productId: 101, returnQty: 1 }] }),
      JSON.stringify({ shiftId })
    );

    // Attempt to cancel the sale invoice
    const cancelRes = await request(app)
      .post(`/api/invoices/${saleId}/cancel`)
      .set('x-test-role', 'admin')
      .set('x-test-uid', '1')
      .send({
        idempotencyKey: 'idem-cancel-p1-003',
        reason: 'زبون تراجع عن الشراء',
      });

    expect(cancelRes.status).toBe(409);
    expect(cancelRes.body.code).toBe('INVOICE_HAS_RETURNS');
  });
});
