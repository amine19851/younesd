import { notify } from '../../../../shared/notify';
import { useEffect, MutableRefObject } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { apiFetch } from '../../../../api/client';
import { db } from '../../../../db/database';
import { formatDZD } from '../../../../shared/utils/format';
import { escapeHtml } from '../../../../shared/utils/escapeHtml';
import { logger } from '../../../../shared/utils/logger';
import type { CartItem } from '../../../../shared/types';
import type { useCartLogic } from './useCartLogic';

interface UsePOSKeyboardShortcutsProps {
  cartLogicRef: MutableRefObject<
    | (ReturnType<typeof useCartLogic> & { handleUpdateQty: (id: string, qty: number) => void })
    | null
  >;
  activeCartItemIdRef: MutableRefObject<string | null>;
  isSubmittingRef: MutableRefObject<boolean>;
  setIsCheckoutOpen: (val: boolean) => void;
  setIsHoldOpen: (val: boolean) => void;
  setIsCashflowOpen: (val: boolean) => void;
  handleConfirmSaleRef: MutableRefObject<
    ({
      sendWhatsApp,
      addChangeToCredit,
    }: {
      sendWhatsApp: boolean;
      addChangeToCredit: boolean;
    }) => void
  >;
  handleHoldSaleRef: MutableRefObject<() => void>;
  setActiveCartItemId?: (id: string | null) => void;
  setIsCustomerModalOpen?: (val: boolean) => void;
  setIsDiscountOpen?: (val: boolean) => void;
  currentShiftId?: string | null;
}

