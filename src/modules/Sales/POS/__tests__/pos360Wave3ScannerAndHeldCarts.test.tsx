import React, { useRef } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import {
  useBarcodeScanner,
  SCAN_TRAILING_ENTER_SWALLOW_MS,
} from '../../../../hooks/useBarcodeScanner';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { ProductGrid } from '../components/ProductGrid';
import { usePosHeldAndCustomerActions } from '../hooks/usePosHeldAndCustomerActions';
import POSModule from '../index';
import { useStore } from '../../../../store/useStore';
import { notify } from '../../../../shared/notify';
import type { CartItem, Product, HeldCart } from '../../../../shared/types';
import type { useCartLogic } from '../hooks/useCartLogic';

const mockSuspend = vi.fn();
const mockResume = vi.fn();
const mockListSuspended = vi.fn();

vi.mock('../../../../db/database', () => ({
  db: {
    transaction: vi.fn(async (_mode: unknown, _table: unknown, cb: () => Promise<unknown>) => cb()),
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    documents: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    ledger: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
      where: () => ({ equals: () => ({ delete: vi.fn().mockResolvedValue(undefined) }) }),
    },
    products: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    heldCarts: {
      clear: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

vi.mock('../../../../api/loyaltyPromoApi', () => ({
  PromotionsAPI: {
    getActive: vi.fn().mockResolvedValue({ promotions: [] }),
  },
  LoyaltyAPI: {
    getPolicy: vi.fn().mockResolvedValue({
      policy: {
        loyaltyEnabled: false,
        earnDzdPerPoint: 100,
        redeemDzdPerPoint: 1,
        minRedeemPoints: 10,
      },
      tax: { tvaEnabled: false, taxPercent: 0, tvaMode: 'inclusive' },
    }),
  },
}));

vi.mock('../../../../hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isOnline: true, pendingOps: 0 }),
}));

vi.mock('../../../../api/client', () => ({
  CartsAPI: {
    suspend: (...args: unknown[]) => mockSuspend(...args),
    resume: (...args: unknown[]) => mockResume(...args),
    listSuspended: (...args: unknown[]) => mockListSuspended(...args),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
  },
  CustomersAPI: {
    create: vi.fn(),
  },
  ShiftsAPI: {
    getCurrent: vi.fn().mockResolvedValue({ shift: null }),
  },
  apiFetch: vi.fn(),
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playError: vi.fn(),
    playSuccess: vi.fn(),
    isMuted: false,
    toggleMute: vi.fn().mockReturnValue(false),
    setBarcodeSoundEnabled: vi.fn(),
  },
}));

vi.mock('../../../../shared/utils/customerDisplaySocket', async importOriginal => {
  const actual =
    await importOriginal<typeof import('../../../../shared/utils/customerDisplaySocket')>();
  return {
    ...actual,
    emitPosScannerStatus: vi.fn(),
    broadcastCartToCustomerDisplay: vi.fn(),
  };
});

const sampleProducts: Product[] = [
  {
    id: 1,
    name: 'حليب طازج',
    barcode: '61300101',
    buyPrice: 80,
    sellPrice: 120,
    shopStock: 10,
    warehouseStock: 0,
    category: 'ألبان',
    minStock: 1,
  },
  {
    id: 2,
    name: 'شاي أخضر',
    barcode: '61300202',
    buyPrice: 200,
    sellPrice: 300,
    shopStock: 10,
    warehouseStock: 0,
    category: 'مشروبات',
    minStock: 1,
  },
];

describe('Wave POS-360-W3 — Scanner Burst Isolation, Tab Suffix, Multiplier Parity, Debounce & Held Carts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('[POS-C5] isolates hardware scanner bursts from global multiplier/shortcut listeners while preserving human multi-digit multiplier entry', () => {
    const onScan = vi.fn();
    const onSetPendingMultiplier = vi.fn();
    const onTriggerActiveQtyEdit = vi.fn();
    const handleUpdateQty = vi.fn();
    const onFocusSearch = vi.fn();

    let now = 50_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    function Harness() {
      const cartLogicRef = useRef({
        cart: [{ ...sampleProducts[0]!, cartItemId: 'line-1', qty: 1, price: 120 }],
        total: 120,
        paymentMethod: 'cash',
        isReturnMode: false,
        handleUpdateQty,
        removeFromCart: vi.fn(),
        clearCart: vi.fn(),
        setIsReturnMode: vi.fn(),
      } as unknown as ReturnType<typeof useCartLogic> & {
        handleUpdateQty: (id: string, qty: number) => void;
      });
      const activeIdRef = useRef<string | null>('line-1');
      const isSubmittingRef = useRef(false);
      const confirmRef = useRef(vi.fn());
      const holdRef = useRef(vi.fn());
      const lastScanRef = useRef(0);

      useBarcodeScanner(code => {
        lastScanRef.current = Date.now();
        onScan(code);
      }, true);

      usePOSKeyboardShortcuts({
        cartLogicRef,
        activeCartItemIdRef: activeIdRef,
        isSubmittingRef,
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen: vi.fn(),
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: confirmRef,
        handleHoldSaleRef: holdRef,
        lastBarcodeScanAtRef: lastScanRef,
        onSetPendingMultiplier,
        onTriggerActiveQtyEdit,
        onFocusSearch,
      });

      return <div data-testid="cart-focus-area" tabIndex={-1} />;
    }

    try {
      render(<Harness />);

      // 1. High-speed hardware barcode scan containing digits & symbols (-, /, *, +) at 8ms intervals
      const scanChars = ['6', '1', '-', '/', '0', '*', '+', '3', '2', '1'];
      for (const ch of scanChars) {
        now += 8;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, cancelable: true }));
      }
      now += 8;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

      expect(onScan).toHaveBeenCalledTimes(1);
      expect(handleUpdateQty).not.toHaveBeenCalled();
      expect(onFocusSearch).not.toHaveBeenCalled();
      expect(onSetPendingMultiplier).not.toHaveBeenCalled();
      expect(onTriggerActiveQtyEdit).not.toHaveBeenCalled();

      // Pressing '*' after cooldown must NOT latch any leftover barcode digits!
      now += 600;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '*', cancelable: true }));
      expect(onSetPendingMultiplier).not.toHaveBeenCalled();
      expect(onTriggerActiveQtyEdit).toHaveBeenCalledTimes(1);

      // 2. Human typing '1', pause 140ms, '2', pause 140ms, '*' MUST cleanly latch x12
      now += 200;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', cancelable: true }));
      now += 140;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', cancelable: true }));
      now += 140;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '*', cancelable: true }));

      expect(onSetPendingMultiplier).toHaveBeenCalledTimes(1);
      expect(onSetPendingMultiplier).toHaveBeenCalledWith(12);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it('[POS-L1] supports Tab-suffixed hardware scanners (>=6 fast chars) and swallows duplicate trailing Tab', () => {
    const onScan = vi.fn();
    const bubbleListener = vi.fn();
    window.addEventListener('keydown', bubbleListener);

    let now = 80_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      renderHook(() => useBarcodeScanner(onScan, true));

      for (const ch of ['6', '1', '3', '0', '0', '1', '0', '1']) {
        now += 10;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, cancelable: true }));
      }
      now += 10;
      const tabEnd = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      window.dispatchEvent(tabEnd);

      expect(onScan).toHaveBeenCalledTimes(1);
      expect(onScan).toHaveBeenCalledWith('61300101');
      expect(tabEnd.defaultPrevented).toBe(true);

      // Trailing duplicate Tab within swallow window must also be swallowed
      bubbleListener.mockClear();
      now += 20;
      const trailingTab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      window.dispatchEvent(trailingTab);
      expect(trailingTab.defaultPrevented).toBe(true);
      expect(bubbleListener).not.toHaveBeenCalled();

      // Normal human Tab after swallow window passes through untouched
      now += SCAN_TRAILING_ENTER_SWALLOW_MS + 100;
      const normalTab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      window.dispatchEvent(normalTab);
      expect(normalTab.defaultPrevented).toBe(false);
      expect(bubbleListener).toHaveBeenCalledTimes(1);
    } finally {
      dateSpy.mockRestore();
      window.removeEventListener('keydown', bubbleListener);
    }
  });

  it('[POS-M1] consumes pendingMultiplier when confirming a keyboard-focused ProductGrid item with Enter', () => {
    const onProductSelect = vi.fn();
    let multiplier = 6;
    const onConsumePendingMultiplier = vi.fn(() => {
      const current = multiplier;
      multiplier = 1;
      return current;
    });

    render(
      <ProductGrid
        products={sampleProducts}
        categories={['ألبان', 'مشروبات']}
        cart={[]}
        onProductSelect={onProductSelect}
        pendingMultiplier={6}
        onConsumePendingMultiplier={onConsumePendingMultiplier}
      />
    );

    const searchInput = document.getElementById('pos-product-search') as HTMLInputElement;
    expect(searchInput).toBeInTheDocument();

    // Navigate to first product tile via ArrowDown, then press Enter
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onConsumePendingMultiplier).toHaveBeenCalledTimes(1);
    expect(onProductSelect).toHaveBeenCalledWith(sampleProducts[0], 6, false);
  });

  it('[POS-M4] cancels pending 300ms search debounce timer when clearing via Escape or barcode scan so stale query never returns', () => {
    vi.useFakeTimers();
    const onProductSelect = vi.fn();

    render(
      <ProductGrid
        products={sampleProducts}
        categories={['ألبان', 'مشروبات']}
        cart={[]}
        onProductSelect={onProductSelect}
      />
    );

    const searchInput = document.getElementById('pos-product-search') as HTMLInputElement;
    expect(screen.getByText('حليب طازج')).toBeInTheDocument();
    expect(screen.getByText('شاي أخضر')).toBeInTheDocument();

    // Type 'شاي' (schedules 300ms debounce) then immediately press Escape before debounce fires
    fireEvent.change(searchInput, { target: { value: 'شاي' } });
    fireEvent.keyDown(searchInput, { key: 'Escape' });

    // Advance past the 300ms debounce window — stale 'شاي' filter MUST NOT re-apply!
    act(() => {
      vi.advanceTimersByTime(450);
    });

    expect(searchInput.value).toBe('');
    expect(screen.getByText('حليب طازج')).toBeInTheDocument();
    expect(screen.getByText('شاي أخضر')).toBeInTheDocument();
  });

  it('[POS-M3] persists and restores linkedOriginalDocId across suspend, quick-swap, and resume held carts', async () => {
    mockSuspend.mockResolvedValue({ ok: true, suspendedCartId: 'SC-901' });
    mockResume.mockResolvedValue({ ok: true });

    let heldCartsState: HeldCart[] = [];
    const setHeldCarts = vi.fn((updater: (prev: HeldCart[]) => HeldCart[]) => {
      heldCartsState = updater(heldCartsState);
    });
    const setLinkedOriginalDocId = vi.fn();
    const restoreCart = vi.fn();
    const clearCart = vi.fn();
    const setGlobalDiscount = vi.fn();

    const exchangeCartItem: CartItem = {
      ...sampleProducts[0]!,
      cartItemId: 'ret-line-1',
      qty: -1,
      price: 120,
    };

    const cartLogic = {
      cart: [exchangeCartItem],
      isReturnMode: true,
      paymentMethod: 'cash' as const,
      globalDiscount: 0,
      linkedOriginalDocId: 'DOC-SAL-777',
      setLinkedOriginalDocId,
      restoreCart,
      clearCart,
      setGlobalDiscount,
    } as unknown as ReturnType<typeof useCartLogic>;

    const { result, rerender } = renderHook(
      ({ held }: { held: HeldCart[] }) =>
        usePosHeldAndCustomerActions({
          cartLogic,
          heldCarts: held,
          setHeldCarts,
          products: sampleProducts,
          negativeStockPolicy: { mode: 'off', maxCap: 0, blockFefo: true, requirePin: false },
          selectedCustomer: null,
          setSelectedCustomerId: vi.fn(),
          setCustomers: vi.fn(),
          setIsHeldCartsOpen: vi.fn(),
          handleSelectCustomer: vi.fn(),
          isOnline: true,
        }),
      { initialProps: { held: heldCartsState } }
    );

    // 1. Suspend cart -> must send linkedOriginalDocId to CartsAPI.suspend & store it in heldCarts
    await act(async () => {
      await result.current.handleHoldSale();
    });

    expect(mockSuspend).toHaveBeenCalledWith(
      [exchangeCartItem],
      undefined,
      undefined,
      expect.objectContaining({
        linkedOriginalDocId: 'DOC-SAL-777',
      })
    );
    expect(heldCartsState).toHaveLength(1);
    expect(heldCartsState[0]?.linkedOriginalDocId).toBe('DOC-SAL-777');

    // 2. Resume held cart -> must restore linkedOriginalDocId via cartLogic.setLinkedOriginalDocId
    rerender({ held: heldCartsState });
    act(() => {
      result.current.handleResumeHeldCart(heldCartsState[0]!, 'replace');
    });

    expect(restoreCart).toHaveBeenCalledWith([exchangeCartItem], 'cash', true);
    expect(setLinkedOriginalDocId).toHaveBeenCalledWith('DOC-SAL-777');

    // 3. Quick-swap held cart -> restores target linkedOriginalDocId and upgrades swapped local cart ID when server responds
    mockSuspend.mockResolvedValueOnce({ ok: true, suspendedCartId: 'SC-902' });
    const targetHeld: HeldCart = {
      id: 'SC-500',
      timestamp: Date.now(),
      cart: [{ ...sampleProducts[1]!, cartItemId: 'line-2', qty: 1, price: 300 }],
      customer: null,
      paymentMethod: 'cash',
      isReturnMode: false,
      globalDiscount: 0,
      linkedOriginalDocId: 'DOC-SAL-500',
    };
    heldCartsState = [targetHeld];
    rerender({ held: heldCartsState });

    await act(async () => {
      await result.current.handleQuickSwapHeldCart();
    });

    expect(setLinkedOriginalDocId).toHaveBeenLastCalledWith('DOC-SAL-500');
    await waitFor(() => {
      expect(
        heldCartsState.some(c => c.id === 'SC-902' && c.linkedOriginalDocId === 'DOC-SAL-777')
      ).toBe(true);
    });
  });

  it('[POS-M3 + POS-M4] POSModule hydrates suspended carts on mount/realtime event AND blocks rapid back-to-back scans exceeding stock', async () => {
    const scarceProduct: Product = {
      id: 99,
      name: 'منتج نادر قطعة واحدة',
      barcode: '61399999',
      buyPrice: 100,
      sellPrice: 200,
      shopStock: 1,
      warehouseStock: 0,
      category: 'عام',
      minStock: 1,
    };

    mockListSuspended
      .mockResolvedValueOnce({
        ok: true,
        carts: [
          {
            id: 'SC-MOUNT-1',
            createdAt: new Date().toISOString(),
            cart: [{ ...sampleProducts[0]!, cartItemId: 'sc-line-1', qty: 1, price: 120 }],
            customerId: null,
            paymentMethod: 'cash',
            globalDiscount: 0,
            isReturnMode: false,
            linkedOriginalDocId: 'DOC-SAL-101',
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        carts: [
          {
            id: 'SC-MOUNT-1',
            createdAt: new Date().toISOString(),
            cart: [{ ...sampleProducts[0]!, cartItemId: 'sc-line-1', qty: 1, price: 120 }],
            customerId: null,
            paymentMethod: 'cash',
            globalDiscount: 0,
            isReturnMode: false,
            linkedOriginalDocId: 'DOC-SAL-101',
          },
          {
            id: 'SC-LIVE-2',
            createdAt: new Date().toISOString(),
            cart: [{ ...sampleProducts[1]!, cartItemId: 'sc-line-2', qty: 2, price: 300 }],
            customerId: null,
            paymentMethod: 'cash',
            globalDiscount: 0,
            isReturnMode: false,
            linkedOriginalDocId: 'DOC-SAL-202',
          },
        ],
      });

    useStore.setState({
      products: [scarceProduct, ...sampleProducts],
      customers: [],
      heldCarts: [
        {
          id: 'local_offline_1',
          timestamp: Date.now(),
          cart: [{ ...sampleProducts[0]!, cartItemId: 'local-line-1', qty: 1, price: 120 }],
          customer: null,
        },
      ],
      isTrainingMode: false,
      currentUser: {
        id: 1,
        fullName: 'المدير',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      } as never,
      settings: { allowNegativeStock: false, negativeStockMode: 'off' } as never,
    });

    render(<POSModule allowNegativeStock={false} />);

    // 1. Mount hydration loads SC-MOUNT-1 + preserves local_offline_1 (total badge = 2)
    await waitFor(() => {
      const held = useStore.getState().heldCarts;
      expect(held.some(c => c.id === 'SC-MOUNT-1' && c.linkedOriginalDocId === 'DOC-SAL-101')).toBe(
        true
      );
      expect(held.some(c => c.id === 'local_offline_1')).toBe(true);
    });

    // 2. Realtime 'suspended-carts-updated' refreshes held carts without opening HeldCartsPanel
    await act(async () => {
      window.dispatchEvent(new CustomEvent('suspended-carts-updated'));
    });

    await waitFor(() => {
      const held = useStore.getState().heldCarts;
      expect(held.some(c => c.id === 'SC-LIVE-2' && c.linkedOriginalDocId === 'DOC-SAL-202')).toBe(
        true
      );
      expect(screen.getByTestId('held-carts-badge')).toHaveTextContent('3');
    });

    // 3. Rapid back-to-back phone scans (<10ms apart in same React tick) of 1-stock item must NOT oversell!
    act(() => {
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: { ...scarceProduct, scannedBarcode: scarceProduct.barcode },
        })
      );
      window.dispatchEvent(
        new CustomEvent('phone_scan_barcode', {
          detail: { ...scarceProduct, scannedBarcode: scarceProduct.barcode },
        })
      );
    });

    await waitFor(() => {
      expect(notify.warning).toHaveBeenCalled();
    });
    const cartRow = screen.getByTestId('pos-cart-pane');
    expect(cartRow).toHaveTextContent('منتج نادر قطعة واحدة');
    // Only 1 unit added (200.00 total, never 400.00)
    expect(cartRow).not.toHaveTextContent('400.00');
  });
});
