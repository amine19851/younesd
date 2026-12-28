import React, { useRef } from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import '@testing-library/jest-dom';
import { useCheckoutSubmit } from '../hooks/useCheckoutSubmit';
import { CheckoutModal } from '../components/CheckoutModal';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import { PrinterService } from '../../../../core/hardware/printerService';
import type { CartItem, Customer, Product } from '../../../../shared/types';
import type { useCartLogic } from '../hooks/useCartLogic';

const {
  mockCheckout,
  mockEnqueue,
  mockPrintReceipt,
  mockOpenCashDrawer,
  mockNotifyError,
  mockNotifyWarning,
  mockNotifySuccess,
} = vi.hoisted(() => ({
  mockCheckout: vi.fn(),
  mockEnqueue: vi.fn().mockResolvedValue(undefined),
  mockPrintReceipt: vi.fn().mockResolvedValue({ success: true }),
  mockOpenCashDrawer: vi.fn().mockResolvedValue({ success: true }),
  mockNotifyError: vi.fn(),
  mockNotifyWarning: vi.fn(),
  mockNotifySuccess: vi.fn(),
}));

vi.mock('../../../../api/client', () => ({
  PosAPI: {
    checkout: (...args: unknown[]) => mockCheckout(...args),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: (...args: unknown[]) => mockEnqueue(...args),
}));

vi.mock('../../../../core/hardware/printerService', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../core/hardware/printerService')>();
  return {
    ...actual,
    printerService: {
      printReceipt: (...args: unknown[]) => mockPrintReceipt(...args),
      openCashDrawer: (...args: unknown[]) => mockOpenCashDrawer(...args),
    },
  };
});

vi.mock('../../../../shared/notify', () => ({
  notify: {
    error: (...args: unknown[]) => mockNotifyError(...args),
    warning: (...args: unknown[]) => mockNotifyWarning(...args),
    success: (...args: unknown[]) => mockNotifySuccess(...args),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../shared/utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
  },
}));

vi.mock('../../../../store/useStore', () => ({
  useStore: {
    getState: vi.fn(() => ({
      settings: { autoPrintInvoice: true, autoOpenDrawer: true, storeName: 'متجر يونس' },
    })),
  },
}));

const sampleProduct: Product = {
  id: 501,
  name: 'قهوة أرابيكا 250غ',
  barcode: '61300501',
  buyPrice: 400,
  sellPrice: 600,
  shopStock: 10,
  warehouseStock: 0,
  category: 'بقالة',
  minStock: 1,
};

const sampleCartItem: CartItem = {
  ...sampleProduct,
  cartItemId: 'line-501',
  qty: 2,
  price: 600,
};

