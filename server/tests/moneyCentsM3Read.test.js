const fs = require('fs');
const path = require('path');

const SOURCE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.sql'];
const IGNORED_DIRS = ['node_modules', 'backups', 'coverage'];

function collectSourceFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.includes(entry.name)) continue;
      found.push(...collectSourceFiles(path.join(dir, entry.name)));
      continue;
    }
    if (entry.name.endsWith('.test.js')) continue;
    if (!SOURCE_EXTENSIONS.includes(path.extname(entry.name))) continue;
    found.push(path.join(dir, entry.name));
  }
  return found;
}

describe('M3 application read-path migration', () => {
  test('posService.js prefers sellPriceCents and buyPriceCents', () => {
    const posRoutes = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'services',
        'posService.js'
      ),
      'utf8'
    );
    expect(posRoutes).toContain("requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`)");
    expect(posRoutes).toContain("requireCents(prod, 'buyPriceCents', `منتج ${prod.name}`)");
    expect(posRoutes).toContain("requireCents(c, 'currentDebtCents', `زبون ${c.name}`)");
    expect(posRoutes).toContain("requireCents(c, 'creditBalanceCents', `زبون ${c.name}`)");
  });

  test('inventoryRoutes.js ledger prefers debitCents and creditCents', () => {
    const invRoutes = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'inventoryRoutes.js'
      ),
      'utf8'
    );
    expect(invRoutes).toContain("requireCents(row, 'debitCents', 'مدين')");
    expect(invRoutes).toContain("requireCents(row, 'creditCents', 'دائن')");
    expect(invRoutes).toContain('amount: fromCents(amountCents)');
    expect(invRoutes).toContain('balanceAfter: fromCents(balanceCents)');
  });

  test('reportRoutes.js prefers buyPriceCents for valuation', () => {
    const reportRoutes = fs.readFileSync(
      path.join(
        process.cwd().endsWith('server')
          ? process.cwd()
          : require('path').join(process.cwd(), 'server'),
        'routes',
        'reportRoutes.js'
      ),
      'utf8'
    );
    expect(reportRoutes).toContain("readMoneyCents(p, 'buyPriceCents', 'buyPrice')");
    expect(reportRoutes).toContain(
      'SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
    );
  });

  // Runs on every platform: pure Node file scan instead of execSync("grep -rn ...").
  test('qtyChangeCents does not exist in source code', () => {
    const serverDir = path.join(
      process.cwd().endsWith('server')
        ? process.cwd()
        : require('path').join(process.cwd(), 'server')
    );
    const matches = [];
    for (const file of collectSourceFiles(serverDir)) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (line.includes('qtyChangeCents')) {
          matches.push(file + ':' + (index + 1) + ': ' + line.trim());
        }
      });
    }
    expect(matches).toEqual([]);
  });
});
