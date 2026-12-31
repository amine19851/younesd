const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const { verifyChain } = require('../services/auditLog.service');
const {
  executeProductsPriceUpdate,
  emitProductsPriceUpdateRealtime,
} = require('../services/importService');

describe('IMP-PRICE-1: Bulk Product Price Update & Upsert', () => {
  const adminToken = () =>
    request(app)
      .post('/api/import/products/update-prices')
      .set('Authorization', 'Bearer test-token');

  beforeAll(() => {
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO users (id, username, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'ip1_admin', 'مدير الأسعار', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();
  });

  beforeEach(() => {
    db.prepare("DELETE FROM import_batches WHERE batch_id LIKE 'IP1-%'").run();
    db.prepare(
      "DELETE FROM stock_ledger WHERE voucher_ref = 'CSV_IMPORT' AND created_by = 'ip1_admin'"
    ).run();
    db.prepare(
      "DELETE FROM products WHERE barcode LIKE 'IP1-%' OR import_batch_id LIKE 'IP1-%'"
    ).run();
  });

  const seedProduct = ({
    barcode,
    wholesaleBarcode = null,
    name,
    buyPrice = 100,
    sellPrice = 150,
    wholesalePrice = 0,
    semiWholesalePrice = 0,
    creditPrice = 0,
    shopStock = 12,
    warehouseStock = 30,
    metadata = {},
    updatedAt = '2026-01-01 00:00:00',
  }) => {
    const info = db
      .prepare(
        `INSERT INTO products (
          barcode, wholesaleBarcode, name, category,
          buyPrice, sellPrice, buyPriceCents, sellPriceCents,
          wholesalePrice, wholesalePriceCents,
          semiWholesalePrice, semiWholesalePriceCents,
          creditPrice, creditPriceCents,
          shopStock, warehouseStock, minStock, status, metadata, updated_at
        ) VALUES (?, ?, ?, 'عام', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, 'good', ?, ?)`
      )
      .run(
        barcode,
        wholesaleBarcode,
        name,
        buyPrice,
        sellPrice,
        Math.round(buyPrice * 100),
        Math.round(sellPrice * 100),
        wholesalePrice,
        Math.round(wholesalePrice * 100),
        semiWholesalePrice,
        Math.round(semiWholesalePrice * 100),
        creditPrice,
        Math.round(creditPrice * 100),
        shopStock,
        warehouseStock,
        JSON.stringify(metadata),
        updatedAt
      );
    return Number(info.lastInsertRowid);
  };

  it('matches by primary, wholesale, additional, and packTiers barcodes and updates ONLY prices (zero stock/ledger mutation)', async () => {
    const id1 = seedProduct({
      barcode: 'IP1-P1',
      name: 'حليب IP1',
      buyPrice: 100,
      sellPrice: 150,
      shopStock: 17,
      warehouseStock: 25,
    });
    const id2 = seedProduct({
      barcode: 'IP1-P2',
      wholesaleBarcode: 'IP1-WS2',
      name: 'زيت IP1',
      buyPrice: 500,
      sellPrice: 600,
      shopStock: 8,
      warehouseStock: 40,
    });
    const id3 = seedProduct({
      barcode: 'IP1-P3',
      name: 'سكر IP1',
      buyPrice: 80,
      sellPrice: 120,
      metadata: { additionalBarcodes: ['IP1-ALT3'] },
    });
    const id4 = seedProduct({
      barcode: 'IP1-P4',
      name: 'قهوة IP1',
      buyPrice: 200,
      sellPrice: 250,
      metadata: { packTiers: [{ label: 'علبة 6', barcode: 'IP1-PACK4', unitsPerPack: 6 }] },
    });
    const idUnchanged = seedProduct({
      barcode: 'IP1-P5',
      name: 'ماء مطابق',
      buyPrice: 20,
      sellPrice: 50,
      updatedAt: '2026-01-01 00:00:00',
    });

    const beforeStockLedger = db.prepare('SELECT COUNT(*) AS c FROM stock_ledger').get().c;
    const beforeLedger = db.prepare('SELECT COUNT(*) AS c FROM ledger').get().c;

    const batchId = 'IP1-BATCH-001';
    const res = await adminToken()
      .set('Idempotency-Key', `${batchId}:price-chunk:0`)
      .send({
        mode: 'update_prices_only',
        roundTo5: true,
        updateBuyPrice: false,
        importBatchId: batchId,
        importMeta: { fileName: 'prices_2026.csv', totalRows: 6 },
        products: [
          // matched primary, rounded 182 -> 185, buyPrice MUST NOT change even though cost=999
          { row: 2, barcode: 'IP1-P1', price: 182, cost: 999, wholesalePrice: 173 },
          // matched wholesaleBarcode
          { row: 3, barcode: 'IP1-WS2', price: 650, semiWholesalePrice: 622, creditPrice: 660 },
          // matched additionalBarcode
          { row: 4, barcode: 'IP1-ALT3', price: 140 },
          // matched packTiers barcode
          { row: 5, barcode: 'IP1-PACK4', price: 290 },
          // unchanged price -> skipped cleanly, updated_at untouched
          { row: 6, barcode: 'IP1-P5', price: 50 },
          // missing barcode -> notFound
          { row: 7, barcode: 'IP1-MISSING', price: 200 },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.updated).toBe(4);
    expect(res.body.created).toBe(0);
    expect(res.body.unchanged).toBe(1);
    expect(res.body.notFound).toBe(1);
    expect(res.body.skipped).toBe(1);
    expect(res.body.errorDetails.some(e => e.code === 'BARCODE_NOT_FOUND')).toBe(true);

    // Zero stock / ledger mutation guarantee
    expect(db.prepare('SELECT COUNT(*) AS c FROM stock_ledger').get().c).toBe(beforeStockLedger);
    expect(db.prepare('SELECT COUNT(*) AS c FROM ledger').get().c).toBe(beforeLedger);

    const p1 = db.prepare('SELECT * FROM products WHERE id = ?').get(id1);
    expect(p1.sellPrice).toBe(185);
    expect(p1.sellPriceCents).toBe(18500);
    expect(p1.buyPrice).toBe(100); // preserved!
    expect(p1.buyPriceCents).toBe(10000);
    expect(p1.wholesalePriceCents).toBe(17500);
    expect(p1.shopStock).toBe(17);
    expect(p1.warehouseStock).toBe(25);
    expect(p1.updated_at).not.toBe('2026-01-01 00:00:00');

    const p2 = db.prepare('SELECT * FROM products WHERE id = ?').get(id2);
    expect(p2.sellPriceCents).toBe(65000);
    expect(p2.semiWholesalePriceCents).toBe(62500);
    expect(p2.creditPriceCents).toBe(66000);
    expect(p2.shopStock).toBe(8);
    expect(p2.warehouseStock).toBe(40);

    expect(
      db.prepare('SELECT sellPriceCents FROM products WHERE id = ?').get(id3).sellPriceCents
    ).toBe(14000);
    expect(
      db.prepare('SELECT sellPriceCents FROM products WHERE id = ?').get(id4).sellPriceCents
    ).toBe(29000);
    expect(
      db.prepare('SELECT updated_at FROM products WHERE id = ?').get(idUnchanged).updated_at
    ).toBe('2026-01-01 00:00:00');

    // Idempotent replay
    const replay = await adminToken()
      .set('Idempotency-Key', `${batchId}:price-chunk:0`)
      .send({
        mode: 'update_prices_only',
        importBatchId: batchId,
        products: [{ row: 2, barcode: 'IP1-P1', price: 999 }],
      });
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.updated).toBe(0);
    expect(replay.body.previousUpdated).toBe(4);
    expect(
      db.prepare('SELECT sellPriceCents FROM products WHERE id = ?').get(id1).sellPriceCents
    ).toBe(18500);

    // Audit chain integrity
    const auditRow = db
      .prepare(
        'SELECT action, payload_json FROM audit_log WHERE entity_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(batchId);
    expect(auditRow).toBeTruthy();
    expect(auditRow.action).toBe('BULK_UPDATE_PRODUCT_PRICES');
    expect(verifyChain(db).ok).toBe(true);
  });

  it('supports updateBuyPrice=true, enforces PRICE_BELOW_COST, rejects duplicates inside batch, and handles invalid mode', async () => {
    const prodId = seedProduct({
      barcode: 'IP1-COST1',
      name: 'صنف تكلفة',
      buyPrice: 100,
      sellPrice: 150,
    });

    const badMode = await adminToken().send({
      mode: 'invalid_mode',
      products: [{ barcode: 'IP1-COST1', price: 200 }],
    });
    expect(badMode.status).toBe(400);
    expect(badMode.body.code).toBe('INVALID_IMPORT_MODE');

    const res = await adminToken().send({
      mode: 'update_prices_only',
      roundTo5: false,
      updateBuyPrice: true,
      importBatchId: 'IP1-BATCH-002',
      products: [
        // Valid update with cost increase (100 -> 130, sell 150 -> 175)
        { row: 2, barcode: 'IP1-COST1', price: 175, cost: 130 },
        // Duplicate same product inside same batch
        { row: 3, barcode: 'IP1-COST1', price: 190, cost: 130 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(1);
    expect(res.body.errorDetails[0].code).toBe('CONFLICTING_DUPLICATE_PRODUCT_IN_FILE');

    const updated = db
      .prepare('SELECT buyPriceCents, sellPriceCents FROM products WHERE id = ?')
      .get(prodId);
    expect(updated.buyPriceCents).toBe(13000);
    expect(updated.sellPriceCents).toBe(17500);

    // Price below cost rejected
    const belowRes = await adminToken().send({
      mode: 'update_prices_only',
      roundTo5: false,
      updateBuyPrice: false,
      importBatchId: 'IP1-BATCH-003',
      products: [{ row: 2, barcode: 'IP1-COST1', price: 120 }],
    });
    expect(belowRes.status).toBe(200);
    expect(belowRes.body.updated).toBe(0);
    expect(belowRes.body.errorDetails[0].code).toBe('PRICE_BELOW_COST');
  });

  it('supports upsert_prices_and_new (updates existing without touching stock AND inserts new product with stock ledger)', () => {
    const existingId = seedProduct({
      barcode: 'IP1-UP-OLD',
      name: 'قديم للتحديث',
      buyPrice: 100,
      sellPrice: 140,
      shopStock: 19,
      warehouseStock: 11,
    });

    const emitted = [];
    const mockIo = { emit: (ev, data) => emitted.push({ ev, data }) };

    const outcome = executeProductsPriceUpdate(db, {
      mode: 'upsert_prices_and_new',
      roundTo5: false,
      updateBuyPrice: false,
      importBatchId: 'IP1-BATCH-004',
      actor: 'ip1_admin',
      actorId: 1,
      products: [
        { row: 2, barcode: 'IP1-UP-OLD', price: 165, stock: 999, warehouseStock: 888 },
        {
          row: 3,
          name: 'صنف جديد كلياً',
          barcode: 'IP1-UP-NEW',
          price: 300,
          cost: 220,
          stock: 5,
          warehouseStock: 10,
          wholesalePrice: 270,
        },
        // New row without name -> rejected
        { row: 4, barcode: 'IP1-UP-NONAME', price: 100 },
      ],
    });

    expect(outcome.status).toBe(200);
    expect(outcome.body.updated).toBe(1);
    expect(outcome.body.created).toBe(1);
    expect(outcome.body.imported).toBe(2);
    expect(outcome.body.skipped).toBe(1);
    expect(outcome.body.adjustmentDocId).toBeTruthy();

    const oldRow = db.prepare('SELECT * FROM products WHERE id = ?').get(existingId);
    expect(oldRow.sellPriceCents).toBe(16500);
    expect(oldRow.shopStock).toBe(19); // MUST remain untouched!
    expect(oldRow.warehouseStock).toBe(11);

    const newRow = db.prepare('SELECT * FROM products WHERE barcode = ?').get('IP1-UP-NEW');
    expect(newRow).toBeTruthy();
    expect(newRow.sellPriceCents).toBe(30000);
    expect(newRow.wholesalePriceCents).toBe(27000);
    expect(newRow.shopStock).toBe(5);
    expect(newRow.warehouseStock).toBe(10);

    emitProductsPriceUpdateRealtime(mockIo, db, outcome);
    expect(emitted.some(e => e.ev === 'products_delta' && e.data.length === 2)).toBe(true);
    expect(emitted.some(e => e.ev === 'stock_ledger_updated')).toBe(true);
  });

  it('validates empty array and max row limit cleanly', () => {
    const empty = executeProductsPriceUpdate(db, {
      mode: 'update_prices_only',
      products: [],
    });
    expect(empty.status).toBe(400);

    const tooMany = executeProductsPriceUpdate(db, {
      mode: 'update_prices_only',
      products: Array.from({ length: 1001 }, (_, i) => ({
        barcode: `IP1-LIM-${i}`,
        price: 100,
      })),
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.code).toBe('IMPORT_ROW_LIMIT_EXCEEDED');
  });
});
