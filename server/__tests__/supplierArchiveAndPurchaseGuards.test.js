import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-supplier-guards-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Wave 19: Supplier Archive & Purchase Security Guards', () => {
  let testServer;
  let baseUrl;
  let adminToken;

  beforeAll(async () => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    adminToken = jwt.sign(
      { uid: 1, username: 'admin_audit', role: 'admin' },
      process.env.JWT_SECRET
    );
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      db.close();
    } catch {
      /* ignore */
    }
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM audit_logs').run();
    try {
      db.prepare('DELETE FROM document_items').run();
    } catch {
      // ignore if table does not exist
    }
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM suppliers').run();
    try {
      db.prepare('DELETE FROM product_batches').run();
    } catch {
      // ignore
    }
    db.prepare('DELETE FROM products').run();
  });

  describe('1. Supplier Archive Guard (PATCH /api/suppliers/:id/archive)', () => {
    it('blocks archiving when supplier has non-zero balance and force is false', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
      ).run('sup_debt', 'Supplier With Debt', 55000, 0);

      const res = await fetch(`${baseUrl}/api/suppliers/sup_debt/archive`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({}),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('ACTIVE_BALANCE_NOT_ALLOWED');
      expect(body.balanceCents).toBe(55000);

      // Verify supplier was not archived
      const sup = db.prepare('SELECT isArchived FROM suppliers WHERE id = ?').get('sup_debt');
      expect(sup.isArchived).toBe(0);
    });

    it('allows archiving with force: true and logs audit event', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
      ).run('sup_forced', 'Supplier Forced Archive', 25000, 0);

      const res = await fetch(`${baseUrl}/api/suppliers/sup_forced/archive`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ force: true }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      // Verify supplier is now archived
      const sup = db.prepare('SELECT isArchived FROM suppliers WHERE id = ?').get('sup_forced');
      expect(sup.isArchived).toBe(1);

      // Verify audit log
      const audit = db
        .prepare("SELECT * FROM audit_logs WHERE action = 'SUPPLIER_ARCHIVE_ACTIVE_BALANCE'")
        .get();
      expect(audit).toBeDefined();
      expect(audit.entity_id).toBe('sup_forced');
      const details = JSON.parse(audit.details);
      expect(details.balanceCents).toBe(25000);
      expect(details.force).toBe(true);
    });

    it('allows archiving normally when balance is 0 without force flag', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
      ).run('sup_zero', 'Zero Balance Supplier', 0, 0);

      const res = await fetch(`${baseUrl}/api/suppliers/sup_zero/archive`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      const sup = db.prepare('SELECT isArchived FROM suppliers WHERE id = ?').get('sup_zero');
      expect(sup.isArchived).toBe(1);
    });
  });

  describe('2. Purchase Invoices Supplier Guards (POST /api/purchase)', () => {
    let testProductId;

    beforeEach(() => {
      testProductId = db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock)
           VALUES ('Test Product', 'BAR-TEST-1', 10, 20, 1000, 2000, 50, 0)`
        )
        .run().lastInsertRowid;
    });

    it('rejects purchase for archived supplier (isArchived = 1)', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
      ).run('sup_archived', 'Archived Supplier Corp', 0, 1);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-archived-1',
          supplierId: 'sup_archived',
          products: [{ id: testProductId, qtyAdded: 10, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('SUPPLIER_ARCHIVED');
    });

    it('rejects purchase for non-existent supplier', async () => {
      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-notfound-1',
          supplierId: 'sup_ghost',
          products: [{ id: testProductId, qtyAdded: 10, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('SUPPLIER_NOT_FOUND');
    });

    it('rejects purchase when order exceeds creditLimitCents and allowOverCreditLimit is omitted', async () => {
      // Credit limit: 50,000 cents (500 DZD). Current balance: 40,000 cents (400 DZD).
      // Order: 20 units * 10 DZD = 200 DZD (20,000 cents). Total would be 60,000 > 50,000.
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived) VALUES (?, ?, ?, ?, ?)'
      ).run('sup_limit', 'Limited Credit Supplier', 40000, 50000, 0);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-limit-1',
          supplierId: 'sup_limit',
          products: [{ id: testProductId, qtyAdded: 20, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('SUPPLIER_CREDIT_LIMIT_EXCEEDED');
      expect(body.error).toContain('تجاوز الحد الائتماني');

      // Ensure no balance change or document created
      const sup = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('sup_limit');
      expect(sup.balanceCents).toBe(40000);
    });

    it('allows purchase exceeding creditLimitCents when allowOverCreditLimit: true', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived) VALUES (?, ?, ?, ?, ?)'
      ).run('sup_limit_override', 'Limited Credit Override', 40000, 50000, 0);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-limit-override-1',
          supplierId: 'sup_limit_override',
          allowOverCreditLimit: true,
          products: [{ id: testProductId, qtyAdded: 20, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.document).toBeDefined();

      // Ensure balance was updated: 40000 + 20000 = 60000 cents
      const sup = db
        .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
        .get('sup_limit_override');
      expect(sup.balanceCents).toBe(60000);
    });

    it('rejects purchase when creditLimitCents is 0 (strictly zero credit allowed)', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived) VALUES (?, ?, ?, ?, ?)'
      ).run('sup_zero_limit', 'Strict Zero Credit Supplier', 0, 0, 0);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-zero-limit-1',
          supplierId: 'sup_zero_limit',
          products: [{ id: testProductId, qtyAdded: 10, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('SUPPLIER_CREDIT_LIMIT_EXCEEDED');
    });

    it('records supplierInvoiceId in document metadata when provided', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived) VALUES (?, ?, ?, ?, ?)'
      ).run('sup_meta_test', 'Metadata Test Supplier', 0, 50000000, 0);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-meta-inv-1',
          supplierId: 'sup_meta_test',
          supplierInvoiceId: 'INV-TEST-999',
          products: [{ id: testProductId, qtyAdded: 5, buyPrice: 10 }],
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.document).toBeDefined();

      const docRow = db
        .prepare('SELECT metadata FROM documents WHERE id = ?')
        .get(body.document.id);
      expect(docRow).toBeDefined();
      const meta = JSON.parse(docRow.metadata || '{}');
      expect(meta.supplierInvoiceId).toBe('INV-TEST-999');
      expect(meta.supplierId).toBe('sup_meta_test');
    });

    it('synchronizes products.expiryBatches mirror when batchNumber and expiryDate are provided', async () => {
      db.prepare(
        'INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived) VALUES (?, ?, ?, ?, ?)'
      ).run('sup_batch_test', 'Batch Test Supplier', 0, 50000000, 0);

      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          idempotencyKey: 'pur-guard-batch-sync-1',
          supplierId: 'sup_batch_test',
          products: [
            {
              id: testProductId,
              qtyAdded: 15,
              buyPrice: 10,
              batchNumber: 'LOT-EXP-2027',
              expiryDate: '2027-12-31',
              location: 'shop',
            },
          ],
        }),
      });

      expect(res.status).toBe(200);

      // Verify product_batches table row was created
      const batchRow = db
        .prepare('SELECT * FROM product_batches WHERE productId = ? AND batchNumber = ?')
        .get(testProductId, 'LOT-EXP-2027');
      expect(batchRow).toBeDefined();
      expect(batchRow.quantityCents).toBe(1500);

      // Verify products.expiryBatches mirror was synchronized via fefoService
      const prodRow = db
        .prepare('SELECT expiryBatches FROM products WHERE id = ?')
        .get(testProductId);
      expect(prodRow.expiryBatches).toBeDefined();
      const batches = JSON.parse(prodRow.expiryBatches || '[]');
      expect(batches.length).toBeGreaterThanOrEqual(1);
      const foundBatch = batches.find(b => b.batchNo === 'LOT-EXP-2027');
      expect(foundBatch).toBeDefined();
      expect(foundBatch.qty).toBe(15);
      expect(foundBatch.expiryDate).toBe('2027-12-31');
    });
  });

  describe('4. Supplier Update Security Guard (PUT /api/suppliers/:id - SEC-PUR-12)', () => {
    it('returns HTTP 404 when attempting to update a non-existent supplier', async () => {
      const res = await fetch(`${baseUrl}/api/suppliers/non_existent_supplier_999`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: 'Name Update',
        }),
      });

      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.code).toBe('SUPPLIER_NOT_FOUND');
    });

    it('returns HTTP 200 and updates successfully when supplier exists', async () => {
      db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
        'sup_exist_1',
        'Old Name',
        0
      );

      const res = await fetch(`${baseUrl}/api/suppliers/sup_exist_1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: 'New Name',
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.supplier.name).toBe('New Name');
    });
  });
});
