import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CartPanel } from '../components/CartPanel';
import { useCheckoutSubmit } from '../hooks/useCheckoutSubmit';
import { buildReceiptEscpos, ESC_COMMANDS } from '../../../../core/hardware/escpos';
import { PosAPI } from '../../../../api/client';
import { enqueue } from '../../../../db/outbox';
import { printerService } from '../../../../core/hardware/printerService';
import { useStore } from '../../../../store/useStore';
import type { CartItem, Customer, Product } from '../../../../shared/types';

vi.mock('../../../../api/client', () => ({
  PosAPI: {
    checkout: vi.fn(),
    quickReturn: vi.fn(),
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

describe('Wave POS-TX-1 — Synchronous Quick Return, Refund Method Selection & Return Hardware', () => {
  const sampleProduct: Product = {
    id: 101,
    name: 'زيت إيليو 5 لتر',
    barcode: '613000101',
    buyPrice: 550,
    sellPrice: 650,
    shopStock: 10,
    warehouseStock: 0,
    category: 'زيوت',
    minStock: 2,
  };

  const sampleCustomer: Customer = {
    id: 55,
    name: 'زبون اختباري',
    phone: '0550123456',
    debt: 0,
    balance: 0,
    lifetimeValue: 0,
    creditBalance: 0,
    creditLimit: 50000,
    loyaltyPoints: 0,
  };

  const makeReturnCartItem = (qty = -1, price = 650): CartItem => ({
    ...sampleProduct,
    cartItemId: 'ret-line-1',
    price,
    qty,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: {
        requirePinForVoid: false,
        quickReturnMaxCashDzd: 2000,
        autoPrintInvoice: false,
        autoOpenDrawer: true,
      },
      currentUser: {
        id: 2,
        username: 'cashier1',
        fullName: 'كاشير 1',
        role: { id: 3, name: 'cashier', permissions: [] },
      },
    } as never);
  });

  it('sends quick return synchronously via PosAPI.quickReturn and NEVER enqueues to Outbox or clears cart when server rejects with daily limit 403', async () => {
    (PosAPI.quickReturn as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      status: 403,
      payload: {
        code: 'QUICK_RETURN_DAILY_LIMIT_EXCEEDED',
        error: 'تجاوزت السقف اليومي للمرتجعات النقدية السريعة للكاشير (6000 دج)',
      },
    });

    const clearCart = vi.fn();
    const setIsCheckoutOpen = vi.fn();
    const onSupervisorPinError = vi.fn();
    const isSubmittingRef = { current: false };

    const { result } = renderHook(() =>
      useCheckoutSubmit({
        cartLogic: {
          cart: [makeReturnCartItem(-1, 650)],
          total: -650,
          globalDiscount: 0,
          paymentMethod: 'cash',
          setPaymentMethod: vi.fn(),
          cashReceived: 0,
          cardReceived: 0,
          creditMarkupPct: 0,
          isReturnMode: true,
          clearCart,
        } as never,
        selectedCustomer: null,
        products: [sampleProduct],
        isTrainingMode: false,
        cashierName: 'كاشير 1',
        cartSessionId: 'idem-tx1-1',
        isSubmittingRef,
        setIsSubmitting: vi.fn(),
        setDocuments: vi.fn(),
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
      })
    );

    await act(async () => {
      await result.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(PosAPI.quickReturn).toHaveBeenCalledTimes(1);
    expect(enqueue).not.toHaveBeenCalled();
    expect(clearCart).not.toHaveBeenCalled();
    expect(printerService.openCashDrawer).not.toHaveBeenCalled();
    expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);
    expect(onSupervisorPinError).toHaveBeenCalledWith(expect.stringContaining('السقف اليومي'));
  });

  it('opens cash drawer automatically on confirmed cash quick return and skips drawer on credit refund', async () => {
    (PosAPI.quickReturn as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      document: { id: 'DOC-RET-SYNC-1', metadata: { refundMethod: 'cash' } },
      products: [{ ...sampleProduct, shopStock: 11 }],
    });

    const clearCart = vi.fn();
    const { result } = renderHook(() =>
      useCheckoutSubmit({
        cartLogic: {
          cart: [makeReturnCartItem(-1, 650)],
          total: -650,
          globalDiscount: 0,
          paymentMethod: 'cash',
          setPaymentMethod: vi.fn(),
          cashReceived: 0,
          cardReceived: 0,
          creditMarkupPct: 0,
          isReturnMode: true,
          clearCart,
        } as never,
        selectedCustomer: null,
        products: [sampleProduct],
        isTrainingMode: false,
        cashierName: 'كاشير 1',
        cartSessionId: 'idem-tx1-cash',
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

    expect(PosAPI.quickReturn).toHaveBeenCalledTimes(1);
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(printerService.openCashDrawer).toHaveBeenCalledTimes(1);

    // Credit return should NOT kick cash drawer
    vi.clearAllMocks();
    (PosAPI.quickReturn as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      document: { id: 'DOC-RET-SYNC-2', metadata: { refundMethod: 'credit' } },
    });

    const { result: creditRes } = renderHook(() =>
      useCheckoutSubmit({
        cartLogic: {
          cart: [makeReturnCartItem(-1, 650)],
          total: -650,
          globalDiscount: 0,
          paymentMethod: 'credit',
          setPaymentMethod: vi.fn(),
          cashReceived: 0,
          cardReceived: 0,
          creditMarkupPct: 0,
          isReturnMode: true,
          clearCart: vi.fn(),
        } as never,
        selectedCustomer: sampleCustomer,
        products: [sampleProduct],
        isTrainingMode: false,
        cashierName: 'كاشير 1',
        cartSessionId: 'idem-tx1-credit',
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
      await creditRes.current({ sendWhatsApp: false, addChangeToCredit: false });
    });

    expect(PosAPI.quickReturn).toHaveBeenCalledWith(
      expect.objectContaining({ refundMethod: 'credit', customerId: 55 })
    );
    expect(printerService.openCashDrawer).not.toHaveBeenCalled();
  });

  it('CartPanel exposes cash/credit refund selectors in return mode without forcing cash on confirm', () => {
    const setPaymentMethod = vi.fn();
    const onConfirmSale = vi.fn();
    const onOpenCustomerSelect = vi.fn();

    render(
      <CartPanel
        cart={[makeReturnCartItem(-1, 650)]}
        activeCartItemId="ret-line-1"
        setActiveCartItemId={vi.fn()}
        selectedCustomer={sampleCustomer}
        onClearCustomer={vi.fn()}
        onOpenCustomerSelect={onOpenCustomerSelect}
        onOpenCheckout={vi.fn()}
        onConfirmSale={onConfirmSale}
        onOpenHold={vi.fn()}
        onOpenCashflow={vi.fn()}
        itemCount={1}
        clearCart={vi.fn()}
        removeFromCart={vi.fn()}
        updateQty={vi.fn()}
        updatePrice={vi.fn()}
        toggleItemPriceMode={vi.fn()}
        total={-650}
        globalDiscount={0}
        setGlobalDiscount={vi.fn()}
        paymentMethod="credit"
        setPaymentMethod={setPaymentMethod}
        reorderCart={vi.fn()}
        isReturnMode={true}
      />
    );

    expect(screen.getByTestId('return-refund-cash')).toBeInTheDocument();
    expect(screen.getByTestId('return-refund-credit')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('checkout-btn'));
    expect(setPaymentMethod).not.toHaveBeenCalledWith('cash');
    expect(onConfirmSale).toHaveBeenCalledTimes(1);
  });

  it('buildReceiptEscpos prints BON DE RETOUR header and emits drawer kick for cash return', () => {
    const bytes = buildReceiptEscpos(
      {
        documentType: 'return',
        refundMethod: 'cash',
        invoiceNumber: 'DOC-RET-99',
        items: [{ name: 'زيت 5 لتر', quantity: 1, unitPriceCents: 65000, totalCents: 65000 }],
        totalCents: 65000,
        payments: { cashCents: 65000 },
      },
      { storeName: 'SuperPOS', autoOpenDrawer: true, paperSize: '80mm' }
    );
    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain('وصل إرجاع مبيعات / BON DE RETOUR');
    expect(decoded).toContain('TOTAL RETOUR / إجمالي المرتجع:');

    // Verify ESC/POS drawer kick sequence is present
    const kick = ESC_COMMANDS.DRAWER_KICK_PIN2;
    let foundKick = false;
    for (let i = 0; i <= bytes.length - kick.length; i++) {
      if (kick.every((b, j) => bytes[i + j] === b)) {
        foundKick = true;
        break;
      }
    }
    expect(foundKick).toBe(true);
  });
});
