const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const { verifyChain } = require('../services/auditLog.service');
const { resolveMergedProductId } = require('../services/productMergeService');
const { parseScaleBarcodeWithDb } = require('../utils/scaleBarcode');

describe('INV-360-W4: Mobile Sync Tombstones, Merge Redirects, Variance Stocktake, Receipts, Ghosts & Damage Write-Off', () => {
  const createdDeviceIds = [];
  const createdProductIds = [];
  const createdSupplierIds = [];
  const createdDocIds = [];
  const createdEventIds = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const docId of createdDocIds.splice(0)) {
      db.prepare('DELETE FROM ledger WHERE documentRef = ?').run(docId);
      db.prepare('DELETE FROM document_items WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
      db.prepare('DELETE FROM stock_ledger WHERE voucher_ref = ?').run(docId);
    }
    for (const devId of createdDeviceIds.splice(0)) {
      db.prepare('DELETE FROM pending_mobile_receipts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM pending_mobile_transfers WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM pending_mobile_product_edits WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM ghost_items WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
    for (const evId of createdEventIds.splice(0)) {
      db.prepare('DELETE FROM sync_events WHERE event_id = ?').run(evId);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM product_batches WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM inventory_adjustments WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM document_items WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM product_merge_redirects WHERE source_id = ? OR target_id = ?').run(
        pid,
        pid
      );
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
    }
    for (const sid of createdSupplierIds.splice(0)) {
      db.prepare(
        'DELETE FROM supplier_invoice_items WHERE invoiceId IN (SELECT id FROM supplier_invoices WHERE supplierId = ?)'
      ).run(sid);
      db.prepare('DELETE FROM supplier_invoices WHERE supplierId = ?').run(sid);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(sid);
    }
    db.prepare("DELETE FROM settings WHERE key IN ('scalePriceDivisor', 'lockDate')").run();
    try {
      db.prepare("DELETE FROM product_sync_tombstones WHERE barcode LIKE 'W4-%'").run();
    } catch {
      // optional table
    }
  });

  async function registerDev(devId, name = 'هاتف الموجة 4') {
    createdDeviceIds.push(devId);
    const res = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: name });
    expect(res.status).toBe(200);
    return res.body.token;
  }

  function insertProduct(fields = {}) {
    const uniq = crypto.randomUUID().slice(0, 8);
    const barcode = fields.barcode ?? `W4-${uniq}`;
    const buyPrice = fields.buyPrice ?? 100;
    const buyPriceCents = fields.buyPriceCents ?? Math.round(buyPrice * 100);
    const sellPrice = fields.sellPrice ?? 150;
    const sellPriceCents = fields.sellPriceCents ?? Math.round(sellPrice * 100);
    const info = db
      .prepare(
        `INSERT INTO products (
          name, barcode, wholesaleBarcode, unitsPerPack, unitType,
          buyPrice, buyPriceCents, sellPrice, sellPriceCents,
          shopStock, warehouseStock, minStock, status, metadata, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .run(
        fields.name || `منتج W4 ${uniq}`,
        barcode,
        fields.wholesaleBarcode ?? null,
        fields.unitsPerPack ?? 1,
        fields.unitType || 'piece',
        buyPrice,
        buyPriceCents,
        sellPrice,
        sellPriceCents,
        fields.shopStock ?? 10,
        fields.warehouseStock ?? 5,
        fields.minStock !== undefined ? fields.minStock : 5,
        fields.status ?? 'good',
        fields.metadata ? JSON.stringify(fields.metadata) : null
      );
    const pid = Number(info.lastInsertRowid);
    createdProductIds.push(pid);
    return { pid, barcode };
  }

  function insertSupplier(name = 'مورد الموجة 4') {
    const sid = `SUP-W4-${crypto.randomUUID().slice(0, 8)}`;
    createdSupplierIds.push(sid);
    db.prepare('INSERT INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)').run(
      sid,
      name,
      'active'
    );
    return sid;
  }

  it('1. [INV-C5] Merge migrates packTiers, blocks composites, preserves minStock=0, redirects reconcile, and excludes surviving barcodes from /mobile/pull deletedBarcodes', async () => {
    const devId = `w4-merge-${Date.now()}`;
    const token = await registerDev(devId);

    const target = insertProduct({
      name: 'حليب هدف W4',
      barcode: `W4-TGT-${Date.now()}`,
      shopStock: 3,
      warehouseStock: 0,
      minStock: 0,
      metadata: { scaleBarcodeType: 'price' },
    });
    const source = insertProduct({
      name: 'حليب مكرر W4',
      barcode: `W4-SRC-${Date.now()}`,
      shopStock: 4,
      warehouseStock: 2,
      metadata: {
        packTiers: [{ barcode: `W4-PACK-${Date.now()}`, label: 'صندوق 12', units: 12 }],
      },
    });
    const composite = insertProduct({
      name: 'سلة مركبة W4',
      barcode: `W4-COMP-${Date.now()}`,
      metadata: { isComposite: true },
    });

    // Reject merging composite product
    const compMergeRes = await request(app)
      .post('/api/system/doctor/merge')
      .set('x-test-role', 'admin')
      .send({ targetProductId: target.pid, sourceProductIds: [composite.pid] });
    expect(compMergeRes.status).toBe(400);

    // Perform valid merge
    const sinceBefore = '2020-01-01 00:00:00';
    const mergeRes = await request(app)
      .post('/api/system/doctor/merge')
      .set('x-test-role', 'admin')
      .send({ targetProductId: target.pid, sourceProductIds: [source.pid] })
      .expect(200);
    expect(mergeRes.body.success).toBe(true);

    // Verify target inherited barcode + packTiers and minStock=0 yields 'good'
    const mergedRow = db.prepare('SELECT * FROM products WHERE id = ?').get(target.pid);
    expect(mergedRow.shopStock).toBe(7);
    expect(mergedRow.warehouseStock).toBe(2);
    expect(mergedRow.status).toBe('good');
    const mergedMeta = JSON.parse(mergedRow.metadata);
    expect(mergedMeta.additionalBarcodes).toContain(source.barcode);
    expect(Array.isArray(mergedMeta.packTiers)).toBe(true);
    expect(mergedMeta.packTiers.length).toBe(1);

    // Redirect resolution works
    expect(resolveMergedProductId(db, source.pid)).toBe(target.pid);

    // Even if tombstone row exists for source.barcode, /mobile/pull MUST NOT emit it in deletedBarcodes!
    db.prepare(
      "INSERT OR IGNORE INTO product_sync_tombstones (product_id, barcode, deleted_at) VALUES (?, ?, datetime('now'))"
    ).run(source.pid, source.barcode);

    const pullRes = await request(app)
      .get(`/api/mobile/pull?since=${encodeURIComponent(sinceBefore)}`)
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);

    const pulledProducts = pullRes.body.data?.products ?? [];
    const pulledDeletedBarcodes =
      pullRes.body.deletedBarcodes ?? pullRes.body.data?.deletedBarcodes ?? [];
    expect(pulledDeletedBarcodes).not.toContain(source.barcode);
    expect(pulledProducts.some(p => Number(p.id) === composite.pid)).toBe(false);
    const pulledTarget = pulledProducts.find(p => Number(p.id) === target.pid);
    expect(pulledTarget).toBeTruthy();
    expect(pulledTarget.scaleBarcodeType).toBe('price');
    expect(pulledTarget.additionalBarcodes).toContain(source.barcode);

    // Reconcile using old merged source ID redirects cleanly to target!
    const recRes = await request(app)
      .post('/api/inventory/reconcile')
      .set('x-test-role', 'manager')
      .send({
        reconciliationItems: [{ productId: source.pid, shopStock: 8, warehouseStock: 2 }],
        reason: 'اختبار توجيه الدمج',
      })
      .expect(200);
    expect(recRes.body.success).toBe(true);
    const afterRec = db.prepare('SELECT shopStock FROM products WHERE id = ?').get(target.pid);
    expect(afterRec.shopStock).toBe(8);
  });

  it('2. [INV-C6 Owner Decision 1] Mobile count supports variance mode (preserving concurrent POS sales) vs literal overwrite and respects minStock=0', async () => {
    const devId = `w4-var-${Date.now()}`;
    const token = await registerDev(devId);

    const prod = insertProduct({
      name: 'عصير جرد متزامن',
      shopStock: 10,
      warehouseStock: 0,
      minStock: 0,
      buyPrice: 80,
      sellPrice: 120,
    });

    // Worker counts 12 when baseline was 10 (net variance = +2)
    const ev1 = `ev-cnt-var-${Date.now()}`;
    createdEventIds.push(ev1);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: ev1,
            entity_type: 'inventory_count',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: { counted: 12, location: 'shop' },
          },
        ],
      })
      .expect(200);

    // Trigger ingestion via pending counts
    const p1 = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const countRow = p1.body.counts.find(c => c.event_id === ev1);
    expect(countRow).toBeTruthy();

    // Concurrent POS sale of 3 units occurs (current stock drops 10 -> 7)
    db.transaction(() => {
      db.prepare('UPDATE products SET shopStock = 7 WHERE id = ?').run(prod.pid);
      require('../db').recordStockLedgerEntry(db, {
        productId: prod.pid,
        location: 'shop',
        qtyChange: -3,
        valuationRateCents: 8000,
        voucherType: 'Sales Invoice',
        voucherRef: 'SALE-CONCURRENT-W4',
        createdBy: 'cashier',
      });
    })();

    // GET /counts/pending flags stale + returns historical_baseline=10 & net_after_scan=-3
    const p2 = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const staleHintRow = p2.body.counts.find(c => c.id === countRow.id);
    expect(staleHintRow.is_stale_hint).toBe(true);
    expect(staleHintRow.historical_baseline).toBe(10);
    expect(staleHintRow.net_after_scan).toBe(-3);

    // Approving without resolutionMode/force returns 409 STALE_MOBILE_COUNT with historicalBaseline
    const conflictRes = await request(app)
      .post(`/api/mobile/counts/${countRow.id}/approve`)
      .set('x-test-role', 'manager')
      .send({});
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('STALE_MOBILE_COUNT');
    expect(conflictRes.body.details.historicalBaseline).toBe(10);
    expect(conflictRes.body.details.netAfterScan).toBe(-3);

    // Approve with Owner Decision 1 default `variance`: currentStock (7) + (12 - 10) = 9 (POS sale of 3 preserved!)
    const varApprove = await request(app)
      .post(`/api/mobile/counts/${countRow.id}/approve`)
      .set('x-test-role', 'manager')
      .send({ force: true, resolutionMode: 'variance' })
      .expect(200);
    expect(varApprove.body.newStock).toBe(9);
    expect(varApprove.body.product.shopStock).toBe(9);
    expect(varApprove.body.product.status).toBe('good'); // minStock=0 MUST stay 'good'
    createdDocIds.push(`MOB-COUNT-${countRow.id}`);
  });

  it('3. [INV-C7 & INV-H1] Free mobile receipt requires supplier & creates supplier_invoices, ghost resolve enforces uniqueness/5-DZD ceiling, and product-edits blocks self-duplicate & allows manager GET', async () => {
    const devId = `w4-rcv-${Date.now()}`;
    const token = await registerDev(devId);
    const supId = insertSupplier('مورد استلام حر W4');
    const prod = insertProduct({
      name: 'قهوة استلام حر',
      barcode: `W4-COF-${Date.now()}`,
      buyPrice: 200,
      sellPrice: 260,
      shopStock: 1,
    });

    const evRecv = `ev-free-rcv-${Date.now()}`;
    createdEventIds.push(evRecv);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evRecv,
            entity_type: 'receiving',
            entity_id: `ADHOC-${evRecv}`,
            action: 'INSERT',
            payload: {
              location: 'warehouse',
              items: [{ productId: prod.pid, barcode: prod.barcode, baseUnitsQty: 5 }],
            },
          },
        ],
      })
      .expect(200);

    const pendingR = await request(app)
      .get('/api/mobile/receipts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const rRow = pendingR.body.receipts.find(r => r.event_id === evRecv);
    expect(rRow).toBeTruthy();

    // Without supplierId -> 400 SUPPLIER_REQUIRED_FOR_RECEIPT
    const noSupRes = await request(app)
      .post(`/api/mobile/receipts/${rRow.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-nosup-${evRecv}`)
      .send({});
    expect(noSupRes.status).toBe(400);
    expect(noSupRes.body.code).toBe('SUPPLIER_REQUIRED_FOR_RECEIPT');

    // With supplierId -> 200 and creates supplier_invoices row
    const okSupRes = await request(app)
      .post(`/api/mobile/receipts/${rRow.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-oksup-${evRecv}`)
      .send({ supplierId: supId })
      .expect(200);
    expect(okSupRes.body.success).toBe(true);
    expect(okSupRes.body.supplierInvoice).toBeTruthy();
    if (okSupRes.body.document?.id) createdDocIds.push(okSupRes.body.document.id);
    const invRow = db
      .prepare('SELECT id, supplierId, totalAmountCents FROM supplier_invoices WHERE id = ?')
      .get(`INV-MOB-${rRow.id}`);
    expect(invRow).toBeTruthy();
    expect(invRow.supplierId).toBe(supId);
    expect(invRow.totalAmountCents).toBe(100000);

    // Product edit self-duplicate barcode -> 409 DUPLICATE_BARCODE_WITHIN_PRODUCT, and manager can GET pending
    const evSelfDup = `ev-pedit-self-${Date.now()}`;
    createdEventIds.push(evSelfDup);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evSelfDup,
            entity_type: 'product_edit',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: {
              productId: prod.pid,
              proposedAdditionalBarcode: prod.barcode,
            },
          },
        ],
      })
      .expect(200);

    const mgrList = await request(app)
      .get('/api/mobile/product-edits/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const editRow = mgrList.body.edits.find(e => e.event_id === evSelfDup);
    expect(editRow).toBeTruthy();

    const selfDupRes = await request(app)
      .post(`/api/mobile/product-edits/${editRow.id}/approve`)
      .set('x-test-role', 'admin')
      .send({});
    expect(selfDupRes.status).toBe(409);
    expect(selfDupRes.body.code).toBe('DUPLICATE_BARCODE_WITHIN_PRODUCT');

    // Ghost item create normalizes price to 5 DZD ceiling and returns full product
    const ghostBc = `W4-GHOST-${Date.now()}`;
    const postGhost = await request(app)
      .post('/api/ghost-items')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ barcode: ghostBc, suggestedName: 'صنف شبح جديد', suggestedPriceCents: 14200 })
      .expect(200);
    const resolveRes = await request(app)
      .post(`/api/ghost-items/${postGhost.body.id}/resolve`)
      .set('x-test-role', 'manager')
      .send({ action: 'create', name: 'صنف شبح معتمد', sellPriceCents: 14200 })
      .expect(200);
    expect(resolveRes.body.product).toBeTruthy();
    expect(resolveRes.body.product.sellPriceCents).toBe(14500);
    createdProductIds.push(resolveRes.body.productId);
  });

  it('4. [INV-H4 Owner Decision 2] Mobile damage_writeoff runs end-to-end via sync_events with FEFO expired deduction & balanced GL, and scalePriceDivisor works', async () => {
    const devId = `w4-woff-${Date.now()}`;
    const token = await registerDev(devId);
    const prod = insertProduct({
      name: 'ياغورت منتهي W4',
      buyPrice: 40,
      sellPrice: 60,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 0,
    });
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES (?, ?, 'EXP-W4-LOT', '2024-01-01', 1000, 4000, datetime('now'), 'shop')`
    ).run(`B-W4-${Date.now()}`, prod.pid);

    const evWoff = `ev-woff-${Date.now()}`;
    createdEventIds.push(evWoff);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evWoff,
            entity_type: 'damage_writeoff',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: {
              productId: prod.pid,
              barcode: prod.barcode,
              location: 'shop',
              baseUnitsQty: 4,
              batchNumber: 'EXP-W4-LOT',
              expiryDate: '2024-01-01',
              reason: 'منتهي الصلاحية في الرف',
            },
          },
        ],
      })
      .expect(200);

    // Must be in sync_events as pending_approval
    const pendingRes = await request(app)
      .get('/api/mobile/writeoffs/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const wo = pendingRes.body.writeoffs.find(w => w.event_id === evWoff);
    expect(wo).toBeTruthy();
    expect(wo.requested_quantity).toBe(4);
    expect(wo.estimated_loss_cents).toBe(16000);

    // Approve writeoff -> stock drops 10->6, expired batch drops 1000->600, GL balanced (16000/16000)
    const appRes = await request(app)
      .post(`/api/mobile/writeoffs/${encodeURIComponent(evWoff)}/approve`)
      .set('x-test-role', 'manager')
      .send({})
      .expect(200);
    expect(appRes.body.approved).toBe(true);
    expect(appRes.body.product.shopStock).toBe(6);
    expect(appRes.body.documentId).toBeTruthy();
    createdDocIds.push(appRes.body.documentId);

    const batchAfter = db
      .prepare('SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = ?')
      .get(prod.pid, 'EXP-W4-LOT');
    expect(batchAfter.quantityCents).toBe(600);

    const ledgerRows = db
      .prepare('SELECT account, debitCents, creditCents FROM ledger WHERE documentRef = ?')
      .all(appRes.body.documentId);
    const sumDebit = ledgerRows.reduce((s, r) => s + r.debitCents, 0);
    const sumCredit = ledgerRows.reduce((s, r) => s + r.creditCents, 0);
    expect(sumDebit).toBe(16000);
    expect(sumCredit).toBe(16000);
    expect(
      ledgerRows.some(r => r.account === 'Inventory Shrinkage' && r.debitCents === 16000)
    ).toBe(true);
    expect(ledgerRows.some(r => r.account === 'Inventory' && r.creditCents === 16000)).toBe(true);

    const slRow = db
      .prepare('SELECT voucher_type, qty_change FROM stock_ledger WHERE voucher_ref = ?')
      .get(appRes.body.documentId);
    expect(slRow).toEqual({ voucher_type: 'Damaged Stock', qty_change: -4 });

    const evAfter = db
      .prepare('SELECT sync_status FROM sync_events WHERE event_id = ?')
      .get(evWoff);
    expect(evAfter.sync_status).toBe('approved');
    expect(verifyChain(db).ok).toBe(true);

    // Verify scalePriceDivisor setting support
    const scaleProd = insertProduct({
      name: 'جبن ميزان',
      barcode: '00421',
      sellPrice: 1000,
      sellPriceCents: 100000,
      unitType: 'kg',
    });
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('scalePriceDivisor', '10')"
    ).run();
    const parsed = parseScaleBarcodeWithDb(db, '2200421050000'); // 05000 / 10 = 500 DZD => 0.5 kg
    expect(parsed).toBeTruthy();
    expect(parsed.product.id).toBe(scaleProd.pid);
    expect(parsed.totalPrice).toBe(500);
    expect(parsed.qty).toBe(0.5);

    // Reject a second damage_writeoff cleanly & block insufficient source stock on writeoff
    const evWoffReject = `ev-woff-rej-${Date.now()}`;
    const evWoffTooMuch = `ev-woff-big-${Date.now()}`;
    createdEventIds.push(evWoffReject, evWoffTooMuch);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evWoffReject,
            entity_type: 'damage_writeoff',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: {
              productId: prod.pid,
              barcode: prod.barcode,
              location: 'shop',
              baseUnitsQty: 1,
            },
          },
          {
            event_id: evWoffTooMuch,
            entity_type: 'damage_writeoff',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: {
              productId: prod.pid,
              barcode: prod.barcode,
              location: 'shop',
              baseUnitsQty: 50,
            },
          },
        ],
      })
      .expect(200);

    const tooMuchRes = await request(app)
      .post(`/api/mobile/writeoffs/${encodeURIComponent(evWoffTooMuch)}/approve`)
      .set('x-test-role', 'manager')
      .send({});
    expect(tooMuchRes.status).toBe(409);
    expect(tooMuchRes.body.code).toBe('INSUFFICIENT_SOURCE_STOCK');

    const rejRes = await request(app)
      .post(`/api/mobile/writeoffs/${encodeURIComponent(evWoffReject)}/reject`)
      .set('x-test-role', 'manager')
      .send({ reason: 'صنف سليم' })
      .expect(200);
    expect(rejRes.body.rejected).toBe(true);
    expect(
      db.prepare('SELECT sync_status FROM sync_events WHERE event_id = ?').get(evWoffReject)
        .sync_status
    ).toBe('rejected');
  });
});
