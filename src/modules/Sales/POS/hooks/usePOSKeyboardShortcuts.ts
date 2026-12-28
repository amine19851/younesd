import { notify } from '../../../../shared/notify';
import { useEffect, useRef, MutableRefObject } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import type { CartItem } from '../../../../shared/types';
import type { useCartLogic } from './useCartLogic';

/** Matches the window event dispatched by useBarcodeScanner on high-speed scanner bursts. */
const BARCODE_SCANNER_BURST_EVENT = 'superpos:barcode-scanner-burst';

/**
 * Layer 2 post-scan checkout cooldown (ms): prevents a slow CR+LF barcode
 * scanner's trailing Enter from triggering cart checkout immediately after scan.
 */
export const SCAN_CHECKOUT_COOLDOWN_MS = 450;

interface UsePOSKeyboardShortcutsProps {
  cartLogicRef: MutableRefObject<
    | (ReturnType<typeof useCartLogic> & {
        handleUpdateQty: (id: string, qty: number) => boolean | void;
      })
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
  setIsShiftCloseModalOpen?: (val: boolean) => void;
  setIsShiftOpenModalOpen?: (val: boolean) => void;
  currentShiftId?: string | null;
  isAnyModalOpen?: boolean;
  onReprintLastReceiptRef?: MutableRefObject<(() => void) | undefined>;
  onOpenCashDrawerRef?: MutableRefObject<(() => void) | undefined>;
  requiresCheckoutModalRef?: MutableRefObject<boolean>;
  lastBarcodeScanAtRef?: MutableRefObject<number>;
  onFocusSearch?: () => void;
  enterCheckoutModeRef?: MutableRefObject<'two_step' | 'instant'>;
  setIsPriceCheckOpen?: (val: boolean) => void;
  onTriggerActiveQtyEdit?: () => void;
  onQuickSwapHeldCartRef?: MutableRefObject<(() => void) | undefined>;
  pendingMultiplierRef?: MutableRefObject<number>;
  onSetPendingMultiplier?: (qty: number) => void;
  lastCompletedSaleRef?: MutableRefObject<boolean>;
  onDismissLastCompletedSale?: () => void;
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
  setIsShiftCloseModalOpen,
  setIsShiftOpenModalOpen,
  currentShiftId,
  isAnyModalOpen = false,
  onReprintLastReceiptRef,
  onOpenCashDrawerRef,
  requiresCheckoutModalRef,
  lastBarcodeScanAtRef,
  onFocusSearch,
  enterCheckoutModeRef,
  setIsPriceCheckOpen,
  onTriggerActiveQtyEdit,
  onQuickSwapHeldCartRef,
  pendingMultiplierRef,
  onSetPendingMultiplier,
  lastCompletedSaleRef,
  onDismissLastCompletedSale,
}: UsePOSKeyboardShortcutsProps) {
  const isAnyModalOpenRef = useRef(isAnyModalOpen);
  const multiplierDigitsRef = useRef<{ digits: string; ts: number }>({ digits: '', ts: 0 });
  useEffect(() => {
    isAnyModalOpenRef.current = isAnyModalOpen;
  }, [isAnyModalOpen]);

  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      // Defensive guard against non-string keys
      if (typeof e.key !== 'string') return;

      // CRITICAL: Block all global shortcuts if any modal is open
      if (
        isAnyModalOpenRef.current ||
        (typeof document !== 'undefined' &&
          Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]')))
      ) {
        return;
      }

      const currentCart = cartLogicRef.current?.cart || [];
      const activeId = activeCartItemIdRef.current;
      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const targetInput =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        Boolean(targetEl?.isContentEditable);
      const isInteractiveControl = Boolean(
        e.target instanceof HTMLButtonElement ||
        e.target instanceof HTMLAnchorElement ||
        e.target instanceof HTMLSelectElement ||
        targetEl?.closest('button, a[href], select, [role="button"], [contenteditable="true"]')
      );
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

      const noMod = !e.altKey && !e.ctrlKey && !e.metaKey;

      // ─── 1. GLOBAL FUNCTION KEYS (F1 - F12) ───────────────────────────
      if (e.key === 'F1' && noMod) {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          const isNeg = targetItem.qty < 0;
          const nextQty = isNeg ? targetItem.qty - 1 : targetItem.qty + 1;
          const updated = cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, nextQty);
          if (updated !== false) {
            posSounds.playAdd();
          }
        }
        return;
      }

      if (e.key === 'F2' && noMod) {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          const isNeg = targetItem.qty < 0;
          const nextQty = isNeg ? targetItem.qty + 1 : targetItem.qty - 1;
          const updated = cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, nextQty);
          if (updated !== false) {
            if (nextQty === 0 || (!isNeg && nextQty < 0)) posSounds.playRemove();
            else posSounds.playAdd();
          }
        }
        return;
      }

      if (e.key === 'F3' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem && cartLogicRef.current?.toggleItemReturnSign) {
          cartLogicRef.current.toggleItemReturnSign(targetItem.cartItemId);
          posSounds.playRemove();
        }
        return;
      }

      if (e.key === 'F3' && noMod && !e.shiftKey) {
        e.preventDefault();
        cartLogicRef.current?.setIsReturnMode((prev: boolean) => !prev);
        posSounds.playRemove();
        return;
      }

      if (e.key === 'F4' && noMod) {
        e.preventDefault();
        if (isSubmittingRef.current) return;
        if (currentCart.length > 0) {
          setIsCheckoutOpen(true);
        }
        return;
      }

      if (e.key === 'F5' && noMod) {
        e.preventDefault();
        if (setIsCustomerModalOpen) {
          setIsCustomerModalOpen(true);
        }
        return;
      }

      if (e.key === 'F6' && noMod) {
        e.preventDefault();
        if (setIsDiscountOpen) {
          setIsDiscountOpen(true);
        }
        return;
      }

      if (e.key === 'F7' && noMod) {
        e.preventDefault();
        setIsCashflowOpen(true);
        return;
      }

      if (e.key === 'F8' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        onQuickSwapHeldCartRef?.current?.();
        return;
      }

      if (e.key === 'F8' && noMod && !e.shiftKey) {
        e.preventDefault();
        handleHoldSaleRef.current();
        return;
      }

      if (e.key === 'F9' && noMod) {
        e.preventDefault();
        setIsHoldOpen(true);
        return;
      }

      if (e.key === 'F10' && noMod) {
        e.preventDefault();
        // Supermarket Invariant: Never close or open shift while an active non-empty cart exists
        if (currentCart.length > 0) {
          posSounds.playError();
          notify.warning('يرجى تعليق السلة الحالية (F8) أو إتمامها قبل إدارة الوردية');
          return;
        }

        if (currentShiftId) {
          if (setIsShiftCloseModalOpen) {
            setIsShiftCloseModalOpen(true);
          } else {
            notify.warning('إغلاق الوردية غير متاح');
          }
        } else {
          if (setIsShiftOpenModalOpen) {
            setIsShiftOpenModalOpen(true);
          } else {
            notify.info('لا توجد وردية مفتوحة حالياً');
          }
        }
        return;
      }

      if (
        (e.key === 'F11' && noMod) ||
        (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'd' || e.key === 'D'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        onOpenCashDrawerRef?.current?.();
        return;
      }

      if (e.key === 'F12' && noMod) {
        e.preventDefault();
        onReprintLastReceiptRef?.current?.();
        return;
      }

      // ─── 1.4 PRICE CHECKER SHORTCUT (Alt+P) ──────────────────────────
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'p' || e.key === 'P' || e.code === 'KeyP')
      ) {
        e.preventDefault();
        setIsPriceCheckOpen?.(true);
        return;
      }

      // ─── 1.45 MULTIPLIER LATCH (6*) & ACTIVE LINE QTY NUMPAD (*) ────
      if (!targetInput && !e.ctrlKey && !e.altKey && !e.metaKey && /^[0-9]$/.test(e.key)) {
        const now = Date.now();
        const lastScanAt = lastBarcodeScanAtRef?.current ?? 0;
        if (lastScanAt > 0 && now - lastScanAt < SCAN_CHECKOUT_COOLDOWN_MS) {
          multiplierDigitsRef.current = { digits: '', ts: 0 };
          return;
        }
        const prev = multiplierDigitsRef.current;
        // Machine-speed burst (<= 55ms between consecutive digits) indicates a barcode
        // scanner rather than manual cashier multiplier entry: discard buffer cleanly.
        if (prev.digits.length > 0 && now - prev.ts <= 55) {
          multiplierDigitsRef.current = { digits: '', ts: 0 };
          return;
        }
        const nextDigits = now - prev.ts <= 1500 ? `${prev.digits}${e.key}`.slice(-3) : e.key;
        multiplierDigitsRef.current = { digits: nextDigits, ts: now };
        return;
      }

      if (
        (e.key === '*' || e.code === 'NumpadMultiply') &&
        !targetInput &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey
      ) {
        e.preventDefault();
        const now = Date.now();
        const buf = multiplierDigitsRef.current;
        multiplierDigitsRef.current = { digits: '', ts: 0 };
        if (buf.digits && now - buf.ts <= 1500 && onSetPendingMultiplier) {
          const parsedMul = Math.min(999, Math.max(1, parseInt(buf.digits, 10)));
          if (parsedMul >= 1) {
            onSetPendingMultiplier(parsedMul);
            posSounds.playAdd();
            return;
          }
        }
        if (currentCart.length > 0 && onTriggerActiveQtyEdit) {
          onTriggerActiveQtyEdit();
        }
        return;
      }

      // ─── 1.5 QUICK SEARCH SHORTCUT (/ or NumpadDivide or Ctrl+F) ──────
      if (
        ((e.key === '/' || e.code === 'NumpadDivide') &&
          !targetInput &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey) ||
        ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'F'))
      ) {
        e.preventDefault();
        if (onFocusSearch) {
          onFocusSearch();
        } else if (typeof document !== 'undefined') {
          const searchEl = document.getElementById('pos-product-search') as HTMLInputElement | null;
          searchEl?.focus();
          searchEl?.select?.();
        }
        return;
      }

      // ─── 2. ENTER CHECKOUT ('two_step' modal confirm vs 'instant' cash) ───
      if (e.key === 'Enter' && noMod) {
        // CRITICAL GUARD (BUG-POS-KEYBOARD): Never trigger instant checkout while an input/button/interactive control is focused!
        // Instant Enter checkout is strictly for non-input elements (e.g. cart panel focus or global keypress).
        if (targetInput || isInteractiveControl) {
          return;
        }

        // Layer 2 CR+LF cooldown guard: ignore Enter immediately after a barcode scan
        const lastScanAt = lastBarcodeScanAtRef?.current ?? 0;
        if (lastScanAt > 0 && Date.now() - lastScanAt < SCAN_CHECKOUT_COOLDOWN_MS) {
          e.preventDefault();
          return;
        }

        // Only when outside any input element:
        if (currentCart.length > 0 && !isSubmittingRef.current) {
          e.preventDefault();
          const enterMode = enterCheckoutModeRef?.current ?? 'instant';
          const isPureReturnCart = currentCart.every((item: CartItem) => item.qty < 0);
          const isEffectiveReturn =
            isPureReturnCart ||
            Boolean(cartLogicRef.current?.isReturnMode && !cartLogicRef.current?.isExchangeCart);
          if (cartLogicRef.current?.isExchangeCart) {
            if (
              requiresCheckoutModalRef?.current ||
              enterMode === 'two_step' ||
              ((cartLogicRef.current.total ?? 0) > 0 &&
                cartLogicRef.current.paymentMethod !== 'cash')
            ) {
              setIsCheckoutOpen(true);
            } else {
              handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
            }
          } else if (isEffectiveReturn) {
            if (cartLogicRef.current?.paymentMethod === 'split') {
              cartLogicRef.current.setPaymentMethod?.('cash');
            }
            if (enterMode === 'two_step') {
              setIsCheckoutOpen(true);
            } else {
              handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
            }
          } else if (requiresCheckoutModalRef?.current || enterMode === 'two_step') {
            setIsCheckoutOpen(true);
          } else if (cartLogicRef.current?.paymentMethod === 'cash') {
            handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
          } else {
            setIsCheckoutOpen(true);
          }
        }
        return;
      }

      // ─── 3. ARROW KEYS NAVIGATION IN CART (التنقل بين أسطر السلة) ────
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !targetInput && !isInteractiveControl) {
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

      // ─── 5. ESCAPE KEY (إلغاء المضاعف / إخفاء آخر فاتورة / إفراغ السلة) ──
      if (e.key === 'Escape' && !targetInput) {
        if (isAnyModalOpenRef.current) {
          return;
        }
        if (
          pendingMultiplierRef?.current &&
          pendingMultiplierRef.current > 1 &&
          onSetPendingMultiplier
        ) {
          e.preventDefault();
          onSetPendingMultiplier(1);
          posSounds.playRemove();
          return;
        }
        if (
          currentCart.length === 0 &&
          lastCompletedSaleRef?.current &&
          onDismissLastCompletedSale
        ) {
          e.preventDefault();
          onDismissLastCompletedSale();
          return;
        }
        if (currentCart.length > 0) {
          e.preventDefault();
          if (currentCart.length > 1) {
            void notify.confirm('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟').then(confirmed => {
              if (!confirmed) return;
              cartLogicRef.current?.clearCart();
              posSounds.playRemove();
              notify.info('تم إفراغ السلة');
            });
          } else {
            cartLogicRef.current?.clearCart();
            posSounds.playRemove();
            notify.info('تم إفراغ السلة');
          }
        }
        return;
      }

      // ─── 6. NUMPAD PLUS / MINUS QUANTITY ADJUSTMENT ─────────────────
      if (
        (e.key === '+' || e.key === '-' || e.key === 'Add' || e.key === 'Subtract') &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey
      ) {
        // AZERTY Guard: On French/Algerian AZERTY keyboards, top-row Digit6 emits '-' during
        // 613... barcode scans. Never let Digit6 decrement cart quantities!
        if (e.code === 'Digit6' && e.key === '-') {
          return;
        }
        if (targetInput) {
          // If in search input, only allow +/- if search input is completely empty (supermarket numpad flow)
          if (isSearchInput) {
            const searchVal = (e.target as HTMLInputElement).value.trim();
            if (searchVal.length > 0) {
              return;
            }
          } else {
            return;
          }
        }
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          const isAdd = e.key === '+' || e.key === 'Add';
          const isNeg = targetItem.qty < 0;
          const newQty = isNeg
            ? isAdd
              ? targetItem.qty - 1
              : targetItem.qty + 1
            : isAdd
              ? targetItem.qty + 1
              : targetItem.qty - 1;
          const updated = cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, newQty);
          if (updated !== false) {
            if (!isAdd && (newQty === 0 || (!isNeg && newQty < 0))) posSounds.playRemove();
            else posSounds.playAdd();
          }
        }
        return;
      }
    };

    const handleScannerBurst = () => {
      multiplierDigitsRef.current = { digits: '', ts: 0 };
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(BARCODE_SCANNER_BURST_EVENT, handleScannerBurst);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(BARCODE_SCANNER_BURST_EVENT, handleScannerBurst);
    };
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
    setIsShiftCloseModalOpen,
    setIsShiftOpenModalOpen,
    currentShiftId,
    onReprintLastReceiptRef,
    onOpenCashDrawerRef,
    requiresCheckoutModalRef,
    lastBarcodeScanAtRef,
    onFocusSearch,
    enterCheckoutModeRef,
    setIsPriceCheckOpen,
    onTriggerActiveQtyEdit,
    onQuickSwapHeldCartRef,
    pendingMultiplierRef,
    onSetPendingMultiplier,
    lastCompletedSaleRef,
    onDismissLastCompletedSale,
  ]);
}
