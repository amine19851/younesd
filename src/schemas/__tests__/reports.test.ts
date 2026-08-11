import { describe, it, expect } from 'vitest';
import {
  ReportSummarySchema,
  ValuationSchema,
  MovementsSchema,
  TopProductsSchema,
} from '../reports';

describe('Report Schemas', () => {
  it('parses valid ReportSummary gracefully', () => {
    const data = {
      revenue: 10000,
      cogs: 5000,
      profit: 5000,
      margin: 0.5,
      salesCount: 10,
      returnsTotal: 0,
    };
    const parsed = ReportSummarySchema.parse(data);
    expect(parsed).toEqual(data);
  });

  it('handles malformed ReportSummary safely (catch 0)', () => {
    const malformed = {
      revenue: 'not-a-number',
      cogs: null,
      profit: undefined,
      margin: 'bad',
      salesCount: {},
      returnsTotal: [],
    };
    const parsed = ReportSummarySchema.parse(malformed);
    expect(parsed.revenue).toBe(0);
    expect(parsed.cogs).toBe(0);
    expect(parsed.profit).toBe(0);
    expect(parsed.salesCount).toBe(0);
  });

  it('parses ValuationSchema safely with missing rows', () => {
    const malformed = {
      totalValue: 100,
      totalQty: 2,
      categoryCount: 1,
      byCategory: null,
    };
    const parsed = ValuationSchema.parse(malformed);
    expect(parsed.byCategory).toEqual({});
  });

  it('parses MovementsSchema safely', () => {
    const parsed = MovementsSchema.parse({
      totalIn: '5',
      totalOut: 2,
      count: 1,
      movements: [{ id: 1, qty_change: 5, posting_date: '2023-01-01', bad_field: true }],
    });
    expect(parsed.totalIn).toBe(5);
    expect(parsed.movements[0]!.productName).toBe('—');
  });

  it('parses TopProductsSchema safely', () => {
    const parsed = TopProductsSchema.parse({
      items: [{ qty: '10', revenue: 5000, profit: 1000 }],
    });
    expect(parsed.items[0]!.qty).toBe(10);
    expect(parsed.items[0]!.name).toBe('—');
  });
});
