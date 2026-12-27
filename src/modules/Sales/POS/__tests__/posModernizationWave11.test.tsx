import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import POSModule from '../index';
import { ProductGrid } from '../components/ProductGrid';
import { CartPanel } from '../components/CartPanel';
import { UnsentSalesBadge } from '../../../../components/UnsentSalesBadge';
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
  CartsAPI: { listSuspended: vi.fn().mockResolvedValue({ carts: [] }) },
  ShiftsAPI: {
    getCurrent: vi.fn().mockResolvedValue({
      shift: {
        id: 'shift-11',
        cashier: 'Admin',
        openedAt: '2026-11-11T08:00:00Z',
        openingCash: 500000,
      },
    }),
    openShift: vi.fn().mockResolvedValue({}),
    closeShift: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../../../../db/outbox', () => ({
  enqueue: vi.fn(),
  useUnsentCount: vi.fn(() => 0),
  getUnsentCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('../../../../db/database', () => ({
  db: {
    outbox: {
      toArray: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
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

vi.mock('../components/QuickEditProductModal', () => ({
  QuickEditProductModal: () => <div data-testid="quick-edit-modal" />,
}));

describe('POS Modernization Wave 11 (Visual & Responsive Layout Polish)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('scopes Tailwind dark: variant to html.dark in index.css so OS dark mode does not darken POS grid over light shell', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');
    expect(cssContent).toContain('@custom-variant dark (&:where(.dark, .dark *));');
  });

  it('positions quick-edit button at bottom-left of thumbnail so it never overlaps cart quantity badge at top-left', () => {
    const product = {
      id: 101,
      name: 'قهوة عربية أصيلة',
      barcode: '111222333',
      sellPrice: 250,
      buyPrice: 180,
      stock: 20,
      shopStock: 20,
      minStock: 3,
      category: 'مشروبات',
      unit: 'علبة',
      imageUrl: '',
    } as unknown as Product;

    const cart = [{ id: 101, name: 'قهوة عربية أصيلة', qty: 3, price: 250 }] as CartItem[];
    const onProductSelect = vi.fn();

    render(
      <ProductGrid
        products={[product]}
        categories={['مشروبات']}
        cart={cart}
        onProductSelect={onProductSelect}
      />
    );

    const qtyBadge = screen.getByText('×3');
    expect(qtyBadge.className).toContain('top-2');
    expect(qtyBadge.className).toContain('left-2');

    const editBtn = screen.getByRole('button', { name: 'تعديل سريع: قهوة عربية أصيلة' });
    expect(editBtn.className).toContain('bottom-1.5');
    expect(editBtn.className).toContain('left-1.5');
    expect(editBtn.className).not.toContain('top-2');
    expect(editBtn.className).toContain('group-focus-within:opacity-100');

    // Quick edit opens modal without adding product to cart
    fireEvent.click(editBtn);
    expect(onProductSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId('quick-edit-modal')).toBeInTheDocument();

    // Synchronized 3-column Studio CSS grid container (2 cols narrow, 3 cols >= 640px)
    const gridCells = screen.getByTestId('product-grid-cells');
    expect(gridCells.className).toContain('grid-cols-2');
    expect(gridCells.className).toContain('sm:grid-cols-3');
    expect(gridCells).toHaveAttribute('data-grid-cols', '3');
  });

  it('prevents top micro-bar button wrapping/clipping and constrains split-pane cart width responsively', async () => {
    render(<POSModule />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'إغلاق الوردية' })).toBeInTheDocument();
    });

    const topBar = screen.getByTestId('pos-top-bar');
    expect(topBar.className).toContain('overflow-x-auto');
    expect(topBar.className).toContain('overflow-y-hidden');
    expect(topBar.className).toContain('whitespace-nowrap');

    const topBarScope = within(topBar);
    const topButtons = [
      topBarScope.getByRole('button', { name: /إدارة الوردية/i }),
      topBarScope.getByRole('button', { name: 'تعليق السلة الحالية (F8)' }),
      topBarScope.getByRole('button', { name: 'قائمة السلات المعلقة (F9)' }),
      topBarScope.getByRole('button', { name: 'حركة الصندوق (F7)' }),
      topBarScope.getByRole('button', { name: 'فتح شاشة العميل المستقلة' }),
      topBarScope.getByRole('button', { name: 'ربط شاشة ثانية أو تابلت لاسلكي' }),
      topBarScope.getByRole('button', { name: 'إغلاق الوردية' }),
    ];

    for (const btn of topButtons) {
      expect(btn.className).toContain('whitespace-nowrap');
      expect(btn.className).toContain('shrink-0');
    }

    const cartPane = screen.getByTestId('pos-cart-pane');
    expect(cartPane.className).toContain('max-w-[62vw]');
    expect(cartPane.className).toContain('overflow-hidden');

    const gridPane = screen.getByTestId('pos-grid-pane');
    expect(gridPane.className).toContain('min-w-0');
    expect(gridPane.className).toContain('overflow-hidden');

    // Wave 4 Studio layout: Giant total banner is on the left pane and CartPanel hides its internal total strip
    expect(screen.getByTestId('pos-giant-total-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('cart-total-strip')).not.toBeInTheDocument();
  });

  it('keeps CartPanel customer bar and UnsentSalesBadge single-line without wrapping', () => {
    const longCustomer = {
      id: 7,
      name: 'زبون محل السوبرماركت المركزي التجاري الممتاز جداً',
      phone: '0550123456',
      debt: 1250,
      creditBalance: 300,
    } as unknown as Customer;

    render(
      <CartPanel
        cart={[]}
        total={0}
        itemCount={0}
        updateQty={vi.fn()}
        updatePrice={vi.fn()}
        removeFromCart={vi.fn()}
        selectedCustomer={longCustomer}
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
        onToggleReturnMode={vi.fn()}
      />
    );

    const returnBtn = screen.getByRole('button', { name: 'تفعيل وضع الإرجاع (F3)' });
    expect(returnBtn.className).toContain('shrink-0');
    expect(returnBtn.className).toContain('whitespace-nowrap');

    const debtBadge = screen.getByText(/دين:/);
    expect(debtBadge.className).toContain('whitespace-nowrap');

    const creditBadge = screen.getByText(/رصيد:/);
    expect(creditBadge.className).toContain('whitespace-nowrap');

    const { rerender } = render(<UnsentSalesBadge count={2} isOnline={false} lang="ar" />);
    const badge = screen.getByTestId('unsent-sales-badge');
    expect(badge.className).toContain('whitespace-nowrap');
    expect(badge.className).toContain('shrink-0');
    rerender(<UnsentSalesBadge count={0} isOnline={true} lang="ar" />);
  });

  it('scopes pos-modal-compact strictly to modal containers and adapts default POS cart width to screen resolution', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');
    expect(cssContent).toContain('body.pos-modal-compact .pos-modal-container .p-6');
    expect(cssContent).not.toMatch(/body\.pos-modal-compact\s+\.p-6\s*\{/);

    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1024,
      });
      localStorage.removeItem('pos_cart_width');
      localStorage.removeItem('pos_cart_width_schema');
      const { unmount } = render(<POSModule />);
      expect(screen.getByTestId('pos-cart-pane')).toHaveStyle({ width: '380px' });
      unmount();

      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1920,
      });
      localStorage.removeItem('pos_cart_width');
      localStorage.removeItem('pos_cart_width_schema');
      const { unmount: unmount1920 } = render(<POSModule />);
      expect(screen.getByTestId('pos-cart-pane')).toHaveStyle({ width: '460px' });
      unmount1920();

      // Legacy untouched 420px default upgrades once to 460px on standard desktop viewports
      localStorage.setItem('pos_cart_width', '420');
      localStorage.removeItem('pos_cart_width_schema');
      render(<POSModule />);
      expect(screen.getByTestId('pos-cart-pane')).toHaveStyle({ width: '460px' });
      expect(localStorage.getItem('pos_cart_width_schema')).toBe('2');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: origWidth,
      });
    }
  });

  it('allows collapsing bottom shortcuts strip and expanding/restoring cart pane width', () => {
    localStorage.removeItem('pos_shortcuts_bar_visible');
    localStorage.removeItem('pos_cart_width');
    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1366,
      });
      render(<POSModule />);

      expect(screen.queryByTestId('pos-shortcuts-bar')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('toggle-shortcuts-bar'));
      expect(screen.getByTestId('pos-shortcuts-bar')).toBeInTheDocument();
      expect(localStorage.getItem('pos_shortcuts_bar_visible')).toBe('true');

      fireEvent.click(screen.getByTestId('toggle-shortcuts-bar'));
      expect(screen.queryByTestId('pos-shortcuts-bar')).not.toBeInTheDocument();
      expect(localStorage.getItem('pos_shortcuts_bar_visible')).toBe('false');

      const cartPane = screen.getByTestId('pos-cart-pane');
      expect(cartPane).toHaveStyle({ width: '460px' });
      fireEvent.click(screen.getByTestId('cart-expand-toggle'));
      expect(parseInt(cartPane.style.width, 10)).toBeGreaterThan(500);

      fireEvent.click(screen.getByTestId('cart-expand-toggle'));
      expect(cartPane).toHaveStyle({ width: '460px' });
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: origWidth,
      });
    }
  });
});
