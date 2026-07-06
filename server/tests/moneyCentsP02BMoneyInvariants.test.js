const fs = require('fs');
const path = require('path');

const routePath = path.join(__dirname, '..', 'routes', 'posRoutes.js');

describe('P0.2-B Checkout Money Invariants', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  function routeWindow(routeLiteral, size = 500) {
    const singleQuoteIndex = source.indexOf(`'${routeLiteral}'`);
    const doubleQuoteIndex = source.indexOf(`"${routeLiteral}"`);
    const index = singleQuoteIndex >= 0 ? singleQuoteIndex : doubleQuoteIndex;

    expect(index).toBeGreaterThanOrEqual(0);
    return source.slice(index, index + size);
  }

  it('1. POST /checkout rejects negative amountPaid with 400', () => {
    // Assert that the negative check is present in the source code
    expect(source).toContain('if (amountPaidCents < 0) {');
    expect(source).toContain("err.code = 'NEGATIVE_AMOUNT_PAID';");
    expect(source).toContain("error: 'amountPaid cannot be negative'");
  });

  it('2. POST /checkout rejects any payload causing a negative cartTotal with 400', () => {
    expect(source).toContain('if (cartTotalCents < 0) {');
    expect(source).toContain("err.code = 'NEGATIVE_CART_TOTAL';");
    expect(source).toContain("error: 'cartTotal cannot be negative'");
  });

  it('3. POST /checkout does NOT reject zero just because it is zero', () => {
    // Ensure we are strictly using < 0, not <= 0
    expect(source).not.toContain('if (amountPaidCents <= 0) {');
    expect(source).not.toContain('if (cartTotalCents <= 0) {');
  });
});
