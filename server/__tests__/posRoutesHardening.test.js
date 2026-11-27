const fs = require('fs');
const path = require('path');

const routePath = path.join(__dirname, '..', 'routes', 'posRoutes.js');

describe('posRoutes hardening regression checks', () => {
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

  test('/checkout has an explicit cashier/manager/admin role guard', () => {
    const block = routeWindow('/checkout', 600);
    expect(block).toContain("requireRole('admin', 'manager', 'cashier')");
  });

  test('/sales/today has an explicit cashier/manager/admin role guard', () => {
    const block = routeWindow('/sales/today', 400);
    expect(block).toContain("requireRole('admin', 'manager', 'cashier')");
  });

  test('checkout does not log the full request body', () => {
    expect(source).not.toContain("console.log('--- Incoming /api/checkout ---'");
    expect(source).not.toContain('console.log("--- Incoming /api/checkout ---"');
    expect(source).not.toMatch(/console\.log\([^)]*req\.body[^)]*\)/);
  });

  test('returns money math uses integer cents helpers internally', () => {
    const returnsRoutePath = path.join(__dirname, '..', 'routes', 'posReturnsRoutes.js');
    const returnsSource = fs.readFileSync(returnsRoutePath, 'utf8');
    expect(returnsSource).toContain('mulCents');
    expect(returnsSource).toContain('refundAmountCents');
    expect(returnsSource).toContain('cogsAmountCents');
    expect(returnsSource).toContain('lineRefundCents');
    expect(returnsSource).toContain('lineCogsCents');

    expect(returnsSource).not.toContain('const lineRefund = returnQty * (saleItem.price || 0);');
    expect(returnsSource).not.toContain('const lineCogs = returnQty * (saleItem.cost || 0);');
  });

  test('checkout guards against card overpayment in split payments', () => {
    const posServiceSource = fs.readFileSync(
      path.join(__dirname, '..', 'services', 'posService.js'),
      'utf8'
    );
    expect(posServiceSource).toContain('CARD_PAYMENT_EXCEEDS_TOTAL');
    expect(posServiceSource).toContain('resolvedCardPaidCents > settledTotalCents');
  });
});
