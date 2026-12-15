const request = require('supertest');
const { app, db } = require('../index');
const { calculateProfit } = require('../services/profitService');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { detectStaleMobileCount } = require('../services/mobileCountService');

describe('Phase 3 Accounting, Returns TVA, Shifts, Suppliers & Mobile Sync Fixes', () => {
  it('1. /api/returns/quick reverses exclusive TVA (TaxPayable), respects packTiers ceiling, and returns clientDocId idMap', async () => {
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('tvaEnabled', 'true'), ('taxPercent', '19'), ('tvaMode', 'exclusive') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run();

    try {
      const prodRes = await request(app)
        .post('/api/products')
        .set('x-test-role', 'admin')
        .send({
          name: 'حليب أطفال كرتونة',
          barcode: '6138800001001',
          buyPrice: 800,
          sellPrice: 1000,
          shopStock: 10,
          warehouseStock: 0,
          metadata: {
            packTiers: [
              { label: 'باكي 6', units: 6, barcode: '6138800001001-P6', unitPrice: 5400 },
            ],
          },
        });
      expect(prodRes.status).toBe(200);
      const prodId = prodRes.body.product.id;

      // Clean default policy so safe single cap (2000 DZD) applies
      db.prepare("DELETE FROM settings WHERE key = 'quickReturnMaxCashDzd'").run();
      const argon2 = require('argon2');
      const supPinHash = await argon2.hash('7788');
      const adminRoleRow = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get();
      db.prepare(
        `INSERT OR REPLACE INTO users (id, username, full_name, role_id, pin_hash, is_active, token_version, created_at)
         VALUES (9891, 'p3_sup', 'Phase3 Supervisor', ?, ?, 1, 1, '2026-01-01T00:00:00Z')`
      ).run(adminRoleRow ? adminRoleRow.id : 1, supPinHash);

      // Return using packTier price (5400 HT) -> +19% exclusive TVA = 1026 -> 6426 -> 5 DA settlement = 6430
      // Both directions (Decision Lock #7):
      // 1) Cashier 6430 DZD WITHOUT supervisorPin -> 403 QUICK_RETURN_LIMIT_EXCEEDED
      const blockedRetRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .send({
          clientDocId: 'TMP-RET-CLIENT-BLOCKED',
          idempotencyKey: 'idem-p3-qret-tva-nopin-1',
          refundMethod: 'cash',
          cart: [
            {
              id: prodId,
              qty: 1,
              packBarcode: '6138800001001-P6',
              price: 5400,
              priceCents: 540000,
            },
          ],
        });
      expect(blockedRetRes.status).toBe(403);
      expect(blockedRetRes.body.code).toBe('QUICK_RETURN_LIMIT_EXCEEDED');

      // 2) Same 6430 DZD WITH valid supervisorPin -> 200 success with override audit metadata
      const retRes = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .send({
          clientDocId: 'TMP-RET-CLIENT-1',
          idempotencyKey: 'idem-p3-qret-tva-1',
          refundMethod: 'cash',
          supervisorPin: '7788',
          cart: [
            {
              id: prodId,
              qty: 1,
              packBarcode: '6138800001001-P6',
              price: 5400,
              priceCents: 540000,
            },
          ],
        });

      expect(retRes.status).toBe(200);
      expect(retRes.body.success).toBe(true);
      expect(retRes.body.document.metadata.approvedById).toBe(9891);
      expect(retRes.body.document.metadata.approvedByName).toBe('Phase3 Supervisor');
      expect(retRes.body.document.metadata.liftedCeilings).toEqual(['single', 'daily']);
      expect(retRes.body.idMap['TMP-RET-CLIENT-1']).toBe(retRes.body.document.id);
      expect(retRes.body.document.clientDocId).toBe('TMP-RET-CLIENT-1');
      expect(retRes.body.document.details.taxAmountCents).toBeGreaterThan(0);

      const led = db
        .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
        .all(retRes.body.document.id);
      const sr = led.find(r => r.account === 'SalesRevenue');
      const tax = led.find(r => r.account === 'TaxPayable');
      const cash = led.find(r => r.account === 'Cash');
      expect(tax.debitCents).toBe(retRes.body.document.details.taxAmountCents);
      expect(sr.debitCents + tax.debitCents).toBe(cash.creditCents);
    } finally {
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('tvaEnabled', 'false'), ('taxPercent', '0'), ('tvaMode', 'inclusive') ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run();
    }
  });

  it('2. ShiftsRepository excludes cashOut events, safe transfers & TVA from profitability while keeping drawer reconciliation exact', () => {
    const repo = new ShiftsRepository(db);
    const cashierUid = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get()?.id;
    expect(cashierUid).toBeTruthy();
    const shiftId = 'SH-P3-TEST-1';
    db.prepare('DELETE FROM shift_cash_events WHERE shift_id = ?').run(shiftId);
    db.prepare('DELETE FROM shifts WHERE id = ?').run(shiftId);
    db.prepare(
      "INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at) VALUES (?, ?, 10000, 'open', '2026-11-28 08:00:00')"
    ).run(shiftId, cashierUid);

    // Sale: 1190 DZD TTC (1000 HT + 190 TVA), COGS = 600 DZD
    const sDoc = 'DOC-P3-SH-SALE';
    db.prepare(
      "INSERT OR REPLACE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, 'sale', '2026-11-28 10:00:00', 1190, 119000, 'posted', ?, ?)"
    ).run(
      sDoc,
      JSON.stringify({ cart: [{ id: 1, qty: 1, costCents: 60000 }], taxAmountCents: 19000 }),
      JSON.stringify({ shiftId })
    );
    db.prepare(
      "INSERT OR REPLACE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, '2026-11-28 10:00:00', 'Cash', 1190, 0, 119000, 0, 'sale', ?)"
    ).run('LED-P3-SH-1', sDoc);

    // Cash Out withdrawal of 300 DZD (NOT an expense!)
    repo.recordCashEvent(
      'EV-P3-COUT-1',
      shiftId,
      'cash_out',
      30000,
      'تسليم للخزينة',
      '2026-11-28 12:00:00'
    );

    // Transfer cashflow Cash -> Safe of 200 DZD (NOT an operating expense!)
    const trfDoc = 'DOC-P3-SH-TRF';
    db.prepare(
      "INSERT OR REPLACE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, 'cashflow', '2026-11-28 13:00:00', 200, 20000, 'posted', ?, ?)"
    ).run(trfDoc, JSON.stringify({ target: 'Safe' }), JSON.stringify({ shiftId }));
    db.prepare(
      "INSERT OR REPLACE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, '2026-11-28 13:00:00', 'Cash', 0, 200, 0, 20000, 'safe drop', ?), (?, '2026-11-28 13:00:00', 'Safe', 200, 0, 20000, 0, 'safe drop', ?)"
    ).run('LED-P3-TRF-C', trfDoc, 'LED-P3-TRF-S', trfDoc);

    // Real expense cashflow: 50 DZD
    const expDoc = 'DOC-P3-SH-EXP';
    db.prepare(
      "INSERT OR REPLACE INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, 'cashflow', '2026-11-28 14:00:00', 50, 5000, 'posted', ?, ?)"
    ).run(expDoc, JSON.stringify({ reason: 'أكياس' }), JSON.stringify({ shiftId }));
    db.prepare(
      "INSERT OR REPLACE INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, '2026-11-28 14:00:00', 'Cash', 0, 50, 0, 5000, 'exp', ?), (?, '2026-11-28 14:00:00', 'Expense', 50, 0, 5000, 0, 'exp', ?)"
    ).run('LED-P3-EXP-C', expDoc, 'LED-P3-EXP-E', expDoc);

    const recon = repo.getShiftReconciliation(shiftId);
    expect(recon.operatingExpensesCents).toBe(5000);
    expect(recon.expensesCents).toBe(35000);
    expect(recon.cashOutEventsCents).toBe(30000);
    // Expected drawer cash = 10000 (open) + 119000 (sale) - 5000 (exp) - 30000 (cash_out) - 20000 (safe transfer via otherCashMovementsCents)
    expect(recon.expectedCashCents).toBe(74000);

    const profit = repo.getShiftProfitability(shiftId);
    // HT revenue = 100000, COGS = 60000, gross = 40000, expenses = 5000 => net = 35000
    expect(profit.revenueCents).toBe(100000);
    expect(profit.expensesCents).toBe(5000);
    expect(profit.netProfitCents).toBe(35000);
  });

  it('3. POS debt settlement via /api/checkout creates payment doc (not sale) and supports split Cash + Bank', async () => {
    const custRes = await request(app).post('/api/customers').set('x-test-role', 'manager').send({
      name: 'زبون تسديد مقسم',
      phone: '0550776655',
      debt: 5000,
      idempotencyKey: 'idem-p3-cust-split-1',
    });
    const custId = custRes.body.customer.id;

    const payRes = await request(app).post('/api/checkout').set('x-test-role', 'manager').send({
      cart: [],
      customerId: custId,
      paymentMethod: 'split',
      amountPaid: 2000,
      amountPaidCents: 200000,
      cardPaid: 1000,
      cardPaidCents: 100000,
      idempotencyKey: 'idem-p3-split-debt-1',
    });

    expect(payRes.status).toBe(200);
    expect(payRes.body.document.type).toBe('payment');
    expect(payRes.body.document.amountCents).toBe(300000);

    const custAfter = db.prepare('SELECT currentDebtCents FROM customers WHERE id = ?').get(custId);
    expect(custAfter.currentDebtCents).toBe(200000);

    const led = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(payRes.body.document.id);
    expect(led.find(l => l.account === 'Cash').debitCents).toBe(200000);
    expect(led.find(l => l.account === 'Bank').debitCents).toBe(100000);
    expect(led.find(l => l.account === 'AccountsReceivable').creditCents).toBe(300000);
    expect(led.some(l => l.account === 'COGS')).toBe(false);
  });

  it('4. profitService avoids double-counting PO purchase + supplier_invoices linked by poId', async () => {
    const supId = 'SUP-P3-NODUP';
    await request(app)
      .post('/api/suppliers')
      .set('x-test-role', 'manager')
      .send({ id: supId, name: 'مورد بدون تكرار', creditLimitCents: 50000000 });
    const prodRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
      name: 'منتج فواتير الموردين',
      barcode: '6138800001009',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 10,
    });

    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .send({
        supplierId: supId,
        poId: 'PO-P3-LINK-1',
        idempotencyKey: 'idem-p3-pur-link-1',
        products: [{ productId: prodRes.body.product.id, qtyAdded: 10, buyPrice: 100 }],
      });
    expect(purRes.status).toBe(200);

    const invRes = await request(app)
      .post('/api/supplier-invoices')
      .set('x-test-role', 'manager')
      .send({
        id: 'INV-PO-P3-LINK-1',
        supplierId: supId,
        poId: 'PO-P3-LINK-1',
        purchaseDocId: purRes.body.document.id,
        date: purRes.body.document.date.slice(0, 10),
        totalAmount: 1000,
        paidAmount: 0,
        idempotencyKey: 'idem-p3-inv-link-1',
      });
    expect(invRes.status).toBe(200);

    const day = purRes.body.document.date.slice(0, 10);
    const summary = calculateProfit({ from: day, to: day, db });
    // Should only count the 1000 DA once (from supplier_invoices), not 2000 DA!
    const allInvsDay = db
      .prepare(
        'SELECT COALESCE(SUM(totalAmountCents), 0) as t FROM supplier_invoices WHERE date = ?'
      )
      .get(day).t;
    expect(summary.totalPurchasesCents).toBe(allInvsDay);
  });

  it('5. Mobile lookup returns packTiers, 0040 trigger tracks additionalBarcodes, bulk-approve creates MOB-COUNT docs, and stale check handles ISO T vs space', async () => {
    const prodRes = await request(app)
      .post('/api/products')
      .set('x-test-role', 'admin')
      .send({
        name: 'ماء معدني 6x1.5L',
        barcode: '6138800002001',
        buyPrice: 200,
        sellPrice: 250,
        shopStock: 10,
        metadata: {
          additionalBarcodes: ['6138800002001-ALT'],
          packTiers: [{ label: 'باكيت', units: 6, barcode: '6138800002001-PK', unitPrice: 1400 }],
        },
      });
    expect(prodRes.status).toBe(200);
    const prodId = prodRes.body.product.id;

    // Lookup via pack barcode
    const mobLookup = await request(app)
      .get('/api/mobile/inventory/6138800002001-PK')
      .set('x-test-role', 'cashier');
    expect(mobLookup.status).toBe(200);
    expect(mobLookup.body.packTiers).toHaveLength(1);
    expect(mobLookup.body.matchedPackTier.barcode).toBe('6138800002001-PK');

    // Insert pending_mobile_count using additionalBarcode -> 0040 trigger sets baseline_stock = 10
    db.prepare(
      "INSERT OR IGNORE INTO mobile_devices (device_id, device_name, is_active, created_at) VALUES ('DEV-P3-1', 'Phone 1', 1, 1700000000)"
    ).run();
    const scanTs = Math.floor(Date.now() / 1000) + 10;
    db.prepare(
      "INSERT OR REPLACE INTO sync_events (event_id, device_id, entity_type, entity_id, action, payload, created_at, sync_status) VALUES ('EVT-P3-TRIG', 'DEV-P3-1', 'inventory_count', '6138800002001-ALT', 'INSERT', '{\"counted\":15}', ?, 'processed')"
    ).run(scanTs);
    const countIns = db
      .prepare(
        "INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at) VALUES ('EVT-P3-TRIG', 'DEV-P3-1', '6138800002001-ALT', 15, 'pending', ?)"
      )
      .run(scanTs);
    const pendingRow = db
      .prepare('SELECT baseline_stock FROM pending_mobile_counts WHERE id = ?')
      .get(countIns.lastInsertRowid);
    expect(pendingRow.baseline_stock).toBe(10);

    // Bulk-approve creates adjustment document MOB-COUNT-<id>
    const bulkRes = await request(app)
      .post('/api/mobile/counts/bulk-approve')
      .set('x-test-role', 'manager')
      .send({ ids: [Number(countIns.lastInsertRowid)], force: true });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.approvedCount).toBe(1);

    const mobDoc = db
      .prepare('SELECT * FROM documents WHERE id = ?')
      .get(`MOB-COUNT-${countIns.lastInsertRowid}`);
    expect(mobDoc).toBeTruthy();
    expect(mobDoc.type).toBe('adjustment');
    expect(mobDoc.amountCents).toBe(100000); // 5 * 200 DZD

    // ISO 'T' timestamp earlier than scan should not falsely trigger stale conflict
    const prodAfter = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
    const staleRes = detectStaleMobileCount(
      db,
      { created_at: Math.floor(Date.now() / 1000) + 3600 },
      prodAfter
    );
    expect(staleRes.stale).toBe(false);
  });
});
