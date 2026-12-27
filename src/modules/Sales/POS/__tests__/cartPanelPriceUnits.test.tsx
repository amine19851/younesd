import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { CartPanel } from '../components/CartPanel';
import { useCartLogic } from '../hooks/useCartLogic';
import type { CartItem, Product } from '../../../../shared/types';
import { notify } from '../../../../shared/notify';

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

const createMockItem = (overrides?: Partial<CartItem>): CartItem => ({
  id: 1,
  cartItemId: 'item_1',
  barcode: '123456789',
  name: 'Test Product',
  category: 'General',
  shopStock: 10,
  warehouseStock: 0,
  minStock: 1,
  buyPrice: 200,
  sellPrice: 300,
  price: 300,
  qty: 1,
  ...overrides,
});

const clickKeypad = (key: string) => {
  const modal = document.querySelector('[dir="rtl"].fixed') || document.body;
  const buttons = Array.from(modal.querySelectorAll('button'));
  const btn = buttons.find(b => b.textContent?.trim() === key);
  if (!btn) throw new Error(`Keypad button "${key}" not found in modal`);
  fireEvent.click(btn);
};

const renderCartPanel = (props?: Partial<React.ComponentProps<typeof CartPanel>>) => {
  const defaultItem = createMockItem();
  const defaultProps: React.ComponentProps<typeof CartPanel> = {
    cart: [defaultItem],
    total: 300,
    itemCount: 1,
    updateQty: vi.fn(),
    updatePrice: vi.fn(),
    removeFromCart: vi.fn(),
    selectedCustomer: null,
    onClearCustomer: vi.fn(),
    onOpenCustomerSelect: vi.fn(),
    paymentMethod: 'cash',
    setPaymentMethod: vi.fn(),
    onConfirmSale: vi.fn(),
    onOpenCheckout: vi.fn(),
    onOpenHold: vi.fn(),
    clearCart: vi.fn(),
    globalDiscount: 0,
    setGlobalDiscount: vi.fn(),
    activeCartItemId: null,
    setActiveCartItemId: vi.fn(),
    onOpenCashflow: vi.fn(),
    reorderCart: vi.fn(),
    isReturnMode: false,
    ...props,
  };
  return { ...render(<CartPanel {...defaultProps} />), props: defaultProps };
};

