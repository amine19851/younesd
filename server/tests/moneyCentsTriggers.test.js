const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('money cents dual-write triggers', () => {
  test('keeps cents columns synchronized on insert and update', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-triggers-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));

function columns(table) {
  return db.prepare('PRAGMA table_info("' + table + '")').all().map(col => col.name);
}

function triggerNames() {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all()
    .map(row => row.name);
}

db.prepare(\`
  INSERT INTO products (
    name,
    buyPrice,
    sellPrice,
    creditPrice,
    wholesalePrice,
    semiWholesalePrice
  )
  VALUES (?, ?, ?, ?, ?, ?)
\`).run('M2 trigger product', 1.23, 4.56, null, 7.89, 10.01);

let product = db.prepare(\`
  SELECT
    buyPriceCents,
    sellPriceCents,
    creditPriceCents,
    wholesalePriceCents,
    semiWholesalePriceCents
  FROM products
  WHERE name = ?
\`).get('M2 trigger product');

db.prepare('UPDATE products SET sellPrice = ?, creditPrice = ? WHERE name = ?')
  .run(12.34, 0.05, 'M2 trigger product');

const updatedProduct = db.prepare(\`
  SELECT
    sellPriceCents,
    creditPriceCents
  FROM products
  WHERE name = ?
\`).get('M2 trigger product');

db.prepare(\`
  INSERT INTO documents (id, type, date, amount, status, details, metadata)
  VALUES (?, ?, ?, ?, ?, ?, ?)
\`).run(
  'DOC-M2-TEST',
  'sale',
  '2026-07-06 09:00',
  100,
  'posted',
  '{}',
  '{}'
);

const documentRow = db.prepare(
  'SELECT amountCents FROM documents WHERE id = ?'
).get('DOC-M2-TEST');

db.prepare(\`
  INSERT INTO ledger (id, date, account, debit, credit, description, documentRef)
  VALUES (?, ?, ?, ?, ?, ?, ?)
\`).run(
  'LED-M2-TEST',
  '2026-07-06 09:00',
  'Cash',
  15,
  0,
  'M2 trigger test',
  'DOC-M2-TEST'
);

const ledgerRow = db.prepare(
  'SELECT debitCents, creditCents FROM ledger WHERE id = ?'
).get('LED-M2-TEST');

const result = {
  product,
  updatedProduct,
  documentRow,
  ledgerRow,
  hasQtyChangeCents: columns('stock_ledger').includes('qtyChangeCents'),
  moneyTriggerCount: triggerNames().filter(name => name.startsWith('trg_money_cents_')).length
};
console.log(JSON.stringify(result));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const parsed = JSON.parse(lastLine);
    if (parsed.product && parsed.product._metadata) delete parsed.product._metadata;
    expect(parsed.product).toEqual({
      buyPriceCents: 123,
      sellPriceCents: 456,
      creditPriceCents: null,
      wholesalePriceCents: 789,
      semiWholesalePriceCents: 1001,
    });
    if (parsed.updatedProduct && parsed.updatedProduct._metadata)
      delete parsed.updatedProduct._metadata;
    expect(parsed.updatedProduct).toEqual({
      sellPriceCents: 1234,
      creditPriceCents: 5,
    });
    if (parsed.documentRow && parsed.documentRow._metadata) delete parsed.documentRow._metadata;
    expect(parsed.documentRow).toEqual({
      amountCents: 10000,
    });
    if (parsed.ledgerRow && parsed.ledgerRow._metadata) delete parsed.ledgerRow._metadata;
    expect(parsed.ledgerRow).toEqual({
      debitCents: 1500,
      creditCents: 0,
    });
    expect(parsed.hasQtyChangeCents).toBe(false);
    // 24 money column pairs * 2 triggers each = 48 triggers.
    // If future schema changes add/remove money pairs, update this expected value.
    expect(parsed.moneyTriggerCount).toBe(48);
  });
});
