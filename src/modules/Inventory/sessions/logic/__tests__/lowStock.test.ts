import { describe, it, expect } from 'vitest';
import { isLowStock, toLowStockRow, getProductThreshold } from '../lowStock';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../../../constants';
import type { Product } from '../../../../../shared/types';
import sharedFixtureCases from '../../../../../../server/tests/fixtures/lowStockCases.json';

describe('lowStock - unified shortage definition', () => {
  const baseProduct: Partial<Product> = {
    id: 1,
    name: 'Test Product',
    barcode: '123',
  };

  it('should include in shortage report if totalStock is equal to minStock (<= threshold)', () => {
    const p = { ...baseProduct, shopStock: 5, warehouseStock: 5, minStock: 10 } as Product;
    expect(isLowStock(p)).toBe(true);
    const row = toLowStockRow(p);
    expect(row).toBeDefined();
    expect(row?.totalStock).toBe(10);
    expect(row?.deficit).toBe(0);
  });

  it('should not include in shortage report if totalStock > minStock', () => {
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

  it('should disable low-stock alert when minStock is 0 and fall back to DEFAULT_LOW_STOCK_THRESHOLD (10) when undefined or < 0', () => {
    expect(DEFAULT_LOW_STOCK_THRESHOLD).toBe(10);

    const noMinStock = { ...baseProduct, shopStock: 6, warehouseStock: 4 } as Product;
    expect(getProductThreshold(noMinStock)).toBe(DEFAULT_LOW_STOCK_THRESHOLD);
    expect(isLowStock(noMinStock)).toBe(true); // 10 <= 10

    const zeroMinStock = {
      ...baseProduct,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 0,
    } as Product;
    expect(getProductThreshold(zeroMinStock)).toBe(0);
    expect(isLowStock(zeroMinStock)).toBe(false); // minStock === 0 disables alerts

    const negMinStock = {
      ...baseProduct,
      shopStock: 5,
      warehouseStock: 4,
      minStock: -5,
    } as Product;
    expect(getProductThreshold(negMinStock)).toBe(DEFAULT_LOW_STOCK_THRESHOLD);
    expect(isLowStock(negMinStock)).toBe(true); // 9 <= 10
  });

  it('proves that the inventory stat card count and the shortage report give the EXACT SAME count', () => {
    const testProducts: Product[] = [
      {
        ...baseProduct,
        id: 1,
        name: 'P1',
        shopStock: 2,
        warehouseStock: 3,
        minStock: 10,
      } as Product, // total 5 <= 10 -> shortage
      {
        ...baseProduct,
        id: 2,
        name: 'P2',
        shopStock: 5,
        warehouseStock: 5,
        minStock: 10,
      } as Product, // total 10 <= 10 -> shortage (boundary)
      {
        ...baseProduct,
        id: 3,
        name: 'P3',
        shopStock: 6,
        warehouseStock: 5,
        minStock: 10,
      } as Product, // total 11 > 10 -> safe
      {
        ...baseProduct,
        id: 4,
        name: 'P4',
        shopStock: 0,
        warehouseStock: 0,
        minStock: 5,
      } as Product, // total 0 <= 5 -> shortage
      {
        ...baseProduct,
        id: 5,
        name: 'P5',
        shopStock: 10,
        warehouseStock: 0,
        minStock: undefined,
      } as unknown as Product, // total 10 <= default 10 -> shortage
      {
        ...baseProduct,
        id: 6,
        name: 'P6',
        shopStock: 11,
        warehouseStock: 0,
        minStock: 0,
      } as Product, // total 11 > default 10 -> safe
      {
        ...baseProduct,
        id: 7,
        name: 'P7',
        shopStock: 20,
        warehouseStock: 50,
        minStock: 15,
      } as Product, // total 70 > 15 -> safe
    ];

    // Inventory stat card count logic (used in useInventory.ts)
    const statCardCount = testProducts.filter(isLowStock).length;

    // Shortage report items count logic (used in lowStock report)
    const shortageReportRows = testProducts.map(toLowStockRow).filter(Boolean);
    const shortageReportCount = shortageReportRows.length;

    expect(statCardCount).toBe(4);
    expect(shortageReportCount).toBe(4);
    expect(statCardCount).toBe(shortageReportCount);
  });

  it('CROSS-CHECK: verifies that client isLowStock() returns the exact same IDs (8 items) as the server endpoint for sharedFixtureCases', () => {
    // Shared fixture imported from server/tests/fixtures/lowStockCases.json
    const typedFixtures = sharedFixtureCases as unknown as Product[];

    const clientLowStockProducts = typedFixtures.filter(isLowStock);
    const clientLowStockIds = clientLowStockProducts.map(p => Number(p.id)).sort((a, b) => a - b);

    // Owner Decision 3: minStock = 0 disables low-stock alerts -> ID 105 excluded (8 match)
    const EXPECTED_COUNT = 8;
    const EXPECTED_IDS = [101, 103, 107, 109, 110, 111, 113, 114];
    const EXCLUDED_IDS = [102, 104, 105, 106, 108, 112];

    expect(clientLowStockProducts.length).toBe(EXPECTED_COUNT);
    expect(clientLowStockIds).toEqual(EXPECTED_IDS);

    for (const excludedId of EXCLUDED_IDS) {
      expect(clientLowStockIds).not.toContain(excludedId);
    }

    // Verify row generation matches client shortage report
    const shortageReportRows = typedFixtures.map(toLowStockRow).filter(Boolean);
    expect(shortageReportRows.length).toBe(EXPECTED_COUNT);
  });
});
