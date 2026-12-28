import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import POSModule from '../index';
import { CartPanel } from '../components/CartPanel';
import { useStore } from '../../../../store/useStore';
import { PosAPI } from '../../../../api/client';
import type { CartItem, Customer, Product } from '../../../../shared/types';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
    isMuted: false,
    toggleMute: vi.fn().mockReturnValue(true),
  },
}));

vi.mock('../../../../api/client', () => ({
  getApiBase: vi.fn(() => 'http://localhost:3000'),
  getApiToken: vi.fn(() => 'test-token'),
  getAssetUrl: vi.fn((url: string) => url),
  apiFetch: vi.fn(),
  ProductsAPI: { update: vi.fn() },
  CustomersAPI: { fetchAll: vi.fn().mockResolvedValue([]) },
  PosAPI: {
    checkout: vi.fn().mockResolvedValue({
      success: true,
      document: { id: 'DOC-SAL-13B' },
    }),
  },
  CartsAPI: { listSuspended: vi.fn().mockResolvedValue({ carts: [] }) },
  ShiftsAPI: {
    getCurrent: vi.fn().mockResolvedValue({
      shift: {
        id: 'shift-13b',
        cashier: 'Admin',
        openedAt: '2026-11-12T08:00:00Z',
        openingCash: 500000,
      },
    }),
    openShift: vi.fn().mockResolvedValue({}),
    closeShift: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(1),
  useUnsentCount: vi.fn(() => 0),
  getUnsentCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('../../../../db/database', () => ({
  db: {
    outbox: {
      toArray: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    documents: {
      bulkPut: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    },
    ledger: {
      bulkPut: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
    },
    products: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

vi.mock('../../../../hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isOnline: true, pendingOps: 0 }),
}));

vi.mock('../../../../hooks/useBarcodeScanner', () => ({
  useBarcodeScanner: vi.fn(),
}));

vi.mock('../../../../shared/components/BarcodeScannerModal', () => ({
  BarcodeScannerModal: () => null,
}));

vi.mock('../../../../core/hardware/printerService', () => ({
  printerService: {
    printReceipt: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../components/QuickEditProductModal', () => ({
  QuickEditProductModal: () => null,
}));

vi.mock('../components/PosHeaderClock', () => ({
  ClockDisplay: () => null,
}));

const sampleProduct: Product = {
  id: 501,
  name: 'قهوة إسبريسو',
  barcode: '613000000501',
  sellPrice: 450,
  sellPriceCents: 45000,
  buyPrice: 300,
  buyPriceCents: 30000,
  stock: 25,
  shopStock: 25,
  minStock: 2,
  category: 'مشروبات',
  unit: 'علبة',
} as unknown as Product;

const zeroDebtCustomer: Customer = {
  id: 'cust-zero',
  name: 'كريم بلا دين',
  phone: '0550111222',
  debt: 0,
  creditBalance: 0,
  category: 'retail',
} as unknown as Customer;

const indebtedCustomer: Customer = {
  id: 'cust-debt',
  name: 'رشيد مدين',
  phone: '0550333444',
  debt: 1500,
  creditBalance: 0,
  category: 'retail',
} as unknown as Customer;

describe('Wave 13B: POS Checkout Flow & Shortcut Parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useStore.setState(prev => ({
      products: [sampleProduct],
      customers: [zeroDebtCustomer, indebtedCustomer],
      heldCarts: [],
      isTrainingMode: false,
      settings: { ...prev.settings, posEnterCheckoutMode: 'two_step' },
    }));
  });

  it('keeps default payment mode as cash for walk-in and debt=0 customers, matching click and Enter', async () => {
    render(<POSModule />);

    const gridPane = screen.getByTestId('pos-grid-pane');
    await waitFor(() => {
      expect(within(gridPane).getByText('قهوة إسبريسو')).toBeInTheDocument();
    });

    // Add product to cart
    fireEvent.click(within(gridPane).getByText('قهوة إسبريسو'));
    expect(screen.getByTestId('payment-method-cash')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('دفع نقدي فوري');

    // Select a customer with debt = 0 via modal
    fireEvent.click(screen.getByRole('button', { name: 'اختيار زبون عادي (F5)' }));
    fireEvent.click(screen.getByText('كريم بلا دين'));

    // Payment mode MUST stay cash rather than forcing credit
    const cartPane = screen.getByTestId('pos-cart-pane');
    await waitFor(
      () => {
        expect(within(cartPane).getByText('كريم بلا دين')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      },
      { timeout: 3000 }
    );
    expect(screen.getByTestId('payment-method-cash')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('دفع نقدي فوري');

    // Clicking primary button completes cash sale directly via PosAPI.checkout without opening CheckoutModal
    fireEvent.click(screen.getByTestId('checkout-btn'));
    await waitFor(() => {
      expect(PosAPI.checkout).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Add item again: in default two_step mode, first Enter opens CheckoutModal pre-filled with 450, second Enter confirms!
    fireEvent.click(within(gridPane).getByText('قهوة إسبريسو'));
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect((screen.getByTestId('checkout-cash-input') as HTMLInputElement).value).toBe('450');
    });
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(() => {
      expect(PosAPI.checkout).toHaveBeenCalledTimes(2);
    });

    // When posEnterCheckoutMode is configured to 'instant', single Enter completes cash sale directly
    act(() => {
      useStore.setState(prev => ({
        settings: { ...prev.settings, posEnterCheckoutMode: 'instant' },
      }));
    });
    fireEvent.click(within(gridPane).getByText('قهوة إسبريسو'));
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(PosAPI.checkout).toHaveBeenCalledTimes(3);
    });
  }, 25000);

  it('keeps cash default for debt>0 customers until cashier picks credit/detailed, and opens CheckoutModal on F4', async () => {
    render(<POSModule />);

    const gridPane = screen.getByTestId('pos-grid-pane');
    await waitFor(() => {
      expect(within(gridPane).getByText('قهوة إسبريسو')).toBeInTheDocument();
    });

    fireEvent.click(within(gridPane).getByText('قهوة إسبريسو'));

    // Pick customer with existing debt > 0
    fireEvent.click(screen.getByRole('button', { name: 'اختيار زبون عادي (F5)' }));
    fireEvent.click(screen.getByText('رشيد مدين'));

    const cartPane = screen.getByTestId('pos-cart-pane');
    await waitFor(
      () => {
        expect(within(cartPane).getByText('رشيد مدين')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      },
      { timeout: 3000 }
    );
    expect(screen.getByTestId('payment-method-cash')).toHaveAttribute('aria-pressed', 'true');

    // Explicitly switch to credit -> primary button and Enter both open CheckoutModal
    fireEvent.click(screen.getByTestId('payment-method-credit'));
    expect(screen.getByTestId('payment-method-credit')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('تسجيل بيع آجل');

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    // Close modal, switch back to cash, and confirm F4 opens CheckoutModal cleanly
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('payment-method-cash'));
    fireEvent.keyDown(document.body, { key: 'F4' });
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  }, 25000);

  it('renders identical CartPanel primary action routing across walk-in, credit, split, and return modes', () => {
    const onConfirmSale = vi.fn();
    const onOpenCheckout = vi.fn();
    const setPaymentMethod = vi.fn();
    const cart: CartItem[] = [
      {
        cartItemId: 'ci-1',
        id: 501,
        name: 'قهوة إسبريسو',
        price: 450,
        qty: 1,
        isScale: false,
      } as unknown as CartItem,
    ];

    const baseProps = {
      cart,
      total: 450,
      itemCount: 1,
      updateQty: vi.fn(),
      updatePrice: vi.fn(),
      removeFromCart: vi.fn(),
      selectedCustomer: null,
      onClearCustomer: vi.fn(),
      onOpenCustomerSelect: vi.fn(),
      paymentMethod: 'cash' as const,
      setPaymentMethod,
      onConfirmSale,
      onOpenCheckout,
      onOpenHold: vi.fn(),
      clearCart: vi.fn(),
      globalDiscount: 0,
      setGlobalDiscount: vi.fn(),
      activeCartItemId: null,
      setActiveCartItemId: vi.fn(),
      onOpenCashflow: vi.fn(),
      reorderCart: vi.fn(),
      isReturnMode: false,
    };

    const { rerender } = render(<CartPanel {...baseProps} />);
    fireEvent.click(screen.getByTestId('checkout-btn'));
    expect(onConfirmSale).toHaveBeenCalledTimes(1);
    expect(onOpenCheckout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('payment-method-detailed'));
    expect(onOpenCheckout).toHaveBeenCalledTimes(1);

    // Debt > 0 customer in cash mode STILL executes cash sale cleanly when cash is active
    rerender(<CartPanel {...baseProps} selectedCustomer={indebtedCustomer} paymentMethod="cash" />);
    fireEvent.click(screen.getByTestId('checkout-btn'));
    expect(onConfirmSale).toHaveBeenCalledTimes(2);

    // Split mode opens detailed checkout
    rerender(
      <CartPanel {...baseProps} selectedCustomer={indebtedCustomer} paymentMethod="split" />
    );
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('دفع مفصّل / مختلط');
    fireEvent.click(screen.getByTestId('checkout-btn'));
    expect(onOpenCheckout).toHaveBeenCalledTimes(2);

    // Return mode shows cash/credit refund selectors (hiding sale quick payment bar) and confirms return cleanly
    rerender(<CartPanel {...baseProps} isReturnMode={true} />);
    expect(screen.queryByTestId('payment-method-cash')).not.toBeInTheDocument();
    expect(screen.getByTestId('return-refund-cash')).toBeInTheDocument();
    expect(screen.getByTestId('return-refund-credit')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-btn')).toHaveTextContent('إتمام الإرجاع');
    fireEvent.click(screen.getByTestId('checkout-btn'));
    expect(onConfirmSale).toHaveBeenCalledTimes(3);
  });
});
