import { describe, it, expect, beforeEach } from 'vitest';
import os from 'os';
import request from 'supertest';

const { app } = require('../index');
const dbModule = require('../db');
const { db } = dbModule;
const { recordPurchaseReceipt } = require('../services/purchaseService');
const { parseScaleBarcodeWithDb } = require('../utils/scaleBarcode');

const TABLES_TO_CLEAN = [
  'loyalty_ledger',
  'idempotency_keys',
  'processed_ops',
  'supplier_invoice_items',
  'supplier_invoices',
  'purchase_orders',
  'document_items',
  'product_batches',
  'stock_ledger',
  'product_daily_sales',
  'ledger',
  'documents',
  'suppliers',
  'customers',
  'products',
  'shifts',
  'audit_logs',
];

function cleanTables() {
  for (const table of TABLES_TO_CLEAN) {
    try {
      db.prepare(`DELETE FROM ${table}`).run();
    } catch {
      // Ignore if optional table is absent
    }
  }
}

function seedProduct({
  name = 'P0 Prod',
  barcode = `P0-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
  buyPrice = 50,
  sellPrice = 100,
  buyPriceCents = Math.round(buyPrice * 100),
  sellPriceCents = Math.round(sellPrice * 100),
  shopStock = 50,
  unitType = 'piece',
  metadata = null,
} = {}) {
  const info = db
    .prepare(
      `INSERT INTO products (name, barcode, category, unitType, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock, status, metadata)
       VALUES (?, ?, 'test', ?, ?, ?, ?, ?, ?, 0, 5, 'good', ?)`
    )
    .run(
      name,
      barcode,
      unitType,
      buyPrice,
      buyPriceCents,
      sellPrice,
      sellPriceCents,
      shopStock,
      metadata ? JSON.stringify(metadata) : null
    );
  return Number(info.lastInsertRowid);
}

describe('Audit P0 Financial Integrity Regressions', () => {
  beforeEach(() => {
    expect(db.name.startsWith(os.tmpdir())).toBe(true);
    cleanTables();
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'p0_admin', 'P0 Admin', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  describe('1. Return Refund Caps & Linked Credit Enforcement (POST /returns & /returns/quick)', () => {
    it('caps legacy POST /returns without effectiveLineTotalCents using sale discount ratio', async () => {
      const prodId = seedProduct({ name: 'Discounted Coat', buyPrice: 500, sellPrice: 1000 });
      const saleId = 'DOC-SAL-LEGACY-DISC-1';
      const nowIso = new Date().toISOString();

      // Subtotal 1000 DZD, discount 300 DZD -> customer actually paid 700 DZD (70000 cents)
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, 700, 70000, 'posted', ?, '{}')`
      ).run(
        saleId,
        nowIso,
        JSON.stringify({
          cart: [{ id: prodId, name: 'Discounted Coat', qty: 1, price: 1000, cost: 500 }],
          discount: 300,
        })
      );
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES ('LED-LEG-CASH', ?, 'Cash', 700, 0, 70000, 0, 'Cash', ?),
                ('LED-LEG-REV', ?, 'SalesRevenue', 0, 700, 0, 70000, 'Rev', ?),
                ('LED-LEG-COGS', ?, 'COGS', 500, 0, 50000, 0, 'COGS', ?),
                ('LED-LEG-INV', ?, 'Inventory', 0, 500, 0, 50000, 'Inv', ?)`
      ).run(nowIso, saleId, nowIso, saleId, nowIso, saleId, nowIso, saleId);

      const res = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          items: [{ productId: prodId, returnQty: 1 }],
          idempotencyKey: 'p0-ret-legacy-disc-1',
        });

      expect(res.status).toBe(200);
      expect(res.body.document.amountCents).toBe(70000);
    });

    it('rejects cash refund on paid=0 credit sale (409 REFUND_EXCEEDS_PAID) while settling customer debt cleanly on credit refund (even without customerId in body)', async () => {
      const prodId = seedProduct({ name: 'Credit Shoe', buyPrice: 300, sellPrice: 500 });
      const custInfo = db
        .prepare(
          `INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
           VALUES ('Credit Buyer', '0550000001', 500, 50000, 0, 0)`
        )
        .run();
      const customerId = Number(custInfo.lastInsertRowid);
      const saleId = 'DOC-SAL-CREDIT-QR-1';
      const nowIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, 500, 50000, 'posted', ?, ?)`
      ).run(
        saleId,
        nowIso,
        JSON.stringify({
          paymentMethod: 'credit',
          amountPaidCents: 0,
          cart: [
            {
              id: prodId,
              name: 'Credit Shoe',
              qty: 1,
              price: 500,
              priceCents: 50000,
              cost: 300,
              costCents: 30000,
              effectiveLineTotalCents: 50000,
            },
          ],
        }),
        JSON.stringify({ customerId, paymentMethod: 'credit' })
      );

      // Caller intentionally omits customerId and requests cash refund -> 409 REFUND_EXCEEDS_PAID (Decision Lock #9)
      const cashAttemptRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'cash',
          paymentMethod: 'cash',
          cart: [{ id: prodId, qty: 1, price: 500, priceCents: 50000 }],
          idempotencyKey: 'p0-qr-credit-force-cash-409',
        });

      expect(cashAttemptRes.status).toBe(409);
      expect(cashAttemptRes.body.code).toBe('REFUND_EXCEEDS_PAID');
      expect(cashAttemptRes.body.paidAmountCents).toBe(0);
      expect(cashAttemptRes.body.remainingRefundableCents).toBe(0);

      // Caller explicitly uses credit note (without passing customerId in body; linked from sale metadata) -> 200 & settles debt
      const res = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          refundMethod: 'credit',
          paymentMethod: 'credit',
          cart: [{ id: prodId, qty: 1, price: 500, priceCents: 50000 }],
          idempotencyKey: 'p0-qr-credit-force-1',
        });

      expect(res.status).toBe(200);
      expect(res.body.remainingRefundableCents).toBe(0);
      const retDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(res.body.document.id);
      const retMeta = JSON.parse(retDoc.metadata);
      expect(retMeta.refundMethod).toBe('credit');
      expect(retMeta.customerId).toBe(customerId);

      // Must NOT credit Cash in ledger; must credit AccountsReceivable and reduce customer debt without minting store credit
      const ledgerRows = db
        .prepare(
          'SELECT account, creditCents FROM ledger WHERE documentRef = ? AND creditCents > 0'
        )
        .all(retDoc.id);
      expect(ledgerRows.some(r => r.account === 'Cash')).toBe(false);
      expect(
        ledgerRows.some(r => r.account === 'AccountsReceivable' && r.creditCents === 50000)
      ).toBe(true);
      const custAfter = db
        .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = ?')
        .get(customerId);
      expect(custAfter.currentDebtCents).toBe(0);
      expect(custAfter.creditBalanceCents).toBe(0);
    });

    it('prevents cumulative 5-DZD rounding overpayment across repeated partial quick returns of weighted items', async () => {
      const prodId = seedProduct({
        name: 'Scale Beef',
        buyPrice: 900,
        sellPrice: 1230,
        unitType: 'kg',
      });
      const saleId = 'DOC-SAL-SCALE-3PART';
      const nowIso = new Date().toISOString();

      // 0.200 kg @ 1230 DZD/kg = 246 DZD (24600 cents)
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, 246, 24600, 'posted', ?, '{}')`
      ).run(
        saleId,
        nowIso,
        JSON.stringify({
          cart: [
            {
              id: prodId,
              name: 'Scale Beef',
              qty: 0.2,
              isScale: true,
              price: 1230,
              priceCents: 123000,
              cost: 900,
              costCents: 90000,
              effectiveLineTotalCents: 24600,
            },
          ],
        })
      );

      const parts = [0.068, 0.068, 0.064];
      let sumRefundedCents = 0;
      for (let i = 0; i < parts.length; i += 1) {
        const r = await request(app)
          .post('/api/returns/quick')
          .set('x-test-role', 'admin')
          .send({
            originalDocId: saleId,
            cart: [{ id: prodId, qty: parts[i], isScale: true, price: 1230, priceCents: 123000 }],
            idempotencyKey: `p0-qr-scale-part-${i}`,
          });
        expect(r.status).toBe(200);
        sumRefundedCents += r.body.document.amountCents;
      }

      expect(sumRefundedCents).toBeLessThanOrEqual(24600);
      expect(sumRefundedCents).toBe(24600);
    });

    it('rejects quick return when same product was sold at two prices and return tries to refund both at the higher price', async () => {
      const prodId = seedProduct({ name: 'Multi-Price Tee', buyPrice: 60, sellPrice: 200 });
      const saleId = 'DOC-SAL-DUP-PRICE-1';
      const nowIso = new Date().toISOString();

      // 1 unit @ 100 DZD + 1 unit @ 200 DZD = 300 DZD paid (30000 cents)
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, 300, 30000, 'posted', ?, '{}')`
      ).run(
        saleId,
        nowIso,
        JSON.stringify({
          cart: [
            {
              id: prodId,
              name: 'Multi-Price Tee',
              qty: 1,
              price: 100,
              priceCents: 10000,
              cost: 60,
              effectiveLineTotalCents: 10000,
            },
            {
              id: prodId,
              name: 'Multi-Price Tee',
              qty: 1,
              price: 200,
              priceCents: 20000,
              cost: 60,
              effectiveLineTotalCents: 20000,
            },
          ],
        })
      );

      const res = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          cart: [{ id: prodId, qty: 2, price: 200, priceCents: 20000 }],
          idempotencyKey: 'p0-qr-dup-price-over',
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('REFUND_EXCEEDS_ORIGINAL_INVOICE');
    });

    it('rejects subsequent POST /returns after quick return already exhausted original invoice amount', async () => {
      const p1 = seedProduct({ name: 'Item One', buyPrice: 100, sellPrice: 200 });
      const p2 = seedProduct({ name: 'Item Two', buyPrice: 100, sellPrice: 200 });
      const saleId = 'DOC-SAL-MIXED-RET-1';
      const nowIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES (?, 'sale', ?, 400, 40000, 'posted', ?, '{}')`
      ).run(
        saleId,
        nowIso,
        JSON.stringify({
          cart: [
            {
              id: p1,
              name: 'Item One',
              qty: 1,
              price: 200,
              priceCents: 20000,
              cost: 100,
              costCents: 10000,
              effectiveLineTotalCents: 20000,
            },
            {
              id: p2,
              name: 'Item Two',
              qty: 1,
              price: 200,
              priceCents: 20000,
              cost: 100,
              costCents: 10000,
              effectiveLineTotalCents: 20000,
            },
          ],
        })
      );
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES ('LED-MIX-CASH', ?, 'Cash', 400, 0, 40000, 0, 'Cash', ?),
                ('LED-MIX-REV', ?, 'SalesRevenue', 0, 400, 0, 40000, 'Rev', ?),
                ('LED-MIX-COGS', ?, 'COGS', 200, 0, 20000, 0, 'COGS', ?),
                ('LED-MIX-INV', ?, 'Inventory', 0, 200, 0, 20000, 'Inv', ?)`
      ).run(nowIso, saleId, nowIso, saleId, nowIso, saleId, nowIso, saleId);

      // Insert a prior return consuming all 400 DZD while only claiming p1 qty=1
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
         VALUES ('DOC-RET-PRIOR-EXHAUST', 'return', ?, 400, 40000, 'posted', ?, '{}')`
      ).run(
        nowIso,
        JSON.stringify({
          originalDocId: saleId,
          items: [
            {
              productId: p1,
              returnQty: 1,
              lineRefund: 400,
              lineRefundCents: 40000,
              lineCogs: 100,
              lineCogsCents: 10000,
            },
          ],
        })
      );
      db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES ('LED-MIX-RET-REV', ?, 'SalesRevenue', 400, 0, 40000, 0, 'RET', 'DOC-RET-PRIOR-EXHAUST'),
                ('LED-MIX-RET-CASH', ?, 'Cash', 0, 400, 0, 40000, 'RET', 'DOC-RET-PRIOR-EXHAUST'),
                ('LED-MIX-RET-COGS', ?, 'COGS', 0, 100, 0, 10000, 'RET', 'DOC-RET-PRIOR-EXHAUST'),
                ('LED-MIX-RET-INV', ?, 'Inventory', 100, 0, 10000, 0, 'RET', 'DOC-RET-PRIOR-EXHAUST')`
      ).run(nowIso, nowIso, nowIso, nowIso);
      db.transaction(() => {
        dbModule.recordStockLedgerEntry(db, {
          productId: p1,
          location: 'shop',
          qtyChange: 1,
          valuationRateCents: 10000,
          voucherType: 'Sales Return',
          voucherRef: 'DOC-RET-PRIOR-EXHAUST',
          createdBy: 'p0_admin',
        });
      })();

      const res = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: saleId,
          items: [{ productId: p2, returnQty: 1 }],
          idempotencyKey: 'p0-ret-after-exhaust',
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('REFUND_EXCEEDS_ORIGINAL_INVOICE');
    });
  });

  describe('2. Supplier/Customer Idempotency, rejectNonWholeDinars & Fractional Invoice Deadlock', () => {
    it('requires idempotencyKey on supplier payment, supplier return, and supplier invoice payment', async () => {
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES ('sup-p0-idem', 'Sup Idem', 50000, 5000000)`
      ).run();
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
         VALUES ('INV-P0-IDEM', 'sup-p0-idem', '2026-12-14', 'غير مدفوعة', 50000, 0, 50000)`
      ).run();

      const payRes = await request(app)
        .post('/api/suppliers/sup-p0-idem/payment')
        .set('x-test-role', 'admin')
        .send({ amountCents: 10000 });
      expect(payRes.status).toBe(400);
      expect(payRes.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

      const retRes = await request(app)
        .post('/api/suppliers/sup-p0-idem/return')
        .set('x-test-role', 'admin')
        .send({ amountCents: 10000 });
      expect(retRes.status).toBe(400);
      expect(retRes.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

      const invPayRes = await request(app)
        .post('/api/supplier-invoices/INV-P0-IDEM/payment')
        .set('x-test-role', 'admin')
        .send({ allocatedAmount: 100 });
      expect(invPayRes.status).toBe(400);
      expect(invPayRes.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('rejects fractional amountCents (e.g. 10050 cents) with HTTP 400 NON_WHOLE_DINARS instead of SQLite 500', async () => {
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES ('sup-p0-frac', 'Sup Frac', 50000, 5000000)`
      ).run();
      const custId = Number(
        db
          .prepare(
            `INSERT INTO customers (name, phone, currentDebt, currentDebtCents) VALUES ('Cust Frac', '0551112233', 500, 50000)`
          )
          .run().lastInsertRowid
      );

      const supPay = await request(app)
        .post('/api/suppliers/sup-p0-frac/payment')
        .set('x-test-role', 'admin')
        .send({ amountCents: 10050, idempotencyKey: 'p0-frac-suppay' });
      expect(supPay.status).toBe(400);
      expect(supPay.body.code).toBe('NON_WHOLE_DINARS');

      const supRet = await request(app)
        .post('/api/suppliers/sup-p0-frac/return')
        .set('x-test-role', 'admin')
        .send({ amountCents: 10050, idempotencyKey: 'p0-frac-supret' });
      expect(supRet.status).toBe(400);
      expect(supRet.body.code).toBe('NON_WHOLE_DINARS');

      const custPay = await request(app)
        .post(`/api/customers/${custId}/payment`)
        .set('x-test-role', 'admin')
        .send({ amountCents: 10050, idempotencyKey: 'p0-frac-custpay' });
      expect(custPay.status).toBe(400);
      expect(custPay.body.code).toBe('NON_WHOLE_DINARS');
    });

    it('normalizes fractional supplier invoices to whole dinars via ceilToDinarCents so full settlement succeeds without deadlock', async () => {
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES ('sup-p0-inv', 'Sup Inv', 0, 5000000)`
      ).run();

      const createRes = await request(app)
        .post('/api/supplier-invoices')
        .set('x-test-role', 'admin')
        .send({
          id: 'INV-P0-FRAC-1',
          supplierId: 'sup-p0-inv',
          totalAmount: 100.4,
          idempotencyKey: 'p0-inv-create-frac',
        });
      expect(createRes.status).toBe(200);
      expect(createRes.body.invoice.totalAmountCents).toBe(10100);
      expect(createRes.body.invoice.totalAmount).toBe(101);

      const settleRes = await request(app)
        .post('/api/supplier-invoices/INV-P0-FRAC-1/payment')
        .set('x-test-role', 'admin')
        .send({ allocatedAmount: 101, idempotencyKey: 'p0-inv-pay-frac' });
      expect(settleRes.status).toBe(200);
      expect(settleRes.body.invoice.status).toBe('مدفوعة');
      expect(settleRes.body.invoice.dueAmount).toBe(0);

      // Legacy pre-existing fractional row stored directly in SQLite (10040 cents) can also settle at 101 DZD
      db.prepare(
        `INSERT INTO supplier_invoices (id, supplierId, date, status, totalAmountCents, paidAmountCents, dueAmountCents)
         VALUES ('INV-P0-LEGACY-FRAC', 'sup-p0-inv', '2026-12-14', 'غير مدفوعة', 10040, 0, 10040)`
      ).run();
      const legacyPayRes = await request(app)
        .post('/api/supplier-invoices/INV-P0-LEGACY-FRAC/payment')
        .set('x-test-role', 'admin')
        .send({ allocatedAmount: 101, idempotencyKey: 'p0-inv-pay-legacy-frac' });
      expect(legacyPayRes.status).toBe(200);
      expect(legacyPayRes.body.invoice.status).toBe('مدفوعة');
      expect(legacyPayRes.body.invoice.dueAmountCents).toBe(0);
      const legacyRowAfter = db
        .prepare(
          'SELECT totalAmountCents, paidAmountCents, dueAmountCents FROM supplier_invoices WHERE id = ?'
        )
        .get('INV-P0-LEGACY-FRAC');
      expect(legacyRowAfter.paidAmountCents).toBeLessThanOrEqual(legacyRowAfter.totalAmountCents);
      expect(legacyRowAfter.totalAmountCents).toBe(10100);
      expect(legacyRowAfter.paidAmountCents).toBe(10100);
    });
  });

  describe('3. Explicit Cents Columns in Purchase Ledger & Server Scale Barcode Precision', () => {
    it('writes explicit non-null debitCents and creditCents on all purchase ledger rows including adjustments and COGSVAR', () => {
      const prodId = seedProduct({
        name: 'Pur Explicit Prod',
        buyPrice: 100,
        sellPrice: 150,
        shopStock: -2,
      });
      db.prepare(
        `INSERT INTO suppliers (id, name, balanceCents, creditLimitCents) VALUES ('sup-p0-led', 'Sup Led', 0, 5000000)`
      ).run();

      const res = recordPurchaseReceipt({
        idempotencyKey: 'p0-pur-explicit-cents',
        actor: { username: 'p0_admin' },
        body: {
          supplierId: 'sup-p0-led',
          discountAmount: 25,
          taxAmount: 95,
          stampDuty: 10,
          products: [{ productId: prodId, qtyAdded: 5, buyPrice: 120 }],
        },
      });

      const ledgerRows = db
        .prepare(
          'SELECT account, debit, credit, debitCents, creditCents FROM ledger WHERE documentRef = ?'
        )
        .all(res.docId);
      expect(ledgerRows.length).toBeGreaterThanOrEqual(5);

      let sumDebitCents = 0;
      let sumCreditCents = 0;
      for (const r of ledgerRows) {
        expect(Number.isInteger(r.debitCents)).toBe(true);
        expect(Number.isInteger(r.creditCents)).toBe(true);
        expect(r.debitCents).toBe(Math.round(r.debit * 100));
        expect(r.creditCents).toBe(Math.round(r.credit * 100));
        sumDebitCents += r.debitCents;
        sumCreditCents += r.creditCents;
      }
      expect(sumDebitCents).toBeGreaterThan(0);
      expect(sumDebitCents).toBe(sumCreditCents);
    });

    it('uses sellPriceCents priority, prevents sub-gram qty=1 bug, and honors scaleBarcodeType=price in parseScaleBarcodeWithDb', () => {
      seedProduct({
        name: 'Server Saffron',
        barcode: '00889',
        buyPrice: 2000,
        sellPrice: 10, // stale legacy dinars
        sellPriceCents: 250000, // 2500 DZD/kg
        unitType: 'kg',
        metadata: { scaleBarcodeType: 'price' },
      });

      // Even with weight prefix '20' and tiny 1 DZD embedded price, metadata forces price mode and clamps 0.0004 kg -> 0.001 kg
      const parsedTiny = parseScaleBarcodeWithDb(db, '2000889000010');
      expect(parsedTiny).not.toBeNull();
      expect(parsedTiny.qty).toBe(0.001);
      expect(parsedTiny.totalPrice).toBe(1);
      expect(parsedTiny.totalPriceCents).toBe(100);

      // 1000 DZD @ 2500 DZD/kg = 0.400 kg (uses sellPriceCents=250000, NOT sellPrice=10)
      const parsedNormal = parseScaleBarcodeWithDb(db, '2200889010000');
      expect(parsedNormal).not.toBeNull();
      expect(parsedNormal.qty).toBe(0.4);
      expect(parsedNormal.totalPriceCents).toBe(100000);
    });
  });
});
