// globals: true gives us describe, it, expect
const { evaluateLineStock, assertValidQty, InsufficientStockError } = require('./checkoutGuards');

describe('checkoutGuards', () => {
  it('normal sale within stock', () => {
    let r = evaluateLineStock({ id: 1, name: 'A', shopStock: 10 }, 3);
    expect(r.after).toBe(7);
    expect(r.isOversold).toBe(false);
  });

  it('exact stock -> not oversold', () => {
    let r = evaluateLineStock({ id: 1, name: 'A', shopStock: 5 }, 5);
    expect(r.after).toBe(0);
    expect(r.isOversold).toBe(false);
  });

  it('selling more than available -> negative, flagged (NOT clamped to 0)', () => {
    let r = evaluateLineStock({ id: 2, name: 'ماء معدني', shopStock: 3 }, 10);
    expect(r.before).toBe(3);
    expect(r.after).toBe(-7);
    expect(r.isOversold).toBe(true);
  });

  it('invalid quantities rejected', () => {
    for (const bad of [0, -1, NaN, undefined, 'x']) {
      expect(() => assertValidQty({ id: 9, qty: bad })).toThrowError(/INVALID_QTY/);
    }
  });

  it('typed error shape for opt-in block mode', () => {
    const e = new InsufficientStockError({
      productId: 2,
      productName: 'X',
      available: 3,
      requested: 10,
    });
    expect(e.code).toBe('INSUFFICIENT_STOCK');
  });
});
