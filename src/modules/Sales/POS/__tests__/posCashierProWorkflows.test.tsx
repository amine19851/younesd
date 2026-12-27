import React, { useRef } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ProductGrid } from '../components/ProductGrid';
import { PosGiantTotalBanner } from '../components/PosGiantTotalBanner';
import { PriceCheckModal } from '../components/PriceCheckModal';
import { CheckoutModal } from '../components/CheckoutModal';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { buildMergedHeldCart } from '../utils/stockAvailability';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import CustomerDisplay from '../../../../components/CustomerDisplay';
import type { CartItem, Product } from '../../../../shared/types';
import type { useCartLogic } from '../hooks/useCartLogic';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    name: 'حليب كانديا 1 لتر',
    barcode: '6130001',
    buyPrice: 120,
    sellPrice: 150,
    semiWholesalePrice: 140,
    wholesalePrice: 135,
    shopStock: 50,
    warehouseStock: 100,
    category: 'مشروبات',
    minStock: 5,
  },
  {
    id: 'p2',
    name: 'جبن شيدار بالميزان',
    barcode: '6130002',
    buyPrice: 600,
    sellPrice: 800,
    shopStock: 20,
    warehouseStock: 10,
    category: 'أجبان',
    minStock: 2,
    unitType: 'kilo',
  },
];