describe('Wave POS-360-W4 — POS 360° Frontend Contract Matrix', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const buildCheckoutArgs = (overrides: Record<string, unknown> = {}) => {
    const clearCart = vi.fn();
    const setDocuments = vi.fn();
    const setIsCheckoutOpen = vi.fn();
    const onSupervisorPinError = vi.fn();
    const isSubmittingRef = { current: false };

    const args = {
      cartLogic: {
        cart: [sampleCartItem],
        total: 1200,
        subtotal: 1200,
        globalDiscount: 0,
        paymentMethod: 'cash' as const,
        cashReceived: 1200,
        cardReceived: 0,
        isReturnMode: false,
        isExchangeCart: false,
        exchangeSummary: null,
        linkedOriginalDocId: null,
        clearCart,
        setPaymentMethod: vi.fn(),
        setLinkedOriginalDocId: vi.fn(),
      } as unknown as ReturnType<typeof useCartLogic>,
      selectedCustomer: null as Customer | null,
      products: [sampleProduct],
      isTrainingMode: false,
      cashierName: 'كاشير 1',
      cartSessionId: 'session-w4-1',
      isSubmittingRef,
      setIsSubmitting: vi.fn(),
      setDocuments,
      setLedger: vi.fn(),
      setCustomers: vi.fn(),
      upsertProduct: vi.fn(),
      setSelectedCustomerId: vi.fn(),
      setIsCheckoutOpen,
      setResetSignal: vi.fn(),
      setCartSessionId: vi.fn(),
      setShowSuccessToast: vi.fn(),
      isOnline: true,
      onSupervisorPinError,
      ...overrides,
    };

    return { args, clearCart, setDocuments, setIsCheckoutOpen, onSupervisorPinError };
  };

  it('1. Online-first checkout adopts server DOC-SAL ID before printing; 4xx/409 rejects cleanly without clearing cart or queuing Outbox; network drop falls back to Outbox', async () => {
    // 1a. Online success -> calls PosAPI.checkout directly, prints server doc ID, never queues Outbox
    mockCheckout.mockResolvedValueOnce({
      success: true,
      document: {
        id: 'DOC-SAL-SERVER-777',
        type: 'sale',
        amount: 1200,
        amountCents: 120000,
        date: '2026-12-28T12:00:00Z',
        items: [],
      },
    });

    const onlineRun = buildCheckoutArgs({ isOnline: true });
    const { result: resOnline } = renderHook(() => useCheckoutSubmit(onlineRun.args));
    await act(async () => {
      await resOnline.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).not.toHaveBeenCalled();
    expect(onlineRun.clearCart).toHaveBeenCalledTimes(1);
    expect(mockPrintReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceNumber: 'DOC-SAL-SERVER-777' }),
      expect.anything()
    );

    // 1b. Online deterministic 409 rejection -> keeps cart intact, never queues Outbox
    vi.clearAllMocks();
    const conflictErr = Object.assign(new Error('المخزون غير كافٍ'), {
      status: 409,
      code: 'INSUFFICIENT_STOCK',
    });
    mockCheckout.mockRejectedValueOnce(conflictErr);

    const conflictRun = buildCheckoutArgs({ isOnline: true });
    const { result: resConflict } = renderHook(() => useCheckoutSubmit(conflictRun.args));
    await act(async () => {
      await resConflict.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).not.toHaveBeenCalled();
    expect(conflictRun.clearCart).not.toHaveBeenCalled();
    expect(mockNotifyError).toHaveBeenCalled();

    // 1c. Transient network error (status === 0) -> transparently falls back to Outbox enqueue
    vi.clearAllMocks();
    const netErr = Object.assign(new TypeError('Failed to fetch'), { status: 0 });
    mockCheckout.mockRejectedValueOnce(netErr);

    const fallbackRun = buildCheckoutArgs({ isOnline: true });
    const { result: resFallback } = renderHook(() => useCheckoutSubmit(fallbackRun.args));
    await act(async () => {
      await resFallback.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(fallbackRun.clearCart).toHaveBeenCalledTimes(1);
  });

  it('2. 403 INVALID_SUPERVISOR_PIN keeps session intact and surfaces inline retry inside CheckoutModal for negative stock & exchange', async () => {
    const pinErr = Object.assign(new Error('رمز المشرف غير صحيح'), {
      status: 403,
      code: 'INVALID_SUPERVISOR_PIN',
    });
    mockCheckout.mockRejectedValueOnce(pinErr);

    const pinRun = buildCheckoutArgs({ isOnline: true });
    const { result } = renderHook(() => useCheckoutSubmit(pinRun.args));
    await act(async () => {
      await result.current({
        sendWhatsApp: false,
        addChangeToCredit: false,
        supervisorPin: '0000',
      });
    });

    expect(pinRun.onSupervisorPinError).toHaveBeenCalledWith(expect.stringContaining('رمز المشرف'));
    expect(pinRun.clearCart).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();

    // CheckoutModal renders the inline PIN error cleanly and accepts corrected PIN retry
    const onConfirmSale = vi.fn().mockResolvedValue(undefined);
    const onClearPin = vi.fn();
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={[
          { ...sampleCartItem, cartItemId: 'r1', qty: -1, price: 600 },
          { ...sampleCartItem, cartItemId: 's1', qty: 1, price: 600, shopStock: 0 },
        ]}
        total={0}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        cashReceived={0}
        setCashReceived={vi.fn()}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
        onConfirmSale={onConfirmSale}
        isSubmitting={false}
        isExchangeCart={true}
        exchangeSummary={{
          returnTotal: 600,
          saleTotal: 600,
          netDiff: 0,
          returnTotalCents: 60000,
          saleTotalCents: 60000,
          netDiffCents: 0,
          appliedDiscountCents: 0,
        }}
        oversoldItems={[
          {
            productId: 501,
            productName: sampleProduct.name,
            stockBefore: 0,
            requestedQty: 1,
            stockAfter: -1,
            oversoldQty: 1,
            hasMissingCost: false,
          },
        ]}
        requirePinForNegativeStock={true}
        supervisorPinError="رمز المشرف غير صحيح"
        onClearSupervisorPinError={onClearPin}
      />
    );

    expect(screen.getByText('رمز المشرف غير صحيح')).toBeInTheDocument();
    const pinInput = screen.getByLabelText(/رمز المشرف/i);
    fireEvent.change(pinInput, { target: { value: '4826' } });
    expect(onClearPin).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-checkout-btn'));
    });
    expect(onConfirmSale).toHaveBeenCalledWith(expect.objectContaining({ supervisorPin: '4826' }));
  });

  it('3. Scanner burst + Tab-suffix isolation protects multiplier 6* and cart shortcuts end-to-end', () => {
    const onScan = vi.fn();
    const onSetPendingMultiplier = vi.fn();
    const handleUpdateQty = vi.fn();
    let now = 200_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    function MatrixHarness() {
      const cartLogicRef = useRef({
        cart: [sampleCartItem],
        total: 1200,
        paymentMethod: 'cash',
        isReturnMode: false,
        handleUpdateQty,
        removeFromCart: vi.fn(),
        clearCart: vi.fn(),
        setIsReturnMode: vi.fn(),
      } as unknown as ReturnType<typeof useCartLogic> & {
        handleUpdateQty: (id: string, qty: number) => void;
      });
      const activeIdRef = useRef<string | null>('line-501');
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
      });

      return <div data-testid="matrix-harness" />;
    }

    try {
      render(<MatrixHarness />);

      // Fast Tab-suffixed scan must resolve barcode cleanly without leaking to shortcuts
      for (const ch of ['6', '1', '3', '0', '0', '5', '0', '1']) {
        now += 7;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, cancelable: true }));
      }
      now += 7;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
      expect(onScan).toHaveBeenCalledWith('61300501');
      expect(handleUpdateQty).not.toHaveBeenCalled();
      expect(onSetPendingMultiplier).not.toHaveBeenCalled();

      // Human multiplier '6' + '*' after cooldown works cleanly
      now += 700;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '6', cancelable: true }));
      now += 150;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '*', cancelable: true }));
      expect(onSetPendingMultiplier).toHaveBeenCalledWith(6);
    } finally {
      dateSpy.mockRestore();
    }
  });

  it('4. Thermal receipt parity: printBrowser renders TVA, card, credit, remainingDebt & exchange summary accurately', () => {
    const svc = new PrinterService();
    const openDrawerSpy = vi.spyOn(svc, 'openCashDrawer').mockResolvedValue({ success: true });
    let html = '';
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      html = document.getElementById('superpos-browser-print-root')?.innerHTML || '';
    });

    const result = svc.printBrowser(
      {
        documentType: 'exchange',
        invoiceNumber: 'DOC-EX-W4-88',
        items: [
          { name: 'صنف مسترجع', quantity: -1, unitPriceCents: 60000, totalCents: -60000 },
          { name: 'صنف بديل', quantity: 1, unitPriceCents: 100000, totalCents: 100000 },
        ],
        subtotalCents: 40000,
        taxCents: 7600,
        taxPercent: 19,
        totalCents: 47600,
        exchangeReturnTotalCents: 60000,
        exchangeSaleTotalCents: 100000,
        netDiffSignedCents: 40000,
        payments: {
          cashCents: 20000,
          cardCents: 17600,
          creditCents: 10000,
          changeCents: 0,
        },
        remainingDebtCents: 35000,
      },
      {
        storeName: 'متجر يونس',
        autoOpenDrawer: true,
        printerIp: '192.168.1.200',
      }
    );

    expect(result.success).toBe(true);
    expect(html).toContain('الضريبة (19%)');
    expect(html).toContain('المدفوع بالبطاقة');
    expect(html).toContain('المسجل آجل (دين)');
    expect(html).toContain('مجموع الدين المتبقي');
    expect(openDrawerSpy).toHaveBeenCalledTimes(1);
    expect((printSpy as Mock).mock.calls.length).toBe(1);
  });
});
