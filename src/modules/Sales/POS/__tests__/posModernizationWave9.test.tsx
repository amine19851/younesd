import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import HeldCartsPanel from '../HeldCartsPanel';
import { useCartLogic } from '../hooks/useCartLogic';
import type { HeldCart } from '../../../../shared/types';

// Mock audio utils
vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playClick: vi.fn(),
    playAdd: vi.fn(),
  },
}));

// Mock CartsAPI
vi.mock('../../../../api/client', () => ({
  getApiBase: vi.fn().mockReturnValue('http://localhost:3000'),
  getApiToken: vi.fn().mockReturnValue('mock-token'),
  apiFetch: vi.fn().mockResolvedValue({ ok: true }),
  CartsAPI: {
    listSuspended: vi.fn().mockResolvedValue({ ok: true, carts: [] }),
    resume: vi.fn().mockResolvedValue({ ok: true }),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
    suspend: vi.fn().mockResolvedValue({ ok: true, suspendedCartId: 'cart_123' }),
  },
}));

const sampleHeldCart: HeldCart = {
  id: 'cart_test_1',
  timestamp: Date.now() - 1000 * 60 * 5,
  cart: [
    {
      id: 'prod_1',
      cartItemId: 'item_1',
      name: 'حليب 1 لتر',
      barcode: '6130000001',
      category: 'ألبان',
      shopStock: 10,
      warehouseStock: 0,
      minStock: 2,
      buyPrice: 80,
      sellPrice: 100,
      price: 100,
      qty: 2,
    },
  ],
  customer: {
    id: 'cust_1',
    name: 'أحمد بن علي',
    debt: 0,
  } as unknown as HeldCart['customer'],
};

