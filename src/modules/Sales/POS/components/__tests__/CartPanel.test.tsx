import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CartPanel } from '../CartPanel';
import { notify } from '../../../../../shared/notify';
import type { CartItem } from '../../../../../shared/types';

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('../../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playBeep: vi.fn(),
    playRemove: vi.fn(),
    playSuccess: vi.fn(),
    playHold: vi.fn(),
    toggleMute: vi.fn(),
    isMuted: false,
  },
}));

const createMockItem = (overrides?: Partial<CartItem>): CartItem => ({
  id: 1,
  cartItemId: 'item_1',
  barcode: '6131111111111',
  name: 'قهوة سريعة التحضير',
  category: 'المشروبات',
  shopStock: 10,
  warehouseStock: 0,
  minStock: 1,
  buyPrice: 350,
  sellPrice: 450,
  price: 450,
  qty: 2,
  ...overrides,
});

describe('CartPanel UX Enhancements', () => {
  const mockItems: CartItem[] = [
    createMockItem({ id: 1, cartItemId: 'item-1', name: 'قهوة سريعة التحضير', price: 450, qty: 2 }),
    createMockItem({
      id: 2,
      cartItemId: 'item-2',
      name: 'حليب معقم 1 لتر',
      price: 120,
      qty: 3,
      barcode: '6132222222222',
    }),
  ];

  const defaultProps = {
    cart: mockItems,
    total: 1260,
    itemCount: 5,
    updateQty: vi.fn(),
    updatePrice: vi.fn(),
    removeFromCart: vi.fn(),
    selectedCustomer: null,
    onClearCustomer: vi.fn(),
    onOpenCustomerSelect: vi.fn(),
    paymentMethod: 'cash' as const,
    setPaymentMethod: vi.fn(),
    clearCart: vi.fn(),
    globalDiscount: 0,
    setGlobalDiscount: vi.fn(),
    isReturnMode: false,
    onToggleReturnMode: vi.fn(),
    toggleItemPriceMode: vi.fn(),
    onConfirmSale: vi.fn(),
    onOpenCheckout: vi.fn(),
    onOpenHold: vi.fn(),
    onOpenCashflow: vi.fn(),
    activeCartItemId: 'item-1',
    setActiveCartItemId: vi.fn(),
    reorderCart: vi.fn(),
    activePriceTier: 'retail' as const,
    onApplyPriceTier: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('prompts cashier with confirm dialog before clearing cart with multiple items', async () => {
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);
    render(<CartPanel {...defaultProps} />);

    const clearBtn = screen.getByRole('button', { name: /إفراغ السلة \(Esc\)/i });
    fireEvent.click(clearBtn);

    expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟');
    await waitFor(() => {
      expect(defaultProps.clearCart).toHaveBeenCalledTimes(1);
    });
  });

  it('does NOT clear cart when cashier cancels confirm dialog', async () => {
    vi.mocked(notify.confirm).mockResolvedValueOnce(false);
    render(<CartPanel {...defaultProps} />);

    const clearBtn = screen.getByRole('button', { name: /إفراغ السلة \(Esc\)/i });
    fireEvent.click(clearBtn);

    expect(notify.confirm).toHaveBeenCalledWith('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟');
    await waitFor(() => {
      expect(defaultProps.clearCart).not.toHaveBeenCalled();
    });
  });

  it('clears cart directly without confirm prompt if cart has only 1 item', async () => {
    render(<CartPanel {...defaultProps} cart={[mockItems[0]!]} />);

    const clearBtn = screen.getByRole('button', { name: /إفراغ السلة \(Esc\)/i });
    fireEvent.click(clearBtn);

    expect(notify.confirm).not.toHaveBeenCalled();
    expect(defaultProps.clearCart).toHaveBeenCalledTimes(1);
  });

  it('displays loading spinner and disables dominant checkout button when isSubmitting is true', () => {
    render(<CartPanel {...defaultProps} isSubmitting={true} />);

    const checkoutBtn = screen.getByTestId('checkout-btn');
    expect(checkoutBtn).toBeDisabled();
    expect(screen.getByText('جاري معالجة البيع...')).toBeInTheDocument();
  });

  it('enables checkout button and displays standard action when isSubmitting is false', () => {
    render(<CartPanel {...defaultProps} isSubmitting={false} />);

    const checkoutBtn = screen.getByTestId('checkout-btn');
    expect(checkoutBtn).not.toBeDisabled();
    expect(screen.getByText('دفع نقدي فوري')).toBeInTheDocument();
  });

  it('supports price tier switching across retail, semi_wholesale, and wholesale', () => {
    render(<CartPanel {...defaultProps} />);

    const wholesaleBtn = screen.getByRole('button', { name: 'جملة' });
    fireEvent.click(wholesaleBtn);

    expect(defaultProps.onApplyPriceTier).toHaveBeenCalledWith('wholesale');
  });

  it('defaults to compact high-density rows, enforces min-h-0 scroll bounding, and toggles row density cleanly', () => {
    localStorage.removeItem('pos_cart_density');
    const onToggleExpand = vi.fn();
    render(
      <CartPanel {...defaultProps} isCartExpanded={false} onToggleExpandCart={onToggleExpand} />
    );

    const ledger = screen.getByTestId('cart-items-ledger');
    expect(ledger.className).toContain('min-h-0');
    expect(ledger.className).toContain('overflow-y-auto');

    const firstRow = screen.getAllByTestId('cart-line')[0]!;
    expect(firstRow.className).toContain('py-1');

    // Toggle density from compact -> comfortable
    const densityBtn = screen.getByTestId('cart-density-toggle');
    fireEvent.click(densityBtn);
    expect(localStorage.getItem('pos_cart_density')).toBe('comfortable');
    expect(screen.getAllByTestId('cart-line')[0]!.className).toContain('py-2');

    // Toggle cart width expansion callback
    fireEvent.click(screen.getByTestId('cart-expand-toggle'));
    expect(onToggleExpand).toHaveBeenCalledTimes(1);

    // Compact checkout button (38px / 13px Studio spec) & unified payment/action bar remain accessible
    const checkoutBtn = screen.getByTestId('checkout-btn');
    expect(checkoutBtn.className).toContain('h-[38px]');
    expect(checkoutBtn.className).toContain('text-[13px]');
    expect(screen.getByTestId('payment-method-cash')).toBeInTheDocument();
    expect(screen.getByTestId('payment-method-credit')).toBeInTheDocument();
    expect(screen.getByTestId('payment-method-detailed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تعليق السلة الحالية (F8)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إضافة خصم على الفاتورة (F6)' })).toBeInTheDocument();
  });

  it('hides internal total strip when hideTotalStrip is true and keeps balanced row typography (15px name / 14px line total)', () => {
    const { rerender } = render(<CartPanel {...defaultProps} />);
    expect(screen.getByTestId('cart-total-strip')).toBeInTheDocument();

    rerender(<CartPanel {...defaultProps} hideTotalStrip={true} />);
    expect(screen.queryByTestId('cart-total-strip')).not.toBeInTheDocument();

    const itemNameEl = screen.getByText('قهوة سريعة التحضير');
    expect(itemNameEl.className).toContain('text-[15px]');
    const lineTotalEl = screen.getByText(/900[.,]00/);
    expect(lineTotalEl.className).toContain('text-[14px]');
  });

  it('auto-scrolls back to top when a new item is prepended while scrolled down', () => {
    const { rerender } = render(<CartPanel {...defaultProps} />);
    const ledger = screen.getByTestId('cart-items-ledger');
    const scrollToSpy = vi.fn();
    Object.defineProperty(ledger, 'scrollTo', { value: scrollToSpy, configurable: true });
    Object.defineProperty(ledger, 'scrollTop', { value: 180, writable: true, configurable: true });

    const newItem = createMockItem({
      id: 99,
      cartItemId: 'item-new-99',
      name: 'زيت المائدة 5 لتر',
      price: 650,
      qty: 1,
    });
    rerender(<CartPanel {...defaultProps} cart={[newItem, ...mockItems]} />);

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });
});
