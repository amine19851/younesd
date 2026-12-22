import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, act, fireEvent, screen } from '@testing-library/react';
import type { Product, Customer, CartItem } from '../../../../shared/types';
import { useCartLogic } from '../hooks/useCartLogic';
import { useStore } from '../../../../store/useStore';

const captured = vi.hoisted(() => ({
  productGridCallbacks: [] as Array<(...args: unknown[]) => unknown>,
  cartPanelProps: [] as Array<{
    updateQty: unknown;
    onOpenCustomerSelect: unknown;
    onOpenDebtPayment: unknown;
    onToggleReturnMode: unknown;
    onConfirmSale: unknown;
    onOpenCheckout: unknown;
    onOpenCashflow: unknown;
    onClearCustomer: unknown;
    onOpenHold: unknown;
  }>,
  latestQuickEditSave: null as null | ((p: Product) => Promise<void> | void),
  latestCustomerAdd: null as null | ((c: Omit<Customer, 'id'>) => Promise<boolean>),
  latestDebtPaymentConfirm: null as
    null | ((customerId: string | number, amount: number, key?: string) => Promise<unknown>),
  isOnlineValue: true,
}));

const {
  mockEnqueue,
  mockCustomersPay,
  mockCustomersCreate,
  mockProductsUpdate,
  mockDbCustomersPut,
  mockNotifyInfo,
  mockNotifyError,
} = vi.hoisted(() => ({
  mockEnqueue: vi.fn().mockResolvedValue(undefined),
  mockCustomersPay: vi.fn(),
  mockCustomersCreate: vi.fn(),
  mockProductsUpdate: vi.fn(),
  mockDbCustomersPut: vi.fn().mockResolvedValue(undefined),
  mockNotifyInfo: vi.fn(),
  mockNotifyError: vi.fn(),
}));

vi.mock('../../../../db/outbox', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../db/outbox')>();
  return {
    ...actual,
    enqueue: mockEnqueue,
    flushOutbox: vi.fn().mockResolvedValue(undefined),
    pendingCount: vi.fn().mockResolvedValue(0),
    usePendingOpsCount: () => 0,
    useUnsentCount: () => 0,
  };
});

