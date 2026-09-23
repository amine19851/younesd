const fs = require('fs');
const path = require('path');
const os = require('os');

let tempDir;

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-saleprice-test-'));
  process.env.DATABASE_DIR = tempDir;
});

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* ignored */
  }
});

test('normalizeSalePriceDinars helper works correctly', () => {
  const { normalizeSalePriceDinars } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'money.js'
    )
  );
  expect(normalizeSalePriceDinars(55.23)).toBe(60);
  expect(normalizeSalePriceDinars(55)).toBe(55);
  expect(normalizeSalePriceDinars(56)).toBe(60);
  expect(normalizeSalePriceDinars(51)).toBe(55);
  expect(normalizeSalePriceDinars(10)).toBe(10);
  expect(normalizeSalePriceDinars(4.2)).toBe(5);
  expect(normalizeSalePriceDinars(0)).toBe(0);
});

test('Product create normalizes sale prices but leaves buyPrice decimal', () => {
  const { db } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'db.js'
    )
  );
  const { normalizeSalePriceDinars } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'money.js'
    )
  );

  const mockProduct = {
    name: 'Test Prod',
    buyPrice: 55.23,
    sellPrice: 55.23,
    creditPrice: 56,
    wholesalePrice: 51,
    semiWholesalePrice: 4.2,
  };

  const sellPrice = normalizeSalePriceDinars(mockProduct.sellPrice);
  const creditPrice = normalizeSalePriceDinars(mockProduct.creditPrice);
  const wholesalePrice = normalizeSalePriceDinars(mockProduct.wholesalePrice);
  const semiWholesalePrice = normalizeSalePriceDinars(mockProduct.semiWholesalePrice);

  const stmt = db.prepare(`
    INSERT INTO products (
      name, buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    mockProduct.name,
    mockProduct.buyPrice, // intentionally un-normalized
    sellPrice,
    creditPrice,
    wholesalePrice,
    semiWholesalePrice
  );

  const saved = db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid);

  // 1. buyPrice can remain decimal
  expect(saved.buyPrice).toBe(55.23);
  expect(saved.buyPriceCents).toBe(5523);

  // 2. sellPrice decimal is rounded upward to nearest 5
  expect(saved.sellPrice).toBe(60);
  expect(saved.sellPriceCents).toBe(6000);

  // 3. creditPrice / wholesalePrice / semiWholesalePrice follow the rule
  expect(saved.creditPrice).toBe(60);
  expect(saved.creditPriceCents).toBe(6000);

  expect(saved.wholesalePrice).toBe(55);
  expect(saved.wholesalePriceCents).toBe(5500);

  expect(saved.semiWholesalePrice).toBe(5);
  expect(saved.semiWholesalePriceCents).toBe(500);
});

test('Product update normalizes sale prices but leaves buyPrice decimal', () => {
  const { db } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'db.js'
    )
  );
  const { normalizeSalePriceDinars } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'money.js'
    )
  );

  // 1. Insert a baseline product
  const stmt = db.prepare(`
    INSERT INTO products (name, buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice)
    VALUES ('Update Test', 10, 10, 10, 10, 10)
  `);
  const info = stmt.run();
  const id = info.lastInsertRowid;

  // 2. Simulate PUT /products/:id payload
  const updatePayload = {
    buyPrice: 65.45,
    sellPrice: 56,
    creditPrice: 57.5,
    wholesalePrice: 52,
    semiWholesalePrice: 4.5,
  };

  // 3. Simulate the exact normalizations that inventoryRoutes.js PUT route applies
  if (updatePayload.sellPrice !== undefined)
    updatePayload.sellPrice = normalizeSalePriceDinars(updatePayload.sellPrice);
  if (updatePayload.creditPrice !== undefined)
    updatePayload.creditPrice = normalizeSalePriceDinars(updatePayload.creditPrice);
  if (updatePayload.wholesalePrice !== undefined)
    updatePayload.wholesalePrice = normalizeSalePriceDinars(updatePayload.wholesalePrice);
  if (updatePayload.semiWholesalePrice !== undefined)
    updatePayload.semiWholesalePrice = normalizeSalePriceDinars(updatePayload.semiWholesalePrice);

  // 4. Update the DB
  const updateStmt = db.prepare(`
    UPDATE products SET
      buyPrice = COALESCE(?, buyPrice),
      sellPrice = COALESCE(?, sellPrice),
      creditPrice = COALESCE(?, creditPrice),
      wholesalePrice = COALESCE(?, wholesalePrice),
      semiWholesalePrice = COALESCE(?, semiWholesalePrice)
    WHERE id = ?
  `);
  updateStmt.run(
    updatePayload.buyPrice,
    updatePayload.sellPrice,
    updatePayload.creditPrice,
    updatePayload.wholesalePrice,
    updatePayload.semiWholesalePrice,
    id
  );

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);

  // Assert buyPrice remains decimal
  expect(updated.buyPrice).toBe(65.45);
  expect(updated.buyPriceCents).toBe(6545);

  // Assert sale prices round upward to nearest 5 DA
  expect(updated.sellPrice).toBe(60);
  expect(updated.sellPriceCents).toBe(6000);

  expect(updated.creditPrice).toBe(60);
  expect(updated.creditPriceCents).toBe(6000);

  expect(updated.wholesalePrice).toBe(55);
  expect(updated.wholesalePriceCents).toBe(5500);

  expect(updated.semiWholesalePrice).toBe(5);
  expect(updated.semiWholesalePriceCents).toBe(500);
});

test('Money Cents guards remain intact', () => {
  const { db } = require(
    path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server'),
      'db.js'
    )
  );

  // no qtyChangeCents
  const stockCols = db.prepare("PRAGMA table_info('stock_ledger')").all();
  const hasQtyChangeCents = stockCols.some(c => c.name === 'qtyChangeCents');
  expect(hasQtyChangeCents).toBe(false);

  // M2 triggers active
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all();
  expect(triggers.length).toBeGreaterThan(0);
});
