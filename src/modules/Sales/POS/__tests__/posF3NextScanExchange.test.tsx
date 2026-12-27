import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, renderHook, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useCartLogic } from '../hooks/useCartLogic';
import { CartPanel } from '../components/CartPanel';
import { PosGiantTotalBanner } from '../components/PosGiantTotalBanner';
import { CheckoutModal } from '../components/CheckoutModal';
import { useCheckoutSubmit } from '../hooks/useCheckoutSubmit';
import { buildReceiptEscpos } from '../../../../core/hardware/escpos';
import { PosAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';
import type { CartItem, Customer, Product } from '../../../../shared/types';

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

describe('Wave POS-F3-EXCHANGE — Next-Scan F3 Toggle, Pure-Return Safety, Rounding & Exchange Receipt', () => {
  const prodA: Product = {
    id: 301,
    name: 'حليب كانديا 1 لتر',
    barcode: '613000301',
    buyPrice: 120,
    sellPrice: 150,
    shopStock: 20,
    warehouseStock: 0,
    category: 'ألبان',
    minStock: 2,
  };
  const prodB: Product = {
    id: 302,
    name: 'زيت إيليو 2 لتر',
    barcode: '613000302',
    buyPrice: 320,
    sellPrice: 400,
    shopStock: 20,
    warehouseStock: 0,
    category: 'مواد أساسية',
    minStock: 2,
  };
  const prodC: Product = {
    id: 303,
    name: 'قهوة 250غ',
    barcode: '613000303',
    buyPrice: 200,
    sellPrice: 250,
    shopStock: 20,
    warehouseStock: 0,
    category: 'قهوة وشاي',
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
        autoOpenDrawer: false,
      },
      currentUser: {
        id: 1,
        username: 'admin',
        fullName: 'المدير',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      },
    } as never);
  });

  it('1. F3 -> scan A (-1) -> F3 -> scan B (+1) keeps A negative and computes B - A as unified exchange', () => {
    const { result } = renderHook(() => useCartLogic());

    act(() => {
      result.current.setIsReturnMode(true);
    });
    act(() => {
      result.current.addToCart(prodA, 1);
    });
    expect(result.current.cart).toHaveLength(1);
    expect(result.current.cart[0]?.qty).toBe(-1);

    // Press F3 again to return to normal sale scan mode — MUST NOT flip item A!
    act(() => {
      result.current.setIsReturnMode(false);
    });
    expect(result.current.isReturnMode).toBe(false);
    expect(result.current.cart[0]?.qty).toBe(-1);
    expect(result.current.isPureReturnCart).toBe(true);

    // Scan replacement item B (+1) -> computes 400 - 150 = +250 DZD exchange
    act(() => {
      result.current.addToCart(prodB, 1);
    });
    expect(result.current.isExchangeCart).toBe(true);
    expect(result.current.exchangeSummary).toEqual(
      expect.objectContaining({
        returnTotal: 150,
        saleTotal: 400,
        netDiff: 250,
      })
    );
    expect(result.current.total).toBe(250);
  });

  it('2. Scan B (+1) -> F3 -> scan A (-1) -> F3 -> scan C (+1) preserves all line signs accurately', () => {
    const { result } = renderHook(() => useCartLogic());

    act(() => {
      result.current.addToCart(prodB, 1);
    });
    act(() => {
      result.current.setIsReturnMode(true);
    });
    act(() => {
      result.current.addToCart(prodA, 1);
    });
    act(() => {
      result.current.setIsReturnMode(false);
    });
    act(() => {
      result.current.addToCart(prodC, 1);
    });

    const lineA = result.current.cart.find(c => c.id === prodA.id);
    const lineB = result.current.cart.find(c => c.id === prodB.id);
    const lineC = result.current.cart.find(c => c.id === prodC.id);
    expect(lineA?.qty).toBe(-1);
    expect(lineB?.qty).toBe(1);
    expect(lineC?.qty).toBe(1);
    expect(result.current.isExchangeCart).toBe(true);
    expect(result.current.total).toBe(400 + 250 - 150);
  });

  it('3. Pure-negative cart with isReturnMode=false stays in return UI and applies return customer balance correctly', async () => {
    const pureNegCart: CartItem[] = [{ ...prodA, cartItemId: 'neg-1', price: 150, qty: -2 }];

    render(
      <>
        <PosGiantTotalBanner
          cart={pureNegCart}
          total={-300}
          globalDiscount={0}
          isReturnMode={false}
          lastTouchedItem={pureNegCart[0]!}
        />
        <CartPanel
          cart={pureNegCart}
          total={-300}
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
        />
      </>
    );

    expect(screen.getByTestId('pos-giant-total-banner')).toHaveAttribute(
      'data-theme',
      'return-rose'
    );
    expect(screen.getByTestId('return-refund-cash')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('إتمام الإرجاع');

    // Verify useCheckoutSubmit reduces customer debt on pure return even when isReturnMode is false
    vi.mocked(PosAPI.quickReturn).mockResolvedValueOnce({
      success: true,
      document: { id: 'DOC-RET-900', metadata: { refundMethod: 'credit' } },
    } as never);

    const customer: Customer = {
      id: 99,
      name: 'زبون اختبار',
      phone: '0550000000',
      debt: 500,
      creditBalance: 0,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      creditLimit: 0,
      balance: -500,
    };
    let updatedCustomerState: Customer[] = [customer];
    const setCustomers: React.Dispatch<React.SetStateAction<Customer[]>> = updater => {
      updatedCustomerState =
        typeof updater === 'function' ? updater(updatedCustomerState) : updater;
    };

    const mockCartLogic = {
      cart: pureNegCart,
      total: -300,
      globalDiscount: 0,
      isReturnMode: false,
      isExchangeCart: false,
      exchangeSummary: null,
      paymentMethod: 'credit' as const,
      cashReceived: 0,
      cardReceived: 0,
      creditMarkupPct: 0,
      clearCart: vi.fn(),
      setPaymentMethod: vi.fn(),
    } as never;

    const { result } = renderHook(() =>
      useCheckoutSubmit({
        cartLogic: mockCartLogic,
        selectedCustomer: customer,
        products: [prodA],
        isTrainingMode: false,
        cashierName: 'المدير',
        cartSessionId: 'sess-pure-ret-1',
        isSubmittingRef: { current: false },
        setIsSubmitting: vi.fn(),
        setDocuments: vi.fn(),
        setLedger: vi.fn(),
        setCustomers,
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

    expect(PosAPI.quickReturn).toHaveBeenCalledTimes(1);
    expect(updatedCustomerState[0]?.debt).toBe(200);
  });

  it('4. CheckoutModal uses explicit globalDiscount=0 without inventing phantom rounding discounts on 102 -> 100 DZD', () => {
    const roundingCart: CartItem[] = [{ ...prodA, cartItemId: 'r-1', price: 102, qty: 1 }];
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={roundingCart}
        total={100}
        globalDiscount={0}
        cashReceived={100}
        setCashReceived={vi.fn()}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        onConfirmSale={vi.fn().mockResolvedValue(undefined)}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
      />
    );

    expect(screen.queryByText('الخصم المطبق على الفاتورة:')).not.toBeInTheDocument();
  });

  it('5. Exchange ESC/POS receipt with negative netDiff prints replacement/return totals and refund label', () => {
    const bytes = buildReceiptEscpos(
      {
        documentType: 'exchange',
        refundMethod: 'cash',
        exchangeSaleTotalCents: 15000,
        exchangeReturnTotalCents: 40000,
        netDiffSignedCents: -25000,
        invoiceNumber: 'EXG-1001',
        totalCents: 25000,
        items: [
          { name: prodB.name, quantity: -1, unitPriceCents: 40000, totalCents: -40000 },
          { name: prodA.name, quantity: 1, unitPriceCents: 15000, totalCents: 15000 },
        ],
        payments: { cashCents: 25000, cardCents: 0, creditCents: 0, changeCents: 0 },
      },
      { storeName: 'SuperPOS', paperSize: '80mm', currency: 'DZD' }
    );

    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain('Total Remplacement');
    expect(decoded).toContain('Total Retour');
    expect(decoded).toContain('A REMBOURSER');
    expect(decoded).toContain('Rembourse Especes');
    expect(decoded).not.toContain('Especes / نقداً:');
  });
});
