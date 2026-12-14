import { describe, it, expect, beforeEach } from 'vitest';
import os from 'os';

const dbModule = require('../db');
const { db } = dbModule;
const { InvalidStockLedgerInputError } = require('../errors/stockLedgerErrors');
const {
  parsePoRow,
  formatSupplierInvoiceRow,
  recordPurchaseReceipt,
  listPurchaseOrders,
  upsertPurchaseOrder,
  updatePurchaseOrder,
  listSupplierInvoices,
  upsertSupplierInvoice,
  recordSupplierInvoicePayment,
} = require('../services/purchaseService');

const TABLES_TO_CLEAN = [
  'idempotency_keys',
  'processed_ops',
  'supplier_invoice_items',
  'supplier_invoices',
  'purchase_orders',
  'document_items',
  'product_batches',
  'stock_ledger',
  'ledger',
  'documents',
  'suppliers',
  'products',
];

function cleanTables() {
  for (const table of TABLES_TO_CLEAN) {
    try {
      db.prepare(`DELETE FROM ${table}`).run();
    } catch {
      // Ignore if optional table is absent in a minimal schema
    }
  }
}

function seedProduct({
  name = 'Test Item',
  barcode = `BC-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  buyPrice = 100,
  sellPrice = 150,
  shopStock = 0,
  warehouseStock = 0,
} = {}) {
  const buyCents = Math.round(buyPrice * 100);
  const sellCents = Math.round(sellPrice * 100);
  const info = db
    .prepare(
      `INSERT INTO products (name, barcode, category, unitType, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status)
       VALUES (?, ?, 'general', 'piece', ?, ?, ?, ?, ?, ?, 5, 'ok')`
    )
    .run(name, barcode, buyPrice, buyCents, sellPrice, sellCents, shopStock, warehouseStock);
  return Number(info.lastInsertRowid);
}

function seedSupplier({
  id = 'sup-1',
  name = 'Supplier One',
  balanceCents = 0,
  creditLimitCents = 50000000,
  isArchived = 0,
  status = 'active',
} = {}) {
  db.prepare(
    `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents, isArchived, status)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, name, balanceCents, creditLimitCents, isArchived, status);
  return id;
}

