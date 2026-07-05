import type { Product, CartItem } from '../../shared/types';

/**
 * Updates inventory based on a transaction.
 */
export function updateInventoryAfterSale(
  currentProducts: Product[],
  cartItems: CartItem[],
  isReturnMode: boolean
): Product[] {
  return currentProducts.map(p => {
    const cartItem = cartItems.find(item => item.id === p.id);
    if (cartItem) {
      const qtyDiff = isReturnMode ? cartItem.qty : -cartItem.qty;
      return { ...p, shopStock: (p.shopStock || 0) + qtyDiff };
    }
    return p;
  });
}