vi.mock('../../../../db/database', () => ({
  db: {
    customers: {
      put: mockDbCustomersPut,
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

vi.mock('../../../../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../api/client')>();
  return {
    ...actual,
    ProductsAPI: {
      ...actual.ProductsAPI,
      update: mockProductsUpdate,
    },
    CustomersAPI: {
      ...actual.CustomersAPI,
      pay: mockCustomersPay,
      create: mockCustomersCreate,
    },
    ShiftsAPI: {
      getCurrent: vi.fn().mockResolvedValue({ success: false, shift: null }),
    },
    CartsAPI: {
      suspend: vi.fn().mockResolvedValue({ ok: true }),
      listSuspended: vi.fn().mockResolvedValue({ ok: true, carts: [] }),
    },
    apiFetch: vi.fn().mockResolvedValue({ success: true }),
  };
});

vi.mock('../../../../api/loyaltyPromoApi', () => ({
  LoyaltyAPI: {
    getPolicy: vi.fn().mockResolvedValue({
      loyaltyEnabled: true,
      earnDzdPerPoint: 100,
      redeemDzdPerPoint: 1,
      minRedeemPoints: 10,
    }),
  },
  PromotionsAPI: {
    getActive: vi.fn().mockResolvedValue({ promotions: [] }),
    getTaxPolicy: vi
      .fn()
      .mockResolvedValue({ tvaEnabled: false, taxPercent: 0, tvaMode: 'inclusive' }),
  },
}));

vi.mock('../../../../hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isOnline: captured.isOnlineValue, pendingOps: 0 }),
}));

vi.mock('../../../../shared/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../HeldCartsPanel', () => ({
  default: () => null,
}));

vi.mock('../../Returns', () => ({
  ReturnsScreen: () => null,
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    info: mockNotifyInfo,
    warning: vi.fn(),
    error: mockNotifyError,
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../components/QuickEditProductModal', () => ({
  QuickEditProductModal: ({
    product,
    onClose,
    onSave,
  }: {
    product: Product;
    onClose: () => void;
    onSave: (p: Product) => Promise<void> | void;
  }) => {
    captured.latestQuickEditSave = onSave;
    return (
      <div role="dialog" aria-modal="true" data-testid="mock-quick-edit">
        <button onClick={() => void onSave({ ...product, sellPrice: 250 })}>save-edit</button>
        <button onClick={onClose}>close-edit</button>
      </div>
    );
  },
}));

vi.mock('../components/CustomerSelectModal', () => ({
  CustomerSelectModal: ({
    isOpen,
    onAddCustomer,
  }: {
    isOpen: boolean;
    onAddCustomer: (c: Omit<Customer, 'id'>) => Promise<boolean>;
  }) => {
    captured.latestCustomerAdd = onAddCustomer;
    return isOpen ? <div role="dialog" data-testid="mock-cust-select" /> : null;
  },
}));

vi.mock('../../Customers/components/QuickPaymentModal', () => ({
  QuickPaymentModal: ({
    isOpen,
    onConfirmPayment,
  }: {
    isOpen: boolean;
    onConfirmPayment: (id: string | number, amount: number) => Promise<unknown>;
  }) => {
    captured.latestDebtPaymentConfirm = onConfirmPayment;
    return isOpen ? <div role="dialog" data-testid="mock-debt-pay" /> : null;
  },
}));

vi.mock('../components/ProductGrid', async importOriginal => {
  const actual = await importOriginal<typeof import('../components/ProductGrid')>();
  return {
    ...actual,
    ProductGrid: (props: React.ComponentProps<typeof actual.ProductGrid>) => {
      captured.productGridCallbacks.push(props.onProductSelect as (...args: unknown[]) => unknown);
      return <actual.ProductGrid {...props} />;
    },
  };
});

vi.mock('../components/CartPanel', async importOriginal => {
  const actual = await importOriginal<typeof import('../components/CartPanel')>();
  return {
    ...actual,
    CartPanel: (props: React.ComponentProps<typeof actual.CartPanel>) => {
      captured.cartPanelProps.push({
        updateQty: props.updateQty,
        onOpenCustomerSelect: props.onOpenCustomerSelect,
        onOpenDebtPayment: props.onOpenDebtPayment,
        onToggleReturnMode: props.onToggleReturnMode,
        onConfirmSale: props.onConfirmSale,
        onOpenCheckout: props.onOpenCheckout,
        onOpenCashflow: props.onOpenCashflow,
        onClearCustomer: props.onClearCustomer,
        onOpenHold: props.onOpenHold,
      });
      return <actual.CartPanel {...props} />;
    },
  };
});

import POSModule from '../index';
import { ProductGrid } from '../components/ProductGrid';

function makeProduct(id: number, overrides: Partial<Product> = {}): Product {
  return {
    id,
    name: `منتج ${id}`,
    barcode: `6130000000${String(id).padStart(2, '0')}`,
    buyPrice: 80,
    buyPriceCents: 8000,
    sellPrice: 120,
    sellPriceCents: 12000,
    wholesalePrice: 110,
    wholesalePriceCents: 11000,
    shopStock: 50,
    warehouseStock: 0,
    category: 'عام',
    unitType: 'وحدة',
    minStock: 2,
    ...overrides,
  };
}

describe('Wave 3: P2-POS-01 & P2-OFF-01', () => {
  const originalClientHeightDesc = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientHeight'
  );
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    vi.clearAllMocks();
    captured.productGridCallbacks = [];
    captured.cartPanelProps = [];
    captured.latestQuickEditSave = null;
    captured.latestCustomerAdd = null;
    captured.latestDebtPaymentConfirm = null;
    captured.isOnlineValue = true;
    localStorage.clear();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });

    useStore.setState({
      products: [makeProduct(1), makeProduct(2)],
      customers: [
        {
          id: 10,
          name: 'زبون 10',
          phone: '0550000010',
          debt: 500,
          currentDebt: 500,
          currentDebtCents: 50000,
          creditBalance: 0,
          loyaltyPoints: 0,
          lifetimeValue: 0,
          balance: 0,
          creditLimit: 5000,
          category: 'عادي',
        },
      ],
      currentUser: {
        id: 1,
        fullName: 'المدير',
        role: { id: 1, name: 'admin', permissions: ['*'] },
      },
      settings: { allowNegativeStock: false, autoOpenDrawer: false } as never,
      heldCarts: [],
    });
  });

  afterEach(() => {
    if (originalClientHeightDesc) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeightDesc);
    }
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth });
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('memoizes useCartLogic return object and preserves callback identities across cart scans in POSModule', async () => {
    const { result, rerender } = renderHook(() => useCartLogic());
    const initialRef = result.current;
    rerender();
    expect(result.current).toBe(initialRef);

    await act(async () => {
      render(<POSModule />);
    });
    expect(captured.productGridCallbacks.length).toBeGreaterThanOrEqual(1);
    expect(captured.cartPanelProps.length).toBeGreaterThanOrEqual(1);

    const p1 = makeProduct(1);
    const p2 = makeProduct(2);

    await act(async () => {
      const latestSelect = captured.productGridCallbacks[captured.productGridCallbacks.length - 1]!;
      latestSelect(p1, 1, false);
    });
    await act(async () => {
      const latestSelect = captured.productGridCallbacks[captured.productGridCallbacks.length - 1]!;
      latestSelect(p2, 1, false);
    });

    expect(captured.productGridCallbacks.length).toBeGreaterThanOrEqual(2);
    const firstOnProductSelect = captured.productGridCallbacks[0];
    for (const cb of captured.productGridCallbacks) {
      expect(cb).toBe(firstOnProductSelect);
    }

    const firstCartProps = captured.cartPanelProps[0]!;
    const lastCartProps = captured.cartPanelProps[captured.cartPanelProps.length - 1]!;
    expect(lastCartProps.updateQty).toBe(firstCartProps.updateQty);
    expect(lastCartProps.onOpenCustomerSelect).toBe(firstCartProps.onOpenCustomerSelect);
    expect(lastCartProps.onOpenDebtPayment).toBe(firstCartProps.onOpenDebtPayment);
    expect(lastCartProps.onToggleReturnMode).toBe(firstCartProps.onToggleReturnMode);
    expect(lastCartProps.onConfirmSale).toBe(firstCartProps.onConfirmSale);
    expect(lastCartProps.onOpenCheckout).toBe(firstCartProps.onOpenCheckout);
    expect(lastCartProps.onOpenCashflow).toBe(firstCartProps.onOpenCashflow);
    expect(lastCartProps.onClearCustomer).toBe(firstCartProps.onClearCustomer);
  });

  it('activates row virtualization starting at 24 products (not 51) and returns focus to cart via Cart-First Focus after modal closes', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 600,
    });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({
        width: 900,
        height: 600,
        top: 0,
        left: 0,
        right: 900,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }));

    const originalResizeObserver = global.ResizeObserver;
    global.ResizeObserver = class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb(
          [
            {
              target,
              contentRect: { width: 900, height: 600 } as DOMRectReadOnly,
              borderBoxSize: [
                { inlineSize: 900, blockSize: 600 },
              ] as unknown as ReadonlyArray<ResizeObserverSize>,
              contentBoxSize: [
                { inlineSize: 900, blockSize: 600 },
              ] as unknown as ReadonlyArray<ResizeObserverSize>,
              devicePixelContentBoxSize: [],
            },
          ],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      const products23 = Array.from({ length: 23 }, (_, i) => makeProduct(i + 1));
      const products24 = Array.from({ length: 24 }, (_, i) => makeProduct(i + 1));
      const onReturnFocusToCart = vi.fn();

      const { rerender } = render(
        <>
          <button data-testid="outside-focus-target">outside</button>
          <ProductGrid
            products={products23}
            categories={['عام']}
            cart={[] as CartItem[]}
            onProductSelect={vi.fn()}
            isAnyModalOpen={false}
            onReturnFocusToCart={onReturnFocusToCart}
          />
        </>
      );

      // With 23 items (< 24 threshold), virtualization must remain off (CSS grid class applied)
      const gridCellsBefore = screen.getByTestId('product-grid-cells');
      expect(gridCellsBefore.style.height).toBe('');

      // With 24 items (>= 24 threshold) inside a sized viewport, virtualizer must engage
      rerender(
        <>
          <button data-testid="outside-focus-target">outside</button>
          <ProductGrid
            products={products24}
            categories={['عام']}
            cart={[] as CartItem[]}
            onProductSelect={vi.fn()}
            isAnyModalOpen={true}
            onReturnFocusToCart={onReturnFocusToCart}
          />
        </>
      );

      const gridCellsAt24 = screen.getByTestId('product-grid-cells');
      expect(gridCellsAt24.style.height).not.toBe('');

      // While modal is open, move focus away from #pos-product-search, then close modal
      const outsideBtn = screen.getByTestId('outside-focus-target');
      outsideBtn.focus();
      expect(document.activeElement).toBe(outsideBtn);

      rerender(
        <>
          <button data-testid="outside-focus-target">outside</button>
          <ProductGrid
            products={products24}
            categories={['عام']}
            cart={[] as CartItem[]}
            onProductSelect={vi.fn()}
            isAnyModalOpen={false}
            onReturnFocusToCart={onReturnFocusToCart}
          />
        </>
      );

      const searchInput = document.getElementById('pos-product-search');
      expect(searchInput).not.toBeNull();
      expect(document.activeElement).not.toBe(searchInput);
      expect(onReturnFocusToCart).toHaveBeenCalled();
    } finally {
      rectSpy.mockRestore();
      global.ResizeObserver = originalResizeObserver;
    }
  });

  it('queues offline customer creation and debt payment into Outbox, while rejecting 4xx responses', async () => {
    captured.isOnlineValue = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<POSModule />);
    });

    expect(captured.latestCustomerAdd).not.toBeNull();
    let addOk = false;
    await act(async () => {
      addOk = await captured.latestCustomerAdd!({
        name: 'زبون بدون نت',
        phone: '0551112233',
        debt: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
        balance: 0,
        creditLimit: 1000,
        category: 'عادي',
      });
    });

    expect(addOk).toBe(true);
    expect(mockCustomersCreate).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/customers',
        method: 'POST',
        rollback: expect.objectContaining({
          type: 'customer_create_optimistic',
        }),
      })
    );
    expect(useStore.getState().customers.some(c => c.name === 'زبون بدون نت')).toBe(true);

    // Offline debt payment enqueues and updates customer debt optimistically
    mockEnqueue.mockClear();
    expect(captured.latestDebtPaymentConfirm).not.toBeNull();
    let payRes: unknown;
    await act(async () => {
      payRes = await captured.latestDebtPaymentConfirm!(10, 200);
    });
    expect(payRes).toEqual({
      documentId: expect.stringMatching(/^tmp_pay_/),
    });
    expect(mockCustomersPay).not.toHaveBeenCalled();
    expect(mockEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/customers/10/payment',
        method: 'POST',
        rollback: expect.objectContaining({
          type: 'checkout_optimistic',
        }),
      })
    );
    const updatedC10 = useStore.getState().customers.find(c => c.id === 10);
    expect(updatedC10?.debt).toBe(300);

    // Back online with HTTP 400 validation error: must NOT enqueue to Outbox
    captured.isOnlineValue = true;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    await act(async () => {
      view.rerender(<POSModule />);
    });
    mockEnqueue.mockClear();
    mockCustomersPay.mockRejectedValueOnce(
      Object.assign(new Error('Invalid payment amount'), {
        name: 'AppError',
        status: 400,
      })
    );

    await act(async () => {
      await expect(captured.latestDebtPaymentConfirm!(10, 50)).rejects.toThrow(
        'Invalid payment amount'
      );
    });
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it('queues ProductGrid quick edit into Outbox on transient network failure without queuing 403 errors', async () => {
    render(
      <ProductGrid
        products={[makeProduct(1)]}
        categories={['عام']}
        cart={[]}
        onProductSelect={vi.fn()}
      />
    );

    const editBtn = screen.getByTitle('تعديل سريع');
    fireEvent.click(editBtn);

    mockProductsUpdate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      fireEvent.click(screen.getByText('save-edit'));
    });

    expect(mockEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/products/1',
        method: 'PUT',
        rollback: expect.objectContaining({
          type: 'product_update_optimistic',
        }),
      })
    );
    expect(useStore.getState().products.find(p => p.id === 1)?.sellPrice).toBe(250);

    // Re-open edit and verify HTTP 403 does NOT enqueue
    mockEnqueue.mockClear();
    fireEvent.click(screen.getByTitle('تعديل سريع'));
    mockProductsUpdate.mockRejectedValueOnce(
      Object.assign(new Error('HTTP 403'), {
        name: 'AppError',
        status: 403,
        payload: { error: 'permission denied' },
      })
    );

    await act(async () => {
      fireEvent.click(screen.getByText('save-edit'));
    });

    expect(mockEnqueue).not.toHaveBeenCalled();
    expect(mockNotifyError).toHaveBeenCalled();
  });
});
