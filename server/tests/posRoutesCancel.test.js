const path = require('path');
const fs = require('fs');
const express = require('express');
const request = require('supertest');
const { runMigrations } = require('../migrate');

let db;
let dbDir;
let posRoutes;
let syncRoutes;

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'superpos-cancel-test-'));
  process.env.DATABASE_DIR = dbDir;

  const dbModule = require('../db');
  db = dbModule.db;

  runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

  posRoutes = require('../routes/posRoutes');
  syncRoutes = require('../routes/syncRoutes');
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dbDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('cancel invoice database structural integrity', () => {
  const invId = 'INV-1234';
  const insertDoc = db.prepare(`
    INSERT INTO documents (id, type, date, amount, status)
    VALUES (?, 'sale', '2026-09-03', 1000, 'paid')
  `);
  insertDoc.run(invId);

  const cancelInvoice = db.transaction(() => {
    const idempotencyKey = 'key-123';

    const upsertStmt = db.prepare(`
      INSERT INTO invoice_cancellations 
      (id, invoiceId, idempotencyKey, reason, cancelledBy, previousStatus, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(idempotencyKey) DO NOTHING
    `);

    const res = upsertStmt.run(
      'CXL-1',
      invId,
      idempotencyKey,
      'Test cancel',
      'test_admin',
      'paid',
      '{}'
    );

    if (res.changes === 0) {
      return { status: 409, code: 'INVOICE_ALREADY_CANCELLED' };
    }

    db.prepare(
      `
      UPDATE documents
      SET status = 'cancelled',
          cancelledAt = CURRENT_TIMESTAMP,
          cancelledBy = ?,
          cancelReason = ?,
          cancelIdempotencyKey = ?
      WHERE id = ?
    `
    ).run('test_admin', 'Test cancel', idempotencyKey, invId);

    return { status: 200 };
  });

  const res1 = cancelInvoice();
  expect(res1.status).toBe(200);

  const docAfter = db
    .prepare('SELECT status, cancelIdempotencyKey FROM documents WHERE id = ?')
    .get(invId);
  expect(docAfter.status).toBe('cancelled');
  expect(docAfter.cancelIdempotencyKey).toBe('key-123');

  const res2 = cancelInvoice();
  expect(res2.status).toBe(409);
  expect(res2.code).toBe('INVOICE_ALREADY_CANCELLED');
});

test('POST /api/invoices/:invoiceId/cancel and GET /api/sync/documents via HTTP', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', posRoutes.router);
  app.use('/api', syncRoutes);

  // Ensure user and open shift exist for Q-41 rules
  const u = db.prepare('SELECT id FROM users WHERE id = 1').get();
  if (!u) {
    db.prepare(
      `
      INSERT INTO users (id, full_name, pin_hash, password_hash, role_id, is_active, created_at)
      VALUES (1, 'Cashier 1', 'dummy_pin', NULL, 1, 1, datetime('now'))
    `
    ).run();
  }
  db.prepare(
    `
    INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at)
    VALUES ('SHIFT-HTTP-1', 1, 5000, 'open', datetime('now'))
  `
  ).run();

  const invId = 'INV-HTTP-1';
  db.prepare(
    `
    INSERT INTO documents (id, type, date, amount, status, details, metadata)
    VALUES (?, 'sale', '2026-09-03', 2500, 'posted', ?, ?)
  `
  ).run(
    invId,
    JSON.stringify({ cart: [{ id: 1, name: 'Item', qty: 1, price: 2500, cost: 2000 }] }),
    JSON.stringify({ shiftId: 'SHIFT-HTTP-1' })
  );

  // 1. Successful cancellation
  const res1 = await request(app)
    .post(`/api/invoices/${invId}/cancel`)
    .send({ idempotencyKey: 'http-key-1', reason: 'Customer changed mind' });

  expect(res1.status).toBe(200);
  expect(res1.body.success).toBe(true);
  expect(res1.body.invoice.status).toBe('cancelled');

  // 2. Idempotent duplicate cancellation with same key
  const res2 = await request(app)
    .post(`/api/invoices/${invId}/cancel`)
    .send({ idempotencyKey: 'http-key-1', reason: 'Duplicate' });

  expect(res2.status).toBe(200);
  expect(res2.body.duplicate).toBe(true);

  // 3. Validation: missing idempotencyKey
  const res3 = await request(app).post(`/api/invoices/${invId}/cancel`).send({ reason: 'No key' });

  expect(res3.status).toBe(400);

  // 4. GET /api/sync/documents
  const syncRes = await request(app).get('/api/sync/documents');

  expect(syncRes.status).toBe(200);
  expect(Array.isArray(syncRes.body.documents)).toBe(true);
  expect(syncRes.body.documents.some(d => d.id === invId)).toBe(true);

  // 5. GET /api/sync/documents with since
  const syncSinceRes = await request(app).get('/api/sync/documents?since=2026-09-01&limit=10');
  expect(syncSinceRes.status).toBe(200);

  // 6. 404 on missing invoice
  const notFoundRes = await request(app)
    .post('/api/invoices/INV-NONEXISTENT/cancel')
    .send({ idempotencyKey: 'key-404' });
  expect(notFoundRes.status).toBe(404);

  // 7. 400 on cancelling non-sale invoice
  const purchaseId = 'PO-HTTP-1';
  db.prepare(
    `
    INSERT INTO documents (id, type, date, amount, status)
    VALUES (?, 'purchase', '2026-09-03', 1000, 'received')
  `
  ).run(purchaseId);

  const nonSaleRes = await request(app)
    .post(`/api/invoices/${purchaseId}/cancel`)
    .send({ idempotencyKey: 'key-non-sale' });
  expect(nonSaleRes.status).toBe(400);
});
