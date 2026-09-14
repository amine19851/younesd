import { describe, it, expect } from 'vitest';
import { isLowStock, toLowStockRow } from '../lowStock';
import type { Product } from '../../../../../shared/types';

describe('lowStock', () => {
  const baseProduct: Partial<Product> = {
    id: 1,
    name: 'Test Product',
    barcode: '123',
  };

  it('should not include in report if totalStock is equal to minStock', () => {
    const p = { ...baseProduct, shopStock: 5, warehouseStock: 5, minStock: 10 } as Product;
    expect(isLowStock(p)).toBe(false);
    expect(toLowStockRow(p)).toBeNull();
  });

  it('should not include in report if totalStock > minStock', () => {
    const p = { ...baseProduct, shopStock: 12, warehouseStock: 5, minStock: 10 } as Product;
    expect(isLowStock(p)).toBe(false);
    expect(toLowStockRow(p)).toBeNull();
  });

  it('should return a low stock row with correct deficit when totalStock < minStock', () => {
    const p = { ...baseProduct, shopStock: 3, warehouseStock: 2, minStock: 10 } as Product;
    expect(isLowStock(p)).toBe(true);
    const row = toLowStockRow(p);
    expect(row).toBeDefined();
    expect(row?.totalStock).toBe(5);
    expect(row?.deficit).toBe(5); // 10 - 5
  });

  it('should return full minStock as deficit when stock is 0', () => {
    const p = { ...baseProduct, shopStock: 0, warehouseStock: 0, minStock: 15 } as Product;
    expect(isLowStock(p)).toBe(true);
    const row = toLowStockRow(p);
    expect(row?.deficit).toBe(15);
  });
});
