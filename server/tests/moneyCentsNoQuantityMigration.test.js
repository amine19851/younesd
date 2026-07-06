const fs = require('fs');
const path = require('path');

describe('money cents migration excludes quantity columns', () => {
  test('db migration does not create qtyChangeCents', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'server', 'db.js'), 'utf8');
    expect(source).not.toContain("target: 'qtyChangeCents'");
    expect(source).not.toContain('target: "qtyChangeCents"');
    expect(source).toContain("source: 'valuation_rate', target: 'valuationRateCents'");
  });
});
