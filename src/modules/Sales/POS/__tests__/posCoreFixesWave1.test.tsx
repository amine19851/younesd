import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, renderHook, act } from '@testing-library/react';
import { CartPanel } from '../components/CartPanel';
import { useCartLogic } from '../hooks/useCartLogic';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { CustomerSelectModal } from '../components/CustomerSelectModal';
import type { CartItem, Product, Customer } from '../../../../shared/types';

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
  name: 'تفاح محلي',
  category: 'فواكه',
  shopStock: 50,
  warehouseStock: 0,
  minStock: 5,
  buyPrice: 150,
  sellPrice: 250,
  price: 250,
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

describe('POS Core Fixes Wave 1 (BUG-POS-01 to BUG-POS-08)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('BUG-POS-01: Scale item handles fractional quantity in CartPanel and NumpadModal without integer truncation', () => {
    const scaleItem = createMockItem({
      id: 2,
      cartItemId: 'scale_item_1',
      name: 'تفاح بالميزان',
      isScale: true,
      price: 200,
      qty: 0.35,
    });

    const updateQtyMock = vi.fn();
    const removeFromCartMock = vi.fn();

    render(
      <CartPanel
        cart={[scaleItem]}
        total={70}
        itemCount={1}
        updateQty={updateQtyMock}
        updatePrice={vi.fn()}
        removeFromCart={removeFromCartMock}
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
    );

    // Verify scale badge and fractional display
    expect(screen.getByText('ميزان')).toBeTruthy();
    expect(screen.getByText('0.35')).toBeTruthy();

    // Clicking + on scale item increases by 0.1 kg
    const plusBtn = screen.getByTitle('زيادة الوزن (0.1 كغ)');
    fireEvent.click(plusBtn);
    expect(updateQtyMock).toHaveBeenCalledWith('scale_item_1', 0.45);

    // Clicking - on scale item decreases by 0.1 kg
    const minusBtn = screen.getByTitle('تقليل الوزن (0.1 كغ)');
    fireEvent.click(minusBtn);
    expect(updateQtyMock).toHaveBeenCalledWith('scale_item_1', 0.25);

    // Clicking manual weight opens NumpadModal with scale title and preserves fractional value
    const qtyBtn = screen.getByLabelText('تعديل كمية تفاح بالميزان يدوياً');
    fireEvent.click(qtyBtn);

    expect(screen.getByText('تعديل الوزن (كغ)')).toBeTruthy();
    // Decimal point button '.' is available because isPrice is set for scale items
    const decimalBtn = screen.getByText('.');
    expect(decimalBtn).toBeTruthy();

    // Enter a new fractional weight: click 'C', then '0', '.', '7', '5', then 'تأكيد'
    clickKeypad('C');
    clickKeypad('0');
    clickKeypad('.');
    clickKeypad('7');
    clickKeypad('5');
    clickKeypad('تأكيد');

    // Crucial assertion: value must NOT be truncated to 0 or 1!
    expect(updateQtyMock).toHaveBeenCalledWith('scale_item_1', 0.75);
  });

  it('BUG-POS-02: Price mode cycling (Retail -> SemiWholesale -> Wholesale -> Retail) in useCartLogic and CartPanel', () => {
    const { result } = renderHook(() => useCartLogic());

    const multiTierProduct: Product = {
      id: 10,
      barcode: '987654321',
      name: 'زيت المائدة 5 لتر',
      category: 'مواد غذائية',
      shopStock: 100,
      warehouseStock: 200,
      minStock: 10,
      buyPrice: 500,
      sellPrice: 650, // Retail
      semiWholesalePrice: 620, // SemiWholesale
      wholesalePrice: 590, // Wholesale
    };

    act(() => {
      result.current.addToCart(multiTierProduct, 1);
    });

    const addedItem = result.current.cart[0]!;
    expect(addedItem.price).toBe(650);
    expect(addedItem.isWholesale).toBe(false);
    expect(addedItem.isSemiWholesale).toBe(false);

    // 1st cycle: Retail -> SemiWholesale (620)
    act(() => {
      result.current.toggleItemPriceMode(addedItem.cartItemId);
    });
    expect(result.current.cart[0]!.price).toBe(620);
    expect(result.current.cart[0]!.isSemiWholesale).toBe(true);
    expect(result.current.cart[0]!.isWholesale).toBe(false);

    // 2nd cycle: SemiWholesale -> Wholesale (590)
    act(() => {
      result.current.toggleItemPriceMode(addedItem.cartItemId);
    });
    expect(result.current.cart[0]!.price).toBe(590);
    expect(result.current.cart[0]!.isSemiWholesale).toBe(false);
    expect(result.current.cart[0]!.isWholesale).toBe(true);

    // 3rd cycle: Wholesale -> Retail (650)
    act(() => {
      result.current.toggleItemPriceMode(addedItem.cartItemId);
    });
    expect(result.current.cart[0]!.price).toBe(650);
    expect(result.current.cart[0]!.isSemiWholesale).toBe(false);
    expect(result.current.cart[0]!.isWholesale).toBe(false);
  });

  it('BUG-POS-03: Return mode toggle (F3 button) and cancel return mode button work properly', () => {
    const onToggleReturnModeMock = vi.fn();
    const item = createMockItem();

    // Mode 1: Normal mode (clicking F3 button triggers onToggleReturnMode)
    const { rerender } = render(
      <CartPanel
        cart={[item]}
        total={250}
        itemCount={1}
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
        onToggleReturnMode={onToggleReturnModeMock}
      />
    );

    const returnBtn = screen.getByLabelText('تفعيل وضع الإرجاع (F3)');
    fireEvent.click(returnBtn);
    expect(onToggleReturnModeMock).toHaveBeenCalledTimes(1);

    // Mode 2: Return mode active (shows banner and "إلغاء الإرجاع" button)
    rerender(
      <CartPanel
        cart={[item]}
        total={-250}
        itemCount={1}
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
        isReturnMode={true}
        onToggleReturnMode={onToggleReturnModeMock}
      />
    );

    expect(screen.getByText('⚠️ وضع الإرجاع نشط')).toBeTruthy();
    const cancelReturnBtn = screen.getByLabelText('إلغاء وضع الإرجاع');
    fireEvent.click(cancelReturnBtn);
    expect(onToggleReturnModeMock).toHaveBeenCalledTimes(2);
  });

  it('BUG-POS-06: Customer category matching supports both Arabic and English strings and debt fallbacks', () => {
    // English category 'wholesale'
    const { result, rerender } = renderHook(
      ({ cat }: { cat?: string | null }) => useCartLogic(cat),
      {
        initialProps: { cat: 'wholesale' },
      }
    );

    const product: Product = {
      id: 20,
      barcode: '111222333',
      name: 'سكر 5 كغ',
      category: 'غذائية',
      shopStock: 50,
      warehouseStock: 50,
      minStock: 5,
      buyPrice: 400,
      sellPrice: 500,
      wholesalePrice: 450,
    };

    act(() => {
      result.current.addToCart(product, 1);
    });

    // Check wholesale auto-applied with English string 'wholesale'
    expect(result.current.cart[0]!.price).toBe(450);
    expect(result.current.cart[0]!.isWholesale).toBe(true);

    // Switching customer category to Arabic 'شبه جملة'
    rerender({ cat: 'شبه جملة' });
    // Product has no semiWholesalePrice, so it falls back to wholesalePrice or sellPrice
    expect(result.current.cart[0]!.price).toBe(450);

    // CustomerSelectModal displays debt with fallback: debt ?? currentDebt ?? balance
    const mockCustomer: Customer = {
      id: 'cust_1',
      name: 'عميل تجريبي',
      debt: 0,
      currentDebt: 3500,
      creditBalance: 0,
      balance: 3500,
      creditLimit: 50000,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      category: 'wholesale',
    };

    render(
      <CustomerSelectModal
        isOpen={true}
        onClose={vi.fn()}
        customers={[mockCustomer]}
        onSelectCustomer={vi.fn()}
        onAddCustomer={vi.fn()}
      />
    );

    expect(screen.getByText('عميل تجريبي')).toBeTruthy();
    expect(screen.getByText('الفئة: جملة')).toBeTruthy();
    expect(screen.getByText(/3[\s\u202F\u00A0]?500/)).toBeTruthy();
  });

  it('BUG-POS-07: NumpadModal responds to physical keyboard numpad events', () => {
    const onConfirmMock = vi.fn();
    const onCloseMock = vi.fn();

    render(
      <NumpadModal
        isOpen={true}
        onClose={onCloseMock}
        onConfirm={onConfirmMock}
        title="لوحة أرقام الكاشير"
        initialValue={0}
        isPrice={true}
      />
    );

    // Type '2', '5', '.', '5' via keyboard
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '.' });
    fireEvent.keyDown(window, { key: '5' });

    expect(screen.getByText('25.5')).toBeTruthy();

    // Press Backspace -> deletes '5'
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(screen.getByText('25.')).toBeTruthy();

    // Press '0' -> '25.0'
    fireEvent.keyDown(window, { key: '0' });
    expect(screen.getByText('25.0')).toBeTruthy();

    // Press Enter -> confirms with 25
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onConfirmMock).toHaveBeenCalledWith(25);
    expect(onCloseMock).toHaveBeenCalled();
  });
});