describe('Wave 3: POS Cashier Pro Workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('supports 6* latch and inline 4*barcode multiplier in ProductGrid', () => {
    let pending = 1;
    const onProductSelect = vi.fn();
    const onSetPending = vi.fn((q: number) => {
      pending = q;
    });
    const onConsumePending = vi.fn(() => {
      const cur = pending;
      pending = 1;
      return cur;
    });

    render(
      <ProductGrid
        products={sampleProducts}
        categories={['مشروبات', 'أجبان']}
        cart={[]}
        onProductSelect={onProductSelect}
        pendingMultiplier={pending}
        onSetPendingMultiplier={onSetPending}
        onConsumePendingMultiplier={onConsumePending}
      />
    );

    const searchInput = screen.getByPlaceholderText(/ابحث بالاسم/) as HTMLInputElement;

    // 1. Typing "6*" latches pending multiplier and clears the search box
    fireEvent.change(searchInput, { target: { value: '6*' } });
    expect(onSetPending).toHaveBeenCalledWith(6);
    expect(searchInput.value).toBe('');

    // Clicking a normal product consumes the x6 multiplier
    fireEvent.click(screen.getAllByTestId('product-tile')[0]!);
    expect(onProductSelect).toHaveBeenCalledWith(sampleProducts[0], 6, false);

    // 2. Inline "4*6130001" + Enter adds qty=4 immediately
    onProductSelect.mockClear();
    fireEvent.change(searchInput, { target: { value: '4*6130001' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onProductSelect).toHaveBeenCalledWith(sampleProducts[0], 4, false);

    // 3. Clicking a scale product passes isScale=true
    onProductSelect.mockClear();
    fireEvent.click(screen.getAllByTestId('product-tile')[1]!);
    expect(onProductSelect).toHaveBeenCalledWith(sampleProducts[1], 1, true);
  });

  it('computes weight from amount (بالمبلغ دج) in NumpadModal secondaryMode', () => {
    const onConfirm = vi.fn();
    render(
      <NumpadModal
        isOpen={true}
        onClose={vi.fn()}
        onConfirm={onConfirm}
        title="تعديل الوزن (كغ)"
        isPrice={true}
        initialValue={1}
        secondaryMode={{
          label: 'بالمبلغ (دج)',
          primaryLabel: 'الوزن (كغ)',
          unitLabel: 'دج',
          unitPrice: 800,
          presets: [100, 200, 400],
        }}
      />
    );

    // Switch to amount mode
    fireEvent.click(screen.getByTestId('numpad-mode-secondary'));
    // Pick 200 DZD preset -> 200 / 800 = 0.250 kg
    fireEvent.click(screen.getByText('200 دج'));
    expect(screen.getByTestId('numpad-computed-weight')).toHaveTextContent('0.250 كغ');

    fireEvent.click(screen.getByText('تأكيد'));
    expect(onConfirm).toHaveBeenCalledWith(0.25);
  });

  it('PriceCheckModal looks up prices & stock without mutating cart and supports add-to-cart', () => {
    const onAddToCart = vi.fn();
    const onClose = vi.fn();
    render(
      <PriceCheckModal
        isOpen={true}
        onClose={onClose}
        products={sampleProducts}
        onAddToCart={onAddToCart}
      />
    );

    const input = screen.getByTestId('price-check-input');
    fireEvent.change(input, { target: { value: '6130001' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    const result = screen.getByTestId('price-check-result');
    expect(result).toHaveTextContent('حليب كانديا 1 لتر');
    expect(result).toHaveTextContent('150');
    expect(result).toHaveTextContent('140');
    expect(result).toHaveTextContent('135');
    expect(onAddToCart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('price-check-add-btn'));
    expect(onAddToCart).toHaveBeenCalledWith(sampleProducts[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it('displays pending multiplier badge and persistent last-completed-sale change banner in PosGiantTotalBanner', () => {
    const onClearMul = vi.fn();
    const onDismiss = vi.fn();
    render(
      <PosGiantTotalBanner
        cart={[]}
        total={0}
        globalDiscount={0}
        isReturnMode={false}
        lastTouchedItem={null}
        pendingMultiplier={6}
        onClearPendingMultiplier={onClearMul}
        lastCompletedSale={{
          invoiceNumber: 'DOC-SALE-1',
          totalDzd: 350,
          paidDzd: 1000,
          changeDueDzd: 650,
          documentType: 'sale',
          timestamp: Date.now(),
        }}
        onDismissLastCompletedSale={onDismiss}
      />
    );

    expect(screen.getByTestId('pending-multiplier-badge')).toHaveTextContent('المسحة القادمة: ×6');
    expect(screen.getByTestId('last-completed-sale-banner')).toBeInTheDocument();
    expect(screen.getByTestId('last-completed-sale-change')).toHaveTextContent('650');

    fireEvent.click(screen.getByLabelText('إلغاء مضاعف الكمية'));
    expect(onClearMul).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('إخفاء ملخص آخر فاتورة'));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('displays persistent lastCompletedSale change banner on CustomerDisplay when cart is empty', () => {
    let messageHandler: ((event: { data: unknown }) => void) | null = null;
    class MockBroadcastChannel {
      set onmessage(handler: (event: { data: unknown }) => void) {
        messageHandler = handler;
      }
      close = vi.fn();
    }
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

    render(<CustomerDisplay />);
    act(() => {
      messageHandler?.({
        data: {
          cart: [],
          total: 0,
          isReturnMode: false,
          discount: 0,
          lastCompletedSale: {
            invoiceNumber: 'DOC-SALE-9',
            totalDzd: 1200,
            paidDzd: 2000,
            changeDueDzd: 800,
            documentType: 'sale',
            timestamp: Date.now(),
          },
        },
      });
    });

    const card = screen.getByTestId('customer-display-last-sale');
    expect(card).toHaveTextContent('الصرف المتبقي');
    expect(card).toHaveTextContent('800');
  });

  it('preserves negative line signs when merging a mixed exchange held cart', () => {
    const activeCart: CartItem[] = [
      {
        ...sampleProducts[0]!,
        cartItemId: 'c1',
        qty: 2,
        price: 150,
      },
    ];
    const resumedMixed: CartItem[] = [
      {
        ...sampleProducts[0]!,
        cartItemId: 'r1',
        qty: -1,
        price: 150,
      },
      {
        ...sampleProducts[1]!,
        cartItemId: 'r2',
        qty: 1,
        price: 800,
      },
    ];

    const merged = buildMergedHeldCart(activeCart, resumedMixed, false);
    // Negative and positive lines of product p1 must stay separate and retain their signs
    expect(merged).toHaveLength(3);
    expect(merged.find(i => i.qty < 0)?.qty).toBe(-1);
    expect(merged.find(i => i.id === 'p1' && i.qty > 0)?.qty).toBe(2);
    expect(merged.find(i => i.id === 'p2')?.qty).toBe(1);
  });

  it('wires Alt+P, Shift+F8, *, and digit+* shortcuts in usePOSKeyboardShortcuts', () => {
    const setIsPriceCheckOpen = vi.fn();
    const onTriggerActiveQtyEdit = vi.fn();
    const onQuickSwap = vi.fn();
    const onSetPendingMultiplier = vi.fn();

    function Harness() {
      const cartLogicRef = useRef({
        cart: [{ ...sampleProducts[0]!, cartItemId: 'line-1', qty: 1, price: 150 }],
        total: 150,
        paymentMethod: 'cash',
        isReturnMode: false,
        handleUpdateQty: vi.fn(),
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
      const swapRef = useRef<(() => void) | undefined>(onQuickSwap);

      usePOSKeyboardShortcuts({
        cartLogicRef,
        activeCartItemIdRef: activeIdRef,
        isSubmittingRef,
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen: vi.fn(),
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef: confirmRef,
        handleHoldSaleRef: holdRef,
        setIsPriceCheckOpen,
        onTriggerActiveQtyEdit,
        onQuickSwapHeldCartRef: swapRef,
        onSetPendingMultiplier,
      });

      return <div data-testid="shortcut-harness" />;
    }

    render(<Harness />);

    // Alt+P opens PriceCheckModal
    fireEvent.keyDown(window, { key: 'p', altKey: true });
    expect(setIsPriceCheckOpen).toHaveBeenCalledWith(true);

    // Shift+F8 triggers quick held cart swap
    fireEvent.keyDown(window, { key: 'F8', shiftKey: true });
    expect(onQuickSwap).toHaveBeenCalledTimes(1);

    // Standalone '*' triggers active-line quantity numpad
    fireEvent.keyDown(window, { key: '*' });
    expect(onTriggerActiveQtyEdit).toHaveBeenCalledTimes(1);

    // Typing '5' then '*' latches pending multiplier = 5 instead of opening numpad
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '*' });
    expect(onSetPendingMultiplier).toHaveBeenCalledWith(5);
    expect(onTriggerActiveQtyEdit).toHaveBeenCalledTimes(1);
  });

  it('CheckoutModal confirms cleanly with Enter after clicking a cash preset (no button focus trap)', () => {
    const onConfirmSale = vi.fn();
    const setCashReceived = vi.fn();
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={[{ ...sampleProducts[0]!, cartItemId: 'c1', qty: 2, price: 150 }]}
        total={300}
        globalDiscount={0}
        cashReceived={300}
        setCashReceived={setCashReceived}
        cardReceived={0}
        setCardReceived={vi.fn()}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        onConfirmSale={onConfirmSale}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
        setSelectedCustomerId={vi.fn()}
      />
    );

    const presetBtn = screen.getByText(/^500\s*دج$/).closest('button')!;
    fireEvent.mouseDown(presetBtn);
    fireEvent.click(presetBtn);
    expect(setCashReceived).toHaveBeenCalledWith(500);

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onConfirmSale).toHaveBeenCalledTimes(1);
  });
});