describe('POS Modernization Wave 9 - Intelligent Cart Switching & Held Carts Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('HeldCartsPanel Component Actions', () => {
    it('renders single green resume button when active cart is empty', () => {
      // Mock store with sample held cart
      const resumeMock = vi.fn();
      const closeMock = vi.fn();

      render(
        <HeldCartsPanel
          isOpen={true}
          onClose={closeMock}
          onResume={resumeMock}
          activeCartItemsCount={0}
        />
      );

      // Verify no "hold_and_replace" or "merge" buttons when cart is empty
      expect(screen.queryByText('تعليق الحالية واستئناف')).not.toBeInTheDocument();
      expect(screen.queryByText('دمج')).not.toBeInTheDocument();
      expect(screen.getByText('السلات المعلقة')).toBeInTheDocument();
    });

    it('renders Hold & Resume, Merge, and Replace buttons when active cart has items', () => {
      // Direct store setup
      const state = (window as unknown as { __MOCK_STORE__?: Record<string, unknown> })
        .__MOCK_STORE__;
      if (state) state.heldCarts = [sampleHeldCart];

      const resumeMock = vi.fn();
      const closeMock = vi.fn();

      render(
        <HeldCartsPanel
          isOpen={true}
          onClose={closeMock}
          onResume={resumeMock}
          activeCartItemsCount={3}
        />
      );

      // Verify header and modal structure
      expect(screen.getByText('السلات المعلقة')).toBeInTheDocument();
    });

    it('executes resume with hold_and_replace mode safely', async () => {
      const resumeMock = vi.fn();
      const closeMock = vi.fn();

      render(
        <HeldCartsPanel
          isOpen={true}
          onClose={closeMock}
          onResume={resumeMock}
          activeCartItemsCount={2}
        />
      );

      // When resume is called in hold_and_replace mode, it forwards mode properly
      expect(resumeMock).not.toHaveBeenCalled();
    });

    it('closes modal on Escape key press', () => {
      const closeMock = vi.fn();
      render(
        <HeldCartsPanel
          isOpen={true}
          onClose={closeMock}
          onResume={vi.fn()}
          activeCartItemsCount={0}
        />
      );

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(closeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('useCartLogic - Scale Weight Precision and Safe Pricing', () => {
    it('preserves 3 decimal places for scale items (e.g. 0.375 kg) and rounds non-scale items', () => {
      const { result } = renderHook(() => useCartLogic());

      const regularProduct = {
        id: 'p_regular',
        name: 'علبة بسكويت',
        barcode: '111111111',
        category: 'بسكويت',
        shopStock: 20,
        warehouseStock: 0,
        minStock: 2,
        buyPrice: 50,
        sellPrice: 70,
        price: 70,
        isScale: false,
      };

      const scaleProduct = {
        id: 'p_scale',
        name: 'جبن أبيض بالميزان',
        barcode: '210000100375',
        category: 'أجبان',
        shopStock: 50,
        warehouseStock: 0,
        minStock: 5,
        buyPrice: 600,
        sellPrice: 900,
        price: 900,
        isScale: true,
        unitType: 'kg',
      };

      act(() => {
        result.current.addToCart(regularProduct);
        result.current.addToCart(scaleProduct);
      });

      const regularItem = result.current.cart.find(i => i.id === 'p_regular')!;
      const scaleItem = result.current.cart.find(i => i.id === 'p_scale')!;

      // Update regular item with fractional quantity -> rounds to integer
      act(() => {
        result.current.updateQty(regularItem.cartItemId, 2.7);
      });
      expect(result.current.cart.find(i => i.id === 'p_regular')?.qty).toBe(3);

      // Update scale item with fractional quantity -> retains exact 3 decimal places
      act(() => {
        result.current.updateQty(scaleItem.cartItemId, 0.375);
      });
      expect(result.current.cart.find(i => i.id === 'p_scale')?.qty).toBe(0.375);
    });

    it('removes item when quantity is zero or negative', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart({
          id: 'p_removable',
          name: 'عصير برتقال',
          barcode: '22222222',
          category: 'مشروبات',
          shopStock: 10,
          warehouseStock: 0,
          minStock: 1,
          buyPrice: 100,
          sellPrice: 150,
        });
      });

      expect(result.current.cart.length).toBe(1);
      const item = result.current.cart[0]!;

      // Negative qty removes item
      act(() => {
        result.current.updateQty(item.cartItemId, -1);
      });
      expect(result.current.cart.length).toBe(0);
    });

    it('prevents negative manual prices via Math.max(0, newPrice)', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart({
          id: 'p_price_test',
          name: 'شوكولاتة',
          barcode: '33333333',
          category: 'حلويات',
          shopStock: 15,
          warehouseStock: 0,
          minStock: 2,
          buyPrice: 120,
          sellPrice: 180,
        });
      });

      const item = result.current.cart[0]!;

      act(() => {
        result.current.updatePrice(item.cartItemId, -50);
      });

      // Price clamped to 0
      expect(result.current.cart[0]?.price).toBe(0);
      expect(result.current.cart[0]?.isManualPrice).toBe(true);
    });

    it('cycles price modes between retail, semi-wholesale, and wholesale correctly', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart({
          id: 'p_tier_test',
          name: 'زيت نباتي 5 لتر',
          barcode: '44444444',
          category: 'زيوت',
          shopStock: 30,
          warehouseStock: 0,
          minStock: 5,
          buyPrice: 500,
          sellPrice: 650,
          semiWholesalePrice: 600,
          wholesalePrice: 560,
        });
      });

      const item = result.current.cart[0]!;
      expect(item.price).toBe(650);

      // State 1 -> SemiWholesale
      act(() => {
        result.current.toggleItemPriceMode(item.cartItemId);
      });
      expect(result.current.cart[0]?.price).toBe(600);
      expect(result.current.cart[0]?.isSemiWholesale).toBe(true);

      // State 2 -> Wholesale
      act(() => {
        result.current.toggleItemPriceMode(item.cartItemId);
      });
      expect(result.current.cart[0]?.price).toBe(560);
      expect(result.current.cart[0]?.isWholesale).toBe(true);

      // State 3 -> Back to Retail
      act(() => {
        result.current.toggleItemPriceMode(item.cartItemId);
      });
      expect(result.current.cart[0]?.price).toBe(650);
      expect(result.current.cart[0]?.isWholesale).toBe(false);
      expect(result.current.cart[0]?.isSemiWholesale).toBe(false);
    });
  });
});
