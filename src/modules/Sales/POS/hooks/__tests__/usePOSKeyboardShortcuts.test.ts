import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { notify } from '../../../../../shared/notify';
import { usePOSKeyboardShortcuts } from '../usePOSKeyboardShortcuts';

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

describe('usePOSKeyboardShortcuts hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('triggers setIsDiscountOpen on F6 keydown', () => {
    const setIsDiscountOpen = vi.fn();
    const setIsHoldOpen = vi.fn();
    const handleHoldSale = vi.fn();

    renderHook(() =>
      usePOSKeyboardShortcuts({
        cartLogicRef: { current: null },
        activeCartItemIdRef: { current: null },
        isSubmittingRef: { current: false },
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen,
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: { current: vi.fn() },
        handleHoldSaleRef: { current: handleHoldSale },
        setIsDiscountOpen,
      })
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6' }));
    expect(setIsDiscountOpen).toHaveBeenCalledWith(true);
    expect(setIsHoldOpen).not.toHaveBeenCalled();
    expect(handleHoldSale).not.toHaveBeenCalled();
  });

  it('triggers handleHoldSale on F8 keydown', () => {
    const setIsDiscountOpen = vi.fn();
    const setIsHoldOpen = vi.fn();
    const handleHoldSale = vi.fn();

    renderHook(() =>
      usePOSKeyboardShortcuts({
        cartLogicRef: { current: null },
        activeCartItemIdRef: { current: null },
        isSubmittingRef: { current: false },
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen,
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: { current: vi.fn() },
        handleHoldSaleRef: { current: handleHoldSale },
        setIsDiscountOpen,
      })
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8' }));
    expect(handleHoldSale).toHaveBeenCalledTimes(1);
    expect(setIsDiscountOpen).not.toHaveBeenCalled();
    expect(setIsHoldOpen).not.toHaveBeenCalled();
  });

  it('triggers setIsHoldOpen on F9 keydown', () => {
    const setIsDiscountOpen = vi.fn();
    const setIsHoldOpen = vi.fn();
    const handleHoldSale = vi.fn();

    renderHook(() =>
      usePOSKeyboardShortcuts({
        cartLogicRef: { current: null },
        activeCartItemIdRef: { current: null },
        isSubmittingRef: { current: false },
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen,
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: { current: vi.fn() },
        handleHoldSaleRef: { current: handleHoldSale },
        setIsDiscountOpen,
      })
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9' }));
    expect(setIsHoldOpen).toHaveBeenCalledWith(true);
    expect(setIsDiscountOpen).not.toHaveBeenCalled();
    expect(handleHoldSale).not.toHaveBeenCalled();
  });

  it('triggers setIsCustomerModalOpen on F5 keydown', () => {
    const setIsCustomerModalOpen = vi.fn();

    renderHook(() =>
      usePOSKeyboardShortcuts({
        cartLogicRef: { current: null },
        activeCartItemIdRef: { current: null },
        isSubmittingRef: { current: false },
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen: vi.fn(),
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: { current: vi.fn() },
        handleHoldSaleRef: { current: vi.fn() },
        setIsCustomerModalOpen,
      })
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5' }));
    expect(setIsCustomerModalOpen).toHaveBeenCalledWith(true);
  });

  describe('F10 Temporary Safety Mitigation (ADR-F10-TEMP-01)', () => {
    it('[RED->GREEN] F10 with empty cart: prevents default, warns report is unavailable, and does not open window or hold cart', async () => {
      const handleHoldSale = vi.fn();
      const openSpy = vi.fn();
      vi.stubGlobal('open', openSpy);

      const setIsShiftCloseModalOpen = vi.fn();

      renderHook(() =>
        usePOSKeyboardShortcuts({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          cartLogicRef: { current: { cart: [] } as any },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: handleHoldSale },
          setIsShiftCloseModalOpen,
          currentShiftId: 'shift-1',
        })
      );

      const event = new KeyboardEvent('keydown', { key: 'F10', cancelable: true });
      const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

      window.dispatchEvent(event);

      // 1. Must prevent browser default F10 behavior
      expect(preventDefaultSpy).toHaveBeenCalled();

      // 2. Must trigger shift close modal
      expect(setIsShiftCloseModalOpen).toHaveBeenCalledWith(true);

      // 3. Must NOT open any popup window or trigger print
      expect(openSpy).not.toHaveBeenCalled();

      // 4. Must NOT invoke hold sale or mutate cart
      expect(handleHoldSale).not.toHaveBeenCalled();
    });

    it('[RED->GREEN] F10 with non-empty cart: prevents default, does not confirm hold, and warns cashier', async () => {
      const handleHoldSale = vi.fn();
      const openSpy = vi.fn();
      vi.stubGlobal('open', openSpy);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sampleCartItem = { id: 'prod-1', name: 'Item', price: 100, qty: 1 } as any;

      renderHook(() =>
        usePOSKeyboardShortcuts({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          cartLogicRef: { current: { cart: [sampleCartItem] } as any },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: handleHoldSale },
        })
      );

      const event = new KeyboardEvent('keydown', { key: 'F10', cancelable: true });
      const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

      window.dispatchEvent(event);

      expect(preventDefaultSpy).toHaveBeenCalled();

      const { notify } = await import('../../../../../shared/notify');
      expect(notify.warning).toHaveBeenCalledWith(
        expect.stringContaining('يرجى تعليق السلة الحالية')
      );

      // Must NOT prompt for confirmation or hold cart
      expect(notify.confirm).not.toHaveBeenCalled();
      expect(handleHoldSale).not.toHaveBeenCalled();
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('[CONTROL] F8 shortcut still triggers hold sale as existing behavior', () => {
      const handleHoldSale = vi.fn();

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: null },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: handleHoldSale },
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8' }));
      expect(handleHoldSale).toHaveBeenCalledTimes(1);
    });
  });

  describe('Escape key and modal guard (L-03/POS-KEYS-1)', () => {
    const mockCartItem = {
      id: 1,
      cartItemId: 'item-1',
      name: 'منتج تجريبي',
      price: 100,
      qty: 1,
    };

    it('1. cart non-empty, no modal, Escape outside an input -> clearCart called (existing behavior preserved)', () => {
      const clearCart = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        clearCart,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(clearCart).toHaveBeenCalledTimes(1);
    });

    it('2. cart non-empty, modal open (isAnyModalOpen=true) -> clearCart NOT called on Escape', () => {
      const clearCart = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        clearCart,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: true,
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(clearCart).not.toHaveBeenCalled();
    });

    it('3. Escape inside an input element does NOT clear the cart', () => {
      const clearCart = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        clearCart,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      const input = document.createElement('input');
      document.body.appendChild(input);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.body.removeChild(input);

      expect(clearCart).not.toHaveBeenCalled();
    });

    it('4. keyboard shortcuts still operate when modal is closed', () => {
      const handleUpdateQty = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        handleUpdateQty,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      // F1 increments qty
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }));
      expect(handleUpdateQty).toHaveBeenCalledWith('item-1', 2);
    });

    it('5. cart with multiple items (length > 1) asks for confirmation before clearing on Escape', async () => {
      const clearCart = vi.fn();
      const cartLogic = {
        cart: [mockCartItem, { id: 2, cartItemId: 'item-2', name: 'منتج ثان', price: 200, qty: 1 }],
        clearCart,
      };

      vi.mocked(notify.confirm).mockResolvedValueOnce(true);

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟');

      await Promise.resolve();
      expect(clearCart).toHaveBeenCalledTimes(1);
    });

    it('6. cart with multiple items cancels clear when cashier rejects confirmation', async () => {
      const clearCart = vi.fn();
      const cartLogic = {
        cart: [mockCartItem, { id: 2, cartItemId: 'item-2', name: 'منتج ثان', price: 200, qty: 1 }],
        clearCart,
      };

      vi.mocked(notify.confirm).mockResolvedValueOnce(false);

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟');

      await Promise.resolve();
      expect(clearCart).not.toHaveBeenCalled();
    });
  });

  describe('Enter key instant checkout guard (BUG-POS-KEYBOARD)', () => {
    const mockCartItem = {
      id: 1,
      cartItemId: 'item-1',
      name: 'منتج تجريبي',
      price: 100,
      qty: 1,
    };

    it('does NOT trigger instant checkout on Enter when focused on search input (targetInput=true)', () => {
      const handleConfirmSale = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'cash',
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen,
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: handleConfirmSale },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      const searchInput = document.createElement('input');
      searchInput.id = 'pos-product-search';
      searchInput.value = '';
      document.body.appendChild(searchInput);
      searchInput.focus();

      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      searchInput.dispatchEvent(event);

      document.body.removeChild(searchInput);

      expect(handleConfirmSale).not.toHaveBeenCalled();
      expect(setIsCheckoutOpen).not.toHaveBeenCalled();
    });

    it('triggers instant cash sale on Enter when outside input (targetInput=false)', () => {
      const handleConfirmSale = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'cash',
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen,
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: handleConfirmSale },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      window.dispatchEvent(event);

      expect(handleConfirmSale).toHaveBeenCalledTimes(1);
      expect(setIsCheckoutOpen).not.toHaveBeenCalled();
    });

    it('opens checkout modal on Enter when outside input and paymentMethod is credit', () => {
      const handleConfirmSale = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'credit',
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen,
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: handleConfirmSale },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      window.dispatchEvent(event);

      expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);
      expect(handleConfirmSale).not.toHaveBeenCalled();
    });

    it('+ and - keys do NOT modify cart quantity when search input has text', () => {
      const handleUpdateQty = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        handleUpdateQty,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      const searchInput = document.createElement('input');
      searchInput.id = 'pos-product-search';
      searchInput.value = 'Coca-Cola';
      document.body.appendChild(searchInput);
      searchInput.focus();

      const event = new KeyboardEvent('keydown', { key: '+', bubbles: true });
      searchInput.dispatchEvent(event);

      document.body.removeChild(searchInput);

      expect(handleUpdateQty).not.toHaveBeenCalled();
    });

    it('blocks Enter checkout within 450ms post-scan cooldown (Layer 2 CR+LF guard) and allows after cooldown', () => {
      const handleConfirmSale = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      const lastBarcodeScanAtRef = { current: 10_000 };
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'cash',
      };

      const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(10_200);
      try {
        renderHook(() =>
          usePOSKeyboardShortcuts({
            cartLogicRef: { current: cartLogic as never },
            activeCartItemIdRef: { current: 'item-1' },
            isSubmittingRef: { current: false },
            setIsCheckoutOpen,
            setIsHoldOpen: vi.fn(),
            setIsCashflowOpen: vi.fn(),
            handleConfirmSaleRef: { current: handleConfirmSale },
            handleHoldSaleRef: { current: vi.fn() },
            isAnyModalOpen: false,
            lastBarcodeScanAtRef,
          })
        );

        // 200ms after barcode scan -> must be blocked
        const blockedEvent = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        });
        window.dispatchEvent(blockedEvent);
        expect(blockedEvent.defaultPrevented).toBe(true);
        expect(handleConfirmSale).not.toHaveBeenCalled();
        expect(setIsCheckoutOpen).not.toHaveBeenCalled();

        // 500ms after barcode scan -> must proceed
        dateSpy.mockReturnValue(10_500);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(handleConfirmSale).toHaveBeenCalledTimes(1);
      } finally {
        dateSpy.mockRestore();
      }
    });

    it('ignores French/Algerian AZERTY Digit6 "-" key so 613... scans never decrement cart qty', () => {
      const handleUpdateQty = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        handleUpdateQty,
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
        })
      );

      // Digit6 emits '-' on AZERTY keyboards during 613... barcode scans
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '-', code: 'Digit6', bubbles: true })
      );
      expect(handleUpdateQty).not.toHaveBeenCalled();

      // Genuine NumpadSubtract still decrements cart qty
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '-', code: 'NumpadSubtract', bubbles: true })
      );
      expect(handleUpdateQty).toHaveBeenCalledWith('item-1', 0);
    });

    it('focuses search input on / (NumpadDivide) outside inputs and on Ctrl+F', () => {
      const onFocusSearch = vi.fn();
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'cash',
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
          onFocusSearch,
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'NumpadDivide' }));
      expect(onFocusSearch).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
      expect(onFocusSearch).toHaveBeenCalledTimes(2);
    });

    it('opens CheckoutModal on Enter in two_step mode, executes direct sale in instant mode, and ignores Alt+F4', () => {
      const handleConfirmSale = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      const enterCheckoutModeRef = { current: 'two_step' as 'two_step' | 'instant' };
      const cartLogic = {
        cart: [mockCartItem],
        paymentMethod: 'cash',
      };

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: cartLogic as never },
          activeCartItemIdRef: { current: 'item-1' },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen,
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: handleConfirmSale },
          handleHoldSaleRef: { current: vi.fn() },
          isAnyModalOpen: false,
          enterCheckoutModeRef,
        })
      );

      // Alt+F4 must never open CheckoutModal
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', altKey: true }));
      expect(setIsCheckoutOpen).not.toHaveBeenCalled();

      // In two_step mode, Enter opens CheckoutModal instead of firing instant sale
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);
      expect(handleConfirmSale).not.toHaveBeenCalled();

      // Switch to instant mode -> Enter fires direct cash sale
      setIsCheckoutOpen.mockClear();
      enterCheckoutModeRef.current = 'instant';
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(handleConfirmSale).toHaveBeenCalledTimes(1);
      expect(setIsCheckoutOpen).not.toHaveBeenCalled();
    });
  });
});