describe('POS Cart Price and Discount Units (Q-68)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('a) open the price modal: initial value is 300 (not 3)', () => {
    const { container } = renderCartPanel();
    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));
    expect(screen.getByText('تعديل السعر (دج)')).toBeTruthy();
    const modalDisplay = container.querySelector('[data-testid="numpad-display"]');
    expect(modalDisplay).not.toBeNull();
    expect(modalDisplay?.textContent).toBe('300');
  });

  it('b) enter 350, confirm: updatePrice called once with (cartItemId, 350)', () => {
    const updatePrice = vi.fn();
    renderCartPanel({ updatePrice });
    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));

    clickKeypad('C');
    clickKeypad('3');
    clickKeypad('5');
    clickKeypad('0');
    clickKeypad('تأكيد');

    expect(updatePrice).toHaveBeenCalledTimes(1);
    expect(updatePrice).toHaveBeenCalledWith('item_1', 350);
  });

  it('c) enter 150 (below buyPrice 200): warning shown, updatePrice NOT called', () => {
    const updatePrice = vi.fn();
    renderCartPanel({ updatePrice });
    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));

    clickKeypad('C');
    clickKeypad('1');
    clickKeypad('5');
    clickKeypad('0');
    clickKeypad('تأكيد');

    expect(notify.warning).toHaveBeenCalledWith(expect.stringContaining('أقل من سعر الشراء'));
    expect(updatePrice).not.toHaveBeenCalled();
  });

  it('d) enter 250: updatePrice called with 250', () => {
    const updatePrice = vi.fn();
    renderCartPanel({ updatePrice });
    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));

    clickKeypad('C');
    clickKeypad('2');
    clickKeypad('5');
    clickKeypad('0');
    clickKeypad('تأكيد');

    expect(updatePrice).toHaveBeenCalledWith('item_1', 250);
  });

  it('e) enter 12.5 on an item with price 10, buyPrice 5: updatePrice called with 12.5', () => {
    const updatePrice = vi.fn();
    const item = createMockItem({ price: 10, buyPrice: 5, sellPrice: 10 });
    renderCartPanel({ cart: [item], updatePrice });
    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));

    clickKeypad('C');
    clickKeypad('1');
    clickKeypad('2');
    clickKeypad('.');
    clickKeypad('5');
    clickKeypad('تأكيد');

    expect(updatePrice).toHaveBeenCalledWith('item_1', 12.5);
  });

  it('f) integration: real useCartLogic hook + CartPanel; add product 300, edit price 350 -> total shows 350', () => {
    function IntegrationHarness() {
      const cartLogic = useCartLogic();
      return (
        <div>
          <button
            onClick={() =>
              cartLogic.addToCart({
                id: 1,
                barcode: '123456789',
                name: 'Product 1',
                sellPrice: 300,
                buyPrice: 200,
                shopStock: 10,
                warehouseStock: 0,
                minStock: 1,
                category: 'General',
              } as Product)
            }
          >
            Add Product
          </button>
          <CartPanel
            cart={cartLogic.cart}
            total={cartLogic.total}
            itemCount={cartLogic.itemCount}
            updateQty={cartLogic.updateQty}
            updatePrice={cartLogic.updatePrice}
            removeFromCart={cartLogic.removeFromCart}
            selectedCustomer={null}
            onClearCustomer={() => {}}
            onOpenCustomerSelect={() => {}}
            paymentMethod={cartLogic.paymentMethod}
            setPaymentMethod={cartLogic.setPaymentMethod}
            onConfirmSale={() => {}}
            onOpenCheckout={() => {}}
            onOpenHold={() => {}}
            clearCart={cartLogic.clearCart}
            globalDiscount={cartLogic.globalDiscount}
            setGlobalDiscount={cartLogic.setGlobalDiscount}
            activeCartItemId={null}
            setActiveCartItemId={() => {}}
            onOpenCashflow={() => {}}
            reorderCart={cartLogic.reorderCart}
            isReturnMode={cartLogic.isReturnMode}
          />
        </div>
      );
    }

    render(<IntegrationHarness />);
    fireEvent.click(screen.getByText('Add Product'));

    fireEvent.click(screen.getByTitle('تعديل السعر الفردي'));
    clickKeypad('C');
    clickKeypad('3');
    clickKeypad('5');
    clickKeypad('0');
    clickKeypad('تأكيد');

    const totalLabel = screen.getByText('المجموع الكلي:');
    const totalContainer = totalLabel.nextElementSibling;
    expect(totalContainer?.textContent).toContain('350');
    expect(totalContainer?.textContent).not.toContain('35 000');
    expect(totalContainer?.textContent).not.toContain('35000');
  });

  it('g) discount measurement: real useCartLogic hook + CartPanel; enter discount 10 on 300 DZD -> total is 290', () => {
    function DiscountHarness() {
      const cartLogic = useCartLogic();
      return (
        <div>
          <button
            onClick={() =>
              cartLogic.addToCart({
                id: 1,
                barcode: '123456789',
                name: 'Product 1',
                sellPrice: 300,
                buyPrice: 100,
                shopStock: 10,
                warehouseStock: 0,
                minStock: 1,
                category: 'General',
              } as Product)
            }
          >
            Add Product
          </button>
          <CartPanel
            cart={cartLogic.cart}
            total={cartLogic.total}
            itemCount={cartLogic.itemCount}
            updateQty={cartLogic.updateQty}
            updatePrice={cartLogic.updatePrice}
            removeFromCart={cartLogic.removeFromCart}
            selectedCustomer={null}
            onClearCustomer={() => {}}
            onOpenCustomerSelect={() => {}}
            paymentMethod={cartLogic.paymentMethod}
            setPaymentMethod={cartLogic.setPaymentMethod}
            onConfirmSale={() => {}}
            onOpenCheckout={() => {}}
            onOpenHold={() => {}}
            clearCart={cartLogic.clearCart}
            globalDiscount={cartLogic.globalDiscount}
            setGlobalDiscount={cartLogic.setGlobalDiscount}
            activeCartItemId={null}
            setActiveCartItemId={() => {}}
            onOpenCashflow={() => {}}
            reorderCart={cartLogic.reorderCart}
            isReturnMode={cartLogic.isReturnMode}
          />
        </div>
      );
    }

    render(<DiscountHarness />);
    fireEvent.click(screen.getByText('Add Product'));

    fireEvent.click(screen.getByTitle('إضافة خصم على الفاتورة (F6)'));
    expect(screen.getByText('تعديل الخصم (دج)')).toBeTruthy();

    clickKeypad('C');
    clickKeypad('1');
    clickKeypad('0');
    clickKeypad('تأكيد');

    const totalLabel = screen.getByText('المجموع الكلي:');
    const totalContainer = totalLabel.nextElementSibling;
    console.log('MEASURED_DISCOUNT_TOTAL:', totalContainer?.textContent);
    expect(totalContainer?.textContent).toContain('290');
  });
});
