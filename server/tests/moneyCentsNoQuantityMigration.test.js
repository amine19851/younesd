const fs = require('fs');
const path = require('path');

describe('money cents migration excludes quantity columns', () => {
  test('db migration does not create qtyChangeCents', () => {
    const os = require('os');
    const { execFileSync } = require('child_process');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-cents-qty-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
const cols = db.prepare('PRAGMA table_info("stock_ledger")').all().map(col => col.name);
console.log(JSON.stringify(cols));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const cols = JSON.parse(lastLine);
    expect(cols).not.toContain('qtyChangeCents');
    expect(cols).toContain('valuationRateCents');
  });
});
