import { logger } from '../../../../shared/utils/logger';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { notify } from '../../../../shared/notify';
export type PriceMode = 'retail' | 'wholesale';
export type PaymentMethod = 'cash' | 'credit' | 'split';
import type { Product, CartItem, CartAddOptions } from '../../../../shared/types';
import { calculateCartTotals } from '../../../../core/financial/cartMath';
import {
  allocateDiscountCents,
  computeCartPayableSummary,
  resolveLineTaxRatePct,
  roundToStepCents,
  type CartTaxPolicy,
} from '../../../../core/financial/taxMath';
import {
  addCents,
  fromCents,
  mulCents,
  settleTotalCents,
  subCents,
  toCents,
} from '../../../../core/financial/money';
import { evaluatePromotionsClient } from '../../../../shared/utils/promotions';
import type { Promotion } from '../../../../api/loyaltyPromoApi';
import { CartLineSchema } from '../../../../schemas/zodSchemas';
import { useStore, type AppState } from '../../../../store/useStore';
import { uuid } from '../../../../lib/uuid';
import {
  broadcastCartToCustomerDisplay,
  type CustomerDisplayCompletedSale,
} from '../../../../shared/utils/customerDisplaySocket';
import { getAlgiersYMD } from '../../../Reports/utils/algiersDateRanges';

/** Coerce all numeric fields on a cart item so toCents() never sees non-finite */
function sanitizeCartItem(raw: CartItem): CartItem {
  const parsed = CartLineSchema.safeParse(raw);
  const safe = parsed.success ? parsed.data : { ...raw, price: 0, buyPrice: 0, qty: 0 };
  return { ...raw, ...safe } as CartItem;
}

export interface ExchangeSummary {
  returnTotal: number;
  saleTotal: number;
  netDiff: number;
  returnTotalCents: number;
  saleTotalCents: number;
  netDiffCents: number;
  appliedDiscountCents: number;
}

export interface CartSnapshotV2 {
  version: 2;
  timestamp: number;
  cart: CartItem[];
  globalDiscount: number;
  isReturnMode: boolean;
  paymentMethod: PaymentMethod;
  cashReceived: number;
  cardReceived: number;
  linkedOriginalDocId?: string | null;
}

export const PRIMARY_STORAGE_KEY = 'younespos_cart_v2';
export const LEGACY_STORAGE_KEY = 'younespos_cart';
export const BACKUP_STORAGE_KEY = 'younespos_cart_backup';

export function loadInitialCartSnapshot(): Partial<CartSnapshotV2> {
  if (typeof window === 'undefined') return {};
  try {
    // 1. Try reading V2 primary snapshot
    const v2Raw = localStorage.getItem(PRIMARY_STORAGE_KEY);
    if (v2Raw) {
      const parsed = JSON.parse(v2Raw) as CartSnapshotV2;
      if (Array.isArray(parsed.cart)) {
        return {
          ...parsed,
          cart: parsed.cart.map(sanitizeCartItem),
        };
      }
    }
  } catch (err) {
    logger.warn('Failed to parse primary cart snapshot, attempting backup fallback', err);
    try {
      const backupRaw = localStorage.getItem(BACKUP_STORAGE_KEY);
      if (backupRaw) {
        const parsed = JSON.parse(backupRaw) as CartSnapshotV2;
        if (Array.isArray(parsed.cart)) {
          return { ...parsed, cart: parsed.cart.map(sanitizeCartItem) };
        }
      }
    } catch {
      // ignore backup error
    }
  }

  // 2. Backward compatibility: read legacy V1 key
  try {
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const parsed: CartItem[] = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        return { cart: parsed.map(sanitizeCartItem) };
      }
    }
  } catch {
    // safe fallback to empty
  }

  return {};
}

