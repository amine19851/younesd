import { logger } from '../../../../shared/utils/logger';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
export type PriceMode = 'retail' | 'wholesale';
export type PaymentMethod = 'cash' | 'credit' | 'split';
import type { Product, CartItem } from '../../../../shared/types';
import { calculateCartTotals } from '../../../../core/financial/cartMath';
import { CartLineSchema } from '../../../../schemas/zodSchemas';
import { useStore, type AppState } from '../../../../store/useStore';
import { uuid } from '../../../../lib/uuid';

/** Coerce all numeric fields on a cart item so toCents() never sees non-finite */
function sanitizeCartItem(raw: CartItem): CartItem {
  const parsed = CartLineSchema.safeParse(raw);
  const safe = parsed.success ? parsed.data : { ...raw, price: 0, buyPrice: 0, qty: 0 };
  return { ...raw, ...safe } as CartItem;
}

const CART_STORAGE_KEY = 'younespos_cart';

export const useCartLogic = (customerCategory?: string | null) => {
  const settings = useStore((state: AppState) => state.settings);
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      const parsed: CartItem[] = saved ? JSON.parse(saved) : [];
      return parsed.map(sanitizeCartItem);
    } catch {
      return [];
    }
  });
  const [globalDiscount, setGlobalDiscount] = useState(0);
  const [isReturnMode, setIsReturnMode] = useState(false);
  const [cashReceived, setCashReceived] = useState(0);
  const [cardReceived, setCardReceived] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const creditMarkupPct = Number(settings.creditMarkupPct ?? 0);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch (err) {
      logger.warn('Failed to persist cart to localStorage', err);
    }
  }, [cart]);

  const prevCustomerCategoryRef = useRef<string | null | undefined>(customerCategory);

  // Auto-apply pricing tier based on customer category (wholesale / semi-wholesale / retail)
  useEffect(() => {
    const prevCategory = prevCustomerCategoryRef.current;
    prevCustomerCategoryRef.current = customerCategory;

    const cat = typeof customerCategory === 'string' ? customerCategory.trim().toLowerCase() : '';
    // On initial mount with no customer selected, preserve any saved cart tier states
    if (!cat && prevCategory === customerCategory) {
      return;
    }

    const isWholesale = cat === 'wholesale' || cat === 'تاجر جملة' || cat === 'جملة';
    const isSemiWholesale =
      cat === 'semi_wholesale' ||
      cat === 'semi-wholesale' ||
      cat === 'شبه جملة' ||
      cat === 'نصف جملة';

    setCart((prev: CartItem[]) => {
      let changed = false;
      const next = prev.map((item: CartItem) => {
        if (item.isScale || item.isManualPrice || item.barcode === '999999999') return item;
        if (isWholesale) {
          const targetPrice = item.wholesalePrice || item.sellPrice;
          if (!item.isWholesale || item.isSemiWholesale || item.price !== targetPrice) {
            changed = true;
            return {
              ...item,
              isWholesale: true,
              isSemiWholesale: false,
              price: targetPrice,
            };
          }
          return item;
        }
        if (isSemiWholesale) {
          const targetPrice = item.semiWholesalePrice || item.wholesalePrice || item.sellPrice;
          if (item.isWholesale || !item.isSemiWholesale || item.price !== targetPrice) {
            changed = true;
            return {
              ...item,
              isWholesale: false,
              isSemiWholesale: true,
              price: targetPrice,
            };
          }
          return item;
        }
        // Normal retail (or customer cleared) — only reset items that were in wholesale/semi-wholesale tier
        if (item.isWholesale || item.isSemiWholesale) {
          changed = true;
          return {
            ...item,
            isWholesale: false,
            isSemiWholesale: false,
            price: item.sellPrice,
          };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [customerCategory]);

  const addToCart = useCallback(
    (product: Product, qty: number = 1, isScale: boolean = false, customPrice?: number) => {
      setCart((prev: CartItem[]) => {
        const actualQty = isReturnMode ? -qty : qty;
        const cat =
          typeof customerCategory === 'string' ? customerCategory.trim().toLowerCase() : '';
        const isWholesaleCat = cat === 'wholesale' || cat === 'تاجر جملة' || cat === 'جملة';
        const isSemiWholesaleCat =
          cat === 'semi_wholesale' ||
          cat === 'semi-wholesale' ||
          cat === 'شبه جملة' ||
          cat === 'نصف جملة';

        const initialIsWholesale = !isScale && isWholesaleCat;
        const initialIsSemiWholesale = !isScale && isSemiWholesaleCat;
        const tierPrice = initialIsWholesale
          ? product.wholesalePrice || product.sellPrice
          : initialIsSemiWholesale
            ? product.semiWholesalePrice || product.wholesalePrice || product.sellPrice
            : product.sellPrice;

        const isDivers = product.barcode === '999999999';
        if (isDivers || isScale)
          return [
            sanitizeCartItem({
              ...product,
              cartItemId: `tmp_${uuid()}`,
              qty: actualQty,
              price: customPrice ?? (isScale ? product.sellPrice : tierPrice),
              isScale,
              isManualPrice: customPrice !== undefined,
              isWholesale: false,
              isSemiWholesale: false,
            } as CartItem),
            ...prev,
          ];

        const existingItemIndex = prev.findIndex((item: CartItem) => item.id === product.id);

        if (existingItemIndex >= 0) {
          const updated = [...prev];
          const existingItem = updated[existingItemIndex];
          if (!existingItem) {
            return prev;
          }
          const newQty = existingItem.qty + actualQty;
          if (newQty === 0) {
            return updated.filter((_, i) => i !== existingItemIndex);
          }
          updated.splice(existingItemIndex, 1);
          updated.unshift({
            ...existingItem,
            qty: newQty,
          });
          return updated;
        }
        return [
          sanitizeCartItem({
            ...product,
            cartItemId: `tmp_${uuid()}`,
            qty: actualQty,
            price: customPrice ?? tierPrice,
            isWholesale: initialIsWholesale,
            isSemiWholesale: initialIsSemiWholesale,
          } as CartItem),
          ...prev,
        ];
      });
      // Optional: User requested "يجب عند النقر على زر الارجاع واتمام العملية يرجع الى لوضع العادي"
      // The reset of isReturnMode will be handled during checkout, or they meant they want to disable it right after adding?
      // "اتمام العملية" means completing the whole checkout operation. So clearCart will handle it.
    },
    [customerCategory, isReturnMode]
  );

  // Intentional: Manual memoization prevents unneeded renders in grid components
  const removeFromCart = useCallback((cartItemId: string) => {
    setCart((prev: CartItem[]) => prev.filter((item: CartItem) => item.cartItemId !== cartItemId));
  }, []);

  const updateQty = useCallback(
    (cartItemId: string, newQty: number) => {
      // Intentional: Calling external stable function is safe
      if (newQty === 0) {
        removeFromCart(cartItemId);
        return;
      }
      setCart((prev: CartItem[]) =>
        prev.map((item: CartItem) =>
          item.cartItemId === cartItemId ? { ...item, qty: newQty } : item
        )
      );
    },
    [removeFromCart]
  );

  const updatePrice = useCallback((cartItemId: string, newPrice: number) => {
    setCart((prev: CartItem[]) =>
      prev.map((item: CartItem) =>
        item.cartItemId === cartItemId ? { ...item, price: newPrice, isManualPrice: true } : item
      )
    );
  }, []);
  const toggleItemPriceMode = useCallback((cartItemId: string) => {
    setCart((prev: CartItem[]) =>
      prev.map((item: CartItem) => {
        if (item.cartItemId !== cartItemId) return item;

        const hasSemi = Boolean(item.semiWholesalePrice && item.semiWholesalePrice > 0);
        const hasWhole = Boolean(item.wholesalePrice && item.wholesalePrice > 0);

        // State 1: Retail -> SemiWholesale (if exists) -> Wholesale (if exists)
        if (!item.isWholesale && !item.isSemiWholesale) {
          if (hasSemi) {
            return {
              ...item,
              isSemiWholesale: true,
              isWholesale: false,
              isManualPrice: false,
              price: item.semiWholesalePrice || item.sellPrice,
            };
          }
          if (hasWhole) {
            return {
              ...item,
              isSemiWholesale: false,
              isWholesale: true,
              isManualPrice: false,
              price: item.wholesalePrice || item.sellPrice,
            };
          }
          return item;
        }

        // State 2: SemiWholesale -> Wholesale (if exists) -> Retail
        if (item.isSemiWholesale) {
          if (hasWhole) {
            return {
              ...item,
              isSemiWholesale: false,
              isWholesale: true,
              isManualPrice: false,
              price: item.wholesalePrice || item.sellPrice,
            };
          }
          return {
            ...item,
            isSemiWholesale: false,
            isWholesale: false,
            isManualPrice: false,
            price: item.sellPrice,
          };
        }

        // State 3: Wholesale -> Retail
        return {
          ...item,
          isSemiWholesale: false,
          isWholesale: false,
          isManualPrice: false,
          price: item.sellPrice,
        };
      })
    );
  }, []);
  const toggleItemSemiWholesale = useCallback((cartItemId: string) => {
    setCart((prev: CartItem[]) =>
      prev.map((item: CartItem) => {
        if (item.cartItemId === cartItemId) {
          const newIsSemiWholesale = !item.isSemiWholesale;
          return {
            ...item,
            isSemiWholesale: newIsSemiWholesale,
            isWholesale: false,
            price: newIsSemiWholesale
              ? item.semiWholesalePrice || item.wholesalePrice || item.sellPrice
              : item.sellPrice,
          };
        }
        return item;
      })
    );
  }, []);
  const clearCart = useCallback(() => {
    setCart([]);
    setGlobalDiscount(0);
    setCashReceived(0);
    setCardReceived(0);
    setIsReturnMode(false);
    setPaymentMethod('cash');
  }, []);
  const restoreCart = useCallback((restoredCart: CartItem[], method?: PaymentMethod) => {
    setCart(restoredCart);
    if (method) setPaymentMethod(method);
  }, []);
  const reorderCart = useCallback((newCart: CartItem[]) => {
    setCart(newCart);
  }, []);

  const { subtotal, total, itemCount, changeDue, appliedDiscount } = useMemo(() => {
    return calculateCartTotals(
      cart,
      globalDiscount,
      isReturnMode,
      cashReceived + cardReceived,
      paymentMethod
    );
  }, [cart, globalDiscount, isReturnMode, cashReceived, cardReceived, paymentMethod]);

  // Broadcast to Customer Display
  useEffect(() => {
    try {
      const bc = new BroadcastChannel('pos_cart_channel');
      bc.postMessage({
        cart: cart.map(item => ({
          cartItemId: item.cartItemId,
          name: item.name,
          price: item.price,
          qty: item.qty,
          isScale: item.isScale,
        })),
        total,
        isReturnMode,
        discount: appliedDiscount,
      });
      return () => {
        bc.close();
      };
    } catch (e) {
      logger.warn('BroadcastChannel error', e);
    }
  }, [cart, total, isReturnMode, appliedDiscount]);

  return {
    cart,
    globalDiscount: appliedDiscount,
    itemCount,
    toggleItemPriceMode,
    toggleItemSemiWholesale,
    isReturnMode,
    cashReceived,
    cardReceived,
    paymentMethod,
    creditMarkupPct,
    setGlobalDiscount,
    setIsReturnMode,
    setCashReceived,
    setCardReceived,
    setPaymentMethod,
    addToCart,
    updateQty,
    updatePrice,
    removeFromCart,
    clearCart,
    restoreCart,
    reorderCart,
    subtotal,
    total,
    changeDue,
  };
};
