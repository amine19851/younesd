import { describe, it, expect } from 'vitest';
import { computeAdjustment } from '../calcAdjustment';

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
});
