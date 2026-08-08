const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('money cents schema migration', () => {
  test('adds expected cents columns and backfills them idempotently', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-cents-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db, ensureMoneyCentsColumns } = require(path.join(process.cwd(), 'server', 'db.js'));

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

    const auditScriptPath = path.join(process.cwd(), 'scripts', 'w3a0-effective-schema-audit.mjs');
    const dummyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-dummy-cwd-'));
    const auditOutput = execFileSync(process.execPath, [auditScriptPath, process.cwd()], {
      cwd: dummyCwd,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    try {
      fs.rmSync(dummyCwd, { recursive: true, force: true });
    } catch {
      // Error ignored intentionally
    }
    const audit = JSON.parse(auditOutput);

    expect(audit.mode).toBe('structural_parity_audit');
    expect(audit.baselineKind).toBe('full_schema_migration');
    expect(audit.cleanup.temporaryDatabaseRemoved).toBe(true);
    expect(audit.pragmas.integrityCheck).toBe('ok');
    expect(audit.pragmas.foreignKeyViolations).toBe(0);
    expect(audit.structuralParity).toBe(true);
    expect(audit.bPre.userVersion).toBe(1);
    expect(audit.bPre.migrations).toEqual(['0001_baseline.sql']);
    expect(audit.legacyUpgrade.injectionUsed).toBe(true);
    expect(audit.legacyUpgrade.schemaUnchanged).toBe(true);
    expect(audit.legacyUpgrade.rowCountsUnchanged).toBe(true);
    expect(audit.legacyUpgrade.dataPreserved).toBe(true);
    expect(audit.legacyUpgrade.sentinelPreserved).toBe(true);
    expect(audit.legacyUpgrade.secondRunNoOp).toBe(true);
    expect(audit.userVersion).toBe(2);
    expect(audit.userVersionB).toBe(2);
    expect(audit.migrations.map(migration => migration.name)).toEqual([
      '0001_baseline.sql',
      '0002_full_schema.sql',
    ]);
    expect(audit.migrationsA.map(migration => migration.name)).toEqual([
      '0001_baseline.sql',
      '0002_full_schema.sql',
    ]);
    expect(audit.tables.map(table => table.name)).toEqual([
      '_migrations',
      '_schema_baseline_marker',
      'app_users',
      'customers',
      'documents',
      'expense_templates',
      'expenses',
      'fixed_assets',
      'idempotency_keys',
      'inventory_adjustments',
      'item_aliases',
      'ledger',
      'loan_payments',
      'loans',
      'processed_ops',
      'products',
      'settings',
      'stock_ledger',
      'transactions',
    ]);
    expect(audit.objectCounts).toEqual({
      table: 19,
      index: 12,
      trigger: 34,
      view: 0,
    });
    expect(audit.money.centsColumns).toHaveLength(16);
    expect(audit.money.moneyTriggerNames).toHaveLength(32);
    expect(audit.money.realColumns).toHaveLength(17);
  });
});
