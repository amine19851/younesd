import { describe, it, expect } from 'vitest';
import { updateInventoryAfterSale } from '../inventoryMath';
import type { CartItem, Product } from '../../../shared/types';

describe('inventoryMath', () => {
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
