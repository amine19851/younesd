import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-post-merge-polish-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_post_merge_test_secret_at_least_24';

import serverModule from '../index.js';
const { app, db } = serverModule;
const { mergeProducts } = require('../services/productMergeService');
const { rotateBackups } = require('../services/backupService');

describe('Post-Merge Audit Polish Verifications', () => {
  let testServer;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (testServer) {
      await new Promise(resolve => testServer.close(resolve));
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    db.prepare('DELETE FROM document_items').run();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM product_batches').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM shifts').run();
  });

  it('1. excludes deleted, archived, and composite items cleanly in /api/system/doctor/diagnose', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, category, status, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(1, 'محذوف بدون سعر', '', 0, 0, 0, 0, -5, 0, '', 'deleted', '{}');

    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, category, status, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      2,
      'عرض مركب نشط',
      'COMP-1',
      0,
      0,
      500,
      50000,
      -1,
      0,
      'عروض',
      'active',
      JSON.stringify({ isComposite: true })
    );

    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, category, status, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(3, 'منتج نشط بدون سعر', 'ACT-3', 100, 10000, 0, 0, 5, 0, 'مشروبات', 'active', '{}');

    const res = await fetch(`${baseUrl}/api/system/doctor/diagnose`, {
      headers: { 'X-Test-Role': 'admin' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.zeroPrice.map(p => p.id)).toEqual([3]);
    expect(body.data.zeroCost).toHaveLength(0);
    expect(body.data.negativeStock).toHaveLength(0);
    expect(body.data.uncategorized).toHaveLength(0);
  });

  it('2. mergeProducts syncs target expiryBatches mirror from merged product_batches', () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, expiryBatches, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(10, 'حليب الهدف', '100010', 100, 10000, 120, 12000, 5, 0, '[]', '{}');

    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, expiryBatches, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(11, 'حليب مكرر', '100011', 100, 10000, 120, 12000, 3, 0, '[]', '{}');

    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('B-1', 11, 'LOT-2027', '2027-06-01', 300, 10000, '2026-11-26T00:00:00Z', 'shop');

    const mergeResult = mergeProducts(db, { targetProductId: 10, sourceProductIds: [11] });
    expect(mergeResult.merged).toBe(1);

    const updatedTarget = db
      .prepare('SELECT expiryBatches, shopStock FROM products WHERE id = 10')
      .get();
    expect(updatedTarget.shopStock).toBe(8);
    const mirror = JSON.parse(updatedTarget.expiryBatches);
    expect(mirror).toHaveLength(1);
    expect(mirror[0].batchNo).toBe('LOT-2027');
    expect(mirror[0].qty).toBe(3);
  });

  it('3. rotateBackups deletes orphaned superpos-*.db.attachments directories', () => {
    const backupDir = fs.mkdtempSync(path.join(tempDir, 'rot-'));
    const liveDb = path.join(backupDir, 'superpos-2026-11-26-01.db');
    const liveAtt = liveDb + '.attachments';
    const orphanAtt = path.join(backupDir, 'superpos-2025-01-01-00.db.attachments');

    fs.writeFileSync(liveDb, 'sqlite-dummy');
    fs.mkdirSync(liveAtt, { recursive: true });
    fs.mkdirSync(orphanAtt, { recursive: true });
    fs.writeFileSync(path.join(orphanAtt, 'old.jpg'), 'stale');

    rotateBackups(backupDir, 5);
    expect(fs.existsSync(liveAtt)).toBe(true);
    expect(fs.existsSync(orphanAtt)).toBe(false);
  });

  it('4. POST /api/expenses omits shiftId when paid from safe or bank', async () => {
    const adminRow = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    const cashierId = adminRow ? adminRow.id : 1;
    db.prepare(
      `INSERT INTO shifts (id, status, cashier_user_id, opened_at, opening_float_cents)
       VALUES (?, 'open', ?, datetime('now'), ?)`
    ).run('SHIFT-OPEN-1', cashierId, 50000);

    const resSafe = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Test-Role': 'admin',
        'X-Test-Uid': String(cashierId),
      },
      body: JSON.stringify({
        id: 'EXP-SAFE-1',
        amount: 2000,
        date: '2026-11-26',
        paymentSource: 'safe',
        reference: 'إيجار',
        idempotencyKey: 'idem-exp-safe-1',
        newDoc: {
          id: 'EXP-SAFE-1',
          type: 'expense',
          date: '2026-11-26',
          amount: 2000,
          reference: 'إيجار',
        },
        entries: [
          {
            id: 'L-1',
            date: '2026-11-26',
            account: 'expense',
            debit: 2000,
            credit: 0,
            documentRef: 'EXP-SAFE-1',
          },
          {
            id: 'L-2',
            date: '2026-11-26',
            account: 'safe',
            debit: 0,
            credit: 2000,
            documentRef: 'EXP-SAFE-1',
          },
        ],
      }),
    });
    expect(resSafe.status).toBe(200);
    const safeDoc = db.prepare('SELECT metadata FROM documents WHERE id = ?').get('EXP-SAFE-1');
    expect(JSON.parse(safeDoc.metadata).shiftId).toBeUndefined();

    const resCash = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Test-Role': 'admin',
        'X-Test-Uid': String(cashierId),
      },
      body: JSON.stringify({
        id: 'EXP-CASH-1',
        amount: 500,
        date: '2026-11-26',
        paymentSource: 'cash',
        reference: 'تنظيف',
        idempotencyKey: 'idem-exp-cash-1',
        newDoc: {
          id: 'EXP-CASH-1',
          type: 'expense',
          date: '2026-11-26',
          amount: 500,
          reference: 'تنظيف',
        },
        entries: [
          {
            id: 'L-3',
            date: '2026-11-26',
            account: 'expense',
            debit: 500,
            credit: 0,
            documentRef: 'EXP-CASH-1',
          },
          {
            id: 'L-4',
            date: '2026-11-26',
            account: 'cash',
            debit: 0,
            credit: 500,
            documentRef: 'EXP-CASH-1',
          },
        ],
      }),
    });
    expect(resCash.status).toBe(200);
    const cashDoc = db.prepare('SELECT metadata FROM documents WHERE id = ?').get('EXP-CASH-1');
    expect(JSON.parse(cashDoc.metadata).shiftId).toBe('SHIFT-OPEN-1');
  });

  it('5. GET /api/customers/:id/reconcile excludes cancelled documents consistently', async () => {
    db.prepare(
      `INSERT INTO customers (id, name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(50, 'عميل اختبار', 1000, 100000, 0, 0);

    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, metadata)
       VALUES (?, 'sale', '2026-11-26', 1000, 100000, 'posted', ?)`
    ).run('DOC-VALID-1', JSON.stringify({ customerId: 50 }));

    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, metadata)
       VALUES (?, 'sale', '2026-11-26', 500, 50000, 'cancelled', ?)`
    ).run('DOC-CANC-1', JSON.stringify({ customerId: 50 }));

    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
       VALUES (?, '2026-11-26', 'Accounts Receivable', 1000, 0, 100000, 0, 'DOC-VALID-1')`
    ).run('LED-1');
    db.prepare(
      `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef)
       VALUES (?, '2026-11-26', 'Accounts Receivable', 500, 0, 50000, 0, 'DOC-CANC-1')`
    ).run('LED-2');

    const res = await fetch(`${baseUrl}/api/customers/50/reconcile`, {
      headers: { 'X-Test-Role': 'admin' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reconciled).toBe(true);
    expect(body.calculated.debtCents).toBe(100000);
    expect(body.discrepancyCents).toBe(0);
  });

  it('6. POST & PUT /api/suppliers persist extended fiscal and logistics fields', async () => {
    const resCreate = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Role': 'admin' },
      body: JSON.stringify({
        id: 'SUP-EXT-1',
        name: 'مورد الشمال',
        phone: '0550000001',
        phoneSecondary: '0550000002',
        driverPlate: '16-12345-26',
        nif: '198816001234567',
        rc: '16/00-998877B19',
        nis: '000016009988771',
        articleNo: '16012345001',
        ccp: '0020112233/44',
        rib: '00799999002011223344',
        marketRegion: 'سوق السمار',
      }),
    });
    expect(resCreate.status).toBe(200);
    const created = await resCreate.json();
    expect(created.supplier.nif).toBe('198816001234567');
    expect(created.supplier.tax_id).toBe('198816001234567');
    expect(created.supplier.rc).toBe('16/00-998877B19');
    expect(created.supplier.driverPlate).toBe('16-12345-26');
    expect(created.supplier.marketRegion).toBe('سوق السمار');

    const resUpdate = await fetch(`${baseUrl}/api/suppliers/SUP-EXT-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Test-Role': 'admin' },
      body: JSON.stringify({
        name: 'مورد الشمال المحدث',
        marketRegion: 'الحميز',
      }),
    });
    expect(resUpdate.status).toBe(200);
    const updated = await resUpdate.json();
    expect(updated.supplier.marketRegion).toBe('الحميز');
    expect(updated.supplier.nif).toBe('198816001234567');
  });

  it('7. POST /api/purchase upserts product_batches from expiryBatches array', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, expiryBatches, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(70, 'جبن قابل للدهن', '700070', 200, 20000, 250, 25000, 0, 0, '[]', '{}');

    const resPurchase = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Role': 'admin' },
      body: JSON.stringify({
        idempotencyKey: 'purch-ext-batch-1',
        paymentMethod: 'cash',
        items: [
          {
            id: 70,
            name: 'جبن قابل للدهن',
            qtyAdded: 10,
            buyPrice: 200,
            expiryBatches: [{ batchNo: 'BATCH-PUR-1', expiryDate: '2027-09-30', qty: 10 }],
          },
        ],
      }),
    });
    expect(resPurchase.status).toBe(200);
    const batches = db.prepare('SELECT * FROM product_batches WHERE productId = 70').all();
    expect(batches).toHaveLength(1);
    expect(batches[0].batchNumber).toBe('BATCH-PUR-1');
    expect(batches[0].quantityCents).toBe(1000);
  });

  it('8. GET /api/mobile/pull exposes wholesaleBarcode and metadata.additionalBarcodes', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, wholesaleBarcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      80,
      'قهوة دمج',
      '800001',
      '800002',
      150,
      15000,
      200,
      20000,
      5,
      0,
      JSON.stringify({ additionalBarcodes: ['800003', ' 800004 '] })
    );

    const resPull = await fetch(`${baseUrl}/api/mobile/pull`, {
      headers: { 'X-Test-Role': 'admin' },
    });
    expect(resPull.status).toBe(200);
    const body = await resPull.json();
    const pulled = body.data.products.find(p => p.id === 80);
    expect(pulled).toBeDefined();
    expect(pulled.wholesaleBarcode).toBe('800002');
    expect(pulled.additionalBarcodes).toEqual(['800003', '800004']);
    expect(pulled.metadata).toBeUndefined();
  });

  it('9. POST /api/checkout persists explicit debitCents/creditCents and customer cents columns', async () => {
    db.prepare(
      `INSERT INTO products (id, name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, shopStock, warehouseStock, expiryBatches, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(90, 'سكر أبيض', '900090', 100, 10000, 150, 15000, 20, 0, '[]', '{}');
    db.prepare(
      `INSERT INTO customers (id, name, currentDebt, currentDebtCents, creditBalance, creditBalanceCents, creditLimit, creditLimitCents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(90, 'زبون آجل', 0, 0, 0, 0, 50000, 5000000);

    const resCheckout = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Test-Role': 'admin' },
      body: JSON.stringify({
        idempotencyKey: 'chk-cents-explicit-1',
        customerId: 90,
        paymentMethod: 'credit',
        amountPaidCents: 0,
        cart: [{ id: 90, name: 'سكر أبيض', qty: 2, price: 150 }],
      }),
    });
    expect(resCheckout.status).toBe(200);
    const out = await resCheckout.json();
    const docId = out.document?.id || out.documentId;
    expect(docId).toBeTruthy();
    const ledgerRows = db
      .prepare('SELECT debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(docId);
    expect(ledgerRows.length).toBeGreaterThanOrEqual(4);
    expect(
      ledgerRows.every(r => Number.isInteger(r.debitCents) && Number.isInteger(r.creditCents))
    ).toBe(true);
    const cust = db
      .prepare('SELECT currentDebtCents, creditBalanceCents FROM customers WHERE id = 90')
      .get();
    expect(cust.currentDebtCents).toBeGreaterThan(0);
    expect(cust.creditBalanceCents).toBe(0);
  });
});
