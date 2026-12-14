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

  it('ignores IEEE-754 floating-point dust within STOCK_EPSILON for scale quantities', () => {
    const r = evaluateLineStock({ id: 3, name: 'وزن', shopStock: 0.1 + 0.2 }, 0.3 + 1e-12);
    expect(r.isOversold).toBe(false);
  });

  it('flags small real shortages larger than STOCK_EPSILON', () => {
    const r = evaluateLineStock({ id: 4, name: 'وزن', shopStock: 1.0 }, 1.001);
    expect(r.isOversold).toBe(true);
  });

  it('invalid quantities rejected', () => {
    for (const bad of [0, -1, NaN, undefined, 'x']) {
      expect(() => assertValidQty({ id: 9, qty: bad })).toThrowError(/INVALID_QTY/);
    }
  });

  it('rejects qty 0.333 without isScale', () => {
    expect(() => assertValidQty({ id: 9, qty: 0.333 })).toThrowError(/INVALID_QTY/);
  });

  it('accepts qty 0.333 with isScale: true', () => {
    expect(assertValidQty({ id: 9, qty: 0.333, isScale: true })).toBe(0.333);
  });

  it('accepts qty 0.333 with barcode 999999999', () => {
    expect(assertValidQty({ id: 9, qty: 0.333, barcode: '999999999' })).toBe(0.333);
  });

  it('accepts integer qty 3 without isScale', () => {
    expect(assertValidQty({ id: 9, qty: 3 })).toBe(3);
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
