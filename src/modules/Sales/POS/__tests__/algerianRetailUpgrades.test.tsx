import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generateDebtReminderLink } from '../../../../utils/whatsapp';
import { useCartLogic } from '../hooks/useCartLogic';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { CartPanel } from '../components/CartPanel';
import type { Customer, Product, CartItem } from '../../../../shared/types';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

describe('Algerian Retail Upgrades (P1 & P2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. WhatsApp Debt Reminder (P2)', () => {
    it('generates a formatted debt reminder link with customer name and debt amount', () => {
      const customer: Customer = {
        id: 'cust-123',
        name: 'عمي الهاشمي',
        phone: '0555123456',
        debt: 3500,
        balance: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
        creditLimit: 10000,
      };

      const link = generateDebtReminderLink(customer, 'سوبرماركت الأمل');
      expect(link).toBeDefined();
      expect(link).toContain('https://wa.me/213555123456');
      const decoded = decodeURIComponent(link!);
      expect(decoded).toContain('عمي الهاشمي');
      expect(decoded).toContain('3');
      expect(decoded).toContain('500');
      expect(decoded).toContain('دج');
      expect(decoded).toContain('سوبرماركت الأمل');
    });

    it('generates a general share link if customer has no phone number', () => {
      const customer: Customer = {
        id: 'cust-no-phone',
        name: 'زبون عابر',
        debt: 2000,
        balance: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
        creditLimit: null,
      };

      const link = generateDebtReminderLink(customer);
      expect(link).toContain('https://wa.me/?text=');
      const decoded = decodeURIComponent(link);
      expect(decoded).toContain('زبون عابر');
      expect(decoded).toContain('2');
      expect(decoded).toContain('000');
    });
  });

  describe('2. Multi-Tier Pricing in useCartLogic (P1)', () => {
    const productA: Product = {
      id: 1,
      barcode: '6130001001',
      name: 'زيت سيم 5 لتر',
      category: 'مواد غذائية',
      shopStock: 50,
      warehouseStock: 100,
      minStock: 5,
      buyPrice: 600,
      sellPrice: 650,
      wholesalePrice: 620,
      semiWholesalePrice: 635,
      unitsPerPack: 4,
    };

    it('switches the entire cart tier between retail, semi-wholesale, and wholesale', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(productA, 2);
      });

      expect(result.current.cart[0]?.price).toBe(650);
      expect(result.current.total).toBe(1300);

      // Apply wholesale
      act(() => {
        result.current.applyCartPriceTier('wholesale');
      });

      expect(result.current.activePriceTier).toBe('wholesale');
      expect(result.current.cart[0]?.price).toBe(620);
      expect(result.current.cart[0]?.isWholesale).toBe(true);
      expect(result.current.total).toBe(1240);

      // Apply semi-wholesale
      act(() => {
        result.current.applyCartPriceTier('semi_wholesale');
      });

      expect(result.current.activePriceTier).toBe('semi_wholesale');
      expect(result.current.cart[0]?.price).toBe(635);
      expect(result.current.cart[0]?.isSemiWholesale).toBe(true);
      expect(result.current.total).toBe(1270);

      // Return to retail
      act(() => {
        result.current.applyCartPriceTier('retail');
      });

      expect(result.current.activePriceTier).toBe('retail');
      expect(result.current.cart[0]?.price).toBe(650);
      expect(result.current.cart[0]?.isWholesale).toBe(false);
      expect(result.current.cart[0]?.isSemiWholesale).toBe(false);
      expect(result.current.total).toBe(1300);

      // Clear cart resets tier to retail
      act(() => {
        result.current.applyCartPriceTier('wholesale');
        result.current.clearCart();
      });

      expect(result.current.activePriceTier).toBe('retail');
      expect(result.current.cart.length).toBe(0);
    });
  });

  describe('3. Keyboard Shortcuts: F12 (Reprint) and F11 / Ctrl+D (Drawer) (P1)', () => {
    it('triggers reprint last receipt on F12 keydown', () => {
      const onReprintLastReceipt = vi.fn();
      const onOpenCashDrawer = vi.fn();

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: null },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          onReprintLastReceiptRef: { current: onReprintLastReceipt },
          onOpenCashDrawerRef: { current: onOpenCashDrawer },
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12' }));
      expect(onReprintLastReceipt).toHaveBeenCalledTimes(1);
      expect(onOpenCashDrawer).not.toHaveBeenCalled();
    });

    it('triggers open cash drawer on F11 and Ctrl+D', () => {
      const onReprintLastReceipt = vi.fn();
      const onOpenCashDrawer = vi.fn();

      renderHook(() =>
        usePOSKeyboardShortcuts({
          cartLogicRef: { current: null },
          activeCartItemIdRef: { current: null },
          isSubmittingRef: { current: false },
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef: { current: vi.fn() },
          handleHoldSaleRef: { current: vi.fn() },
          onReprintLastReceiptRef: { current: onReprintLastReceipt },
          onOpenCashDrawerRef: { current: onOpenCashDrawer },
        })
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F11' }));
      expect(onOpenCashDrawer).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true }));
      expect(onOpenCashDrawer).toHaveBeenCalledTimes(2);
    });
  });

  describe('4. CartPanel Price Tier Buttons & Quick Debt Payment (P1 & P2)', () => {
    const mockCartItem: CartItem = {
      cartItemId: 'item-1',
      id: 'prod-pack',
      barcode: '613111222',
      name: 'ماء معدني لالة خديجة 1.5 لتر',
      category: 'مشروبات',
      shopStock: 100,
      warehouseStock: 200,
      minStock: 10,
      buyPrice: 30,
      sellPrice: 40,
      price: 40,
      qty: 1,
      unitsPerPack: 6,
    };

    const mockCustomer: Customer = {
      id: 'cust-1',
      name: 'كمال بلقاسم',
      debt: 4500,
      balance: 0,
      creditBalance: 0,
      loyaltyPoints: 10,
      lifetimeValue: 50000,
      creditLimit: 10000,
    };

    it('renders price tier switcher and calls onApplyPriceTier', () => {
      const onApplyPriceTier = vi.fn();
      render(
        <CartPanel
          cart={[mockCartItem]}
          total={40}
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
          activeCartItemId="item-1"
          setActiveCartItemId={vi.fn()}
          onOpenCashflow={vi.fn()}
          reorderCart={vi.fn()}
          isReturnMode={false}
          activePriceTier="retail"
          onApplyPriceTier={onApplyPriceTier}
        />
      );

      const wholesaleBtn = screen.getByRole('button', { name: 'جملة' });
      fireEvent.click(wholesaleBtn);
      expect(onApplyPriceTier).toHaveBeenCalledWith('wholesale');

      const semiWholesaleBtn = screen.getByRole('button', { name: 'نصف جملة' });
      fireEvent.click(semiWholesaleBtn);
      expect(onApplyPriceTier).toHaveBeenCalledWith('semi_wholesale');
    });

    it('renders quick debt payment button when selected customer has debt', () => {
      const onOpenDebtPayment = vi.fn();
      render(
        <CartPanel
          cart={[]}
          total={0}
          itemCount={0}
          updateQty={vi.fn()}
          updatePrice={vi.fn()}
          removeFromCart={vi.fn()}
          selectedCustomer={mockCustomer}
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
          onOpenDebtPayment={onOpenDebtPayment}
        />
      );

      const payDebtBtn = screen.getByRole('button', { name: 'سداد دفعة من الدين' });
      expect(payDebtBtn).toBeDefined();
      fireEvent.click(payDebtBtn);
      expect(onOpenDebtPayment).toHaveBeenCalledTimes(1);
    });

    it('renders pack quick conversion button when product has unitsPerPack > 1', () => {
      const updateQty = vi.fn();
      render(
        <CartPanel
          cart={[mockCartItem]}
          total={40}
          itemCount={1}
          updateQty={updateQty}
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
          activeCartItemId="item-1"
          setActiveCartItemId={vi.fn()}
          onOpenCashflow={vi.fn()}
          reorderCart={vi.fn()}
          isReturnMode={false}
        />
      );

      const packBtn = screen.getByRole('button', {
        name: `إضافة كرتونة من ${mockCartItem.name}`,
      });
      expect(packBtn).toBeDefined();
      fireEvent.click(packBtn);
      expect(updateQty).toHaveBeenCalledWith('item-1', 6);
    });
  });
});
