import { useCallback } from 'react';
import { logger } from '../../../../shared/utils/logger';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { db } from '../../../../db/database';
import { CustomersAPI, CartsAPI } from '../../../../api/client';
import { enqueue } from '../../../../db/outbox';
import { isTransientNetworkError } from '../../../../shared/utils/offlineMutation';
import { uuid } from '../../../../lib/uuid';
import { isCustomer } from '../utils/posCustomerMath';
import {
  buildMergedHeldCart,
  evaluateCartStockPolicy,
  type NegativeStockPolicyConfig,
} from '../utils/stockAvailability';
import type { useCartLogic } from './useCartLogic';
import type { Customer, HeldCart, Product } from '../../../../shared/types';

interface UsePosHeldAndCustomerActionsParams {
  cartLogic: ReturnType<typeof useCartLogic>;
  heldCarts: HeldCart[];
  setHeldCarts: (updater: (prev: HeldCart[]) => HeldCart[]) => Promise<void> | void;
  products: Product[];
  negativeStockPolicy: NegativeStockPolicyConfig;
  selectedCustomer: Customer | null;
  setSelectedCustomerId: (id: string | number | null) => void;
  setCustomers: (updater: (prev: Customer[]) => Customer[]) => Promise<void> | void;
  setIsHeldCartsOpen: (open: boolean) => void;
  handleSelectCustomer: (customer: Customer) => void;
  isOnline: boolean;
}