export function usePOSKeyboardShortcuts({
  cartLogicRef,
  activeCartItemIdRef,
  isSubmittingRef,
  setIsCheckoutOpen,
  setIsHoldOpen,
  setIsCashflowOpen,
  handleConfirmSaleRef,
  handleHoldSaleRef,
  setActiveCartItemId,
  setIsCustomerModalOpen,
  setIsDiscountOpen,
  currentShiftId,
}: UsePOSKeyboardShortcutsProps) {
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      // Defensive guard against non-string keys
      if (typeof e.key !== 'string') return;

      const currentCart = cartLogicRef.current?.cart || [];
      const activeId = activeCartItemIdRef.current;
      const targetInput =
        e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      const isSearchInput =
        e.target instanceof HTMLInputElement && e.target.id === 'pos-product-search';

      const getTargetItem = (): CartItem | null => {
        if (currentCart.length === 0) return null;
        return (
          currentCart.find((item: CartItem) => item.cartItemId === activeId) ??
          currentCart[0] ??
          null
        );
      };

      // ─── 1. GLOBAL FUNCTION KEYS (F1 - F12) ───────────────────────────
      if (e.key === 'F1') {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty + 1);
          posSounds.playAdd();
        }
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty - 1);
          if (targetItem.qty - 1 <= 0) posSounds.playRemove();
          else posSounds.playAdd();
        }
        return;
      }

      if (e.key === 'F3') {
        e.preventDefault();
        cartLogicRef.current?.setIsReturnMode((prev: boolean) => !prev);
        posSounds.playRemove();
        return;
      }

      if (e.key === 'F4') {
        e.preventDefault();
        if (isSubmittingRef.current) return;
        if (currentCart.length > 0) {
          if (cartLogicRef.current?.paymentMethod === 'cash') {
            handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
          } else {
            setIsCheckoutOpen(true);
          }
        }
        return;
      }

      if (e.key === 'F5') {
        e.preventDefault();
        if (setIsCustomerModalOpen) {
          setIsCustomerModalOpen(true);
        }
        return;
      }

      if (e.key === 'F6') {
        e.preventDefault();
        if (setIsDiscountOpen) {
          setIsDiscountOpen(true);
        }
        return;
      }

      if (e.key === 'F7') {
        e.preventDefault();
        setIsCashflowOpen(true);
        return;
      }

      if (e.key === 'F8') {
        e.preventDefault();
        handleHoldSaleRef.current();
        return;
      }

      if (e.key === 'F9') {
        e.preventDefault();
        setIsHoldOpen(true);
        return;
      }

      if (e.key === 'F10') {
        e.preventDefault();
        const cart = cartLogicRef.current?.cart || [];
        if (
          cart.length > 0 &&
          !(await notify.confirm('هناك مبيعات في السلة، هل تريد إغلاق الكاشير مع ترك السلة معلقة؟'))
        )
          return;
        if (cart.length > 0) handleHoldSaleRef.current();
        const printWin = window.open('', '_blank', 'width=320,height=600');
        if (printWin) {
          const salesUrl = currentShiftId
            ? `/sales/today?shiftId=${encodeURIComponent(currentShiftId)}`
            : '/sales/today';
          Promise.all([
            apiFetch<{ total: number; count: number; returns: number }>(salesUrl).catch(err => {
              logger.error('Failed to fetch server sales report:', err);
              return { total: 0, count: 0, returns: 0 };
            }),
            db.outbox
              .toArray()
              .catch(err => {
                logger.error('Failed to fetch offline items:', err);
                return [];
              })
              .then(items =>
                items.filter(i => i.endpoint === '/api/checkout' || i.endpoint === '/checkout')
              ),
          ])
            .then(([serverData, outboxItems]) => {
              let offlineTotal = 0;
              let offlineCount = 0;
              let offlineReturns = 0;

              outboxItems.forEach(item => {
                const payload = item.payload as Record<string, unknown>;
                if (payload && typeof payload.clientTotalCents === 'number') {
                  const clientTotal = payload.clientTotalCents / 100;
                  if (clientTotal > 0) {
                    offlineTotal += clientTotal;
                    offlineCount += 1;
                  } else if (clientTotal < 0) {
                    offlineReturns += 1;
                    offlineTotal += clientTotal;
                  }
                } else if (payload && typeof payload.clientTotal === 'number') {
                  if (payload.clientTotal > 0) {
                    offlineTotal += payload.clientTotal;
                    offlineCount += 1;
                  } else if (payload.clientTotal < 0) {
                    offlineReturns += 1;
                    offlineTotal += payload.clientTotal;
                  }
                }
              });

              const total = (serverData?.total || 0) + offlineTotal;
              const count = (serverData?.count || 0) + offlineCount;
              const returns = (serverData?.returns || 0) + offlineReturns;
              const avg = count > 0 ? Math.round(total / count) : 0;
              const now = new Date().toLocaleString('ar-DZ');
              printWin.document.write(`
                <html><head><title>تقرير ختام الكاشير</title>
                <style>
                  body { font-family: 'Tajawal', sans-serif; padding: 20px; direction: rtl; text-align: center; }
                  h2 { font-size: 18px; border-bottom: 2px dashed #ccc; padding-bottom: 10px; }
                  .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; border-bottom: 1px dashed #eee; }
                  .total { font-size: 22px; font-weight: 900; color: #10b981; margin: 15px 0; }
                  .footer { margin-top: 20px; font-size: 12px; color: #888; }
                </style></head>
                <body>
                  <h2>📋 تقرير ختام الكاشير</h2>
                  <p style="color:#64748b;font-size:12px;">${escapeHtml(now)}</p>
                  <div class="row"><span>عدد الفواتير</span><strong>${escapeHtml(count)} ${offlineCount > 0 ? `(+${offlineCount} غير متزامن)` : ''}</strong></div>
                  <div class="row"><span>متوسط الفاتورة</span><strong>${escapeHtml(formatDZD(avg))}</strong></div>
                  <div class="row"><span>عمليات الإرجاع</span><strong>${escapeHtml(returns)}</strong></div>
                  <div class="total">إجمالي المبيعات: ${escapeHtml(formatDZD(total))}</div>
                  <div class="footer">تم الإغلاق بتاريخ: ${escapeHtml(now)}</div>
                </body></html>
              `);
              printWin.document.close();
              printWin.focus();
              printWin.print();
              setTimeout(() => printWin.close(), 500);
            })
            .catch(() => {
              printWin.close();
            });
        }
        return;
      }

      // ─── 2. INSTANT ENTER CHECKOUT (سوبرماركت - دفع فوري) ───────────
      if (e.key === 'Enter') {
        const searchVal = isSearchInput ? (e.target as HTMLInputElement).value.trim() : '';

        // If search input has text, let the product search handler manage it
        if (isSearchInput && searchVal.length > 0) {
          return;
        }

        // If not in input, or search input is completely empty:
        if (!targetInput || (isSearchInput && searchVal.length === 0)) {
          if (currentCart.length > 0 && !isSubmittingRef.current) {
            e.preventDefault();
            if (cartLogicRef.current?.paymentMethod === 'cash') {
              handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
            } else {
              setIsCheckoutOpen(true);
            }
          }
        }
        return;
      }

      // ─── 3. ARROW KEYS NAVIGATION IN CART (التنقل بين أسطر السلة) ────
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !targetInput) {
        if (currentCart.length > 0 && setActiveCartItemId) {
          e.preventDefault();
          const currentIndex = currentCart.findIndex(item => item.cartItemId === activeId);
          if (e.key === 'ArrowDown') {
            const nextIndex = currentIndex < currentCart.length - 1 ? currentIndex + 1 : 0;
            setActiveCartItemId(currentCart[nextIndex]?.cartItemId ?? null);
          } else {
            const prevIndex = currentIndex > 0 ? currentIndex - 1 : currentCart.length - 1;
            setActiveCartItemId(currentCart[prevIndex]?.cartItemId ?? null);
          }
        }
        return;
      }

      // ─── 4. DELETE / BACKSPACE (حذف السطر النشط) ─────────────────────
      if ((e.key === 'Delete' || e.key === 'Backspace') && !targetInput) {
        const targetItem = getTargetItem();
        if (targetItem) {
          e.preventDefault();
          cartLogicRef.current?.removeFromCart(targetItem.cartItemId);
          posSounds.playRemove();
        }
        return;
      }

      // ─── 5. ESCAPE KEY (إفراغ السلة وبدء زبون جديد) ─────────────────
      if (e.key === 'Escape' && !targetInput) {
        if (currentCart.length > 0) {
          e.preventDefault();
          cartLogicRef.current?.clearCart();
          posSounds.playRemove();
          notify.info('تم إفراغ السلة');
        }
        return;
      }

      // ─── 6. NUMPAD PLUS / MINUS QUANTITY ADJUSTMENT ─────────────────
      if (e.key === '+' || e.key === '-' || e.key === 'Add' || e.key === 'Subtract') {
        if (targetInput && !isSearchInput) {
          return;
        }
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          const isAdd = e.key === '+' || e.key === 'Add';
          const newQty = isAdd ? targetItem.qty + 1 : targetItem.qty - 1;
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, newQty);
          if (!isAdd && newQty <= 0) posSounds.playRemove();
          else posSounds.playAdd();
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cartLogicRef,
    activeCartItemIdRef,
    isSubmittingRef,
    setIsCheckoutOpen,
    setIsHoldOpen,
    setIsCashflowOpen,
    handleConfirmSaleRef,
    handleHoldSaleRef,
    setActiveCartItemId,
    setIsCustomerModalOpen,
    setIsDiscountOpen,
    currentShiftId,
  ]);
}

export default usePOSKeyboardShortcuts;