describe('purchaseService unit tests', () => {
  beforeEach(() => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    cleanTables();
  });

  describe('parsePoRow & formatSupplierInvoiceRow', () => {
    it('handles null inputs, JSON notes metadata, and plain text notes', () => {
      expect(parsePoRow(null)).toBeNull();
      expect(formatSupplierInvoiceRow(null)).toBeNull();

      const parsedJson = parsePoRow({
        id: 'PO-1',
        totalAmountCents: 25000,
        notes: JSON.stringify({
          orderNumber: 'ORD-01',
          supplierName: 'مورد الاختبار',
          items: [{ productId: 1, qty: 2 }],
          notes: 'ملاحظة داخلية',
        }),
      });
      expect(parsedJson.totalAmount).toBe(250);
      expect(parsedJson.orderNumber).toBe('ORD-01');
      expect(parsedJson.supplierName).toBe('مورد الاختبار');
      expect(parsedJson.items).toHaveLength(1);
      expect(parsedJson.notesText).toBe('ملاحظة داخلية');

      const parsedPlain = parsePoRow({
        id: 'PO-2',
        totalAmountCents: 10000,
        notes: 'plain note text',
      });
      expect(parsedPlain.totalAmount).toBe(100);
      expect(parsedPlain.items).toEqual([]);
      expect(parsedPlain.orderNumber).toBe('PO-2');
      expect(parsedPlain.notesText).toBe('plain note text');

      const formattedInv = formatSupplierInvoiceRow(
        {
          id: 'INV-1',
          totalAmountCents: 50000,
          paidAmountCents: 20000,
          dueAmountCents: 30000,
          notes: JSON.stringify({
            invoiceNumber: 'FAC-100',
            poId: 'PO-1',
            dueDate: '2026-12-31',
            subtotalAmount: 480,
            discountAmount: 10,
            taxAmount: 20,
            stampDuty: 10,
          }),
        },
        [{ id: 'SII-1', unitPrice: 100, lineTotal: 500 }]
      );
      expect(formattedInv.invoiceNumber).toBe('FAC-100');
      expect(formattedInv.poId).toBe('PO-1');
      expect(formattedInv.totalAmount).toBe(500);
      expect(formattedInv.paidAmount).toBe(200);
      expect(formattedInv.dueAmount).toBe(300);
      expect(formattedInv.subtotalAmount).toBe(480);
      expect(formattedInv.items).toHaveLength(1);
    });
  });

  describe('recordPurchaseReceipt', () => {
    it('updates shop/warehouse stock, WAC, stock_ledger, balanced ledger, supplier balance, and replays idempotently', () => {
      const shopProdId = seedProduct({
        name: 'Shop Sugar',
        buyPrice: 100,
        shopStock: 10,
        warehouseStock: 0,
      });
      const whProdId = seedProduct({
        name: 'Warehouse Flour',
        buyPrice: 50,
        shopStock: 0,
        warehouseStock: 5,
      });
      seedSupplier({ id: 'sup-normal', name: 'Normal Supplier', balanceCents: 5000 });

      const result = recordPurchaseReceipt({
        idempotencyKey: 'pur-unit-1',
        actor: { username: 'manager1' },
        body: {
          supplierId: 'sup-normal',
          products: [
            { productId: shopProdId, qtyAdded: 10, buyPrice: 120, location: 'shop' },
            { productId: whProdId, qtyAdded: 5, buyPrice: 70, location: 'warehouse' },
          ],
        },
      });

      expect(result.duplicate).toBe(false);
      expect(result.changedProductIds).toEqual([shopProdId, whProdId]);
      // Total: 10 * 120 + 5 * 70 = 1200 + 350 = 1550 DZD (155000 cents)
      expect(result.document.amountCents).toBe(155000);

      const shopProd = db.prepare('SELECT * FROM products WHERE id = ?').get(shopProdId);
      const whProd = db.prepare('SELECT * FROM products WHERE id = ?').get(whProdId);
      expect(shopProd.shopStock).toBe(20);
      expect(shopProd.buyPriceCents).toBe(11000); // WAC (10*100 + 10*120)/20 = 110 DZD
      expect(whProd.warehouseStock).toBe(10);
      expect(whProd.buyPriceCents).toBe(6000); // WAC (5*50 + 5*70)/10 = 60 DZD

      const ledgerTotals = db
        .prepare(
          'SELECT COALESCE(SUM(debit), 0) AS totalDebit, COALESCE(SUM(credit), 0) AS totalCredit FROM ledger WHERE documentRef = ?'
        )
        .get(result.docId);
      expect(ledgerTotals.totalDebit).toBe(1550);
      expect(ledgerTotals.totalCredit).toBe(1550);

      const stockLedgerCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM stock_ledger WHERE voucher_ref = ?')
        .get(result.docId).cnt;
      expect(stockLedgerCount).toBe(2);

      const supplier = db
        .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
        .get('sup-normal');
      expect(supplier.balanceCents).toBe(5000 + 155000);

      // Idempotent replay
      const replay = recordPurchaseReceipt({
        idempotencyKey: 'pur-unit-1',
        actor: { username: 'manager1' },
        body: {
          supplierId: 'sup-normal',
          products: [{ productId: shopProdId, qtyAdded: 10, buyPrice: 120 }],
        },
      });
      expect(replay.duplicate).toBe(true);
      expect(replay.payload.document.id).toBe(result.docId);
      expect(
        db.prepare('SELECT shopStock FROM products WHERE id = ?').get(shopProdId).shopStock
      ).toBe(20);
    });

    it('records adjustment accounts and balanced ledger with discount, tax, and stamp duty', () => {
      const prodId = seedProduct({ name: 'Taxed Oil', buyPrice: 100, shopStock: 0 });
      seedSupplier({ id: 'sup-adj', name: 'Tax Supplier' });

      const result = recordPurchaseReceipt({
        idempotencyKey: 'pur-unit-adj-1',
        actor: { username: 'admin' },
        body: {
          supplierId: 'sup-adj',
          discountAmount: 50,
          taxAmount: 190,
          stampDuty: 10,
          products: [{ productId: prodId, qtyAdded: 10, buyPrice: 100 }],
        },
      });

      expect(result.duplicate).toBe(false);
      // Subtotal 1000 + tax 190 + stamp 10 - discount 50 = 1150 DZD
      expect(result.document.amountCents).toBe(115000);

      const accounts = db
        .prepare('SELECT account, debit, credit FROM ledger WHERE documentRef = ? ORDER BY id')
        .all(result.docId)
        .map(r => r.account);
      expect(accounts).toContain('Inventory');
      expect(accounts).toContain('TaxPayable');
      expect(accounts).toContain('StampDuty');
      expect(accounts).toContain('PurchaseDiscounts');
      expect(accounts).toContain('AccountsPayable');

      const totals = db
        .prepare(
          'SELECT COALESCE(SUM(debit), 0) AS d, COALESCE(SUM(credit), 0) AS c FROM ledger WHERE documentRef = ?'
        )
        .get(result.docId);
      expect(totals.d).toBe(totals.c);
    });

    it('posts COGSVAR ledger entries and variance metadata when covering negative stock', () => {
      const prodId = seedProduct({ name: 'Neg Covered Item', buyPrice: 100, shopStock: -4 });
      seedSupplier({ id: 'sup-neg', name: 'Negative Cover Supplier' });

      const result = recordPurchaseReceipt({
        idempotencyKey: 'pur-unit-neg-1',
        actor: { username: 'admin' },
        body: {
          supplierId: 'sup-neg',
          products: [{ productId: prodId, qtyAdded: 6, buyPrice: 130, location: 'shop' }],
        },
      });

      expect(result.duplicate).toBe(false);
      expect(result.document.details.coveredNegativeItems).toHaveLength(1);
      // Covered 4 units: (130 - 100) * 4 = 120 DZD = 12000 cents
      expect(result.document.details.cogsVarianceCents).toBe(12000);

      const cogsVarRows = db
        .prepare('SELECT id, account, debit, credit FROM ledger WHERE id LIKE ? ORDER BY id')
        .all(`LED-${result.docId}-COGSVAR-%`);
      expect(cogsVarRows).toHaveLength(2);
      expect(cogsVarRows[0]).toMatchObject({
        id: `LED-${result.docId}-COGSVAR-1`,
        account: 'COGS',
        debit: 120,
        credit: 0,
      });
      expect(cogsVarRows[1]).toMatchObject({
        id: `LED-${result.docId}-COGSVAR-2`,
        account: 'Inventory',
        debit: 0,
        credit: 120,
      });
    });

    it('enforces missing/archived supplier and credit limit guards with override flag', () => {
      const prodId = seedProduct({ name: 'Guard Prod', buyPrice: 100, shopStock: 0 });
      seedSupplier({ id: 'sup-arch', name: 'Archived', isArchived: 1, status: 'archived' });
      seedSupplier({
        id: 'sup-cap',
        name: 'Capped',
        balanceCents: 40000,
        creditLimitCents: 50000,
      });

      expect(() =>
        recordPurchaseReceipt({
          idempotencyKey: 'pur-err-404',
          actor: { username: 'admin' },
          body: { supplierId: 'sup-missing', products: [{ productId: prodId, qtyAdded: 1 }] },
        })
      ).toThrowError(expect.objectContaining({ statusCode: 404, code: 'SUPPLIER_NOT_FOUND' }));

      expect(() =>
        recordPurchaseReceipt({
          idempotencyKey: 'pur-err-arch',
          actor: { username: 'admin' },
          body: { supplierId: 'sup-arch', products: [{ productId: prodId, qtyAdded: 1 }] },
        })
      ).toThrowError(expect.objectContaining({ statusCode: 400, code: 'SUPPLIER_ARCHIVED' }));

      expect(() =>
        recordPurchaseReceipt({
          idempotencyKey: 'pur-err-limit',
          actor: { username: 'admin' },
          body: {
            supplierId: 'sup-cap',
            products: [{ productId: prodId, qtyAdded: 2, buyPrice: 100 }],
          },
        })
      ).toThrowError(
        expect.objectContaining({ statusCode: 400, code: 'SUPPLIER_CREDIT_LIMIT_EXCEEDED' })
      );

      const allowed = recordPurchaseReceipt({
        idempotencyKey: 'pur-allow-limit',
        actor: { username: 'admin' },
        body: {
          supplierId: 'sup-cap',
          allowOverCreditLimit: true,
          products: [{ productId: prodId, qtyAdded: 2, buyPrice: 100 }],
        },
      });
      expect(allowed.duplicate).toBe(false);
      expect(
        db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('sup-cap').balanceCents
      ).toBe(60000);
    });

    it('rolls back entire transaction when dbModule.recordStockLedgerEntry throws', () => {
      const prodId = seedProduct({ name: 'Atomic Prod', buyPrice: 50, shopStock: 10 });
      seedSupplier({ id: 'sup-atomic', name: 'Atomic Supplier', balanceCents: 1000 });

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated unit rollback');
      };

      try {
        expect(() =>
          recordPurchaseReceipt({
            idempotencyKey: 'pur-atomic-fail',
            actor: { username: 'admin' },
            body: {
              supplierId: 'sup-atomic',
              products: [{ productId: prodId, qtyAdded: 5, buyPrice: 80 }],
            },
          })
        ).toThrow(InvalidStockLedgerInputError);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }

      const prod = db
        .prepare('SELECT shopStock, buyPriceCents FROM products WHERE id = ?')
        .get(prodId);
      expect(prod.shopStock).toBe(10);
      expect(prod.buyPriceCents).toBe(5000);
      expect(
        db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('sup-atomic').balanceCents
      ).toBe(1000);
      expect(db.prepare('SELECT COUNT(*) AS cnt FROM documents').get().cnt).toBe(0);
    });
  });

  describe('purchase orders', () => {
    it('normalizes offline temp IDs, lists with filters, updates, and rejects missing suppliers', () => {
      seedSupplier({ id: 'sup-po-1', name: 'PO Supplier 1' });
      seedSupplier({ id: 'sup-po-2', name: 'PO Supplier 2' });

      expect(() =>
        upsertPurchaseOrder({
          idempotencyKey: 'po-err-sup',
          body: { supplierId: 'sup-none', totalAmount: 100 },
        })
      ).toThrowError(expect.objectContaining({ statusCode: 404 }));

      const created = upsertPurchaseOrder({
        idempotencyKey: 'po-temp-1',
        body: {
          id: 'PO-tmp_abc123',
          supplierId: 'sup-po-1',
          totalAmount: 350,
          status: 'pending',
          items: [{ name: 'Item A', qty: 3 }],
        },
      });
      expect(created.duplicate).toBe(false);
      expect(created.purchaseOrder.id.startsWith('PO-')).toBe(true);
      expect(created.purchaseOrder.id).not.toBe('PO-tmp_abc123');
      expect(created.idMap['PO-tmp_abc123']).toBe(created.purchaseOrder.id);

      upsertPurchaseOrder({
        idempotencyKey: 'po-2',
        body: {
          id: 'PO-FIXED-2',
          supplierId: 'sup-po-2',
          totalAmount: 500,
          status: 'approved',
        },
      });

      expect(listPurchaseOrders({ status: 'approved' })).toHaveLength(1);
      expect(listPurchaseOrders({ supplierId: 'sup-po-1' })).toHaveLength(1);

      const updated = updatePurchaseOrder({
        id: created.purchaseOrder.id,
        body: { status: 'received', notes: 'تم الاستلام' },
      });
      expect(updated.status).toBe('received');
      expect(updated.notesText).toBe('تم الاستلام');

      expect(
        updatePurchaseOrder({ id: 'PO-NONEXISTENT', body: { status: 'received' } })
      ).toBeNull();
    });
  });

  describe('supplier invoices & payments', () => {
    it('creates, updates, links purchase documents, and handles payments and guards', () => {
      const prodId = seedProduct({ name: 'Invoice Prod', buyPrice: 100, shopStock: 0 });
      seedSupplier({ id: 'sup-inv', name: 'Invoice Supplier' });

      const pur = recordPurchaseReceipt({
        idempotencyKey: 'pur-for-inv-link',
        actor: { username: 'admin' },
        body: {
          supplierId: 'sup-inv',
          products: [{ productId: prodId, qtyAdded: 4, buyPrice: 100 }],
        },
      });

      const createdInv = upsertSupplierInvoice({
        idempotencyKey: 'inv-create-1',
        body: {
          id: 'INV-UNIT-1',
          supplierId: 'sup-inv',
          purchaseDocId: pur.docId,
          totalAmount: 400,
          paidAmount: 0,
          items: [{ productId: prodId, name: 'Invoice Prod', qty: 4, buyPrice: 100 }],
        },
      });
      expect(createdInv.duplicate).toBe(false);
      expect(createdInv.invoice.totalAmount).toBe(400);
      expect(createdInv.invoice.dueAmount).toBe(400);
      expect(createdInv.invoice.items).toHaveLength(1);

      const docMeta = JSON.parse(
        db.prepare('SELECT metadata FROM documents WHERE id = ?').get(pur.docId).metadata
      );
      expect(docMeta.supplierInvoiceId).toBe('INV-UNIT-1');

      const invReplay = upsertSupplierInvoice({
        idempotencyKey: 'inv-create-1',
        body: { id: 'INV-UNIT-1', supplierId: 'sup-inv', totalAmount: 999 },
      });
      expect(invReplay.duplicate).toBe(true);
      expect(invReplay.payload.invoice.totalAmount).toBe(400);

      expect(listSupplierInvoices({ supplierId: 'sup-inv' })).toHaveLength(1);

      // Partial payment
      const partPay = recordSupplierInvoicePayment({
        invoiceId: 'INV-UNIT-1',
        idempotencyKey: 'pay-part-1',
        body: { allocatedAmount: 150 },
      });
      expect(partPay.duplicate).toBe(false);
      expect(partPay.invoice.paidAmount).toBe(150);
      expect(partPay.invoice.dueAmount).toBe(250);
      expect(partPay.invoice.status).toBe('دفع جزئي');

      // Over-allocation guard
      expect(() =>
        recordSupplierInvoicePayment({
          invoiceId: 'INV-UNIT-1',
          idempotencyKey: 'pay-over-1',
          body: { allocatedAmount: 300 },
        })
      ).toThrowError(
        expect.objectContaining({ statusCode: 409, code: 'SUPPLIER_PAYMENT_EXCEEDS_BALANCE' })
      );

      // Final payment
      const fullPay = recordSupplierInvoicePayment({
        invoiceId: 'INV-UNIT-1',
        idempotencyKey: 'pay-full-1',
        body: { allocatedAmount: 250 },
      });
      expect(fullPay.invoice.paidAmount).toBe(400);
      expect(fullPay.invoice.dueAmount).toBe(0);
      expect(fullPay.invoice.status).toBe('مدفوعة');

      // Payment idempotency replay
      const payReplay = recordSupplierInvoicePayment({
        invoiceId: 'INV-UNIT-1',
        idempotencyKey: 'pay-full-1',
        body: { allocatedAmount: 250 },
      });
      expect(payReplay.duplicate).toBe(true);
      expect(payReplay.payload.invoice.status).toBe('مدفوعة');

      // Missing invoice 404 & cancelled invoice 409
      expect(() =>
        recordSupplierInvoicePayment({
          invoiceId: 'INV-NOPE',
          idempotencyKey: 'pay-404',
          body: { allocatedAmount: 10 },
        })
      ).toThrowError(expect.objectContaining({ statusCode: 404 }));

      db.prepare(`UPDATE supplier_invoices SET status = 'ملغاة' WHERE id = ?`).run('INV-UNIT-1');
      expect(() =>
        recordSupplierInvoicePayment({
          invoiceId: 'INV-UNIT-1',
          idempotencyKey: 'pay-409',
          body: { allocatedAmount: 10 },
        })
      ).toThrowError(expect.objectContaining({ statusCode: 409, code: 'INVOICE_CANCELLED' }));
    });
  });
});
