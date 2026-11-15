import { describe, it, expect } from 'vitest';
import {
  detectBuyPriceChanges,
  calculateSuggestedSellPrice,
  roundToAlgerianRetail,
} from '../priceChangeDetection';
import type { Product } from '../../../../../shared/types';

describe('Price Change Detection & Margin Protection Engine', () => {
  describe('roundToAlgerianRetail', () => {
    it('rounds small amounts correctly to nearest integer or 5 DA', () => {
      expect(roundToAlgerianRetail(23.2)).toBe(24);
      expect(roundToAlgerianRetail(82)).toBe(85);
      expect(roundToAlgerianRetail(85)).toBe(85);
    });

    it('rounds amounts above 100 DA to nearest 5 or 10 DA', () => {
      expect(roundToAlgerianRetail(123)).toBe(125);
      expect(roundToAlgerianRetail(242)).toBe(250);
      expect(roundToAlgerianRetail(355)).toBe(360);
    });
  });

  describe('calculateSuggestedSellPrice', () => {
    it('maintains profit margin percentage when buy price rises', () => {
      // اشترى بـ 100 وباع بـ 125 (هامش 20%). الآن اشترى بـ 120.
      // 120 / (1 - 0.20) = 150 دج
      const suggested = calculateSuggestedSellPrice(120, 100, 125);
      expect(suggested).toBe(150);
    });

    it('preserves flat profit margin if old margin percentage was tiny', () => {
      const suggested = calculateSuggestedSellPrice(110, 100, 102);
      expect(suggested).toBeGreaterThanOrEqual(115);
    });
  });

  describe('detectBuyPriceChanges', () => {
    const mockProducts: Product[] = [
      {
        id: 1,
        barcode: '6130001001',
        name: 'حليب كانديا 1 لتر',
        category: 'ألبان',
        shopStock: 20,
        warehouseStock: 50,
        minStock: 10,
        buyPrice: 100,
        sellPrice: 125,
      },
      {
        id: 2,
        barcode: '6130002002',
        name: 'مشروب رويبة 1 لتر',
        category: 'مشروبات',
        shopStock: 15,
        warehouseStock: 30,
        minStock: 5,
        buyPrice: 90,
        sellPrice: 110,
      },
      {
        id: 3,
        barcode: '6130003003',
        name: 'قهوة فاميكو 250 غرام',
        category: 'قهوة',
        shopStock: 10,
        warehouseStock: 20,
        minStock: 5,
        buyPrice: 200,
        sellPrice: 240,
      },
    ];

    it('detects buy price increase and flags margin erosion warning', () => {
      const orderItems = [
        {
          productName: 'حليب كانديا 1 لتر',
          barcode: '6130001001',
          qty: 24,
          unitPrice: 115, // ارتفع من 100 إلى 115
        },
      ];

      const changes = detectBuyPriceChanges(orderItems, mockProducts);
      expect(changes.length).toBe(1);
      const ch = changes[0]!;

      expect(ch.productId).toBe(1);
      expect(ch.oldBuyPrice).toBe(100);
      expect(ch.newBuyPrice).toBe(115);
      expect(ch.buyPriceDelta).toBe(15);
      expect(ch.buyPriceDeltaPercent).toBe(15.0);
      expect(ch.currentSellPrice).toBe(125);
      // الهامش الجديد في حال عدم التعديل: 125 - 115 = 10 دج (8%) بدلاً من 25 دج (20%)
      expect(ch.currentNewMarginAmount).toBe(10);
      expect(ch.alertLevel).toBe('warning');
      expect(ch.suggestedSellPrice).toBeGreaterThan(125);
      expect(ch.applyUpdate).toBe(true);
    });

    it('flags danger alert when buy price exceeds or equals current sell price (loss making)', () => {
      const orderItems = [
        {
          productName: 'قهوة فاميكو 250 غرام',
          barcode: '6130003003',
          qty: 12,
          unitPrice: 245, // كان يشتري بـ 200 ويبيع بـ 240، الآن اشترى بـ 245 (أعلى من سعر البيع!)
        },
      ];

      const changes = detectBuyPriceChanges(orderItems, mockProducts);
      expect(changes.length).toBe(1);
      const ch = changes[0]!;

      expect(ch.alertLevel).toBe('danger');
      expect(ch.alertMessage).toContain('البيع بخسارة');
      expect(ch.suggestedSellPrice).toBeGreaterThan(245);
    });

    it('flags opportunity alert when buy price drops', () => {
      const orderItems = [
        {
          productName: 'مشروب رويبة 1 لتر',
          barcode: '6130002002',
          qty: 30,
          unitPrice: 80, // انخفض من 90 إلى 80
        },
      ];

      const changes = detectBuyPriceChanges(orderItems, mockProducts);
      expect(changes.length).toBe(1);
      const ch = changes[0]!;

      expect(ch.alertLevel).toBe('opportunity');
      expect(ch.buyPriceDeltaPercent).toBe(-11.1);
    });

    it('ignores items with unchanged buy price', () => {
      const orderItems = [
        {
          productName: 'حليب كانديا 1 لتر',
          barcode: '6130001001',
          qty: 24,
          unitPrice: 100, // نفس السعر تماماً
        },
      ];

      const changes = detectBuyPriceChanges(orderItems, mockProducts);
      expect(changes.length).toBe(0);
    });
  });
});
