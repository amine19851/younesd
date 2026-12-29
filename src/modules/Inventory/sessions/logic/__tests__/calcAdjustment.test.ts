import { describe, it, expect } from 'vitest';
import { computeAdjustment, computeBulkReconciliationSummary } from '../calcAdjustment';

describe('calcAdjustment', () => {
  it('should return 0 diffs and value when there is no change', () => {
    const result = computeAdjustment({
      oldShop: 10,
      oldWarehouse: 5,
      countedShop: 10,
      countedWarehouse: 5,
      unitCost: 100,
    });
    expect(result).toEqual({ diffShop: 0, diffWarehouse: 0, valueDiff: 0 });
  });

  it('should calculate negative diffs and value when counted is less than old', () => {
    const result = computeAdjustment({
      oldShop: 10,
      oldWarehouse: 5,
      countedShop: 8,
      countedWarehouse: 4,
      unitCost: 100,
    });
    expect(result).toEqual({ diffShop: -2, diffWarehouse: -1, valueDiff: -300 });
  });

  it('should calculate positive diffs when counted is greater than old', () => {
    const result = computeAdjustment({
      oldShop: 10,
      oldWarehouse: 5,
      countedShop: 12,
      countedWarehouse: 8,
      unitCost: 100,
    });
    expect(result).toEqual({ diffShop: 2, diffWarehouse: 3, valueDiff: 500 });
  });

  it('should return 0 valueDiff if unitCost is 0', () => {
    const result = computeAdjustment({
      oldShop: 10,
      oldWarehouse: 5,
      countedShop: 12,
      countedWarehouse: 8,
      unitCost: 0,
    });
    expect(result.valueDiff).toBe(0);
  });

  describe('computeBulkReconciliationSummary', () => {
    it('returns zeroes for empty items list', () => {
      const summary = computeBulkReconciliationSummary([]);
      expect(summary).toEqual({
        totalItems: 0,
        changedItemsCount: 0,
        totalSurplusQty: 0,
        totalDeficitQty: 0,
        netVarianceValue: 0,
      });
    });

    it('calculates surplus, deficit, changed items and net variance value correctly', () => {
      const items = [
        // Item 1: system=15 (10+5), counted=18 (12+6) -> diff = +3, buyPrice=100 -> value = +300
        {
          systemShop: 10,
          systemWarehouse: 5,
          countedShop: 12,
          countedWarehouse: 6,
          buyPrice: 100,
        },
        // Item 2: system=20 (15+5), counted=16 (12+4) -> diff = -4, buyPrice=50 -> value = -200
        {
          systemShop: 15,
          systemWarehouse: 5,
          countedShop: 12,
          countedWarehouse: 4,
          buyPrice: 50,
        },
        // Item 3: system=10 (5+5), counted=10 (7+3) -> net diff = 0, but shop/warehouse shifted (+2/-2) so counted as changed
        {
          systemShop: 5,
          systemWarehouse: 5,
          countedShop: 7,
          countedWarehouse: 3,
          buyPrice: 200,
        },
      ];

      const summary = computeBulkReconciliationSummary(items);
      expect(summary).toEqual({
        totalItems: 3,
        changedItemsCount: 3,
        totalSurplusQty: 3,
        totalDeficitQty: 4,
        netVarianceValue: 100, // +300 - 200 = +100
      });
    });
  });
});
