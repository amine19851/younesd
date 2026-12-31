const request = require('supertest');
const crypto = require('crypto');
const { app, db } = require('../index');
const { verifyChain } = require('../services/auditLog.service');
const { transferBatchesBetweenLocations } = require('../services/costingService');
const ioShim = require('../routes/ioShim');

describe('Mobile Wave M2-A: Warehouse, PO Receiving, Transfers, FEFO Expiry & Product Edit Requests', () => {
  const createdDeviceIds = [];
  const createdProductIds = [];
  const createdSupplierIds = [];
  const createdPoIds = [];
  const createdDocIds = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const docId of createdDocIds.splice(0)) {
      db.prepare('DELETE FROM ledger WHERE documentRef = ?').run(docId);
      db.prepare('DELETE FROM document_items WHERE document_id = ?').run(docId);
      db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
      db.prepare('DELETE FROM stock_ledger WHERE voucher_ref = ?').run(docId);
    }
    for (const devId of createdDeviceIds.splice(0)) {
      try {
        db.prepare('DELETE FROM pending_mobile_receipts WHERE device_id = ?').run(devId);
        db.prepare('DELETE FROM pending_mobile_transfers WHERE device_id = ?').run(devId);
        db.prepare('DELETE FROM pending_mobile_product_edits WHERE device_id = ?').run(devId);
      } catch {
        // tables might not exist during Red phase before migration 0056
      }
      db.prepare('DELETE FROM pending_mobile_counts WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM sync_events WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM ghost_items WHERE device_id = ?').run(devId);
      db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
    }
    for (const sid of createdSupplierIds.splice(0)) {
      db.prepare(
        'DELETE FROM supplier_invoice_items WHERE invoiceId IN (SELECT id FROM supplier_invoices WHERE supplierId = ?)'
      ).run(sid);
      db.prepare('DELETE FROM supplier_invoices WHERE supplierId = ?').run(sid);
      db.prepare('DELETE FROM purchase_orders WHERE supplierId = ?').run(sid);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(sid);
    }
    for (const poId of createdPoIds.splice(0)) {
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(poId);
    }
    for (const pid of createdProductIds.splice(0)) {
      db.prepare('DELETE FROM product_batches WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM inventory_adjustments WHERE productId = ?').run(pid);
      db.prepare('DELETE FROM document_items WHERE product_id = ?').run(pid);
      db.prepare('DELETE FROM products WHERE id = ?').run(pid);
    }
    db.prepare(
      "DELETE FROM settings WHERE key IN ('enableWarehouse', 'mobileAllowStockLookup', 'mobileAllowExpectedStock')"
    ).run();
  });

  async function registerDev(devId, name = 'هاتف المستودع M2') {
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
    const barcode = fields.barcode ?? `613M2${uniq}`;
    const buyPrice = fields.buyPrice ?? 100;
    const buyPriceCents = fields.buyPriceCents ?? Math.round(buyPrice * 100);
    const sellPrice = fields.sellPrice ?? 150;
    const sellPriceCents = fields.sellPriceCents ?? Math.round(sellPrice * 100);
    const wholesalePrice = fields.wholesalePrice ?? 130;
    const wholesalePriceCents = fields.wholesalePriceCents ?? Math.round(wholesalePrice * 100);
    const info = db
      .prepare(
        `INSERT INTO products (
          name, barcode, wholesaleBarcode, unitsPerPack, unitType,
          buyPrice, buyPriceCents, sellPrice, sellPriceCents,
          wholesalePrice, wholesalePriceCents, shopStock, warehouseStock, minStock, status, metadata
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        fields.name || `منتج اختبار M2 ${uniq}`,
        barcode,
        fields.wholesaleBarcode ?? null,
        fields.unitsPerPack ?? 1,
        fields.unitType || 'piece',
        buyPrice,
        buyPriceCents,
        sellPrice,
        sellPriceCents,
        wholesalePrice,
        wholesalePriceCents,
        fields.shopStock ?? 10,
        fields.warehouseStock ?? 20,
        fields.minStock ?? 5,
        fields.status ?? 'good',
        typeof fields.metadata === 'string'
          ? fields.metadata
          : JSON.stringify(fields.metadata || {})
      );
    const pid = Number(info.lastInsertRowid);
    createdProductIds.push(pid);
    return { pid, barcode };
  }

  function insertSupplier(name = 'مورد M2') {
    const sid = `SUP-M2-${crypto.randomUUID().slice(0, 8)}`;
    createdSupplierIds.push(sid);
    db.prepare('INSERT INTO suppliers (id, name, phone, balanceCents) VALUES (?, ?, ?, 0)').run(
      sid,
      name,
      '0550112233'
    );
    return sid;
  }

  it('1. Ships migration 0056 tables, exposes enableWarehouse & mobileAllowStockLookup settings cleanly, and preserves audit chain', async () => {
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name IN ('pending_mobile_receipts', 'pending_mobile_transfers', 'pending_mobile_product_edits')`
      )
      .all()
      .map(r => r.name);
    expect(tables.sort()).toEqual([
      'pending_mobile_product_edits',
      'pending_mobile_receipts',
      'pending_mobile_transfers',
    ]);

    const devId = 'm2a-config-dev';
    const token = await registerDev(devId);

    const cfgBefore = await request(app)
      .get('/api/mobile/config')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(cfgBefore.body.config.enableWarehouse).toBe(false);
    expect(cfgBefore.body.config.allowStockLookup).toBe(false);

    await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ enableWarehouse: true, mobileAllowStockLookup: true })
      .expect(200);

    const cfgAfter = await request(app)
      .get('/api/mobile/config')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(cfgAfter.body.config.enableWarehouse).toBe(true);
    expect(cfgAfter.body.config.allowStockLookup).toBe(true);
    expect(cfgAfter.body.config.allowExpectedStock).toBe(false);

    const auditActions = db
      .prepare(
        "SELECT action FROM audit_logs WHERE entity_type = 'setting' AND entity_id IN ('enableWarehouse', 'mobileAllowStockLookup')"
      )
      .all()
      .map(r => r.action);
    expect(auditActions).toContain('WAREHOUSE_POLICY_CHANGED');
    expect(auditActions).toContain('MOBILE_STOCK_LOOKUP_SETTING_CHANGED');
    expect(verifyChain(db).ok).toBe(true);
  });

  it('2. Hardens transferBatchesBetweenLocations (valid FEFO first + explicit batchNumber), Bearer ghost-items, live-scan Socket.IO stripping, and PUT /products/:id barcode/metadata/audit guards', async () => {
    const devId = 'm2a-hardening-dev';
    const token = await registerDev(devId);

    const { pid, barcode } = insertProduct({
      name: 'حليب مجمّع',
      buyPrice: 90,
      sellPrice: 130,
      shopStock: 0,
      warehouseStock: 10,
      wholesaleBarcode: `WH-${Date.now()}`,
      metadata: {
        brand: 'Soummam',
        additionalBarcodes: ['ALT-M2-KEEP'],
        packTiers: [{ barcode: 'TIER-M2-01', units: 6 }],
      },
    });
    const other = insertProduct({
      name: 'منتج منافس للباركود',
      wholesaleBarcode: 'CONFLICT-WH-999',
      metadata: { additionalBarcodes: ['CONFLICT-ALT-888'] },
    });

    // Expired vs valid warehouse batches -> auto transfer MUST take valid batch first!
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES
         ('B-EXP', ?, 'LOT-EXPIRED', '2020-01-01', 500, 9000, datetime('now'), 'warehouse'),
         ('B-VAL', ?, 'LOT-VALID', '2028-06-01', 500, 9000, datetime('now'), 'warehouse')`
    ).run(pid, pid);

    db.transaction(() => {
      transferBatchesBetweenLocations(db, {
        productId: pid,
        fromLocation: 'warehouse',
        toLocation: 'shop',
        qty: 3,
      });
    })();

    const validWhAfter = db
      .prepare(
        "SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = 'LOT-VALID' AND location = 'warehouse'"
      )
      .get(pid);
    const expiredWhAfter = db
      .prepare(
        "SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = 'LOT-EXPIRED' AND location = 'warehouse'"
      )
      .get(pid);
    const validShopAfter = db
      .prepare(
        "SELECT quantityCents FROM product_batches WHERE productId = ? AND batchNumber = 'LOT-VALID' AND location = 'shop'"
      )
      .get(pid);
    expect(validWhAfter.quantityCents).toBe(200);
    expect(expiredWhAfter.quantityCents).toBe(500);
    expect(validShopAfter.quantityCents).toBe(300);

    // Explicit batchNumber insufficient -> 409 INSUFFICIENT_BATCH_STOCK
    let batchErr = null;
    try {
      db.transaction(() => {
        transferBatchesBetweenLocations(db, {
          productId: pid,
          fromLocation: 'warehouse',
          toLocation: 'shop',
          qty: 5,
          batchNumber: 'LOT-VALID',
        });
      })();
    } catch (err) {
      batchErr = err;
    }
    expect(batchErr).toBeTruthy();
    expect(batchErr.statusCode).toBe(409);
    expect(batchErr.code).toBe('INSUFFICIENT_BATCH_STOCK');

    // PUT /api/products/:id rejects cross-product conflict in wholesale/additionalBarcodes -> 409 BARCODE_CONFLICT
    const conflictRes = await request(app)
      .put(`/api/products/${pid}`)
      .set('x-test-role', 'admin')
      .send({ wholesaleBarcode: 'CONFLICT-ALT-888' });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('BARCODE_CONFLICT');
    expect(other.pid).toBeGreaterThan(0);

    // PUT /api/products/:id validates buyPrice alone against existing sellPrice (130)
    const badCostRes = await request(app)
      .put(`/api/products/${pid}`)
      .set('x-test-role', 'admin')
      .send({ buyPrice: 150 });
    expect(badCostRes.status).toBe(400);
    expect(badCostRes.body.code).toBe('PRICE_BELOW_COST');

    // PUT /api/products/:id merges partial metadata preserving brand/packTiers & seals audit_log
    const okUpdate = await request(app)
      .put(`/api/products/${pid}`)
      .set('x-test-role', 'admin')
      .send({ metadata: { additionalBarcodes: ['ALT-M2-KEEP', 'ALT-M2-NEW'] } })
      .expect(200);
    const savedMeta = JSON.parse(okUpdate.body.product.metadata);
    expect(savedMeta.brand).toBe('Soummam');
    expect(savedMeta.packTiers).toEqual([{ barcode: 'TIER-M2-01', units: 6 }]);
    expect(savedMeta.additionalBarcodes).toEqual(['ALT-M2-KEEP', 'ALT-M2-NEW']);
    const prodAudit = db
      .prepare(
        "SELECT action FROM audit_log WHERE entity = 'product' AND entity_id = ? ORDER BY id DESC LIMIT 1"
      )
      .get(String(pid));
    expect(prodAudit?.action).toBe('PRODUCT_UPDATED');
    expect(verifyChain(db).ok).toBe(true);

    // POST /api/ghost-items accepts Bearer token + x-device-id
    const ghostRes = await request(app)
      .post('/api/ghost-items')
      .set('x-device-id', devId)
      .set('Authorization', `Bearer ${token}`)
      .send({ device_id: devId, barcode: 'GHOST-BEARER-001', notes: 'صنف غير معرف بالهاتف' });
    expect(ghostRes.status).toBe(200);
    expect(ghostRes.body.barcode).toBe('GHOST-BEARER-001');
    expect(ghostRes.body.status).toBe('pending');

    // POST /api/mobile/live-scan strips buyPrice/buyPriceCents from Socket.IO emit while keeping shopStock & sellPriceCents
    const emitSpy = vi.spyOn(ioShim.io, 'emit');
    await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ device_id: devId, barcode })
      .expect(200);
    const scanEmit = emitSpy.mock.calls.find(c => c[0] === 'phone_scan_barcode');
    expect(scanEmit).toBeTruthy();
    expect(scanEmit[1].buyPrice).toBeUndefined();
    expect(scanEmit[1].buyPriceCents).toBeUndefined();
    expect(scanEmit[1].shopStock).toBe(0);
    expect(scanEmit[1].sellPriceCents).toBe(13000);
  });

  it('3. Upgrades GET /api/mobile/pull (minStock, unitType, expirySummary, COALESCE cursor), GET /mobile/purchase-orders, and expiring batches days=0/location', async () => {
    const devId = 'm2a-reads-dev';
    const token = await registerDev(devId);
    const supId = insertSupplier('مورد المخبوزات');

    const { pid, barcode } = insertProduct({
      name: 'زيت زيتون بكر',
      unitType: 'liter',
      minStock: 8,
      buyPrice: 400,
      sellPrice: 550,
      shopStock: 3,
      warehouseStock: 12,
    });
    db.prepare(
      "UPDATE products SET updated_at = '', imageUrl = '/uploads/oil-virgin.webp' WHERE id = ?"
    ).run(pid);
    const { pid: blobPid, barcode: blobBarcode } = insertProduct({
      name: 'منتج بصورة base64 ضخمة',
      buyPrice: 50,
      sellPrice: 80,
      shopStock: 4,
    });
    db.prepare(
      "UPDATE products SET imageUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' WHERE id = ?"
    ).run(blobPid);
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES
         ('B-OIL-EXP', ?, 'OIL-OLD', '2020-02-01', 100, 40000, datetime('now'), 'shop'),
         ('B-OIL-SOON', ?, 'OIL-SOON', date('now', '+5 days'), 300, 40000, datetime('now'), 'warehouse'),
         ('B-OIL-EMPTY', ?, 'OIL-ZERO', date('now', '+2 days'), 0, 40000, datetime('now'), 'warehouse')`
    ).run(pid, pid, pid);

    const pullRes = await request(app)
      .get('/api/mobile/pull')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    const pulled = pullRes.body.data.products.find(p => p.barcode === barcode);
    expect(pulled).toBeTruthy();
    expect(pulled.minStock).toBe(8);
    expect(pulled.unitType).toBe('liter');
    expect(pulled.imageUrl).toBe('/uploads/oil-virgin.webp');
    expect(pulled.expirySummary).toBeTruthy();
    expect(pulled.expirySummary.activeBatchCount).toBe(2);
    expect(pulled.expirySummary.nearestExpiry).toBe('2020-02-01');

    const pulledBlob = pullRes.body.data.products.find(p => p.barcode === blobBarcode);
    expect(pulledBlob).toBeTruthy();
    expect(pulledBlob.imageUrl).toBeUndefined();

    // Verify /api/mobile/live-scan exposes safe imageUrl and strips data: URIs
    const liveWithImg = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ device_id: devId, barcode })
      .expect(200);
    expect(liveWithImg.body.product.imageUrl).toBe('/uploads/oil-virgin.webp');

    const liveWithBlob = await request(app)
      .post('/api/mobile/live-scan')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({ device_id: devId, barcode: blobBarcode })
      .expect(200);
    expect(liveWithBlob.body.product.imageUrl).toBeUndefined();

    // Create PO and verify GET /api/mobile/purchase-orders omits sensitive unit cost on device auth
    const poId = `PO-M2-${crypto.randomUUID().slice(0, 6)}`;
    createdPoIds.push(poId);
    db.prepare(
      `INSERT INTO purchase_orders (id, supplierId, date, status, totalAmountCents, notes)
       VALUES (?, ?, date('now'), 'قيد الانتظار', 40000, ?)`
    ).run(
      poId,
      supId,
      JSON.stringify({
        orderNumber: 'PO-2026-88',
        supplierName: 'مورد المخبوزات',
        items: [
          { id: pid, name: 'زيت زيتون بكر', barcode, qty: 10, unitPrice: 400, receivedQty: 2 },
        ],
      })
    );

    const poRes = await request(app)
      .get('/api/mobile/purchase-orders')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    expect(poRes.body.success).toBe(true);
    const foundPo = poRes.body.purchaseOrders.find(p => p.id === poId);
    expect(foundPo).toBeTruthy();
    expect(foundPo.totalAmount).toBeUndefined();
    expect(foundPo.totalAmountCents).toBeUndefined();
    expect(foundPo.items[0].productId).toBe(pid);
    expect(foundPo.items[0].qty).toBe(10);
    expect(foundPo.items[0].receivedQty).toBe(2);
    expect(foundPo.items[0].remainingQty).toBe(8);
    expect(foundPo.items[0].unitPrice).toBeUndefined();
    expect(foundPo.items[0].unitCostCents).toBeUndefined();

    // days=0 returns expired batches ONLY; location='shop' filters to shop only
    const expZero = await request(app)
      .get('/api/mobile/batches/expiring?days=0&location=shop')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .expect(200);
    const zeroIds = expZero.body.batches.filter(b => b.productId === pid).map(b => b.batchNumber);
    expect(zeroIds).toEqual(['OIL-OLD']);

    const whTen = await request(app)
      .get('/api/batches/expiring?days=10&location=warehouse')
      .set('x-test-role', 'manager')
      .expect(200);
    const whIds = whTen.body.batches.filter(b => b.productId === pid).map(b => b.batchNumber);
    expect(whIds).toEqual(['OIL-SOON']);
  });

  it('4. Executes full PO receiving lifecycle: push baseUnitsQty without double-multiply, multi-batch expiry, COST_REQUIRED, PO_OVER_RECEIPT, COGS Variance, partial -> full status & idempotency', async () => {
    const devId = 'm2a-recv-dev';
    const token = await registerDev(devId);
    const supId = insertSupplier('مورد الألبان');

    const { pid: milkId, barcode: milkBc } = insertProduct({
      name: 'حليب علبة 12',
      wholesaleBarcode: '613M2CARTONMILK',
      unitsPerPack: 12,
      buyPrice: 100,
      sellPrice: 130,
      shopStock: -3, // Negative shop stock to verify COGS Variance reconciliation
      warehouseStock: 0,
    });
    const { pid: zeroCostId, barcode: zeroCostBc } = insertProduct({
      name: 'منتج بلا تكلفة',
      buyPrice: 0,
      buyPriceCents: 0,
      sellPrice: 50,
      shopStock: 0,
      warehouseStock: 0,
    });

    const poId = `PO-RECV-${crypto.randomUUID().slice(0, 6)}`;
    createdPoIds.push(poId);
    db.prepare(
      `INSERT INTO purchase_orders (id, supplierId, date, status, totalAmountCents, notes)
       VALUES (?, ?, date('now'), 'قيد الانتظار', 240000, ?)`
    ).run(
      poId,
      supId,
      JSON.stringify({
        orderNumber: 'PO-RECV-01',
        supplierName: 'مورد الألبان',
        items: [
          {
            productId: milkId,
            barcode: milkBc,
            productName: 'حليب علبة 12',
            qty: 20,
            unitPrice: 110,
            receivedQty: 0,
          },
          {
            productId: zeroCostId,
            barcode: zeroCostBc,
            productName: 'منتج بلا تكلفة',
            qty: 5,
            unitPrice: 0,
            receivedQty: 0,
          },
        ],
      })
    );

    // Push zero-cost receiving first -> COST_REQUIRED unless manager provides cost override or allowZeroCost
    const evZero = `ev-recv-zero-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evZero,
            entity_type: 'receiving',
            entity_id: poId,
            action: 'INSERT',
            payload: {
              poId,
              supplierId: supId,
              location: 'warehouse',
              items: [{ productId: zeroCostId, barcode: zeroCostBc, baseUnitsQty: 2 }],
            },
          },
        ],
      })
      .expect(200);

    const pendingZero = await request(app)
      .get('/api/mobile/receipts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const rZero = pendingZero.body.receipts.find(r => r.event_id === evZero);
    expect(rZero).toBeTruthy();

    const failCost = await request(app)
      .post(`/api/mobile/receipts/${rZero.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-zero-${evZero}`)
      .send({});
    expect(failCost.status).toBe(400);
    expect(failCost.body.code).toBe('COST_REQUIRED');

    // Reject zero-cost receipt cleanly
    await request(app)
      .post(`/api/mobile/receipts/${rZero.id}/reject`)
      .set('x-test-role', 'manager')
      .expect(200);

    // Push valid partial multi-batch receipt using carton barcode rawBarcode WITH unitResolved=true & baseUnitsQty=12 (must NOT multiply 12*12!)
    const evPart1 = `ev-recv-p1-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evPart1,
            entity_type: 'receiving',
            entity_id: poId,
            action: 'INSERT',
            payload: {
              poId,
              supplierId: supId,
              location: 'shop',
              items: [
                {
                  productId: milkId,
                  barcode: milkBc,
                  rawBarcode: '613M2CARTONMILK',
                  baseUnitsQty: 7,
                  unitResolved: true,
                  batchNumber: 'MILK-LOT-A',
                  expiryDate: '2027-08-01',
                },
                {
                  productId: milkId,
                  barcode: milkBc,
                  baseUnitsQty: 5,
                  unitResolved: true,
                  expiryDate: '2027-12-01', // No batchNumber -> server MUST auto-generate & save batch
                },
              ],
            },
          },
        ],
      })
      .expect(200);

    const pendingP1 = await request(app)
      .get('/api/mobile/receipts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const rP1 = pendingP1.body.receipts.find(r => r.event_id === evPart1);
    expect(rP1).toBeTruthy();

    const idemKey1 = `idem-p1-${evPart1}`;
    const appRes1 = await request(app)
      .post(`/api/mobile/receipts/${rP1.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', idemKey1)
      .send({})
      .expect(200);
    expect(appRes1.body.success).toBe(true);
    const purDocId = appRes1.body.document.id;
    createdDocIds.push(purDocId);

    // Replay same Idempotency-Key -> duplicate true, stock unchanged
    const replayRes1 = await request(app)
      .post(`/api/mobile/receipts/${rP1.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', idemKey1)
      .send({})
      .expect(200);
    expect(replayRes1.body.duplicate).toBe(true);

    const prodAfter1 = db
      .prepare('SELECT shopStock, warehouseStock, buyPriceCents, status FROM products WHERE id = ?')
      .get(milkId);
    // -3 + 7 + 5 = 9 units in shop (never 12*12!)
    expect(prodAfter1.shopStock).toBe(9);
    expect(prodAfter1.status).toBe('good');

    const milkBatches = db
      .prepare(
        'SELECT batchNumber, expiryDate, quantityCents, location FROM product_batches WHERE productId = ? ORDER BY expiryDate ASC'
      )
      .all(milkId);
    expect(milkBatches.length).toBe(2);
    expect(milkBatches[0].batchNumber).toBe('MILK-LOT-A');
    expect(milkBatches[0].location).toBe('shop');
    expect(milkBatches[1].expiryDate).toBe('2027-12-01');

    // COGS Variance balanced ledger check
    const ledSums = db
      .prepare(
        'SELECT COALESCE(SUM(debitCents),0) as d, COALESCE(SUM(creditCents),0) as c FROM ledger WHERE documentRef = ?'
      )
      .get(purDocId);
    expect(ledSums.d).toBe(ledSums.c);
    expect(ledSums.d).toBeGreaterThan(0);

    // audit_log PURCHASE_CREATED fixed itemCount (=2, not 0!) + MOBILE_RECEIPT_APPROVED sealed
    const purAudit = db
      .prepare(
        "SELECT payload_json FROM audit_log WHERE action = 'PURCHASE_CREATED' AND entity_id = ?"
      )
      .get(purDocId);
    expect(JSON.parse(purAudit.payload_json).itemCount).toBe(2);
    expect(verifyChain(db).ok).toBe(true);

    // PO status is now 'استلام جزئي' and receivedQty=12
    const poRow1 = db.prepare('SELECT status, notes FROM purchase_orders WHERE id = ?').get(poId);
    expect(poRow1.status).toBe('استلام جزئي');
    const poItems1 = JSON.parse(poRow1.notes).items;
    expect(poItems1.find(i => i.productId === milkId).receivedQty).toBe(12);

    // Over-receipt check -> 409 PO_OVER_RECEIPT
    const evOver = `ev-recv-over-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evOver,
            entity_type: 'receiving',
            entity_id: poId,
            action: 'INSERT',
            payload: {
              poId,
              supplierId: supId,
              location: 'warehouse',
              items: [{ productId: milkId, barcode: milkBc, baseUnitsQty: 10 }], // 12+10 = 22 > 20!
            },
          },
        ],
      })
      .expect(200);

    const pendingOver = await request(app)
      .get('/api/mobile/receipts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const rOver = pendingOver.body.receipts.find(r => r.event_id === evOver);
    const overResp = await request(app)
      .post(`/api/mobile/receipts/${rOver.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-over-${evOver}`)
      .send({});
    expect(overResp.status).toBe(409);
    expect(overResp.body.code).toBe('PO_OVER_RECEIPT');

    // Also test same batchNumber with conflicting expiryDate -> 409 BATCH_EXPIRY_CONFLICT
    const evBadExp = `ev-recv-bexp-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evBadExp,
            entity_type: 'receiving',
            entity_id: poId,
            action: 'INSERT',
            payload: {
              poId,
              supplierId: supId,
              location: 'shop',
              items: [
                {
                  productId: milkId,
                  barcode: milkBc,
                  baseUnitsQty: 1,
                  batchNumber: 'MILK-LOT-A',
                  expiryDate: '2029-01-01', // conflicts with 2027-08-01!
                },
              ],
            },
          },
        ],
      })
      .expect(200);
    const pBadExp = await request(app)
      .get('/api/mobile/receipts/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const rBadExp = pBadExp.body.receipts.find(r => r.event_id === evBadExp);
    const conflictExpResp = await request(app)
      .post(`/api/mobile/receipts/${rBadExp.id}/approve`)
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-bexp-${evBadExp}`)
      .send({});
    expect(conflictExpResp.status).toBe(409);
    expect(conflictExpResp.body.code).toBe('BATCH_EXPIRY_CONFLICT');
  });

  it('5. Executes warehouse <-> shop transfers via pending_mobile_transfers: baseline snapshot, stale check, NO negative source even with force=true, explicit batch FEFO, dual Stock Transfer ledger rows, zero financial ledger rows', async () => {
    const devId = 'm2a-xfer-dev';
    const token = await registerDev(devId);

    const { pid, barcode } = insertProduct({
      name: 'ياغورت داني',
      buyPrice: 35,
      sellPrice: 50,
      shopStock: 2,
      warehouseStock: 10,
    });
    db.prepare(
      `INSERT INTO product_batches (id, productId, batchNumber, expiryDate, quantityCents, costCents, createdAt, location)
       VALUES ('B-YOG-1', ?, 'YOG-LOT-1', '2028-03-01', 1000, 3500, datetime('now'), 'warehouse')`
    ).run(pid);

    const evTrf1 = `ev-trf-1-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evTrf1,
            entity_type: 'transfer',
            entity_id: barcode,
            action: 'INSERT',
            payload: {
              productId: pid,
              fromLocation: 'warehouse',
              toLocation: 'shop',
              requestedQty: 6,
              batchNumber: 'YOG-LOT-1',
            },
          },
        ],
      })
      .expect(200);

    const pendingTrf = await request(app)
      .get('/api/mobile/transfers/pending')
      .set('x-test-role', 'manager')
      .expect(200);
    const tRow1 = pendingTrf.body.transfers.find(t => t.event_id === evTrf1);
    expect(tRow1).toBeTruthy();
    expect(tRow1.baseline_source_stock).toBe(10); // warehouse stock, NOT shopStock!

    // Simulate concurrent warehouse deduction between scan & approval -> 409 STALE_TRANSFER_STOCK
    db.transaction(() => {
      db.prepare('UPDATE products SET warehouseStock = 4 WHERE id = ?').run(pid);
      require('../db').recordStockLedgerEntry(db, {
        productId: pid,
        location: 'warehouse',
        qtyChange: -6,
        valuationRateCents: 3500,
        voucherType: 'Manual Adjustment',
        voucherRef: 'CONCURRENT-MOVE',
        createdBy: 'admin',
      });
    })();

    const staleRes = await request(app)
      .post(`/api/mobile/transfers/${tRow1.id}/approve`)
      .set('x-test-role', 'manager')
      .send({});
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.code).toBe('STALE_TRANSFER_STOCK');

    // Even with force=true, transferring 6 from 4 remaining MUST be rejected with 409 INSUFFICIENT_SOURCE_STOCK!
    const forceShortRes = await request(app)
      .post(`/api/mobile/transfers/${tRow1.id}/approve`)
      .set('x-test-role', 'manager')
      .send({ force: true });
    expect(forceShortRes.status).toBe(409);
    expect(forceShortRes.body.code).toBe('INSUFFICIENT_SOURCE_STOCK');

    // Override quantity=3 with force=true -> succeeds cleanly!
    const ledgerCountBefore = db.prepare('SELECT COUNT(*) as c FROM ledger').get().c;
    const docsCountBefore = db.prepare('SELECT COUNT(*) as c FROM documents').get().c;

    const appTrf = await request(app)
      .post(`/api/mobile/transfers/${tRow1.id}/approve`)
      .set('x-test-role', 'manager')
      .send({ force: true, quantity: 3 })
      .expect(200);
    expect(appTrf.body.success).toBe(true);

    const pAfter = db
      .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
      .get(pid);
    expect(pAfter.shopStock).toBe(5);
    expect(pAfter.warehouseStock).toBe(1);

    const slRows = db
      .prepare(
        'SELECT location, qty_change, voucher_type FROM stock_ledger WHERE voucher_ref = ? ORDER BY qty_change ASC'
      )
      .all(`MOB-TRF-${tRow1.id}`);
    expect(slRows).toEqual([
      { location: 'warehouse', qty_change: -3, voucher_type: 'Stock Transfer' },
      { location: 'shop', qty_change: 3, voucher_type: 'Stock Transfer' },
    ]);

    // Zero financial GL or document pollution!
    expect(db.prepare('SELECT COUNT(*) as c FROM ledger').get().c).toBe(ledgerCountBefore);
    expect(db.prepare('SELECT COUNT(*) as c FROM documents').get().c).toBe(docsCountBefore);
    expect(verifyChain(db).ok).toBe(true);
  });

  it('6. Executes admin-only product price & alternate barcode edit requests with 5 DZD ceiling, PRICE_BELOW_COST, cross-product conflict & atomic metadata merge, plus rejects composite/archived SKUs in pack-unpack/purchase', async () => {
    const devId = 'm2a-edit-dev';
    const token = await registerDev(devId);

    const { pid, barcode } = insertProduct({
      name: 'شوكولاتة بريميوم',
      buyPrice: 200,
      sellPrice: 250,
      metadata: { origin: 'Alger', additionalBarcodes: ['CHOC-OLD-ALT'] },
    });
    const comp = insertProduct({
      name: 'سلة مجمعة مركبة',
      buyPrice: 300,
      sellPrice: 400,
      metadata: { isComposite: true },
    });

    // Reject composite in purchase and pack-unpack
    const supId = insertSupplier('مورد العام');
    const purComp = await request(app)
      .post('/api/purchase')
      .set('x-test-role', 'manager')
      .set('Idempotency-Key', `idem-comp-${Date.now()}`)
      .send({
        supplierId: supId,
        products: [{ id: comp.pid, qtyAdded: 2, buyPrice: 300 }],
      });
    expect(purComp.status).toBe(400);
    expect(purComp.body.code).toBe('COMPOSITE_PRODUCT_NOT_RECEIVABLE');

    const packComp = await request(app)
      .post('/api/inventory/pack-unpack')
      .set('x-test-role', 'manager')
      .send({ productId: comp.pid, shopDelta: -1, warehouseDelta: 1 });
    expect(packComp.status).toBe(400);

    // Push product_edit event (sellPrice 281 -> rounded to 285 via 5 DZD ceiling, + new additionalBarcode)
    const evEdit = `ev-edit-${Date.now()}`;
    await request(app)
      .post('/api/mobile/push')
      .set('x-device-id', devId)
      .set('x-device-token', token)
      .send({
        device_id: devId,
        events: [
          {
            event_id: evEdit,
            entity_type: 'product_edit',
            entity_id: barcode,
            action: 'INSERT',
            payload: {
              productId: pid,
              proposedSellPrice: 281,
              proposedAdditionalBarcode: 'CHOC-NEW-ALT',
              notes: 'تصحيح سعر المورد والباركود',
            },
          },
        ],
      })
      .expect(200);

    const pendingEdits = await request(app)
      .get('/api/mobile/product-edits/pending')
      .set('x-test-role', 'admin')
      .expect(200);
    const eRow = pendingEdits.body.edits.find(e => e.event_id === evEdit);
    expect(eRow).toBeTruthy();

    // Manager CANNOT approve product edits -> 403!
    await request(app)
      .post(`/api/mobile/product-edits/${eRow.id}/approve`)
      .set('x-test-role', 'manager')
      .send({})
      .expect(403);

    // Admin approves -> 5 DZD normalized to 285, metadata merged keeping origin='Alger' + old alt barcode
    const okEdit = await request(app)
      .post(`/api/mobile/product-edits/${eRow.id}/approve`)
      .set('x-test-role', 'admin')
      .send({})
      .expect(200);
    expect(okEdit.body.product.sellPriceCents).toBe(28500);
    const updatedMeta = JSON.parse(okEdit.body.product.metadata);
    expect(updatedMeta.origin).toBe('Alger');
    expect(updatedMeta.additionalBarcodes).toEqual(['CHOC-OLD-ALT', 'CHOC-NEW-ALT']);
    expect(verifyChain(db).ok).toBe(true);
  });
});
