import { describe, it, expect } from 'vitest';
import {
  buildMergedHeldCart,
  buildProductsByIdMap,
  canBypassStockGuard,
  checkCartStockAvailability,
  evaluateCartStockPolicy,
  getEffectiveShopStock,
  hasProductFefoBatches,
  parseCompositeMetadata,
  resolveNegativeStockPolicy,
} from '../stockAvailability';
import type { CartItem, Product } from '../../../../../shared/types';

function makeProd(overrides: Partial<Product>): Product {
  return {
    id: 1,
    name: 'منتج',
    barcode: '100',
    category: 'عام',
    buyPrice: 50,
    sellPrice: 100,
    shopStock: 10,
    warehouseStock: 0,
    minStock: 2,
    ...overrides,
  };
}

function makeCartRow(overrides: Partial<CartItem>): CartItem {
  return {
    cartItemId: 'c1',
    id: 1,
    name: 'منتج',
    barcode: '100',
    category: 'عام',
    buyPrice: 50,
    sellPrice: 100,
    shopStock: 10,
    warehouseStock: 0,
    minStock: 2,
    qty: 1,
    price: 100,
    ...overrides,
  };
}

describe('stockAvailability utilities', () => {
  it('parses composite metadata safely for objects, JSON strings, and invalid inputs', () => {
    expect(parseCompositeMetadata(null)).toBeNull();
    expect(parseCompositeMetadata('not-json')).toBeNull();
    expect(
      parseCompositeMetadata({ isComposite: false, components: [{ productId: 2, quantity: 1 }] })
    ).toBeNull();
    expect(parseCompositeMetadata({ isComposite: true, components: [] })).toBeNull();
    expect(
      parseCompositeMetadata(
        JSON.stringify({ isComposite: true, components: [{ productId: 2, quantity: 3 }] })
      )
    ).toEqual([{ productId: 2, quantity: 3 }]);
  });

  it('computes bottleneck capacity for composite products including fractional precision', () => {
    const flour = makeProd({ id: 10, name: 'دقيق', shopStock: 11 });
    const sugar = makeProd({ id: 11, name: 'سكر', shopStock: 7 });
    const spice = makeProd({ id: 12, name: 'توابل', shopStock: 0.6 });
    const pack = makeProd({
      id: 99,
      name: 'باقة حلويات',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [
          { productId: 10, quantity: 2 }, // max 5
          { productId: 11, quantity: 3 }, // max 2
        ],
      },
    });
    const fractionalPack = makeProd({
      id: 101,
      name: 'عبوة توابل',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [{ productId: 12, quantity: 0.2 }], // 0.6 / 0.2 = 2.9999999999999996 -> 3
      },
    });
    const missingCompPack = makeProd({
      id: 100,
      name: 'باقة ناقصة',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [{ productId: 999, quantity: 1 }],
      },
    });

    const map = buildProductsByIdMap([flour, sugar, spice, pack, fractionalPack, missingCompPack]);
    expect(getEffectiveShopStock(flour, map)).toBe(11);
    expect(getEffectiveShopStock(pack, map)).toBe(2);
    expect(getEffectiveShopStock(fractionalPack, map)).toBe(3);
    expect(getEffectiveShopStock(missingCompPack, map)).toBe(0);
  });

  it('aggregates regular, shared composite components, missing components, and fractional scale weights', () => {
    const coffee = makeProd({ id: 1, name: 'قهوة', shopStock: 5 });
    const cup = makeProd({ id: 2, name: 'كوب', shopStock: 4 });
    const cheese = makeProd({ id: 3, name: 'جبن', shopStock: 0.3, unitType: 'kilo' });
    const combo = makeProd({
      id: 20,
      name: 'عرض قهوة',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [
          { productId: 1, quantity: 2 },
          { productId: 2, quantity: 1 },
        ],
      },
    });
    const brokenCombo = makeProd({
      id: 21,
      name: 'عرض مكون مفقود',
      shopStock: 0,
      metadata: {
        isComposite: true,
        components: [{ productId: 9999, quantity: 1 }],
      },
    });
    const products = [coffee, cup, cheese, combo, brokenCombo];

    // 2 combos (4 coffee + 2 cup) + 1 coffee = 5 coffee (ok)
    expect(
      checkCartStockAvailability(
        [
          makeCartRow({ id: 20, name: 'عرض قهوة', qty: 2 }),
          makeCartRow({ id: 1, name: 'قهوة', qty: 1 }),
        ],
        products
      )
    ).toEqual({ ok: true });

    // 2 combos + 2 coffees = 6 coffee > 5 available -> blocked
    const exceeded = checkCartStockAvailability(
      [
        makeCartRow({ id: 20, name: 'عرض قهوة', qty: 2 }),
        makeCartRow({ id: 1, name: 'قهوة', qty: 2 }),
      ],
      products
    );
    expect(exceeded.ok).toBe(false);

    // Missing composite component is rejected explicitly instead of skipped
    const missingRes = checkCartStockAvailability(
      [makeCartRow({ id: 21, name: 'عرض مكون مفقود', qty: 1 })],
      products
    );
    expect(missingRes.ok).toBe(false);

    // Floating-point sum 0.1 + 0.1 + 0.1 == 0.30000000000000004 <= 0.3 + epsilon -> allowed
    expect(
      checkCartStockAvailability(
        [
          makeCartRow({ id: 3, name: 'جبن', qty: 0.1 }),
          makeCartRow({ id: 3, name: 'جبن', qty: 0.1 }),
          makeCartRow({ id: 3, name: 'جبن', qty: 0.1 }),
        ],
        products
      )
    ).toEqual({ ok: true });

    // 0.4 > 0.3 -> blocked with clean rounded display
    const overScale = checkCartStockAvailability(
      [makeCartRow({ id: 3, name: 'جبن', qty: 0.4 })],
      products
    );
    expect(overScale.ok).toBe(false);
    if (!overScale.ok) {
      expect(overScale.message).toContain('(0.3)');
      expect(overScale.message).toContain('(0.4)');
    }

    // Return rows (qty <= 0) and misc barcode (999999999) are skipped
    expect(
      checkCartStockAvailability(
        [makeCartRow({ id: 1, qty: -10 }), makeCartRow({ id: 999, barcode: '999999999', qty: 50 })],
        products
      )
    ).toEqual({ ok: true });
  });

  it('evaluates stock guard bypass rules and merges held carts cleanly', () => {
    expect(canBypassStockGuard({ barcode: '123' }, { allowNegativeStock: false })).toBe(false);
    expect(canBypassStockGuard({ barcode: '123' }, { allowNegativeStock: true })).toBe(true);
    expect(canBypassStockGuard({ barcode: '123' }, { isReturnMode: true })).toBe(true);
    expect(canBypassStockGuard({ barcode: '999999999' }, { allowNegativeStock: false })).toBe(true);

    const active = [makeCartRow({ id: 1, qty: 2, cartItemId: 'a1' })];
    const resumed = [
      makeCartRow({ id: 1, qty: 3, cartItemId: 'r1' }),
      makeCartRow({ id: 2, barcode: '999999999', qty: 1, cartItemId: 'r2' }),
    ];
    const mergedSale = buildMergedHeldCart(active, resumed, false);
    expect(mergedSale).toHaveLength(2);
    expect(mergedSale[0]?.qty).toBe(5);
    expect(mergedSale[1]?.qty).toBe(1);

    const mergedReturn = buildMergedHeldCart(
      [makeCartRow({ id: 1, qty: -2, cartItemId: 'a1' })],
      [makeCartRow({ id: 1, qty: 3, cartItemId: 'r1' })],
      true
    );
    expect(mergedReturn[0]?.qty).toBe(-5);
  });

  it('evaluates negative stock policy modes (per_product, global, FEFO block, maxCap) and missing cost', () => {
    expect(resolveNegativeStockPolicy(null)).toEqual({
      mode: 'off',
      maxCap: 0,
      blockFefo: true,
      requirePin: false,
    });
    expect(
      resolveNegativeStockPolicy(
        {
          negativeStockMode: 'per_product',
          negativeStockMaxCap: 5,
          negativeStockBlockFefo: false,
          requirePinForNegativeStock: true,
        },
        undefined
      )
    ).toEqual({
      mode: 'per_product',
      maxCap: 5,
      blockFefo: false,
      requirePin: true,
    });
    expect(resolveNegativeStockPolicy({ negativeStockMode: 'global' }, false).mode).toBe('off');
    expect(resolveNegativeStockPolicy({ negativeStockMode: 'off' }, true).mode).toBe('global');

    const regular = makeProd({
      id: 1,
      name: 'مياه',
      shopStock: 1,
      buyPrice: 0,
      allowNegativeStock: false,
    });
    const allowed = makeProd({
      id: 2,
      name: 'خبز',
      shopStock: 1,
      buyPrice: 10,
      allowNegativeStock: true,
    });
    const fefo = makeProd({
      id: 3,
      name: 'لبن',
      shopStock: 1,
      allowNegativeStock: true,
      expiryBatches: [{ batchNo: 'B1', qty: 1, expiryDate: '2026-12-30' }],
    });
    expect(hasProductFefoBatches(fefo)).toBe(true);
    expect(
      canBypassStockGuard(regular, { negativeStockMode: 'per_product', blockFefo: true })
    ).toBe(false);
    expect(
      canBypassStockGuard(allowed, { negativeStockMode: 'per_product', blockFefo: true })
    ).toBe(true);
    expect(canBypassStockGuard(fefo, { negativeStockMode: 'global', blockFefo: true })).toBe(false);

    const perProdDenied = evaluateCartStockPolicy(
      [makeCartRow({ id: 1, name: 'مياه', qty: 3 })],
      [regular, allowed, fefo],
      { mode: 'per_product', maxCap: 0, blockFefo: true }
    );
    expect(perProdDenied.ok).toBe(false);
    if (!perProdDenied.ok) expect(perProdDenied.code).toBe('INSUFFICIENT_STOCK');

    const fefoBlocked = evaluateCartStockPolicy(
      [makeCartRow({ id: 3, name: 'لبن', qty: 3 })],
      [regular, allowed, fefo],
      { mode: 'global', maxCap: 0, blockFefo: true }
    );
    expect(fefoBlocked.ok).toBe(false);
    if (!fefoBlocked.ok) expect(fefoBlocked.code).toBe('NEGATIVE_STOCK_FEFO_BLOCKED');

    const capBlocked = evaluateCartStockPolicy(
      [makeCartRow({ id: 2, name: 'خبز', qty: 7 })],
      [regular, allowed, fefo],
      { mode: 'per_product', maxCap: 4, blockFefo: true }
    );
    expect(capBlocked.ok).toBe(false);
    if (!capBlocked.ok) expect(capBlocked.code).toBe('NEGATIVE_STOCK_CAP_EXCEEDED');

    const allowedOversold = evaluateCartStockPolicy(
      [makeCartRow({ id: 1, name: 'مياه', qty: 4 }), makeCartRow({ id: 2, name: 'خبز', qty: 3 })],
      [regular, allowed, fefo],
      { mode: 'global', maxCap: 5, blockFefo: false }
    );
    expect(allowedOversold.ok).toBe(true);
    if (allowedOversold.ok) {
      expect(allowedOversold.oversoldItems).toHaveLength(2);
      expect(allowedOversold.oversoldItems[0]?.hasMissingCost).toBe(true);
      expect(allowedOversold.oversoldItems[0]?.stockAfter).toBe(-3);
      expect(allowedOversold.oversoldItems[1]?.oversoldQty).toBe(2);
    }
  });
});
