const Database = require('better-sqlite3');

vi.mock('../db', () => ({
  db: {},
  recordStockLedgerEntry: vi.fn(),
}));

vi.mock('../services/auditService', () => ({
  logAudit: vi.fn(),
}));

vi.mock('../services/realtimeDelta', () => ({
  emitDocumentsDelta: vi.fn(),
  emitLedgerDelta: vi.fn(),
}));

const { executeProductsImport } = require('../services/importService');

function createTestImportDb() {
  const db = new Database(':memory:');
  require('./helpers/sealedLedgerSchema').applySealedLedgerSchema(db);
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT
    );
    INSERT INTO users (id, username) VALUES (1, 'admin');

    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barcode TEXT UNIQUE,
      wholesaleBarcode TEXT,
      name TEXT NOT NULL,
      category TEXT,
      unitType TEXT DEFAULT 'piece',
      buyPrice REAL DEFAULT 0,
      sellPrice REAL NOT NULL,
      buyPriceCents INTEGER NOT NULL DEFAULT 0,
      sellPriceCents INTEGER NOT NULL DEFAULT 0,
      shopStock REAL NOT NULL DEFAULT 0,
      warehouseStock REAL NOT NULL DEFAULT 0,
      minStock INTEGER NOT NULL DEFAULT 10,
      metadata TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'good',
      idempotencyKey TEXT UNIQUE,
      import_batch_id TEXT,
      updated_at TEXT
    );

    CREATE TABLE stock_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      location TEXT NOT NULL,
      qty_change REAL NOT NULL,
      valuation_rate REAL DEFAULT 0,
      valuationRateCents INTEGER NOT NULL DEFAULT 0,
      voucher_type TEXT NOT NULL,
      voucher_ref TEXT,
      created_by TEXT
    );

    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      type TEXT,
      date TEXT,
      amount REAL,
      amountCents INTEGER DEFAULT 0,
      status TEXT,
      details TEXT,
      metadata TEXT,
      cashier_user_id INTEGER
    );

    CREATE TABLE ledger (
      id TEXT PRIMARY KEY,
      date TEXT,
      account TEXT,
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      debitCents INTEGER DEFAULT 0,
      creditCents INTEGER DEFAULT 0,
      description TEXT,
      documentRef TEXT
    );

    CREATE TABLE import_batches (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      imported_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      zero_cost_count INTEGER NOT NULL DEFAULT 0,
      adjustment_doc_id TEXT,
      response_snapshot TEXT NOT NULL,
      actor_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return db;
}

function recordTestStockLedger(db, entry) {
  db.prepare(
    `INSERT INTO stock_ledger (
      product_id, location, qty_change, valuationRateCents, voucher_type, voucher_ref, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.productId,
    entry.location,
    entry.qtyChange,
    entry.valuationRateCents || 0,
    entry.voucherType,
    entry.voucherRef || 'CSV_IMPORT',
    entry.createdBy || 'system'
  );
}

describe('Wave B: importService unitType, isScale, warehouseStock & minStock persistence', () => {
  it('normalizes Arabic/English unitType, infers kilo from isScale, persists warehouseStock & minStock, and rejects fractional non-scale stock', () => {
    const db = createTestImportDb();

    const result = executeProductsImport(db, {
      roundTo5: true,
      importBatchId: 'IMP-WAVEB-001',
      idempotencyKey: 'waveb-001',
      actor: 'admin',
      actorId: 1,
      recordStockLedgerEntry: recordTestStockLedger,
      products: [
        {
          row: 2,
          name: 'لوز محمص',
          barcode: '900001',
          price: 1800,
          cost: 1400,
          stock: 3.5,
          warehouseStock: 6.25,
          unitType: 'كيلو',
          minStock: 12,
        },
        {
          row: 3,
          name: 'عسل طبيعي',
          barcode: '900002',
          price: 2500,
          cost: 2000,
          stock: 2.5,
          warehouseStock: 1.5,
          isScale: 'نعم',
          minStock: 4,
        },
        {
          row: 4,
          name: 'زيت المائدة',
          barcode: '900003',
          price: 650,
          cost: 550,
          stock: 4,
          warehouseStock: 10,
          unitType: 'L',
        },
        {
          row: 5,
          name: 'قارورة ماء',
          barcode: '900004',
          price: 40,
          cost: 25,
          stock: 5,
          warehouseStock: 12,
          unitType: 'قطعة',
          minStock: 20,
        },
        {
          row: 6,
          name: 'علبة بسكويت مكسور',
          barcode: '900005',
          price: 120,
          cost: 80,
          stock: 1.5,
          warehouseStock: 0,
          unitType: 'قطعة',
          isScale: 'لا',
        },
        {
          row: 7,
          name: 'منتج بحد غير صالح',
          barcode: '900006',
          price: 100,
          cost: 50,
          stock: 2,
          minStock: 2.5,
        },
      ],
    });

    expect(result.status).toBe(200);
    expect(result.body.imported).toBe(4);
    expect(result.body.skipped).toBe(2);
    expect(result.body.errors).toEqual([
      'السطر 6: كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً',
      'السطر 7: حد التنبيه الأدنى غير صالح',
    ]);

    const rows = db
      .prepare(
        'SELECT barcode, unitType, shopStock, warehouseStock, minStock, status FROM products ORDER BY barcode ASC'
      )
      .all();

    expect(rows).toEqual([
      {
        barcode: '900001',
        unitType: 'kilo',
        shopStock: 3.5,
        warehouseStock: 6.25,
        minStock: 12,
        status: 'low',
      },
      {
        barcode: '900002',
        unitType: 'kilo',
        shopStock: 2.5,
        warehouseStock: 1.5,
        minStock: 4,
        status: 'low',
      },
      {
        barcode: '900003',
        unitType: 'liter',
        shopStock: 4,
        warehouseStock: 10,
        minStock: 10,
        status: 'good',
      },
      {
        barcode: '900004',
        unitType: 'piece',
        shopStock: 5,
        warehouseStock: 12,
        minStock: 20,
        status: 'low',
      },
    ]);

    const ledgerEntries = db
      .prepare(
        'SELECT product_id, location, qty_change, voucher_ref FROM stock_ledger ORDER BY id ASC'
      )
      .all();
    expect(ledgerEntries).toHaveLength(8);
    expect(ledgerEntries.filter(e => e.location === 'warehouse')).toHaveLength(4);

    db.close();
  });
});
