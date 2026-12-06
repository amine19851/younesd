import { describe, it, expect } from 'vitest';
import { evaluatePromotionsClient } from '../promotions';
import type { Promotion } from '../../../api/client';
import type { CartItem } from '../../../shared/types';

function makeCartItem(overrides: Partial<CartItem>): CartItem {
  return {
    cartItemId: 'line-1',
    id: 1,
    name: 'Test Item',
    barcode: '123456',
    category: 'مشروبات',
    buyPrice: 60,
    sellPrice: 100,
    price: 100,
    qty: 1,
    shopStock: 50,
    warehouseStock: 0,
    ...overrides,
  } as CartItem;
}

describe('evaluatePromotionsClient (Wave C)', () => {
  it('picks best non-stackable promo and adds stackable promos up to cart subtotal', () => {
    const promos: Promotion[] = [
      {
        id: 'p1',
        name: '10% Drinks',
        type: 'percent',
        valueCents: 0,
        valueDzd: 0,
        percentBps: 1000,
        percent: 10,
        minQty: 1,
        bundleQty: 0,
        freeQty: 0,
        scope: 'category',
        targetValue: 'مشروبات',
        isActive: true,
        stackable: false,
      },
      {
        id: 'p2',
        name: 'Buy 2 Get 1 Free',
        type: 'bundle_qty',
        valueCents: 0,
        valueDzd: 0,
        percentBps: 0,
        percent: 0,
        minQty: 1,
        bundleQty: 2,
        freeQty: 1,
        scope: 'product',
        targetValue: '123456',
        isActive: true,
        stackable: false,
      },
      {
        id: 'p3',
        name: 'Extra 20 DA Off',
        type: 'fixed',
        valueCents: 2000,
        valueDzd: 20,
        percentBps: 0,
        percent: 0,
        minQty: 3,
        bundleQty: 0,
        freeQty: 0,
        scope: 'all',
        targetValue: null,
        isActive: true,
        stackable: true,
      },
    ];

    const cart = [makeCartItem({ qty: 3, price: 100 })]; // 300 DA
    const result = evaluatePromotionsClient(promos, cart);

    // Best non-stackable = Buy 2 Get 1 Free (100 DA) > 10% of 300 (30 DA)
    // Plus stackable fixed 20 DA => 120 DA total
    expect(result.promotionDiscountDzd).toBe(120);
    expect(result.appliedPromotions.map(a => a.id)).toEqual(['p2', 'p3']);
  });
});
