import { describe, it, expect } from 'vitest';
import { updateInventoryAfterSale, calculateInventoryValuation } from '../inventoryMath';
import type { CartItem, Product } from '../../../shared/types';

describe('inventoryMath', () => {
  describe('updateInventoryAfterSale', () => {
    it('deducts stock for a regular sale', () => {
      const products = [
        { id: '1', shopStock: 10 },
        { id: '2', shopStock: 5 },
      ] as unknown as Product[];
      const cart = [{ id: '1', qty: 2 }] as unknown as CartItem[];

      const result = updateInventoryAfterSale(products, cart, false);

      expect(result[0]?.shopStock).toBe(8); // 10 - 2
      expect(result[1]?.shopStock).toBe(5); // unchanged
    });

    it('adds stock back for a return', () => {
      const products = [{ id: '1', shopStock: 10 }] as unknown as Product[];
      const cart = [{ id: '1', qty: 3 }] as unknown as CartItem[];

      const result = updateInventoryAfterSale(products, cart, true);

      expect(result[0]?.shopStock).toBe(13); // 10 + 3
    });

    it('handles missing shopStock by treating it as 0', () => {
      const products = [
        { id: '1' }, // no shopStock defined
      ] as unknown as Product[];
      const cart = [{ id: '1', qty: 2 }] as unknown as CartItem[];

      const result = updateInventoryAfterSale(products, cart, false);

      expect(result[0]?.shopStock).toBe(-2);
    });
  });

  describe('calculateInventoryValuation', () => {
    it('computes total cost, retail potential, profit and margin correctly in DZD', () => {
      const products = [
        {
          id: 1,
          name: 'حليب كانديا 1ل',
          category: 'ألبان',
          shopStock: 10,
          warehouseStock: 20,
          buyPrice: 100, // 30 * 100 = 3000
          sellPrice: 120, // 30 * 120 = 3600
        },
        {
          id: 2,
          name: 'زيت سيم 5ل',
          category: 'زيوت',
          shopStock: 5,
          warehouseStock: 5,
          buyPrice: 600, // 10 * 600 = 6000
          sellPrice: 750, // 10 * 750 = 7500
        },
      ];

      const res = calculateInventoryValuation(products);

      expect(res.totalItems).toBe(2);
      expect(res.totalStockQty).toBe(40);
      expect(res.totalCost).toBe(9000); // 3000 + 6000
      expect(res.totalRetailValue).toBe(11100); // 3600 + 7500
      expect(res.expectedGrossProfit).toBe(2100); // 11100 - 9000
      // Margin: (2100 / 11100) * 100 = 18.92%
      expect(res.expectedMarginPercent).toBe(18.92);

      // Category breakdown check
      expect(res.categoryBreakdown['ألبان']).toEqual({
        category: 'ألبان',
        totalQty: 30,
        totalCost: 3000,
        totalRetailValue: 3600,
        expectedProfit: 600,
        marginPercent: 16.67,
      });

      expect(res.categoryBreakdown['زيوت']).toEqual({
        category: 'زيوت',
        totalQty: 10,
        totalCost: 6000,
        totalRetailValue: 7500,
        expectedProfit: 1500,
        marginPercent: 20,
      });
    });

    it('safely handles missing prices, negative stock, and uncategorized products', () => {
      const products = [
        {
          id: 3,
          name: 'منتج غير مصنف وسالب',
          shopStock: -5,
          warehouseStock: -2,
          // Missing prices and category
        },
        {
          id: 4,
          name: 'منتج بدون تصنيف',
          shopStock: 4,
          warehouseStock: 0,
          buyPrice: 50,
          sellPrice: 80,
        },
      ];

      const res = calculateInventoryValuation(products);

      expect(res.totalItems).toBe(2);
      expect(res.totalStockQty).toBe(4);
      expect(res.totalCost).toBe(200);
      expect(res.totalRetailValue).toBe(320);
      expect(res.expectedGrossProfit).toBe(120);
      expect(res.categoryBreakdown['غير مصنف']).toBeDefined();
      expect(res.categoryBreakdown['غير مصنف']?.totalQty).toBe(4);
    });

    it('prioritizes integer cents fields over dinar floats when provided', () => {
      const products = [
        {
          id: 5,
          name: 'منتج بالسينتيم الدقيق',
          category: 'بقالة',
          shopStock: 10,
          warehouseStock: 0,
          buyPriceCents: 15050, // 150.50 DZD
          buyPrice: 150,
          sellPriceCents: 20000, // 200.00 DZD
          sellPrice: 199,
        },
      ];

      const res = calculateInventoryValuation(products);

      expect(res.totalCost).toBe(1505); // 150.50 * 10
      expect(res.totalRetailValue).toBe(2000); // 200.00 * 10
      expect(res.expectedGrossProfit).toBe(495);
    });
  });
});
