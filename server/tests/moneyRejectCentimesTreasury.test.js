const fs = require('fs');
const path = require('path');

const { findNonWholeDinarField } = require('../routes/treasuryRoutes');

const routePath = path.join(__dirname, '..', 'routes', 'treasuryRoutes.js');

describe('MONEY-REJECT-CENTIMES-01 treasury boundary', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  it('accepts whole dinar amounts', () => {
    expect(findNonWholeDinarField({ amount: 1200 })).toBeNull();
    expect(findNonWholeDinarField({ amount: '350' })).toBeNull();
    expect(findNonWholeDinarField({ amount: 0 })).toBeNull();
    expect(findNonWholeDinarField({ amount: -75 })).toBeNull();
  });

  it('rejects amounts carrying centimes and names the offending field', () => {
    expect(findNonWholeDinarField({ purchaseValue: 19.67 })).toEqual({
      field: 'purchaseValue',
      value: 19.67,
    });
    expect(findNonWholeDinarField({ 'payment.amount': 66.66 })).toEqual({
      field: 'payment.amount',
      value: 66.66,
    });
    expect(findNonWholeDinarField({ 'entries[1].credit': 0.5 })).toEqual({
      field: 'entries[1].credit',
      value: 0.5,
    });
  });

  it('ignores absent fields instead of rejecting them', () => {
    expect(findNonWholeDinarField({ salvageValue: undefined })).toBeNull();
    expect(findNonWholeDinarField({ salvageValue: null })).toBeNull();
    expect(findNonWholeDinarField({ salvageValue: '' })).toEqual({
      field: 'salvageValue',
      value: '',
    });
  });

  it('rejects non-numeric amounts rather than coercing them to zero', () => {
    expect(findNonWholeDinarField({ amount: 'abc' })).toEqual({ field: 'amount', value: null });
  });

  it('reports the FIRST offending field only', () => {
    expect(findNonWholeDinarField({ totalAmount: 100.5, paidAmount: 20.25 })).toEqual({
      field: 'totalAmount',
      value: 100.5,
    });
  });

  it('wires the rejection into every treasury POST that carries an amount', () => {
    expect(source).toContain("code: 'NON_WHOLE_DINARS'");
    expect(source.match(/const rejected = rejectNonWholeDinars\(res, \{/g)).toHaveLength(6);
    expect(source).toContain('rejectNonWholeDinars(res, dinarFields)');
    expect(source).toContain('purchaseValue: asset.purchaseValue,');
    expect(source).toContain('totalAmount: loan.totalAmount,');
    expect(source).toContain("'payment.amount': payment?.amount,");
    expect(source).toContain('amount: expense.amount,');
    expect(source).toContain('amount: template.amount,');
    expect(source).toContain('writeOffAmount');
    expect(source).toContain('totalDepreciationAmount');
  });

  it('does not silently round: no rounding helper is applied to the payload', () => {
    expect(source).not.toContain('Math.round(req.body');
    expect(source).not.toContain('roundHalfAwayFromZero');
  });
});
