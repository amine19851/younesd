const fs = require('fs');
const path = require('path');

const { findNonWholeDinarField } = require('../routes/treasuryRoutes');

const routePath = path.join(__dirname, '..', 'routes', 'inventoryRoutes.js');

describe('PR-C1 inventory boundary dinar guard', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  // T1: 20 (whole) accepted
  // T4: 0 accepted (derived from server/routes/treasuryRoutes.js:28, which delegates to isWholeDinars. server/money.js:98 isWholeDinars(0) is true)
  // T5: -20 (negative whole) accepted (derived from server/routes/treasuryRoutes.js:28, which delegates to isWholeDinars. server/money.js:98 isWholeDinars(-2000) is true)
  // T6: "20" (numeric string) accepted (derived from server/routes/treasuryRoutes.js:28, which delegates to isWholeDinars after toCents parses it)
  // T8, T9, T10: undefined, null, '' ignored (derived from server/routes/treasuryRoutes.js:23 which skips them)
  it('accepts whole dinars, valid strings, and ignores absent fields (T1, T4, T5, T6, T8, T9, T10)', () => {
    // Handler: POST /products
    expect(findNonWholeDinarField({ buyPrice: 20 })).toBeNull(); // T1
    expect(findNonWholeDinarField({ buyPrice: undefined })).toBeNull(); // T8

    // Handler: PUT /products/:id
    expect(findNonWholeDinarField({ buyPrice: 0 })).toBeNull(); // T4
    expect(findNonWholeDinarField({ buyPrice: null })).toBeNull(); // T9

    // Handler: POST /purchase
    expect(findNonWholeDinarField({ 'products[0].buyPrice': -20 })).toBeNull(); // T5

    // Handler: POST /customers
    expect(findNonWholeDinarField({ creditLimit: '20' })).toBeNull(); // T6

    // Handler: PUT /customers/:id
    expect(findNonWholeDinarField({ debt: '' })).toBeNull(); // T10

    // Handler: POST /customers/:id/payment
    expect(findNonWholeDinarField({ amount: 20 })).toBeNull(); // T1
  });

  // T2: 19.67 (fractional) 400
  // T3: 0.5 (sub-dinar) 400
  // T7: "19.67" (fractional string) 400
  // T11: NaN / "abc" rejected (derived from server/routes/treasuryRoutes.js:25-27 which checks Number.isFinite and returns { field, value: null })
  it('rejects fractional and invalid amounts (T2, T3, T7, T11) and names the offending field (T12)', () => {
    // Handler: POST /products
    expect(findNonWholeDinarField({ buyPrice: 19.67 })).toEqual({
      field: 'buyPrice',
      value: 19.67,
    }); // T2, T12

    // Handler: PUT /products/:id
    expect(findNonWholeDinarField({ buyPrice: 0.5 })).toEqual({ field: 'buyPrice', value: 0.5 }); // T3, T12

    // Handler: POST /purchase
    expect(findNonWholeDinarField({ 'products[1].buyPrice': '19.67' })).toEqual({
      field: 'products[1].buyPrice',
      value: 19.67,
    }); // T7, T12

    // Handler: POST /customers
    expect(findNonWholeDinarField({ creditLimit: 19.67, debt: 0, lifetimeValue: 0 })).toEqual({
      field: 'creditLimit',
      value: 19.67,
    });
    expect(findNonWholeDinarField({ creditLimit: 0, debt: 'abc', lifetimeValue: 0 })).toEqual({
      field: 'debt',
      value: null,
    }); // T11, T12

    // Handler: PUT /customers/:id
    expect(findNonWholeDinarField({ creditLimit: 0, debt: 0, lifetimeValue: 0.5 })).toEqual({
      field: 'lifetimeValue',
      value: 0.5,
    });

    // Handler: POST /customers/:id/payment
    expect(findNonWholeDinarField({ amount: NaN })).toEqual({ field: 'amount', value: null }); // T11, T12
  });

  // T13
  it('contains no Math.round(req.body occurrence (T13)', () => {
    expect(source).not.toContain('Math.round(req.body');
  });

  // T14
  it('wires the rejection into all six handlers with correct field mapping (T14)', () => {
    expect(source.match(/const rejected = rejectNonWholeDinars\(res, \{/g)).toHaveLength(5);
    expect(source).toContain('const rejected = rejectNonWholeDinars(res, rejectObj);');

    expect(source).toContain('buyPrice: p.buyPrice');
    expect(source).toContain('creditLimit: c.creditLimit,');
    expect(source).toContain('debt: c.debt,');
    expect(source).toContain('lifetimeValue: c.lifetimeValue,');
    expect(source).toContain('amount');
  });

  // T15
  it('specifically maps array elements for /purchase (T15)', () => {
    // The source code must construct rejectObj correctly for the array payload.
    expect(source).toContain('rejectObj[`products[${index}].buyPrice`] = item.buyPrice;');

    // Simulate T15 behaviour: line 1 is whole, line 2 is fractional
    const items = [{ buyPrice: 100 }, { buyPrice: 19.67 }];
    const rejectObj = {};
    items.forEach((item, index) => {
      rejectObj[`products[${index}].buyPrice`] = item.buyPrice;
    });
    // The guard correctly identifies the offending line
    expect(findNonWholeDinarField(rejectObj)).toEqual({
      field: 'products[1].buyPrice',
      value: 19.67,
    });
  });

  // T16
  it('leaves /inventory/reconcile unaffected (T16)', () => {
    // Ensure we did not insert the guard inside the /inventory/reconcile handler
    expect(source).not.toContain('rejectNonWholeDinars(res, { reconciliationItems');
  });
});
