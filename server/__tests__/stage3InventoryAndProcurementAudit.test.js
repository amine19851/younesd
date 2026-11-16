const request = require('supertest');
const { app, db } = require('../index');

describe('Stage 3 Audit Fixes: Inventory, FEFO Batches, Purchases & Suppliers', () => {
  describe('1. Supplier Invoices & Payment Allocation Endpoints (/api/supplier-invoices)', () => {
    it('persists supplier invoice and items and updates paid/due status on payment allocation', async () => {
      // Create supplier
      const supRes = await request(app)
        .post('/api/suppliers')
        .set('x-test-role', 'manager')
        .send({
          id: 'SUP-STAGE3-1',
          name: 'مؤسسة التوريد الجزائري',
          phone: '0550998877',
          creditLimitCents: 50000000,
        });
      expect(supRes.status).toBe(200);

      // Create supplier invoice via /api/supplier-invoices
      const invRes = await request(app)
        .post('/api/supplier-invoices')
        .set('x-test-role', 'manager')
        .send({
          id: 'INV-PO-STAGE3-1',
          invoiceNumber: 'FAC-PO-STAGE3-1',
          supplierId: 'SUP-STAGE3-1',
          poId: 'PO-TMP-NONEXISTENT', // should not fail FK even if PO is not in purchase_orders
          date: '2026-11-16',
          dueDate: '2026-12-01',
          totalAmount: 15000,
          paidAmount: 0,
          status: 'غير مدفوعة',
          items: [
            {
              productName: 'طحين ممتاز 25 كغ',
              qty: 10,
              unitPrice: 1500,
            },
          ],
          idempotencyKey: 'idem-stage3-supinv-1',
        });

      expect(invRes.status).toBe(200);
      expect(invRes.body.success).toBe(true);
      expect(invRes.body.invoice.totalAmountCents).toBe(1500000);
      expect(invRes.body.invoice.dueAmountCents).toBe(1500000);

      // Allocate partial payment of 5000 DA via /api/supplier-invoices/:id/payment
      const payAllocRes = await request(app)
        .post('/api/supplier-invoices/INV-PO-STAGE3-1/payment')
        .set('x-test-role', 'manager')
        .send({
          invoiceId: 'INV-PO-STAGE3-1',
          supplierId: 'SUP-STAGE3-1',
          allocatedAmount: 5000,
          newPaidAmount: 5000,
          newStatus: 'دفع جزئي',
          idempotencyKey: 'idem-stage3-supinv-pay-1',
        });

      expect(payAllocRes.status).toBe(200);
      expect(payAllocRes.body.success).toBe(true);
      expect(payAllocRes.body.invoice.paidAmountCents).toBe(500000);
      expect(payAllocRes.body.invoice.dueAmountCents).toBe(1000000);
      expect(payAllocRes.body.invoice.status).toBe('دفع جزئي');
    });
  });

  describe('2. Purchase Location Parity (warehouseStock vs shopStock) & Supplier Return FEFO', () => {
    it('adds stock to warehouseStock when location="warehouse" and deducts FEFO + warehouseStock on supplier return', async () => {
      // Create product with 10 shopStock and 20 warehouseStock
      const prodRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'حليب مجفف 500غ',
          barcode: '6130003332221',
          category: 'ألبان',
          buyPrice: 400,
          sellPrice: 500,
          shopStock: 10,
          warehouseStock: 20,
          minStock: 5,
        });
      expect(prodRes.status).toBe(200);
      const productId = prodRes.body.product.id;

      // Receive purchase into warehouse with expiry batch
      const purRes = await request(app)
        .post('/api/purchase')
        .set('x-test-role', 'manager')
        .send({
          supplierId: 'SUP-STAGE3-1',
          location: 'warehouse',
          products: [
            {
              productId,
              buyPrice: 400,
              qtyAdded: 30,
              batchNumber: 'BATCH-S3-01',
              expiryDate: '2027-06-30',
              location: 'warehouse',
            },
          ],
          idempotencyKey: 'idem-stage3-pur-wh-1',
        });
      expect(purRes.status).toBe(200);

      const prodAfterPurchase = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      expect(prodAfterPurchase.shopStock).toBe(10);
      expect(prodAfterPurchase.warehouseStock).toBe(50); // 20 + 30

      // Return 10 units to supplier from warehouse
      const retRes = await request(app)
        .post('/api/suppliers/SUP-STAGE3-1/return')
        .set('x-test-role', 'manager')
        .send({
          amount: 4000,
          amountCents: 400000,
          reference: 'BR-STAGE3-01',
          location: 'warehouse',
          items: [
            {
              productId,
              qty: 10,
              buyPrice: 400,
              location: 'warehouse',
            },
          ],
          idempotencyKey: 'idem-stage3-supret-1',
        });
      expect(retRes.status).toBe(200);
      expect(retRes.body.success).toBe(true);

      const prodAfterReturn = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      expect(prodAfterReturn.warehouseStock).toBe(40); // 50 - 10

      // Verify FEFO batch was also deducted from 30 to 20 (2000 cents)
      const batchRow = db
        .prepare('SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?')
        .get(productId, 'BATCH-S3-01');
      expect(batchRow).toBeDefined();
      expect(batchRow.quantityCents).toBe(2000);
    });
  });

  describe('3. Bulk Reconciliation (/api/inventory/reconcile) Accounting & Session Audit', () => {
    it('records inventory_adjustments, double-entry ledger rows, and audit logs during bulk reconcile', async () => {
      const prodRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'معكرونة 500غ',
          barcode: '6130004443331',
          category: 'عجائن',
          buyPrice: 60,
          sellPrice: 85,
          shopStock: 20,
          warehouseStock: 10,
          minStock: 5,
        });
      const productId = prodRes.body.product.id;

      const sessionId = 'BULK-TEST-SESSION-S3';
      // Reconcile shopStock from 20 -> 15 (-5 shortage = -300 DA)
      const recRes = await request(app)
        .post('/api/inventory/reconcile')
        .set('x-test-role', 'manager')
        .send({
          sessionId,
          reason: 'جرد شهري للمحل',
          reconciliationItems: [
            {
              productId,
              shopStock: 15,
              warehouseStock: 10,
            },
          ],
        });

      expect(recRes.status).toBe(200);
      expect(recRes.body.success).toBe(true);
      expect(recRes.body.sessionId).toBe(sessionId);

      // Verify inventory_adjustments row created
      const adjRow = db
        .prepare('SELECT * FROM inventory_adjustments WHERE sessionId = ? AND productId = ?')
        .get(sessionId, productId);
      expect(adjRow).toBeDefined();
      expect(adjRow.diffShop).toBe(-5);
      expect(adjRow.valueDiff).toBe(-300);

      // Verify double-entry ledger entries created
      const docRef = `REC-${sessionId}-${productId}`;
      const ledgerRows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docRef);
      expect(ledgerRows.length).toBe(2);
      const shrinkRow = ledgerRows.find(r => r.account === 'Inventory Shrinkage');
      const invRow = ledgerRows.find(r => r.account === 'Inventory');
      expect(shrinkRow.debit).toBe(300);
      expect(invRow.credit).toBe(300);
    });
  });

  describe('4. Single Inventory Adjust Response & Product Barcode Merge Batches', () => {
    it('returns updated product on /api/inventory/adjust and syncs batches when POST /api/products updates existing barcode', async () => {
      // 1. Create product with barcode and initial batch
      const barcode = '6130001119992';
      const firstRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'جبن طري 16 قطعة',
          barcode,
          category: 'ألبان',
          buyPrice: 150,
          sellPrice: 200,
          shopStock: 10,
          warehouseStock: 0,
          expiryBatches: [{ batchNo: 'B-INIT-1', qty: 10, expiryDate: '2027-01-15' }],
        });
      expect(firstRes.status).toBe(200);
      const productId = firstRes.body.product.id;

      // 2. Call POST /api/products again with same barcode and a new batch
      const secondRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'جبن طري 16 قطعة',
          barcode,
          category: 'ألبان',
          buyPrice: 150,
          sellPrice: 200,
          shopStock: 15,
          warehouseStock: 0,
          expiryBatches: [{ batchNo: 'B-NEW-2', qty: 15, expiryDate: '2027-03-20' }],
        });
      expect(secondRes.status).toBe(200);
      expect(secondRes.body.product.id).toBe(productId);

      // Verify both batches exist in product_batches
      const batchesRes = await request(app)
        .get(`/api/products/${productId}/batches`)
        .set('x-test-role', 'manager');
      expect(batchesRes.status).toBe(200);
      expect(batchesRes.body.batches.length).toBe(2);

      // 3. Call POST /api/inventory/adjust and verify response includes success:true and product
      const adjRes = await request(app)
        .post('/api/inventory/adjust')
        .set('x-test-role', 'admin')
        .send({
          productId,
          countedShop: 22,
          countedWarehouse: 0,
          reason: 'تصحيح جرد',
          idempotencyKey: 'idem-stage3-single-adj-1',
        });
      expect(adjRes.status).toBe(200);
      expect(adjRes.body.ok).toBe(true);
      expect(adjRes.body.success).toBe(true);
      expect(adjRes.body.product).toBeDefined();
      expect(adjRes.body.product.shopStock).toBe(22);
    });
  });
});
