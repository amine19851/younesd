const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

describe('M3 application read-path migration', () => {
  test('posRoutes.js prefers sellPriceCents and buyPriceCents', () => {
    const posRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'posRoutes.js'),
      'utf8'
    );
    expect(posRoutes).toContain("readMoneyCents(prod, 'sellPriceCents', 'sellPrice')");
    expect(posRoutes).toContain("readMoneyCents(prod, 'buyPriceCents', 'buyPrice')");
    expect(posRoutes).toContain("readMoneyCents(c, 'currentDebtCents', 'currentDebt')");
    expect(posRoutes).toContain("readMoneyCents(c, 'creditBalanceCents', 'creditBalance')");
  });

  test('inventoryRoutes.js ledger prefers debitCents and creditCents', () => {
    const invRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(invRoutes).toContain("readMoneyCents(row, 'debitCents', 'debit')");
    expect(invRoutes).toContain("readMoneyCents(row, 'creditCents', 'credit')");
    expect(invRoutes).toContain('amount: fromCents(amountCents)');
    expect(invRoutes).toContain('balanceAfter: fromCents(balanceCents)');
  });

  test('reportRoutes.js prefers buyPriceCents for valuation', () => {
    const reportRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'reportRoutes.js'),
      'utf8'
    );
    expect(reportRoutes).toContain("readMoneyCents(p, 'buyPriceCents', 'buyPrice')");
    expect(reportRoutes).toContain(
      'SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
    );
  });

  test('M2 triggers are preserved in db.js', () => {
    const dbJs = fs.readFileSync(path.join(process.cwd(), 'server', 'db.js'), 'utf8');
    expect(dbJs).toContain('ensureMoneyCentsTriggers');
    expect(dbJs).toContain('CREATE TRIGGER IF NOT EXISTS');
  });

  test.skipIf(process.platform === 'win32')('qtyChangeCents does not exist in source code', () => {
    const out = execSync('grep -rn "qtyChangeCents" server || true', { encoding: 'utf8' }).trim();
    // It should only appear in our tests, nowhere in actual source routes or db.js logic creating it
    const nonTestMatches = out
      .split('\n')
      .filter(line => !line.includes('.test.js') && line.trim() !== '');
    expect(nonTestMatches.length).toBe(0);
  });
});
