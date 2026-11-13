import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { CartPanel } from '../components/CartPanel';
import type { CartItem } from '../../../../shared/types';

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playRemove: vi.fn(),
    isMuted: false,
    toggleMute: vi.fn().mockReturnValue(true),
  },
}));

describe('Wave 15: Touch Targets and Visual Ergonomics', () => {
  const mockItem: CartItem = {
    cartItemId: 'item-1',
    id: 1,
    barcode: '123456789',
    name: 'حليب كانديا 1 لتر',
    category: 'General',
    price: 150,
    qty: 2,
    shopStock: 20,
    warehouseStock: 0,
    minStock: 1,
    buyPrice: 120,
    sellPrice: 150,
  };

  const defaultProps: React.ComponentProps<typeof CartPanel> = {
    cart: [mockItem],
    total: 300,
    itemCount: 2,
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
    updateQty: vi.fn(),
    updatePrice: vi.fn(),
    removeFromCart: vi.fn(),
    activeCartItemId: null,
    setActiveCartItemId: vi.fn(),
    onOpenCashflow: vi.fn(),
    reorderCart: vi.fn(),
    isReturnMode: false,
  };

  it('provides comfortable touch target buttons (w-7 h-7) for item quantity adjustments', () => {
    render(<CartPanel {...defaultProps} />);

    const decBtn = screen.getByRole('button', { name: `تقليل كمية ${mockItem.name}` });
    const incBtn = screen.getByRole('button', { name: `زيادة كمية ${mockItem.name}` });
    const delBtn = screen.getByRole('button', { name: `حذف ${mockItem.name} من السلة` });

    expect(decBtn.className).toContain('w-7');
    expect(decBtn.className).toContain('h-7');

    expect(incBtn.className).toContain('w-7');
    expect(incBtn.className).toContain('h-7');

    expect(delBtn.className).toContain('w-7');
    expect(delBtn.className).toContain('h-7');
  });

  it('applies tabular-nums to prevent visual jitter on quantities and totals', () => {
    const { container } = render(<CartPanel {...defaultProps} />);

    const qtyDisplay = screen.getByRole('button', { name: `تعديل كمية ${mockItem.name} يدوياً` });
    expect(qtyDisplay.className).toContain('tabular-nums');

    const tabularElements = container.querySelectorAll('.tabular-nums');
    expect(tabularElements.length).toBeGreaterThanOrEqual(2);
  });

  it('triggers updateQty when touch target buttons are pressed', () => {
    const updateQty = vi.fn();
    render(<CartPanel {...defaultProps} updateQty={updateQty} />);

    const incBtn = screen.getByRole('button', { name: `زيادة كمية ${mockItem.name}` });
    fireEvent.click(incBtn);
    expect(updateQty).toHaveBeenCalledWith(mockItem.cartItemId, 3);

    const decBtn = screen.getByRole('button', { name: `تقليل كمية ${mockItem.name}` });
    fireEvent.click(decBtn);
    expect(updateQty).toHaveBeenCalledWith(mockItem.cartItemId, 1);
  });
});
