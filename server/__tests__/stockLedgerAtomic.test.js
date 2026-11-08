const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const dbModule = require('../db');
const fs = require('fs');
const path = require('path');
const { InvalidStockLedgerInputError } = require('../errors/stockLedgerErrors');

describe('STOCK-LEDGER-1: Atomic Stock Ledger Entries, Fail-Closed Error Propagation, and Strict Validation', () => {
  beforeAll(() => {
    // Seed admin role & user for authenticated requests
    db.prepare(
      `INSERT OR IGNORE INTO roles (id, name, permissions) VALUES (1, 'admin', '["*"]')`
    ).run();

    db.prepare(
      `INSERT OR IGNORE INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
       VALUES (1, 'Admin User', 'hash', 1, 1, '2026-01-01T00:00:00Z')`
    ).run();

    // Ensure open shift exists for cashier/sale operations
    db.prepare(
      `INSERT OR IGNORE INTO shifts (id, cashier_user_id, opened_at, opening_float_cents, status)
       VALUES ('shift-sl-test', 1, '2026-01-01T00:00:00Z', 100000, 'open')`
    ).run();
  });

  beforeEach(() => {
    // Clean test state
    db.prepare('DELETE FROM stock_ledger').run();
  });

  describe('D-01: CSV Import Initial Stock Ledger Recording', () => {
    it('creates matching stock_ledger entry when importing product with initial stock via POST /api/import/products', async () => {
      const barcode = `CSV-TEST-${Date.now()}`;
      const res = await request(app)
        .post('/api/import/products')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          products: [
            {
              name: 'CSV Imported Product',
              barcode,
              price: 150,
              cost: 100,
              stock: 25,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const product = db.prepare('SELECT * FROM products WHERE barcode = ?').get(barcode);
      expect(product).toBeDefined();
      expect(product.shopStock).toBe(25);

      // Verify that stock_ledger actually recorded the initial stock
      const ledgerRows = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = ?')
        .all(product.id);

      expect(ledgerRows.length).toBe(1);
      expect(ledgerRows[0].location).toBe('shop');
      expect(ledgerRows[0].qty_change).toBe(25);
      expect(ledgerRows[0].voucher_type).toBe('Manual Adjustment');
      expect(ledgerRows[0].voucher_ref).toBe('CSV_IMPORT');
      expect(ledgerRows[0].valuationRateCents).toBe(10000);
    });
  });

  describe('D-02: Fail-Closed Error Propagation & Transaction Rollback', () => {
    it('unconditionally throws on DB error and causes enclosing transaction to roll back', () => {
      const { recordStockLedgerEntry } = require('../db');

      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9001, 'Rollback Test Prod', 50, 100, 'BAR-9001', 10, 0)`
      ).run();

      expect(() => {
        db.transaction(() => {
          db.prepare('UPDATE products SET shopStock = shopStock + 5 WHERE id = 9001').run();

          // Calling with an invalid foreign key product ID must throw, NOT swallow
          recordStockLedgerEntry(db, {
            productId: 999999999, // non-existent product ID
            location: 'shop',
            qtyChange: 5,
            valuationRateCents: 5000,
            voucherType: 'Manual Adjustment',
            voucherRef: 'TEST_FAIL',
          });
        })();
      }).toThrow();

      // Product stock MUST NOT have committed the +5 update
      const prodAfter = db.prepare('SELECT shopStock FROM products WHERE id = 9001').get();
      expect(prodAfter.shopStock).toBe(10);

      // stock_ledger MUST have 0 rows
      const count = db
        .prepare('SELECT COUNT(*) as c FROM stock_ledger WHERE product_id = 9001')
        .get().c;
      expect(count).toBe(0);
    });
  });

  describe('D-03: Mandatory Transaction Guard', () => {
    it('throws TRANSACTION_REQUIRED when called while !dbHandle.inTransaction', () => {
      const { recordStockLedgerEntry } = require('../db');
      const { InvalidStockLedgerInputError } = require('../errors/stockLedgerErrors');

      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9002, 'Tx Guard Prod', 50, 100, 'BAR-9002', 10, 0)`
      ).run();

      expect(() => {
        // Calling directly on db outside a transaction
        recordStockLedgerEntry(db, {
          productId: 9002,
          location: 'shop',
          qtyChange: 5,
          valuationRateCents: 5000,
          voucherType: 'Manual Adjustment',
          voucherRef: 'TEST_NO_TX',
        });
      }).toThrow(InvalidStockLedgerInputError);

      const rows = db.prepare('SELECT * FROM stock_ledger WHERE product_id = 9002').all();
      expect(rows.length).toBe(0);
    });
  });

  describe('Validation Matrix & Constraints', () => {
    it('rejects invalid productId, location, qtyChange, valuationRate, and voucherType with typed errors', () => {
      const { recordStockLedgerEntry } = require('../db');
      const { InvalidStockLedgerInputError } = require('../errors/stockLedgerErrors');

      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9003, 'Validation Prod', 50, 100, 'BAR-9003', 10, 0)`
      ).run();

      db.transaction(() => {
        // Invalid Product ID
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 0,
            location: 'shop',
            qtyChange: 1,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        // Invalid Location
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'kitchen',
            qtyChange: 1,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        // Invalid Qty Change (0, NaN, Infinity)
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'shop',
            qtyChange: 0,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'shop',
            qtyChange: NaN,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        // Valuation Conflict (both cents and rate passed)
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'shop',
            qtyChange: 1,
            valuationRateCents: 1000,
            valuationRate: 10,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        // Invalid Valuation Rate (< 0)
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'shop',
            qtyChange: 1,
            valuationRateCents: -50,
            voucherType: 'Manual Adjustment',
          });
        }).toThrow(InvalidStockLedgerInputError);

        // Invalid Voucher Type (not in closed enum of 8)
        expect(() => {
          recordStockLedgerEntry(db, {
            productId: 9003,
            location: 'shop',
            qtyChange: 1,
            voucherType: 'Arbitrary Type',
          });
        }).toThrow(InvalidStockLedgerInputError);
      })();
    });

    it('accepts fractional quantities for weighed goods and zero-cost valuation', () => {
      const { recordStockLedgerEntry } = require('../db');

      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9004, 'Weighed Prod', 0, 100, 'BAR-9004', 10, 0)`
      ).run();

      db.transaction(() => {
        // Fractional quantity + zero cost
        recordStockLedgerEntry(db, {
          productId: 9004,
          location: 'shop',
          qtyChange: -1.75,
          valuationRateCents: 0,
          voucherType: 'Sales Invoice',
          voucherRef: 'DOC-WEIGHED-1',
          createdBy: 'cashier1',
        });
      })();

      const row = db.prepare('SELECT * FROM stock_ledger WHERE product_id = 9004').get();
      expect(row).toBeDefined();
      expect(row.qty_change).toBe(-1.75);
      expect(row.valuationRateCents).toBe(0);
      expect(row.valuation_rate).toBe(0);
      expect(row.created_by).toBe('cashier1');
    });
  });

  describe('D-05: Route Atomicity & Error Mapping on Forced Ledger Failure', () => {
    it('returns HTTP 500 LEDGER_WRITE_FAILED with Arabic message and rolls back sale on checkout failure', async () => {
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9005, 'Checkout Atomicity Prod', 50, 100, 'BAR-9005', 20, 0)`
      ).run();

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated failure on checkout');
      };

      try {
        const res = await request(app)
          .post('/api/checkout')
          .set('x-test-role', 'admin')
          .set('x-test-uid', '1')
          .send({
            cart: [{ id: 9005, qty: 2, price: 100 }],
            paymentMethod: 'cash',
            paid: 200,
            idempotencyKey: `atom-sale-${Date.now()}`,
          });

        expect(res.status).toBe(500);
        expect(res.body.code).toBe('LEDGER_WRITE_FAILED');
        expect(res.body.error).toBe(
          'فشل تسجيل حركة المخزون في الدفتر؛ تم إلغاء عملية البيع بالكامل لضمان سلامة المخزون.'
        );

        // Verify product stock is 100% UNCHANGED
        const prod = db.prepare('SELECT shopStock FROM products WHERE id = 9005').get();
        expect(prod.shopStock).toBe(20);

        // Verify zero documents or ledger rows created
        const docs = db.prepare("SELECT COUNT(*) as c FROM documents WHERE type = 'sale'").get().c;
        expect(docs).toBe(0);
        const sl = db
          .prepare('SELECT COUNT(*) as c FROM stock_ledger WHERE product_id = 9005')
          .get().c;
        expect(sl).toBe(0);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }
    });

    it('returns HTTP 500 LEDGER_WRITE_FAILED with Arabic message and rolls back purchase on ledger failure', async () => {
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9006, 'Purchase Atomicity Prod', 50, 100, 'BAR-9006', 10, 0)`
      ).run();

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated failure on purchase');
      };

      try {
        const res = await request(app)
          .post('/api/purchase')
          .set('x-test-role', 'admin')
          .set('x-test-uid', '1')
          .send({
            items: [{ id: 9006, qtyAdded: 5, buyPrice: 50 }],
            idempotencyKey: `atom-purch-${Date.now()}`,
          });

        expect(res.status).toBe(500);
        expect(res.body.code).toBe('LEDGER_WRITE_FAILED');
        expect(res.body.error).toBe('فشل تسجيل حركة المخزون لفاتورة الشراء؛ تم إلغاء العملية.');

        const prod = db.prepare('SELECT shopStock FROM products WHERE id = 9006').get();
        expect(prod.shopStock).toBe(10);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }
    });

    it('returns HTTP 500 LEDGER_WRITE_FAILED with Arabic message and rolls back return on ledger failure', async () => {
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9007, 'Return Atomicity Prod', 50, 100, 'BAR-9007', 10, 0)`
      ).run();

      // Seed an original sale document with current timestamp
      const docId = `DOC-RET-ORIG-${Date.now()}`;
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, status, details, metadata)
         VALUES (?, 'sale', ?, 100, 'completed', ?, ?)`
      ).run(
        docId,
        nowIso,
        JSON.stringify({
          cart: [
            {
              id: 9007,
              productId: 9007,
              qty: 1,
              price: 100,
              cost: 50,
              priceCents: 10000,
              costCents: 5000,
            },
          ],
        }),
        JSON.stringify({ shiftId: 'shift-sl-test' })
      );

      const insOrigSaleLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insOrigSaleLedger.run(`LED-${docId}-CASH`, nowIso, 'Cash', 100, 0, 'Sale', docId);
      insOrigSaleLedger.run(`LED-${docId}-SR`, nowIso, 'SalesRevenue', 0, 100, 'Sale', docId);
      insOrigSaleLedger.run(`LED-${docId}-COGS`, nowIso, 'COGS', 50, 0, 'COGS', docId);
      insOrigSaleLedger.run(`LED-${docId}-INV`, nowIso, 'Inventory', 0, 50, 'Inventory', docId);

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated failure on return');
      };

      try {
        const res = await request(app)
          .post('/api/returns')
          .set('x-test-role', 'admin')
          .set('x-test-uid', '1')
          .send({
            originalDocId: docId,
            items: [{ productId: 9007, returnQty: 1, condition: 'good' }],
            refundMethod: 'cash',
            idempotencyKey: `atom-ret-${Date.now()}`,
          });

        expect(res.status).toBe(500);
        expect(res.body.code).toBe('LEDGER_WRITE_FAILED');
        expect(res.body.error).toBe('فشل تسجيل إرجاع المخزون في الدفتر؛ تم إلغاء عملية المرتجع.');

        const prod = db.prepare('SELECT shopStock FROM products WHERE id = 9007').get();
        expect(prod.shopStock).toBe(10);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }
    });

    it('returns HTTP 500 LEDGER_WRITE_FAILED with Arabic message and rolls back adjust on ledger failure', async () => {
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9008, 'Adjust Atomicity Prod', 50, 100, 'BAR-9008', 10, 0)`
      ).run();

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated failure on adjust');
      };

      try {
        const res = await request(app)
          .post('/api/inventory/adjust')
          .set('x-test-role', 'admin')
          .set('x-test-uid', '1')
          .send({
            productId: 9008,
            countedShop: 15,
            countedWarehouse: 0,
            baseShop: 10,
            baseWarehouse: 0,
            reason: 'Audit discrepancy',
            idempotencyKey: `atom-adj-${Date.now()}`,
          });

        expect(res.status).toBe(500);
        expect(res.body.code).toBe('LEDGER_WRITE_FAILED');
        expect(res.body.error).toBe('فشل تسجيل تسوية المخزون في دفتر المخزون.');

        const prod = db.prepare('SELECT shopStock FROM products WHERE id = 9008').get();
        expect(prod.shopStock).toBe(10);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }
    });

    it('returns HTTP 500 LEDGER_WRITE_FAILED with Arabic message and rolls back invoice cancellation on ledger failure', async () => {
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9009, 'Cancel Atomicity Prod', 50, 100, 'BAR-9009', 10, 0)`
      ).run();

      const invId = `INV-CANCEL-FAIL-${Date.now()}`;
      db.prepare(
        `INSERT INTO documents (id, type, date, amount, status, details, metadata)
         VALUES (?, 'sale', '2026-01-01', 100, 'posted', ?, ?)`
      ).run(
        invId,
        JSON.stringify({
          cart: [{ id: 9009, productId: 9009, qty: 1, price: 100, cost: 50 }],
        }),
        JSON.stringify({ shiftId: 'shift-sl-test' })
      );

      // Add a ledger row so cancelSaleInvoice finds rows to reverse
      db.prepare(
        `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref)
         VALUES (9009, 'shop', -1, 50, 'Sales Invoice', ?)`
      ).run(invId);

      const originalRecord = dbModule.recordStockLedgerEntry;
      dbModule.recordStockLedgerEntry = () => {
        throw new InvalidStockLedgerInputError('ledger_write', 'Simulated failure on cancellation');
      };

      try {
        const res = await request(app)
          .post(`/api/invoices/${invId}/cancel`)
          .set('x-test-role', 'admin')
          .set('x-test-uid', '1')
          .send({
            reason: 'Customer dispute',
            idempotencyKey: `atom-cancel-${Date.now()}`,
          });

        expect(res.status).toBe(500);
        expect(res.body.code).toBe('LEDGER_WRITE_FAILED');
        expect(res.body.error).toBe(
          'فشل عكس حركة المخزون لإلغاء الفاتورة؛ تم إلغاء العملية بالكامل.'
        );

        // Document status remains posted
        const doc = db.prepare('SELECT status FROM documents WHERE id = ?').get(invId);
        expect(doc.status).toBe('posted');

        // Product stock unchanged
        const prod = db.prepare('SELECT shopStock FROM products WHERE id = 9009').get();
        expect(prod.shopStock).toBe(10);
      } finally {
        dbModule.recordStockLedgerEntry = originalRecord;
      }
    });
  });

  describe('STOCK-LEDGER-1b: Numeric-String Product IDs in API Requests', () => {
    it('POST /api/checkout with cart item id as numeric string "9005" succeeds and writes exactly one stock_ledger row with product_id 9005', async () => {
      db.prepare('DELETE FROM stock_ledger WHERE product_id = 9005').run();
      db.prepare('DELETE FROM products WHERE id = 9005').run();
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9005, 'String ID Checkout Prod', 50, 100, 'BAR-STR-9005', 20, 0)`
      ).run();

      const res = await request(app)
        .post('/api/checkout')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          cart: [{ id: '9005', qty: 2, price: 100 }],
          paymentMethod: 'cash',
          paid: 200,
          idempotencyKey: `str-sale-${Date.now()}`,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const slRows = db.prepare('SELECT * FROM stock_ledger WHERE product_id = 9005').all();
      expect(slRows).toHaveLength(1);
      expect(slRows[0].product_id).toBe(9005);
      expect(typeof slRows[0].product_id).toBe('number');
      expect(slRows[0].qty_change).toBe(-2);
      expect(slRows[0].voucher_type).toBe('Sales Invoice');
    });

    it('POST /api/inventory/adjust with string productId succeeds and writes stock_ledger row with integer product_id', async () => {
      db.prepare('DELETE FROM stock_ledger WHERE product_id = 9015').run();
      db.prepare('DELETE FROM products WHERE id = 9015').run();
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9015, 'String ID Adjust Prod', 50, 100, 'BAR-STR-9015', 10, 0)`
      ).run();

      const res = await request(app)
        .post('/api/inventory/adjust')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          productId: '9015',
          countedShop: 14,
          countedWarehouse: 0,
          baseShop: 10,
          baseWarehouse: 0,
          reason: 'String ID adjustment',
          idempotencyKey: `str-adj-${Date.now()}`,
        });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const slRows = db.prepare('SELECT * FROM stock_ledger WHERE product_id = 9015').all();
      expect(slRows).toHaveLength(1);
      expect(slRows[0].product_id).toBe(9015);
      expect(typeof slRows[0].product_id).toBe('number');
      expect(slRows[0].qty_change).toBe(4);
      expect(slRows[0].voucher_type).toBe('Manual Adjustment');
    });

    it('POST /api/inventory/pack-unpack with string productId succeeds and writes stock_ledger row with integer product_id', async () => {
      db.prepare('DELETE FROM stock_ledger WHERE product_id = 9016').run();
      db.prepare('DELETE FROM products WHERE id = 9016').run();
      db.prepare(
        `INSERT INTO products (id, name, buyPrice, sellPrice, barcode, shopStock, warehouseStock)
         VALUES (9016, 'String ID Pack Prod', 50, 100, 'BAR-STR-9016', 10, 5)`
      ).run();

      const res = await request(app)
        .post('/api/inventory/pack-unpack')
        .set('x-test-role', 'admin')
        .set('x-test-uid', '1')
        .send({
          productId: '9016',
          shopStock: 15,
          warehouseStock: 0,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const slRows = db
        .prepare('SELECT * FROM stock_ledger WHERE product_id = 9016 ORDER BY id ASC')
        .all();
      expect(slRows).toHaveLength(2);
      expect(slRows[0].product_id).toBe(9016);
      expect(typeof slRows[0].product_id).toBe('number');
      expect(slRows[1].product_id).toBe(9016);
      expect(typeof slRows[1].product_id).toBe('number');
      expect(slRows[0].voucher_type).toBe('Manual Adjustment');
      expect(slRows[1].voucher_type).toBe('Manual Adjustment');
    });
  });

  describe('Static Grep Guard: Obsolete Signatures and Raw INSERTs', () => {
    it('verifies zero occurrences of obsolete 7-positional calls or raw INSERT INTO stock_ledger outside migrations', () => {
      const serverDir = path.resolve(__dirname, '..');

      function scanDir(dir, results = []) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (
              entry.name === 'node_modules' ||
              entry.name === 'migrations' ||
              entry.name === '__tests__' ||
              entry.name === 'tests'
            ) {
              continue;
            }
            scanDir(fullPath, results);
          } else if (entry.isFile() && entry.name.endsWith('.js')) {
            results.push(fullPath);
          }
        }
        return results;
      }

      const files = scanDir(serverDir);
      const rawInsertViolations = [];
      const positionalCallViolations = [];

      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        const lines = content.split('\n');

        lines.forEach((line, idx) => {
          // Skip db.js definition itself
          if (file.endsWith(path.join('server', 'db.js'))) {
            return;
          }

          // Check for raw SQL insert
          if (/INSERT\s+INTO\s+stock_ledger/i.test(line)) {
            rawInsertViolations.push(`${file}:${idx + 1}: ${line.trim()}`);
          }

          // Check for positional recordStockLedgerEntry calls (e.g. recordStockLedgerEntry(productId, 'shop', ...))
          // Valid calls pass (db, { ... }) or dbModule.recordStockLedgerEntry(db, { ... })
          if (
            /recordStockLedgerEntry\s*\(\s*(?!db\s*,\s*\{)[^,)]+\s*,\s*['"][^'"]+['"]/i.test(line)
          ) {
            positionalCallViolations.push(`${file}:${idx + 1}: ${line.trim()}`);
          }
        });
      }

      expect(rawInsertViolations).toEqual([]);
      expect(positionalCallViolations).toEqual([]);
    });
  });
});
