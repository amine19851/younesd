const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('money cents schema migration', () => {
  test('adds expected cents columns and backfills them idempotently', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-cents-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = require('crypto').randomBytes(24).toString('hex');
const path = require('path');
const { initDatabase } = require(path.join(process.cwd(), 'server', 'db.js'));
const { db, ensureMoneyCentsColumns } = initDatabase(process.env.DATABASE_DIR);

function columns(table) {
  return db.prepare('PRAGMA table_info("' + table + '")').all().map(col => col.name);
}

const expected = {
  products: [
    'buyPriceCents',
    'sellPriceCents',
    'creditPriceCents',
    'wholesalePriceCents',
    'semiWholesalePriceCents'
  ],
  customers: [
    'creditLimitCents',
    'currentDebtCents',
    'creditBalanceCents',
    'lifetimeValueCents'
  ],
  documents: ['amountCents'],
  ledger: ['debitCents', 'creditCents'],
  transactions: ['amountCents', 'remainingDebtCents'],
  stock_ledger: ['valuationRateCents'],
  inventory_adjustments: ['valueDiffCents']
};

const missing = [];
for (const [table, cols] of Object.entries(expected)) {
  const actual = columns(table);
  for (const col of cols) {
    if (!actual.includes(col)) missing.push(table + '.' + col);
  }
}

if (columns('stock_ledger').includes('qtyChangeCents')) {
  missing.push('stock_ledger.qtyChangeCents should not exist');
}

if (missing.length > 0) {
  throw new Error('Missing/invalid cents columns: ' + missing.join(', '));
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
\`).run('M1 cents test product', 1.23, 4.56, null, 7.89, 10.01);

ensureMoneyCentsColumns();
ensureMoneyCentsColumns();

const row = db.prepare(\`
  SELECT
    buyPriceCents,
    sellPriceCents,
    creditPriceCents,
    wholesalePriceCents,
    semiWholesalePriceCents
  FROM products
  WHERE name = ?
\`).get('M1 cents test product');

const result = {
  row,
  hasQtyChangeCents: columns('stock_ledger').includes('qtyChangeCents')
};
console.log(JSON.stringify(result));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const parsed = JSON.parse(lastLine);
    expect(parsed.hasQtyChangeCents).toBe(false);
    expect(parsed.row).toEqual({
      buyPriceCents: 123,
      sellPriceCents: 456,
      creditPriceCents: null,
      wholesalePriceCents: 789,
      semiWholesalePriceCents: 1001,
    });
  });
});