export const useCartLogic = (
  customerCategory?: string | null,
  displayOptions?: {
    activePromotions?: Promotion[];
    taxPolicy?: CartTaxPolicy | null;
    lastCompletedSale?: CustomerDisplayCompletedSale | null;
  }
) => {
  const settings = useStore((state: AppState) => state.settings);
  const initialSnapshot = useMemo(() => loadInitialCartSnapshot(), []);

  const [cart, setCart] = useState<CartItem[]>(initialSnapshot.cart ?? []);
  const [activePriceTier, setActivePriceTier] = useState<'retail' | 'semi_wholesale' | 'wholesale'>(
    'retail'
  );
  const [globalDiscount, setGlobalDiscount] = useState<number>(initialSnapshot.globalDiscount ?? 0);
  const [isReturnMode, setIsReturnModeState] = useState<boolean>(
    initialSnapshot.isReturnMode ?? false
  );
  const [cashReceived, setCashReceived] = useState<number>(initialSnapshot.cashReceived ?? 0);
  const [cardReceived, setCardReceived] = useState<number>(initialSnapshot.cardReceived ?? 0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    initialSnapshot.paymentMethod ?? 'cash'
  );
  const [linkedOriginalDocId, setLinkedOriginalDocId] = useState<string | null>(
    initialSnapshot.linkedOriginalDocId ?? null
  );
  const creditMarkupPct = Number(settings.creditMarkupPct ?? 0);

  const cartStateRef = useRef<CartSnapshotV2>({
    version: 2,
    timestamp: initialSnapshot.timestamp ?? 0,
    cart,
    globalDiscount,
    isReturnMode,
    paymentMethod,
    cashReceived,
    cardReceived,
    linkedOriginalDocId,
  });

  useEffect(() => {
    cartStateRef.current = {
      version: 2,
      timestamp: Date.now(),
      cart,
      globalDiscount,
      isReturnMode,
      paymentMethod,
      cashReceived,
      cardReceived,
      linkedOriginalDocId,
    };
  }, [
    cart,
    globalDiscount,
    isReturnMode,
    paymentMethod,
    cashReceived,
    cardReceived,
    linkedOriginalDocId,
  ]);

  const flushToStorageSync = useCallback(() => {
    try {
      const snapshot = cartStateRef.current;
      if (snapshot.cart.length === 0) {
        localStorage.removeItem(PRIMARY_STORAGE_KEY);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        return;
      }
      const json = JSON.stringify(snapshot);

      // Create backup of current before writing new
      const current = localStorage.getItem(PRIMARY_STORAGE_KEY);
      if (current) {
        localStorage.setItem(BACKUP_STORAGE_KEY, current);
      }

      localStorage.setItem(PRIMARY_STORAGE_KEY, json);
      // Synchronize legacy key for backward compatibility
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(snapshot.cart));
    } catch (err) {
      logger.warn('Failed to persist cart to storage', err);
    }
  }, []);

  // Debounced persistence: batches rapid scans and clicks to prevent UI thread lock
  useEffect(() => {
    const timer = setTimeout(() => {
      flushToStorageSync();
    }, 300);

    return () => clearTimeout(timer);
  }, [
    cart,
    globalDiscount,
    isReturnMode,
    paymentMethod,
    cashReceived,
    cardReceived,
    linkedOriginalDocId,
    flushToStorageSync,
  ]);

  // Emergency sync flush and accidental close guard
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      flushToStorageSync();
      if (cartStateRef.current.cart.length > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushToStorageSync();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [flushToStorageSync]);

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
        if (
          item.isScale ||
          item.isManualPrice ||
          item.barcode === '999999999' ||
          item.packBarcode
        ) {
          return item;
        }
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
    (
      product: Product,
      qty: number = 1,
      isScale: boolean = false,
      customPrice?: number,
      options?: CartAddOptions
    ) => {
      // Expiry Safety Check: Warn cashier if all active batches of this product are expired
      if (Array.isArray(product.expiryBatches) && product.expiryBatches.length > 0) {
        const todayStr = getAlgiersYMD();
        const activeBatches = product.expiryBatches.filter(b => (b.qty ?? 0) > 0);
        if (
          activeBatches.length > 0 &&
          activeBatches.every(b => b.expiryDate && b.expiryDate < todayStr)
        ) {
          notify.warning(
            `تنبيه: جميع دفعات منتج "${product.name}" منتهية الصلاحية! يرجى مراجعة المخزن.`
          );
        }
      }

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

        const effectiveTier =
          activePriceTier !== 'retail'
            ? activePriceTier
            : isWholesaleCat
              ? 'wholesale'
              : isSemiWholesaleCat
                ? 'semi_wholesale'
                : 'retail';

        const initialIsWholesale =
          !isScale && (options?.isWholesale === true || effectiveTier === 'wholesale');
        const initialIsSemiWholesale =
          !isScale && options?.isWholesale !== true && effectiveTier === 'semi_wholesale';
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

        const incomingPackBarcode = options?.packBarcode || '';
        const existingItemIndex = prev.findIndex((item: CartItem) => {
          if (
            String(item.id) !== String(product.id) ||
            item.isScale ||
            item.barcode === '999999999'
          ) {
            return false;
          }
          if (
            Boolean(item.isWholesale) !== initialIsWholesale ||
            Boolean(item.isSemiWholesale) !== initialIsSemiWholesale
          ) {
            return false;
          }
          if (item.qty < 0 !== actualQty < 0) {
            return false;
          }
          if ((item.packBarcode || '') !== incomingPackBarcode) {
            return false;
          }
          if (customPrice !== undefined) {
            return Math.abs((item.price || 0) - customPrice) < 0.001;
          }
          return !item.isManualPrice;
        });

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
            ...(customPrice !== undefined && !options?.packBarcode ? { isManualPrice: true } : {}),
            ...(options?.packLabel ? { packLabel: options.packLabel } : {}),
            ...(options?.packBarcode ? { packBarcode: options.packBarcode } : {}),
            ...(options?.packUnits ? { packUnits: options.packUnits } : {}),
          } as CartItem),
          ...prev,
        ];
      });
      // Optional: User requested "يجب عند النقر على زر الارجاع واتمام العملية يرجع الى لوضع العادي"
      // The reset of isReturnMode will be handled during checkout, or they meant they want to disable it right after adding?
      // "اتمام العملية" means completing the whole checkout operation. So clearCart will handle it.
    },
    [activePriceTier, customerCategory, isReturnMode]
  );

  // Intentional: Manual memoization prevents unneeded renders in grid components
  const removeFromCart = useCallback((cartItemId: string) => {
    setCart((prev: CartItem[]) => prev.filter((item: CartItem) => item.cartItemId !== cartItemId));
  }, []);

  const updateQty = useCallback(
    (cartItemId: string, newQty: number) => {
      let shouldNotifyRemoved = false;
      setCart((prev: CartItem[]) => {
        const existing = prev.find((item: CartItem) => item.cartItemId === cartItemId);
        if (!existing) return prev;

        // Scale items preserve 3 decimals precision (grams), non-scale items round to integer
        const sanitizedQty = existing.isScale
          ? Math.round(newQty * 1000) / 1000
          : Math.round(newQty);

        if (sanitizedQty === 0) {
          shouldNotifyRemoved = true;
          return prev.filter((item: CartItem) => item.cartItemId !== cartItemId);
        }

        // Only remove when decrementing a positive normal item past zero; preserve negative quantities in return mode
        if (existing.qty > 0 && sanitizedQty < 0 && !isReturnMode) {
          shouldNotifyRemoved = true;
          return prev.filter((item: CartItem) => item.cartItemId !== cartItemId);
        }

        return prev.map((item: CartItem) =>
          item.cartItemId === cartItemId ? { ...item, qty: sanitizedQty } : item
        );
      });
      void shouldNotifyRemoved;
    },
    [isReturnMode]
  );

  const updatePrice = useCallback((cartItemId: string, newPrice: number) => {
    const safePrice = Math.max(0, newPrice);
    setCart((prev: CartItem[]) =>
      prev.map((item: CartItem) =>
        item.cartItemId === cartItemId ? { ...item, price: safePrice, isManualPrice: true } : item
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

  const applyCartPriceTier = useCallback((tier: 'retail' | 'semi_wholesale' | 'wholesale') => {
    setActivePriceTier(tier);
    setCart(prev =>
      prev.map(item => {
        if (
          item.isScale ||
          item.barcode === '999999999' ||
          item.isManualPrice ||
          item.packBarcode
        ) {
          return item;
        }
        if (tier === 'wholesale') {
          return {
            ...item,
            isWholesale: true,
            isSemiWholesale: false,
            price: item.wholesalePrice || item.sellPrice,
          };
        } else if (tier === 'semi_wholesale') {
          return {
            ...item,
            isWholesale: false,
            isSemiWholesale: true,
            price: item.semiWholesalePrice || item.wholesalePrice || item.sellPrice,
          };
        } else {
          return {
            ...item,
            isWholesale: false,
            isSemiWholesale: false,
            price: item.sellPrice,
          };
        }
      })
    );
  }, []);

  const setIsReturnMode = useCallback((updater: boolean | ((prev: boolean) => boolean)) => {
    setIsReturnModeState(prevMode => {
      return typeof updater === 'function' ? updater(prevMode) : updater;
    });
  }, []);

  const flipAllCartSigns = useCallback(() => {
    setCart(prevCart => {
      if (prevCart.length === 0) return prevCart;
      return prevCart.map(item => ({ ...item, qty: -item.qty }));
    });
  }, []);

  const toggleItemReturnSign = useCallback((cartItemId: string) => {
    setCart((prev: CartItem[]) =>
      prev.map((item: CartItem) =>
        item.cartItemId === cartItemId ? { ...item, qty: -item.qty } : item
      )
    );
  }, []);

  const loadExchangeReturnLines = useCallback(
    (payload: {
      originalDocId: string;
      items: Array<{
        product: Product;
        returnQty: number;
        unitPrice: number;
      }>;
    }) => {
      const returnItems: CartItem[] = payload.items
        .filter(it => Number(it.returnQty) > 0)
        .map(it =>
          sanitizeCartItem({
            ...it.product,
            cartItemId: `tmp_${uuid()}`,
            qty: -Math.abs(Number(it.returnQty)),
            price: Number(it.unitPrice) > 0 ? Number(it.unitPrice) : it.product.sellPrice,
            isManualPrice: true,
            isWholesale: false,
            isSemiWholesale: false,
          } as CartItem)
        );
      if (returnItems.length === 0) return;
      setCart(returnItems);
      setLinkedOriginalDocId(payload.originalDocId);
      setIsReturnModeState(false);
      setGlobalDiscount(0);
      setCashReceived(0);
      setCardReceived(0);
      setPaymentMethod('cash');
    },
    []
  );

  const clearCart = useCallback(() => {
    setCart([]);
    setActivePriceTier('retail');
    setGlobalDiscount(0);
    setCashReceived(0);
    setCardReceived(0);
    setIsReturnModeState(false);
    setPaymentMethod('cash');
    setLinkedOriginalDocId(null);
    try {
      localStorage.removeItem(PRIMARY_STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      localStorage.removeItem(BACKUP_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);
  const restoreCart = useCallback(
    (restoredCart: CartItem[], method?: PaymentMethod, returnMode?: boolean) => {
      setCart(restoredCart);
      if (method) setPaymentMethod(method);
      setIsReturnModeState(Boolean(returnMode));
    },
    []
  );
  const reorderCart = useCallback((newCart: CartItem[]) => {
    setCart(newCart);
  }, []);

  const isPureReturnCart = useMemo(
    () => cart.length > 0 && cart.every(item => item.qty < 0),
    [cart]
  );

  const isExchangeCart = useMemo(
    () => cart.some(item => item.qty < 0) && cart.some(item => item.qty > 0),
    [cart]
  );

  const isEffectiveReturn = isPureReturnCart || (cart.length === 0 && isReturnMode);

  const {
    subtotal,
    total: rawTotal,
    itemCount,
    changeDue,
    appliedDiscount: rawAppliedDiscount,
  } = useMemo(() => {
    return calculateCartTotals(
      cart,
      globalDiscount,
      isEffectiveReturn,
      cashReceived + cardReceived,
      paymentMethod
    );
  }, [cart, globalDiscount, isEffectiveReturn, cashReceived, cardReceived, paymentMethod]);

  const storeName = useStore((state: AppState) => state.settings?.storeName);

  const activePromotions = displayOptions?.activePromotions;
  const taxPolicy = displayOptions?.taxPolicy ?? null;

  const exchangeSummary = useMemo<ExchangeSummary | null>(() => {
    if (!isExchangeCart) return null;
    const returnItems = cart.filter(item => item.qty < 0);
    const saleItems = cart.filter(item => item.qty > 0);

    const retLineSubtotals = returnItems.map(item =>
      mulCents(toCents(item.price ?? item.sellPrice ?? 0), Math.abs(Number(item.qty) || 0))
    );
    const returnCents = addCents(...retLineSubtotals);

    const saleLineSubtotals = saleItems.map(item =>
      mulCents(toCents(item.price ?? item.sellPrice ?? 0), Math.abs(Number(item.qty) || 0))
    );
    const saleCents = addCents(...saleLineSubtotals);

    const clampedDiscountCents = Math.min(saleCents, Math.max(0, toCents(globalDiscount || 0)));
    const saleLineDiscounts = allocateDiscountCents(saleLineSubtotals, clampedDiscountCents);
    const saleDiscountedTotals = saleLineSubtotals.map((s, i) =>
      Math.max(0, subCents(s, saleLineDiscounts[i] ?? 0))
    );

    let retExclusiveTaxCents = 0;
    let salExclusiveTaxCents = 0;
    if (taxPolicy?.tvaEnabled && taxPolicy.tvaMode === 'exclusive') {
      let rawRetTax = 0;
      returnItems.forEach((item, idx) => {
        const rate = resolveLineTaxRatePct(item.metadata, taxPolicy);
        const lineTotal = retLineSubtotals[idx] ?? 0;
        if (rate > 0 && lineTotal > 0) {
          rawRetTax += Math.round((lineTotal * rate) / 100);
        }
      });
      retExclusiveTaxCents = rawRetTax > 0 ? roundToStepCents(rawRetTax, 100) : 0;

      let rawSalTax = 0;
      saleItems.forEach((item, idx) => {
        const rate = resolveLineTaxRatePct(item.metadata, taxPolicy);
        const lineTotal = saleDiscountedTotals[idx] ?? 0;
        if (rate > 0 && lineTotal > 0) {
          rawSalTax += Math.round((lineTotal * rate) / 100);
        }
      });
      salExclusiveTaxCents = rawSalTax > 0 ? roundToStepCents(rawSalTax, 100) : 0;
    }

    const settledReturnCents = settleTotalCents(
      addCents(returnCents, retExclusiveTaxCents)
    ).settledTotalCents;
    const settledSaleCents = settleTotalCents(
      addCents(subCents(saleCents, clampedDiscountCents), salExclusiveTaxCents)
    ).settledTotalCents;
    const netDiffCents = subCents(settledSaleCents, settledReturnCents);
    return {
      returnTotal: fromCents(settledReturnCents),
      saleTotal: fromCents(settledSaleCents),
      netDiff: fromCents(netDiffCents),
      returnTotalCents: settledReturnCents,
      saleTotalCents: settledSaleCents,
      netDiffCents,
      appliedDiscountCents: clampedDiscountCents,
    };
  }, [isExchangeCart, cart, globalDiscount, taxPolicy]);

  const total = exchangeSummary ? exchangeSummary.netDiff : rawTotal;
  const appliedDiscount = exchangeSummary
    ? fromCents(exchangeSummary.appliedDiscountCents)
    : rawAppliedDiscount;
  const promoDiscountDzd = useMemo(() => {
    if (
      isEffectiveReturn ||
      isExchangeCart ||
      !Array.isArray(activePromotions) ||
      activePromotions.length === 0
    ) {
      return 0;
    }
    return evaluatePromotionsClient(activePromotions, cart).promotionDiscountDzd;
  }, [activePromotions, cart, isEffectiveReturn, isExchangeCart]);

  const displaySummary = useMemo(
    () =>
      computeCartPayableSummary({
        cart,
        globalDiscount: appliedDiscount,
        promoDiscountDzd,
        taxPolicy,
        isReturnMode: isEffectiveReturn,
      }),
    [cart, appliedDiscount, promoDiscountDzd, taxPolicy, isEffectiveReturn]
  );

  // Broadcast to Customer Display (Dual Broadcast: Local HDMI + Wireless Wi-Fi Socket)
  useEffect(() => {
    const netDisplayTotal =
      isExchangeCart && exchangeSummary
        ? exchangeSummary.netDiff
        : cart.length > 0 &&
            (promoDiscountDzd > 0 || (taxPolicy?.tvaEnabled && taxPolicy?.tvaMode === 'exclusive'))
          ? (isEffectiveReturn || total < 0 ? -1 : 1) * fromCents(displaySummary.settledTotalCents)
          : total;
    const totalDisplayDiscount = isExchangeCart
      ? appliedDiscount
      : fromCents(displaySummary.totalDiscountCents);

    broadcastCartToCustomerDisplay({
      cart: cart.map(item => ({
        cartItemId: item.cartItemId,
        name: item.name,
        price: item.price,
        qty: item.qty,
        isScale: item.isScale,
      })),
      total: netDisplayTotal,
      isReturnMode: isEffectiveReturn,
      isExchangeCart,
      exchangeSummary: isExchangeCart ? exchangeSummary : null,
      lastCompletedSale: cart.length === 0 ? (displayOptions?.lastCompletedSale ?? null) : null,
      discount: totalDisplayDiscount > 0 ? totalDisplayDiscount : appliedDiscount,
      storeName: storeName || undefined,
    });
  }, [
    cart,
    total,
    isEffectiveReturn,
    isExchangeCart,
    exchangeSummary,
    appliedDiscount,
    storeName,
    promoDiscountDzd,
    taxPolicy,
    displaySummary,
    displayOptions?.lastCompletedSale,
  ]);

  return useMemo(
    () => ({
      cart,
      activePriceTier,
      setActivePriceTier,
      applyCartPriceTier,
      globalDiscount: appliedDiscount,
      itemCount,
      toggleItemPriceMode,
      toggleItemSemiWholesale,
      isReturnMode,
      isPureReturnCart,
      isEffectiveReturn,
      cashReceived,
      cardReceived,
      paymentMethod,
      creditMarkupPct,
      setGlobalDiscount,
      setIsReturnMode,
      flipAllCartSigns,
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
      flushToStorageSync,
      linkedOriginalDocId,
      setLinkedOriginalDocId,
      toggleItemReturnSign,
      loadExchangeReturnLines,
      isExchangeCart,
      exchangeSummary,
    }),
    [
      cart,
      activePriceTier,
      applyCartPriceTier,
      appliedDiscount,
      itemCount,
      toggleItemPriceMode,
      toggleItemSemiWholesale,
      isReturnMode,
      isPureReturnCart,
      isEffectiveReturn,
      cashReceived,
      cardReceived,
      paymentMethod,
      creditMarkupPct,
      setIsReturnMode,
      flipAllCartSigns,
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
      flushToStorageSync,
      linkedOriginalDocId,
      toggleItemReturnSign,
      loadExchangeReturnLines,
      isExchangeCart,
      exchangeSummary,
    ]
  );
};
