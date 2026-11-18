const fs = require('fs');
const path = require('path');

describe('M4 source code audit — additional read paths migrated', () => {
  test('posRoutes /sales/today uses authoritative documents.amountCents (not COGS valuationRateCents)', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'posRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain('amountCents');
    expect(source).toContain('fromCents(');
    expect(source).toContain('FROM documents');
  });

  test('inventoryRoutes /inventory/valuation uses buyPriceCents', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'inventoryOpsRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain("requireCents(p, 'buyPriceCents', 'سعر الشراء')");
    expect(source).toContain('totalValue: fromCents(totalValueCents)');
  });

  test('inventoryRoutes /inventory/adjust uses buyPriceCents for unitCost', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'inventoryOpsRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain("requireCents(product, 'buyPriceCents', 'سعر الشراء')");
    expect(source).toContain('mulCents(unitCost, qtyDiff)');
  });

  test('inventoryRoutes /inventory/adjustments uses valueDiffCents', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'inventoryOpsRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain("requireCents(r, 'valueDiffCents', 'فارق القيمة')");
  });

  test('inventoryRoutes /inventory/sessions uses valueDiffCents in SQL', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'inventoryOpsRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain('totalValueDiffCents');
    expect(source).toContain('totalValueDiff: fromCents(s.totalValueDiffCents');
  });

  test('inventoryRoutes /customers/:id/payment uses currentDebtCents', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'customerRoutes.js'
      ),
      'utf8'
    );
    expect(source).toContain("requireCents(customer, 'currentDebtCents', 'الدين الحالي')");
  });

  test('statsService uses amountCents for daily revenue', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'services',
        'statsService.js'
      ),
      'utf8'
    );
    expect(source).toContain('amountCents');
    expect(source).toContain('totalCents');
    expect(source).toContain('fromCents(dailyRevenueCents)');
    expect(source).toContain('fromCents(dailyProfitCents)');
  });

  test('money.js exports readMoneyCents helper', () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'money.js'
      ),
      'utf8'
    );
    expect(source).toContain('function readMoneyCents(row, centsKey, legacyKey)');
    expect(source).toContain('readMoneyCents');
  });
});
