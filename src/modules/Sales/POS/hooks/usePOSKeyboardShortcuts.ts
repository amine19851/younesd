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
  setActiveCartItemId: (id: string | null) => void;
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
}: UsePOSKeyboardShortcutsProps) {
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      const currentCart = cartLogicRef.current?.cart || [];
      const activeId = activeCartItemIdRef.current;
      const getTargetItem = (): CartItem | null => {
        if (currentCart.length === 0) return null;
        return (
          currentCart.find((item: CartItem) => item.cartItemId === activeId) ??
          currentCart[0] ??
          null
        );
      };

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Delete') {
        if (document.activeElement?.id === 'pos-product-search') return;

        const currentCart = cartLogicRef.current?.cart || [];
        if (currentCart.length === 0) return;

        const idx = currentCart.findIndex((i: CartItem) => i.cartItemId === activeId);

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (idx >= 0 && idx < currentCart.length - 1) {
            const nextItem = currentCart[idx + 1];
            if (nextItem) setActiveCartItemId(nextItem.cartItemId);
          } else if (idx === -1) {
            const firstItem = currentCart[0];
            if (firstItem) setActiveCartItemId(firstItem.cartItemId);
          }
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (idx > 0) {
            const prevItem = currentCart[idx - 1];
            if (prevItem) setActiveCartItemId(prevItem.cartItemId);
          } else if (idx === -1) {
            const lastItem = currentCart[currentCart.length - 1];
            if (lastItem) setActiveCartItemId(lastItem.cartItemId);
          }
          return;
        }
        if (e.key === 'Delete') {
          e.preventDefault();
          const targetItem = getTargetItem();
          if (targetItem) {
            cartLogicRef.current?.removeFromCart(targetItem.cartItemId);
            posSounds.playRemove();
          }
          return;
        }
      }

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
      if (e.key === 'F6') {
        e.preventDefault();
        setIsHoldOpen(true);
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
      if (e.key === 'F3') {
        e.preventDefault();
        cartLogicRef.current?.setIsReturnMode((prev: boolean) => !prev);
        posSounds.playRemove();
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
          Promise.all([
            apiFetch<{ total: number; count: number; returns: number }>('/sales/today').catch(
              err => {
                logger.error('Failed to fetch server sales report:', err);
                return { total: 0, count: 0, returns: 0 };
              }
            ),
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
                  // Legacy fallback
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

      if (e.key === '+' || e.key === '-' || e.key === 'Add' || e.key === 'Subtract') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
          if (e.target.id !== 'pos-product-search') {
            return;
          }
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

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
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
  ]);
}
