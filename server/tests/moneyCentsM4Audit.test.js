const fs = require('fs');
const path = require('path');

describe('M4 source code audit — additional read paths migrated', () => {
  test('posRoutes /sales/today uses valuationRateCents in SQL', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'posRoutes.js'),
      'utf8'
    );
    expect(source).toContain('valuationRateCents');
    expect(source).toContain('totalCents');
    expect(source).toContain('fromCents(row?.totalCents');
  });

  test('inventoryRoutes /inventory/valuation uses buyPriceCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(p, 'buyPriceCents', 'buyPrice')");
    expect(source).toContain('totalValue: fromCents(totalValueCents)');
  });

  test('inventoryRoutes /inventory/adjust uses buyPriceCents for unitCost', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(product, 'buyPriceCents', 'buyPrice')");
    expect(source).toContain('fromCents(mulCents(unitCost, qtyDiff))');
  });

  test('inventoryRoutes /inventory/adjustments uses valueDiffCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(r, 'valueDiffCents', 'valueDiff')");
  });

  test('inventoryRoutes /inventory/sessions uses valueDiffCents in SQL', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain('totalValueDiffCents');
    expect(source).toContain('totalValueDiff: fromCents(s.totalValueDiffCents');
  });

  test('inventoryRoutes /customers/:id/payment uses currentDebtCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(customer, 'currentDebtCents', 'currentDebt')");
  });

  test('statsService uses amountCents for daily revenue', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'services', 'statsService.js'),
      'utf8'
    );
    expect(source).toContain('amountCents');
    expect(source).toContain('totalCents');
    expect(source).toContain('fromCents(dailyRevenueCents)');
    expect(source).toContain('fromCents(dailyProfitCents)');
  });

  test('money.js exports readMoneyCents helper', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'money.js'),
      'utf8'
    );
    expect(source).toContain('function readMoneyCents(row, centsKey, legacyKey)');
    expect(source).toContain('readMoneyCents');
  });
});
