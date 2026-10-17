import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { usePOSKeyboardShortcuts } from '../usePOSKeyboardShortcuts';

describe('usePOSKeyboardShortcuts hook', () => {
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
});