export function usePosHeldAndCustomerActions({
  cartLogic,
  heldCarts,
  setHeldCarts,
  products,
  negativeStockPolicy,
  selectedCustomer,
  setSelectedCustomerId,
  setCustomers,
  setIsHeldCartsOpen,
  handleSelectCustomer,
  isOnline,
}: UsePosHeldAndCustomerActionsParams) {
  const handleHoldSale = useCallback(async () => {
    if (cartLogic.cart.length === 0) {
      setIsHeldCartsOpen(true);
      return;
    }
    try {
      const res = await CartsAPI.suspend(
        cartLogic.cart,
        selectedCustomer?.id as number | undefined,
        undefined,
        {
          isReturnMode: cartLogic.isReturnMode,
          paymentMethod: cartLogic.paymentMethod,
          globalDiscount: cartLogic.globalDiscount,
          linkedOriginalDocId: cartLogic.linkedOriginalDocId ?? null,
        }
      );
      if (res?.ok && res.suspendedCartId) {
        setHeldCarts((prev: HeldCart[]) => [
          ...prev,
          {
            id: res.suspendedCartId!,
            timestamp: Date.now(),
            cart: cartLogic.cart,
            customer: selectedCustomer ?? null,
            isReturnMode: cartLogic.isReturnMode,
            paymentMethod: cartLogic.paymentMethod,
            globalDiscount: cartLogic.globalDiscount,
            linkedOriginalDocId: cartLogic.linkedOriginalDocId ?? null,
          },
        ]);
        cartLogic.clearCart();
        setSelectedCustomerId(null);
        posSounds.playAdd();
      } else {
        notify.error('تعذر تعليق السلة');
      }
    } catch {
      // Offline fallback: suspend cart locally in Zustand + Dexie
      setHeldCarts((prev: HeldCart[]) => [
        ...prev,
        {
          id: `local_${uuid()}`,
          timestamp: Date.now(),
          cart: cartLogic.cart,
          customer: selectedCustomer ?? null,
          isReturnMode: cartLogic.isReturnMode,
          paymentMethod: cartLogic.paymentMethod,
          globalDiscount: cartLogic.globalDiscount,
          linkedOriginalDocId: cartLogic.linkedOriginalDocId ?? null,
        },
      ]);
      cartLogic.clearCart();
      setSelectedCustomerId(null);
      posSounds.playAdd();
      notify.info('تم تعليق السلة محلياً (وضع عدم الاتصال)');
    }
  }, [cartLogic, selectedCustomer, setHeldCarts, setIsHeldCartsOpen, setSelectedCustomerId]);

  const handleQuickSwapHeldCart = useCallback(async () => {
    if (heldCarts.length === 0) {
      if (cartLogic.cart.length > 0) {
        await handleHoldSale();
      } else {
        notify.info('لا توجد سلات معلّقة للتبديل');
      }
      return;
    }
    const targetCart = heldCarts[heldCarts.length - 1];
    if (!targetCart) return;

    if (!targetCart.isReturnMode) {
      const stockCheck = evaluateCartStockPolicy(targetCart.cart, products, negativeStockPolicy);
      if (!stockCheck.ok) {
        posSounds.playError();
        notify.warning(stockCheck.message);
        return;
      }
    }

    const isLocalTarget = String(targetCart.id).startsWith('local_');
    if (!isLocalTarget) {
      try {
        await CartsAPI.resume(String(targetCart.id));
      } catch {
        // Offline fallback: swap locally
      }
    }

    const currentCartSnapshot = [...cartLogic.cart];
    const currentCustomerSnapshot = selectedCustomer;
    const currentMethod = cartLogic.paymentMethod;
    const currentReturnMode = cartLogic.isReturnMode;
    const currentDiscount = cartLogic.globalDiscount;
    const currentLinkedOriginalDocId = cartLogic.linkedOriginalDocId ?? null;
    const swappedLocalId = `local_${uuid()}`;

    setHeldCarts((prev: HeldCart[]) => {
      const remaining = prev.filter(c => c.id !== targetCart.id);
      if (currentCartSnapshot.length > 0) {
        return [
          ...remaining,
          {
            id: swappedLocalId,
            timestamp: Date.now(),
            cart: currentCartSnapshot,
            customer: currentCustomerSnapshot,
            paymentMethod: currentMethod,
            isReturnMode: currentReturnMode,
            globalDiscount: currentDiscount,
            linkedOriginalDocId: currentLinkedOriginalDocId,
          },
        ];
      }
      return remaining;
    });

    if (currentCartSnapshot.length > 0) {
      CartsAPI.suspend(
        currentCartSnapshot,
        currentCustomerSnapshot?.id as number | undefined,
        undefined,
        {
          isReturnMode: currentReturnMode,
          paymentMethod: currentMethod,
          globalDiscount: currentDiscount,
          linkedOriginalDocId: currentLinkedOriginalDocId,
        }
      )
        .then(res => {
          if (res?.ok && res.suspendedCartId) {
            setHeldCarts((prev: HeldCart[]) =>
              prev.map(item =>
                item.id === swappedLocalId ? { ...item, id: res.suspendedCartId! } : item
              )
            );
          }
        })
        .catch(() => {});
    }

    cartLogic.restoreCart(
      targetCart.cart,
      targetCart.paymentMethod,
      Boolean(targetCart.isReturnMode)
    );
    cartLogic.setLinkedOriginalDocId?.(targetCart.linkedOriginalDocId ?? null);
    if (typeof targetCart.globalDiscount === 'number') {
      cartLogic.setGlobalDiscount(targetCart.globalDiscount);
    }
    setSelectedCustomerId(targetCart.customer ? targetCart.customer.id : null);
    posSounds.playSuccess();
    notify.success(
      currentCartSnapshot.length > 0
        ? 'تم التبديل الفوري مع السلة المعلقة وحفظ السلة الحالية'
        : 'تم استئناف آخر سلة معلقة بنجاح'
    );
  }, [
    heldCarts,
    cartLogic,
    handleHoldSale,
    products,
    negativeStockPolicy,
    selectedCustomer,
    setHeldCarts,
    setSelectedCustomerId,
  ]);

  const handleAddCustomer = useCallback(
    async (newCust: Omit<Customer, 'id'>): Promise<boolean> => {
      const queueOfflineCustomerCreate = async () => {
        const idempotencyKey = uuid();
        const tmpId = `tmp_${uuid()}`;
        const optimisticCustomer: Customer = {
          ...newCust,
          id: tmpId,
          debt: newCust.debt ?? 0,
          currentDebt: newCust.currentDebt ?? newCust.debt ?? 0,
          currentDebtCents:
            newCust.currentDebtCents ??
            Math.round((newCust.currentDebt ?? newCust.debt ?? 0) * 100),
        };
        await enqueue({
          endpoint: '/api/customers',
          method: 'POST',
          payload: { ...newCust, id: tmpId, idempotencyKey },
          idempotencyKey,
          rollback: {
            type: 'customer_create_optimistic',
            clientCustomerId: tmpId,
          },
        });
        await setCustomers((prev: Customer[]) => {
          if (prev.some(c => c.id === optimisticCustomer.id)) return prev;
          return [...prev, optimisticCustomer];
        });
        await db.customers.put(optimisticCustomer);
        handleSelectCustomer(optimisticCustomer);
        notify.info('تم تسجيل الزبون محلياً — ستتم المزامنة عند توفر السيرفر.');
        return true;
      };

      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return queueOfflineCustomerCreate();
      }

      try {
        const result = await CustomersAPI.create(newCust);
        if (result.success && isCustomer(result.customer)) {
          const createdCustomer = result.customer;
          await setCustomers((prev: Customer[]) => {
            if (prev.some(c => c.id === createdCustomer.id)) return prev;
            return [...prev, createdCustomer];
          });
          await db.customers.put(createdCustomer);
          handleSelectCustomer(createdCustomer);
          return true;
        } else {
          throw new Error('فشل تسجيل الزبون في السيرفر');
        }
      } catch (err) {
        if (isTransientNetworkError(err)) {
          return queueOfflineCustomerCreate();
        }
        logger.error('❌ Error adding customer:', err);
        posSounds.playError();
        notify.error('حدث خطأ أثناء حفظ الزبون في قاعدة البيانات بالسيرفر!');
        return false;
      }
    },
    [setCustomers, handleSelectCustomer, isOnline]
  );

  const handleBeforeResumeHeldCart = useCallback(
    (resumedCart: HeldCart, mode: 'replace' | 'merge' | 'hold_and_replace' = 'replace') => {
      if (mode === 'merge' && cartLogic.cart.length > 0) {
        if (cartLogic.isReturnMode) return true;
        const merged = buildMergedHeldCart(cartLogic.cart, resumedCart.cart, false);
        const stockCheck = evaluateCartStockPolicy(merged, products, negativeStockPolicy);
        if (!stockCheck.ok) {
          posSounds.playError();
          notify.warning(stockCheck.message);
          return false;
        }
        return true;
      }
      if (resumedCart.isReturnMode) return true;
      const stockCheck = evaluateCartStockPolicy(resumedCart.cart, products, negativeStockPolicy);
      if (!stockCheck.ok) {
        posSounds.playError();
        notify.warning(stockCheck.message);
        return false;
      }
      return true;
    },
    [cartLogic.cart, cartLogic.isReturnMode, products, negativeStockPolicy]
  );

  const handleResumeHeldCart = useCallback(
    (resumedCart: HeldCart, mode: 'replace' | 'merge' | 'hold_and_replace' = 'replace') => {
      if (mode === 'merge' && cartLogic.cart.length > 0) {
        const targetReturnMode = cartLogic.isReturnMode;
        const merged = buildMergedHeldCart(cartLogic.cart, resumedCart.cart, targetReturnMode);
        if (!targetReturnMode) {
          const stockCheck = evaluateCartStockPolicy(merged, products, negativeStockPolicy);
          if (!stockCheck.ok) {
            posSounds.playError();
            notify.warning(stockCheck.message);
            return false;
          }
        }
        cartLogic.restoreCart(
          merged,
          resumedCart.paymentMethod || cartLogic.paymentMethod,
          targetReturnMode
        );
        if (!cartLogic.linkedOriginalDocId && resumedCart.linkedOriginalDocId) {
          cartLogic.setLinkedOriginalDocId?.(resumedCart.linkedOriginalDocId);
        }
        if (typeof resumedCart.globalDiscount === 'number' && resumedCart.globalDiscount > 0) {
          cartLogic.setGlobalDiscount((cartLogic.globalDiscount || 0) + resumedCart.globalDiscount);
        }
      } else {
        if (!resumedCart.isReturnMode) {
          const stockCheck = evaluateCartStockPolicy(
            resumedCart.cart,
            products,
            negativeStockPolicy
          );
          if (!stockCheck.ok) {
            posSounds.playError();
            notify.warning(stockCheck.message);
            return false;
          }
        }
        if (mode === 'hold_and_replace' && cartLogic.cart.length > 0) {
          // Auto-suspend the current active cart to prevent item loss
          const currentCartSnapshot = [...cartLogic.cart];
          const currentCustomerSnapshot = selectedCustomer;
          const currentMethod = cartLogic.paymentMethod;
          const currentReturnMode = cartLogic.isReturnMode;
          const currentDiscount = cartLogic.globalDiscount;
          const currentLinkedOriginalDocId = cartLogic.linkedOriginalDocId ?? null;
          const localId = `local_${uuid()}`;

          setHeldCarts((prev: HeldCart[]) => [
            ...prev,
            {
              id: localId,
              timestamp: Date.now(),
              cart: currentCartSnapshot,
              customer: currentCustomerSnapshot,
              paymentMethod: currentMethod,
              isReturnMode: currentReturnMode,
              globalDiscount: currentDiscount,
              linkedOriginalDocId: currentLinkedOriginalDocId,
            },
          ]);

          // Background sync with server if available
          CartsAPI.suspend(
            currentCartSnapshot,
            currentCustomerSnapshot?.id as number | undefined,
            undefined,
            {
              isReturnMode: currentReturnMode,
              paymentMethod: currentMethod,
              globalDiscount: currentDiscount,
              linkedOriginalDocId: currentLinkedOriginalDocId,
            }
          )
            .then(res => {
              if (res?.ok && res.suspendedCartId) {
                setHeldCarts((prev: HeldCart[]) =>
                  prev.map(item =>
                    item.id === localId ? { ...item, id: res.suspendedCartId! } : item
                  )
                );
              }
            })
            .catch(() => {});
          notify.info('تم حفظ السلة الحالية في السلات المعلقة');
        }
        cartLogic.restoreCart(
          resumedCart.cart,
          resumedCart.paymentMethod,
          Boolean(resumedCart.isReturnMode)
        );
        cartLogic.setLinkedOriginalDocId?.(resumedCart.linkedOriginalDocId ?? null);
        if (typeof resumedCart.globalDiscount === 'number') {
          cartLogic.setGlobalDiscount(resumedCart.globalDiscount);
        }
      }

      if (resumedCart.customer) {
        setSelectedCustomerId(resumedCart.customer.id);
      } else if (mode !== 'merge') {
        setSelectedCustomerId(null);
      }

      posSounds.playSuccess();
      notify.success('تم استئناف السلة بنجاح!');
    },
    [
      cartLogic,
      products,
      negativeStockPolicy,
      selectedCustomer,
      setHeldCarts,
      setSelectedCustomerId,
    ]
  );

  return {
    handleHoldSale,
    handleQuickSwapHeldCart,
    handleAddCustomer,
    handleBeforeResumeHeldCart,
    handleResumeHeldCart,
  };
}
