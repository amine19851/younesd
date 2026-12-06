import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ocr-wave2-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_wave2_ocr_test_secret_at_least_24';

let app;
let db;
const { runIntegrityChecks } = require('../services/integrityCheck');

describe('OCR Wave 2 Accounting Integrity (PO Persistence, TVA, Timbre, Discount & Balanced GL)', () => {
  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;
    db = serverModule.default.db;
  });

  afterAll(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM supplier_invoice_items').run();
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM suppliers').run();
  });

  it('persists PO -> Purchase (with TVA/Timbre/Discount) -> SupplierInvoice with balanced double-entry ledger & exact supplier balance', async () => {
    const supId = 'SUP-WAVE2-01';
    db.prepare('INSERT INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)').run(
      supId,
      'مورد الجملة التجريبي',
      'active'
    );

    const prodRes = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, category)
         VALUES (?, ?, 1000, 1300, 100000, 130000, 0, 0, 'عام')`
      )
      .run('منتج اختبار الفواتير', 'W2-OCR-001');
    const productId = Number(prodRes.lastInsertRowid);

    const poId = 'PO-OCR-STABLE-001';
    const invId = `INV-${poId}`;
    // 10 * 1000 = 10000 HT - 500 discount + 1805 TVA + 100 Timbre = 11405 TTC
    const totalTTC = 11405;

    const poRes = await request(app)
      .post('/api/purchase-orders')
      .set('x-test-role', 'admin')
      .send({
        id: poId,
        supplierId: supId,
        date: '2026-11-29',
        status: 'مستلم',
        totalAmount: totalTTC,
        orderNumber: 'FAC-2026-55',
        supplierName: 'مورد الجملة التجريبي',
        items: [
          {
            productId,
            productName: 'منتج اختبار الفواتير',
            qty: 10,
            unitPrice: 1000,
            total: 10000,
          },
        ],
        idempotencyKey: `PO-CREATE-${poId}`,
      });
    expect(poRes.status).toBe(200);
    expect(poRes.body.purchaseOrder?.id).toBe(poId);

    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'admin')
      .send({
        idempotencyKey: 'PUR-WAVE2-OCR-1',
        supplierId: supId,
        poId,
        supplierInvoiceId: invId,
        location: 'warehouse',
        discountAmount: 500,
        taxAmount: 1805,
        stampDuty: 100,
        products: [{ productId, qtyAdded: 10, buyPrice: 1000, location: 'warehouse' }],
      });
    expect(purRes.status).toBe(200);
    expect(purRes.body.document.amountCents).toBe(1140500);
    const docId = purRes.body.document.id;

    const invRes = await request(app)
      .post('/api/supplier-invoices')
      .set('x-test-role', 'admin')
      .send({
        id: invId,
        supplierId: supId,
        poId,
        invoiceNumber: 'FAC-2026-55',
        date: '2026-11-29',
        subtotalAmount: 10000,
        discountAmount: 500,
        taxAmount: 1805,
        stampDuty: 100,
        totalAmount: totalTTC,
        paidAmount: 0,
        status: 'غير مدفوعة',
        items: [
          {
            productId,
            productName: 'منتج اختبار الفواتير',
            qty: 10,
            unitPrice: 1000,
            total: 10000,
          },
        ],
        idempotencyKey: `SUP-INV-${invId}`,
      });
    expect(invRes.status).toBe(200);
    expect(invRes.body.invoice.purchaseOrderId).toBe(poId);
    expect(invRes.body.invoice.totalAmountCents).toBe(1140500);

    // Supplier debt matches TTC exact cents
    const sup = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get(supId);
    expect(sup.balanceCents).toBe(1140500);

    // Inventory GL stays at HT (10,000 DA = 1,000,000 cents) while AP = 11,405 DA and double entry balances
    const ledgerRows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docId);
    const invRow = ledgerRows.find(r => r.account === 'Inventory');
    const taxRow = ledgerRows.find(r => r.account === 'TaxPayable');
    const stampRow = ledgerRows.find(r => r.account === 'StampDuty');
    const discRow = ledgerRows.find(r => r.account === 'PurchaseDiscounts');
    const apRow = ledgerRows.find(r => r.account === 'AccountsPayable');

    expect(invRow?.debitCents).toBe(1000000);
    expect(taxRow?.debitCents).toBe(180500);
    expect(stampRow?.debitCents).toBe(10000);
    expect(discRow?.creditCents).toBe(50000);
    expect(apRow?.creditCents).toBe(1140500);

    const sumDebits = ledgerRows.reduce((s, r) => s + (r.debitCents || 0), 0);
    const sumCredits = ledgerRows.reduce((s, r) => s + (r.creditCents || 0), 0);
    expect(sumDebits).toBe(sumCredits);

    // Integrity check reports zero errors and zero purchase/invoice warnings
    const integrity = runIntegrityChecks(db);
    expect(integrity.ok).toBe(true);
    expect(integrity.summary.error).toBe(0);
    const unbalancedCheck = integrity.checks.find(c => c.id === 'ledger_unbalanced');
    expect(unbalancedCheck?.count).toBe(0);
  });
});
