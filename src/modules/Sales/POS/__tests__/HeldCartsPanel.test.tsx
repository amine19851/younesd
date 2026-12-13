import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import HeldCartsPanel from '../HeldCartsPanel';
import type { HeldCart, Customer } from '../../../../shared/types';
import { CartsAPI } from '../../../../api/client';

const mockCustomer = {
  id: 'cust-1',
  name: 'أحمد بن علي',
  phone: '0555123456',
  debt: 0,
} as unknown as Customer;

const mockHeldCarts: HeldCart[] = [
  {
    id: 'cart-1',
    timestamp: 1700000000000,
    cart: [{ id: 'p1', name: 'منتج 1', price: 100, qty: 2 }] as unknown as HeldCart['cart'],
    customer: mockCustomer,
  },
  {
    id: 'cart-2',
    timestamp: 1700000500000,
    cart: [{ id: 'p2', name: 'منتج 2', price: 50, qty: 1 }] as unknown as HeldCart['cart'],
    customer: null,
  },
];

const mockSetHeldCarts = vi.fn();

vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(selector => {
    const state = {
      heldCarts: mockHeldCarts,
      setHeldCarts: mockSetHeldCarts,
      customers: [mockCustomer],
    };
    return selector(state);
  }),
}));

vi.mock('../../../../api/client', () => ({
  CartsAPI: {
    listSuspended: vi.fn().mockReturnValue(new Promise(() => {})), // keep in-flight
    resume: vi.fn().mockResolvedValue({ ok: true }),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

describe('HeldCartsPanel Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(
      <HeldCartsPanel isOpen={false} onClose={() => {}} onResume={() => {}} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders held carts with customer name and general customer badge', () => {
    render(<HeldCartsPanel isOpen={true} onClose={() => {}} onResume={() => {}} />);

    // Customer name on cart 1
    expect(screen.getByText('أحمد بن علي')).toBeDefined();

    // General customer on cart 2
    expect(screen.getByText('زبون عام')).toBeDefined();

    // Total price displays
    expect(screen.getByText(/200.00 دج/)).toBeDefined();
    expect(screen.getByText(/50.00 دج/)).toBeDefined();
  });

  it('handles resuming a cart', async () => {
    const onResume = vi.fn();
    const onClose = vi.fn();
    render(<HeldCartsPanel isOpen={true} onClose={onClose} onResume={onResume} />);

    const resumeBtns = screen.getAllByText('استئناف');
    expect(resumeBtns.length).toBe(2);

    fireEvent.click(resumeBtns[0]!);

    await waitFor(() => {
      expect(CartsAPI.resume).toHaveBeenCalledWith('cart-1');
      expect(onResume).toHaveBeenCalledWith(mockHeldCarts[0]);
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    render(<HeldCartsPanel isOpen={true} onClose={onClose} onResume={() => {}} />);

    const closeBtn = screen.getByText('✕');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalled();
  });

  it('handles canceling a held cart', async () => {
    render(<HeldCartsPanel isOpen={true} onClose={() => {}} onResume={() => {}} />);

    const cancelBtns = screen.getAllByText('إلغاء');
    fireEvent.click(cancelBtns[0]!);

    await waitFor(() => {
      expect(CartsAPI.cancel).toHaveBeenCalledWith('cart-1');
    });
  });

  it('displays stale badge on carts held for more than 4 hours', () => {
    render(<HeldCartsPanel isOpen={true} onClose={() => {}} onResume={() => {}} />);
    const badges = screen.getAllByTestId('stale-cart-badge');
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0]?.textContent).toContain('معلقة منذ');
  });

  it('aborts before calling CartsAPI.resume when onBeforeResume returns false', async () => {
    const onBeforeResume = vi.fn().mockReturnValue(false);
    const onResume = vi.fn();
    const onClose = vi.fn();
    render(
      <HeldCartsPanel
        isOpen={true}
        onClose={onClose}
        onBeforeResume={onBeforeResume}
        onResume={onResume}
      />
    );

    const resumeBtns = screen.getAllByText('استئناف');
    fireEvent.click(resumeBtns[0]!);

    await waitFor(() => {
      expect(onBeforeResume).toHaveBeenCalledWith(mockHeldCarts[0], 'replace');
    });
    expect(CartsAPI.resume).not.toHaveBeenCalled();
    expect(onResume).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
