import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useCartLogic } from '../hooks/useCartLogic';
import { CartPanel } from '../components/CartPanel';
import { CheckoutModal } from '../components/CheckoutModal';
import { useCheckoutSubmit } from '../hooks/useCheckoutSubmit';
import { PosAPI, CustomersAPI } from '../../../../api/client';
import { printerService } from '../../../../core/hardware/printerService';
import { useStore } from '../../../../store/useStore';
import type { CartItem, Product } from '../../../../shared/types';

vi.mock('../../../../api/client', () => ({
  PosAPI: {
    checkout: vi.fn(),
    quickReturn: vi.fn(),
    exchange: vi.fn(),
  },
  CustomersAPI: {
    getById: vi.fn(),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../core/hardware/printerService', () => ({
  printerService: {
    printReceipt: vi.fn().mockResolvedValue({ success: true, mode: 'browser' }),
    openCashDrawer: vi.fn().mockResolvedValue({ success: true }),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../shared/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('Wave POS-TX-2 — Mixed-Cart Unified Exchange UI, Hook & Submission', () => {
  const prodA: Product = {
    id: 201,
    name: 'قميص أزرق',
    barcode: '613000201',
    buyPrice: 700,
    sellPrice: 1000,
    shopStock: 10,
    warehouseStock: 0,
    category: 'ملابس',
    minStock: 2,
  };
  const prodB: Product = {
    id: 202,
    name: 'قميص أسود',
    barcode: '613000202',
    buyPrice: 900,
    sellPrice: 1500,
    shopStock: 10,
    warehouseStock: 0,
    category: 'ملابس',
    minStock: 2,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useStore.setState({
      settings: {
        requirePinForVoid: false,
        quickReturnMaxCashDzd: 2000,
        autoPrintInvoice: false,
        autoOpenDrawer: true,
      },
      currentUser: {
        id: 1,
        username: 'admin',
        fullName: 'المدير',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      },
    } as never);
  });

  it('toggles a single cart line into return via toggleItemReturnSign and computes exchangeSummary', () => {
    const { result } = renderHook(() => useCartLogic());

    act(() => {
      result.current.addToCart(prodA, 1);
      result.current.addToCart(prodB, 1);
    });
    expect(result.current.isExchangeCart).toBe(false);

    const lineA = result.current.cart.find(c => c.id === prodA.id)!;
    act(() => {
      result.current.toggleItemReturnSign(lineA.cartItemId);
    });

    expect(result.current.isExchangeCart).toBe(true);
    expect(result.current.exchangeSummary).toEqual(
      expect.objectContaining({
        returnTotal: 1000,
        saleTotal: 1500,
        netDiff: 500,
      })
    );
    expect(result.current.total).toBe(500);
  });

  it('renders cart-exchange-banner and allows confirming equal exchange (0 DZD) in CheckoutModal', async () => {
    const mixedCart: CartItem[] = [
      { ...prodA, cartItemId: 'c1', price: 1000, qty: -1 },
      { ...prodB, cartItemId: 'c2', price: 1000, qty: 1 },
    ];
    const summary = {
      returnTotal: 1000,
      saleTotal: 1000,
      netDiff: 0,
      returnTotalCents: 100000,
      saleTotalCents: 100000,
      netDiffCents: 0,
      appliedDiscountCents: 0,
    };

    const toggleReturn = vi.fn();
    render(
      <CartPanel
        cart={mixedCart}
        total={0}
        itemCount={2}
        updateQty={vi.fn()}
        updatePrice={vi.fn()}
        removeFromCart={vi.fn()}
        selectedCustomer={null}
        onClearCustomer={vi.fn()}
        onOpenCustomerSelect={vi.fn()}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        onConfirmSale={vi.fn()}
        onOpenCheckout={vi.fn()}
        onOpenHold={vi.fn()}
        clearCart={vi.fn()}
        globalDiscount={0}
        setGlobalDiscount={vi.fn()}
        activeCartItemId={null}
        setActiveCartItemId={vi.fn()}
        onOpenCashflow={vi.fn()}
        reorderCart={vi.fn()}
        isReturnMode={false}
        toggleItemReturnSign={toggleReturn}
        isExchangeCart={true}
        exchangeSummary={summary}
      />
    );

    expect(screen.getByTestId('cart-exchange-banner')).toHaveTextContent('استبدال متكافئ 0 دج');
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('إتمام الاستبدال الموحّد');

    fireEvent.click(screen.getAllByTestId('toggle-line-return')[0]!);
    expect(toggleReturn).toHaveBeenCalledWith('c1');

    const onConfirmSale = vi.fn().mockResolvedValue(undefined);
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={mixedCart}
        total={0}
        cashReceived={0}
        setCashReceived={vi.fn()}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        onConfirmSale={onConfirmSale}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
        isExchangeCart={true}
        exchangeSummary={summary}
      />
    );

    const confirmBtn = screen.getByRole('button', {
      name: /تأكيد الاستبدال وطباعة وصل الاستبدال/i,
    });
    expect(confirmBtn).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(confirmBtn);
    });
    expect(onConfirmSale).toHaveBeenCalledTimes(1);
  });

  it('submits mixed exchange synchronously via PosAPI.exchange and skips cash drawer on 0 DZD equal exchange', async () => {
    (PosAPI.exchange as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      exchangeGroupId: 'EXG-1',
      returnDocument: { id: 'DOC-RET-1', type: 'return', amount: 1000, amountCents: 100000 },
      saleDocument: { id: 'DOC-SAL-1', type: 'sale', amount: 1000, amountCents: 100000 },
      products: [
        { ...prodA, shopStock: 11 },
        { ...prodB, shopStock: 9 },
      ],
      netDiffCents: 0,
      changeDueCents: 0,
      refundMethod: null,
    });
    (CustomersAPI.getById as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const clearCart = vi.fn();
    const mixedCart: CartItem[] = [
      { ...prodA, cartItemId: 'c1', price: 1000, qty: -1 },
      { ...prodB, cartItemId: 'c2', price: 1000, qty: 1 },
    ];
    const { result } = renderHook(() =>
      useCheckoutSubmit({
        cartLogic: {
          cart: mixedCart,
          total: 0,
          globalDiscount: 0,
          paymentMethod: 'cash',
          setPaymentMethod: vi.fn(),
          cashReceived: 0,
          cardReceived: 0,
          creditMarkupPct: 0,
          isReturnMode: false,
          isExchangeCart: true,
          linkedOriginalDocId: 'DOC-SAL-ORIG',
          exchangeSummary: {
            returnTotal: 1000,
            saleTotal: 1000,
            netDiff: 0,
            returnTotalCents: 100000,
            saleTotalCents: 100000,
            netDiffCents: 0,
            appliedDiscountCents: 0,
          },
          clearCart,
        } as never,
        selectedCustomer: null,
        products: [prodA, prodB],
        isTrainingMode: false,
        cashierName: 'المدير',
        cartSessionId: 'idem-exg-ui-1',
        isSubmittingRef: { current: false },
        setIsSubmitting: vi.fn(),
        setDocuments: vi.fn(),
        setLedger: vi.fn(),
        setCustomers: vi.fn(),
        upsertProduct: vi.fn(),
        setSelectedCustomerId: vi.fn(),
        setIsCheckoutOpen: vi.fn(),
        setResetSignal: vi.fn(),
        setCartSessionId: vi.fn(),
        setShowSuccessToast: vi.fn(),
        isOnline: true,
      })
    );

    await act(async () => {
      await result.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(PosAPI.exchange).toHaveBeenCalledTimes(1);
    expect(PosAPI.exchange).toHaveBeenCalledWith(
      expect.objectContaining({
        originalDocId: 'DOC-SAL-ORIG',
        idempotencyKey: 'idem-exg-ui-1',
        returnCart: [expect.objectContaining({ id: 201, qty: 1 })],
        saleCart: [expect.objectContaining({ id: 202, qty: 1 })],
      })
    );
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(printerService.openCashDrawer).not.toHaveBeenCalled();
  });
});
