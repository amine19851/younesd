const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const { verifyChain } = require('../services/auditLog.service');

describe('INV-360-W5: 360° Inventory Zero-Defect Contract Matrix (Backend)', () => {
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
    for (const sid of createdSupplierIds.splice(0)) {
      db.prepare(
        'DELETE FROM supplier_invoice_items WHERE invoiceId IN (SELECT id FROM supplier_invoices WHERE supplierId = ?)'
      ).run(sid);
      db.prepare('DELETE FROM supplier_invoices WHERE supplierId = ?').run(sid);
      db.prepare('DELETE FROM purchase_orders WHERE supplierId = ?').run(sid);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(sid);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM product_batches WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM inventory_adjustments WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM document_items WHERE product_id = ?').run(pid);
      try {
        db.prepare('DELETE FROM product_merge_redirects WHERE source_id = ? OR target_id = ?').run(
          pid,
          pid
        );
      } catch {
        // table created lazily on first merge
      }
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
    }
    try {
      db.prepare("DELETE FROM product_sync_tombstones WHERE barcode LIKE 'CM360-%'").run();
    } catch {
      // optional table
    }
  });

  async function registerDev(devId) {
    createdDeviceIds.push(devId);
    const res = await request(app)
      .post('/api/mobile/register')
      .set('x-test-role', 'admin')
      .send({ device_id: devId, device_name: 'جهاز مصفوفة العقود' });
    expect(res.status).toBe(200);
    return res.body.token;
  }

  function insertProduct(fields = {}) {
    const uniq = crypto.randomUUID().slice(0, 8);
    const barcode = fields.barcode ?? `CM360-${uniq}`;
    const buyPrice = fields.buyPrice ?? 100;
    const sellPrice = fields.sellPrice ?? 150;
    const info = db
      .prepare(
        `INSERT INTO products (
          name, barcode, unitType, buyPrice, buyPriceCents, sellPrice, sellPriceCents,
          shopStock, warehouseStock, minStock, status, metadata, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .run(
        fields.name || `منتج عقد ${uniq}`,
        barcode,
        fields.unitType || 'piece',
        buyPrice,
        Math.round(buyPrice * 100),
        sellPrice,
        Math.round(sellPrice * 100),
        fields.shopStock ?? 0,
        fields.warehouseStock ?? 0,
        fields.minStock !== undefined ? fields.minStock : 5,
        fields.status ?? 'good',
        fields.metadata ? JSON.stringify(fields.metadata) : null
      );
    const pid = Number(info.lastInsertRowid);
    createdProductIds.push(pid);
    return { pid, barcode };
  }

  function insertSupplier() {
    const sid = `SUP-CM360-${crypto.randomUUID().slice(0, 8)}`;
    createdSupplierIds.push(sid);
    db.prepare('INSERT INTO suppliers (id, name, status, balanceCents) VALUES (?, ?, ?, 0)').run(
      sid,
      'مورد مصفوفة العقود',
      'active'
    );
    return sid;
  }

  function assertDocLedgerBalanced(docId) {
    const sums = db
      .prepare(
        'SELECT COALESCE(SUM(debitCents), 0) AS d, COALESCE(SUM(creditCents), 0) AS c, COUNT(*) AS cnt FROM ledger WHERE documentRef = ?'
      )
      .get(docId);
    expect(sums.cnt).toBeGreaterThanOrEqual(2);
    expect(sums.d).toBeGreaterThan(0);
    expect(sums.d).toBe(sums.c);
  }

  function assertBatchParity(productId) {
    const prod = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(productId);
    const shopBatchRow = db
      .prepare(
        "SELECT COALESCE(SUM(quantityCents), 0) AS q FROM product_batches WHERE productId = ? AND COALESCE(location, 'shop') = 'shop' AND quantityCents > 0"
      )
      .get(productId);
    const whBatchRow = db
      .prepare(
        "SELECT COALESCE(SUM(quantityCents), 0) AS q FROM product_batches WHERE productId = ? AND location = 'warehouse' AND quantityCents > 0"
      )
      .get(productId);
    expect(Number((shopBatchRow.q / 100).toFixed(3))).toBeCloseTo(
      Math.max(0, Number(prod.shopStock || 0)),
      2
    );
    expect(Number((whBatchRow.q / 100).toFixed(3))).toBeCloseTo(
      Math.max(0, Number(prod.warehouseStock || 0)),
      2
    );
  }

  it('Invariant 1 & 2: Balanced GL (SUM debitCents === SUM creditCents) and per-location batch parity across purchase COGS variance, transfer, adjust, and damage_writeoff', async () => {
    const devId = `cm360-inv12-${Date.now()}`;
    const token = await registerDev(devId);
    const supId = insertSupplier();

    // Start negative (-2 in shop) to also verify COGS variance GL balance on purchase
    const prod = insertProduct({
      name: 'زيت زيتون عقد 360',
      buyPrice: 500,
      sellPrice: 650,
      shopStock: -2,
      warehouseStock: 0,
      minStock: 0,
    });

    // 1) Purchase 12 units into warehouse at 550 DZD with batch -> balanced GL + batch parity
    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `cm360-pur-${Date.now()}`)
      .send({
        supplierId: supId,
        location: 'warehouse',
        products: [
          {
            productId: prod.pid,
            qtyAdded: 12,
            buyPrice: 550,
            location: 'warehouse',
            batchNumber: 'OLV-2027',
            expiryDate: '2027-06-01',
          },
        ],
      })
      .expect(200);
    const purDocId = purRes.body.document?.id || purRes.body.docId;
    expect(purDocId).toBeTruthy();
    createdDocIds.push(purDocId);
    assertDocLedgerBalanced(purDocId);
    assertBatchParity(prod.pid);

    // 2) Transfer 5 units warehouse -> shop via pack-unpack -> batch parity preserved in both locations
    await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .send({
        productId: prod.pid,
        shopDelta: 5,
        warehouseDelta: -5,
        batchNumber: 'OLV-2027',
        reason: 'تغذية الرف من المستودع',
      })
      .expect(200);
    assertBatchParity(prod.pid);

    // 3) Mobile damage_writeoff of 2 units from warehouse -> balanced Shrinkage/Inventory GL + batch parity
    const woffEv = `cm360-woff-${Date.now()}`;
    createdEventIds.push(woffEv);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: woffEv,
            entity_type: 'damage_writeoff',
            entity_id: prod.barcode,
            action: 'INSERT',
            payload: {
              productId: prod.pid,
              barcode: prod.barcode,
              location: 'warehouse',
              baseUnitsQty: 2,
              batchNumber: 'OLV-2027',
              reason: 'زجاجة مكسورة',
            },
          },
        ],
      })
      .expect(200);

    const woffRes = await request(app)
      .post(`/api/mobile/writeoffs/${encodeURIComponent(woffEv)}/approve`)
      .set('x-test-role', 'manager')
      .send({})
      .expect(200);
    expect(woffRes.body.documentId).toBeTruthy();
    createdDocIds.push(woffRes.body.documentId);
    assertDocLedgerBalanced(woffRes.body.documentId);
    assertBatchParity(prod.pid);
    expect(verifyChain(db).ok).toBe(true);
  });

  it('Invariant 3, 4 & 5: Merge keeps surviving target out of /pull deletedBarcodes, minStock=0 disables low status, and mobile variance mode preserves concurrent POS sales', async () => {
    const devId = `cm360-inv345-${Date.now()}`;
    const token = await registerDev(devId);

    const target = insertProduct({
      name: 'قهوة أرابيكا هدف',
      barcode: `CM360-T-${Date.now()}`,
      buyPrice: 200,
      sellPrice: 280,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 0,
    });
    const source = insertProduct({
      name: 'قهوة أرابيكا مكرر',
      barcode: `CM360-S-${Date.now()}`,
      buyPrice: 220,
      sellPrice: 280,
      shopStock: 2,
      warehouseStock: 0,
      metadata: {
        packTiers: [{ barcode: `CM360-PK-${Date.now()}`, label: 'علبة ×6', units: 6 }],
      },
    });

    await request(app)
      .post('/api/system/doctor/merge')
      .set('x-test-role', 'admin')
      .send({ targetProductId: target.pid, sourceProductIds: [source.pid] })
      .expect(200);

    // Tombstone injection MUST NOT poison /mobile/pull deletedBarcodes for surviving merged barcode
    db.prepare(
      "INSERT OR IGNORE INTO product_sync_tombstones (product_id, barcode, deleted_at) VALUES (?, ?, datetime('now'))"
    ).run(source.pid, source.barcode);
    const pullRes = await request(app)
      .get('/api/mobile/pull?since=2020-01-01%2000%3A00%3A00')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(pullRes.body.deletedBarcodes).not.toContain(source.barcode);

    // Now target has shopStock=12, minStock=0. Worker counts 14 (net variance +2), then POS sells 4 (stock -> 8).
    const evCnt = `cm360-cnt-${Date.now()}`;
    createdEventIds.push(evCnt);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evCnt,
            entity_type: 'inventory_count',
            entity_id: target.barcode,
            action: 'INSERT',
            payload: { counted: 14, location: 'shop' },
          },
        ],
      })
      .expect(200);

    const pending = await request(app)
      .get('/api/mobile/counts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const row = pending.body.counts.find(c => c.event_id === evCnt);
    expect(row).toBeTruthy();

    db.transaction(() => {
      db.prepare('UPDATE products SET shopStock = 8 WHERE id = ?').run(target.pid);
      require('../db').recordStockLedgerEntry(db, {
        productId: target.pid,
        location: 'shop',
        qtyChange: -4,
        valuationRateCents: 20000,
        voucherType: 'Sales Invoice',
        voucherRef: 'CM360-POS-SALE',
        createdBy: 'cashier',
      });
    })();

    // Variance mode: 8 + (14 - 12) = 10, minStock=0 keeps status === 'good'
    const varRes = await request(app)
      .post(`/api/mobile/counts/${row.id}/approve`)
      .set('x-test-role', 'manager')
      .send({ force: true, resolutionMode: 'variance' })
      .expect(200);
    expect(varRes.body.newStock).toBe(10);
    expect(varRes.body.product.status).toBe('good');
    createdDocIds.push(`MOB-COUNT-${row.id}`);
    assertDocLedgerBalanced(`MOB-COUNT-${row.id}`);
  });

  it('Invariant 6: Composite products are strictly blocked from purchase, reconcile, merge, and damage_writeoff', async () => {
    const devId = `cm360-comp-${Date.now()}`;
    const token = await registerDev(devId);
    const supId = insertSupplier();

    const regular = insertProduct({ name: 'منتج عادي', shopStock: 5 });
    const comp = insertProduct({
      name: 'باقة مركّبة عقد',
      shopStock: 0,
      metadata: { isComposite: true, components: [{ productId: regular.pid, qty: 2 }] },
    });

    const purRes = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `cm360-comp-pur-${Date.now()}`)
      .send({ supplierId: supId, products: [{ productId: comp.pid, qtyAdded: 3, buyPrice: 100 }] });
    expect(purRes.status).toBe(400);

    const recRes = await request(app)
      .post('/api/inventory/reconcile')
      .set('x-test-role', 'manager')
      .send({ reconciliationItems: [{ productId: comp.pid, shopStock: 5 }] });
    expect(recRes.status).toBe(400);

    const mergeRes = await request(app)
      .post('/api/system/doctor/merge')
      .set('x-test-role', 'admin')
      .send({ targetProductId: regular.pid, sourceProductIds: [comp.pid] });
    expect(mergeRes.status).toBe(400);

    const evCompWoff = `cm360-comp-woff-${Date.now()}`;
    createdEventIds.push(evCompWoff);
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evCompWoff,
            entity_type: 'damage_writeoff',
            entity_id: comp.barcode,
            action: 'INSERT',
            payload: {
              productId: comp.pid,
              barcode: comp.barcode,
              location: 'shop',
              baseUnitsQty: 1,
            },
          },
        ],
      })
      .expect(200);

    const woffRes = await request(app)
      .post(`/api/mobile/writeoffs/${encodeURIComponent(evCompWoff)}/approve`)
      .set('x-test-role', 'manager')
      .send({});
    expect(woffRes.status).toBe(400);
    expect(woffRes.body.code).toBe('COMPOSITE_PRODUCT_NOT_ALLOWED');
  });
});
