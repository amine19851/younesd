/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useRef } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CheckoutModal } from '../components/CheckoutModal';
import { CustomerSelectModal } from '../components/CustomerSelectModal';
import { CartPanel } from '../components/CartPanel';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { useCartLogic } from '../hooks/useCartLogic';
import { Customer, Product } from '../../../../shared/types';

// Mock audioUtils and notify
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
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

describe('POS Review Fixes Wave 2b Suite (6 Audit Findings)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. REVIEW-01: Global keyboard shortcuts suppressed when modals are open
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-01: Keyboard shortcuts modal guard', () => {
    it('blocks F1, Enter, Backspace, and Escape when isAnyModalOpen is true', () => {
      const mockUpdateQty = vi.fn();
      const mockRemove = vi.fn();
      const mockClear = vi.fn();
      const mockConfirm = vi.fn();

      const TestComponent = ({ isAnyModalOpen }: { isAnyModalOpen: boolean }) => {
        const cartLogicRef = useRef<any>({
          cart: [
            {
              cartItemId: 'item-1',
              id: 'p-1',
              name: 'منتج تجريبي',
              price: 100,
              qty: 2,
            },
          ],
          handleUpdateQty: mockUpdateQty,
          removeFromCart: mockRemove,
          clearCart: mockClear,
          paymentMethod: 'cash',
        });
        const activeCartItemIdRef = useRef<string | null>('item-1');
        const isSubmittingRef = useRef(false);
        const handleConfirmSaleRef = useRef(mockConfirm);
        const handleHoldSaleRef = useRef(vi.fn());

        usePOSKeyboardShortcuts({
          cartLogicRef,
          activeCartItemIdRef,
          isSubmittingRef,
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef,
          handleHoldSaleRef,
          isAnyModalOpen,
        });

        return <div>Test POS Container</div>;
      };

      const { rerender } = render(<TestComponent isAnyModalOpen={true} />);

      // Press F1 -> should not update qty
      fireEvent.keyDown(window, { key: 'F1' });
      expect(mockUpdateQty).not.toHaveBeenCalled();

      // Press Enter -> should not confirm sale
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(mockConfirm).not.toHaveBeenCalled();

      // Press Backspace -> should not remove item
      fireEvent.keyDown(window, { key: 'Backspace' });
      expect(mockRemove).not.toHaveBeenCalled();

      // Press Escape -> should not clear cart
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockClear).not.toHaveBeenCalled();

      // Rerender with isAnyModalOpen = false -> shortcuts should work normally
      rerender(<TestComponent isAnyModalOpen={false} />);
      fireEvent.keyDown(window, { key: 'F1' });
      expect(mockUpdateQty).toHaveBeenCalledWith('item-1', 3);
    });

    it('blocks shortcuts if an element with role="dialog" exists in DOM', () => {
      const mockUpdateQty = vi.fn();

      const TestComponent = () => {
        const cartLogicRef = useRef<any>({
          cart: [{ cartItemId: 'item-1', id: 'p-1', name: 'منتج', price: 100, qty: 1 }],
          handleUpdateQty: mockUpdateQty,
        });
        const activeCartItemIdRef = useRef<string | null>('item-1');
        const isSubmittingRef = useRef(false);
        const handleConfirmSaleRef = useRef(vi.fn());
        const handleHoldSaleRef = useRef(vi.fn());

        usePOSKeyboardShortcuts({
          cartLogicRef,
          activeCartItemIdRef,
          isSubmittingRef,
          setIsCheckoutOpen: vi.fn(),
          setIsHoldOpen: vi.fn(),
          setIsCashflowOpen: vi.fn(),
          handleConfirmSaleRef,
          handleHoldSaleRef,
          isAnyModalOpen: false, // state is false, but DOM has dialog
        });

        return (
          <div>
            <div role="dialog" aria-modal="true">
              Active Dialog Overlay
            </div>
          </div>
        );
      };

      render(<TestComponent />);
      fireEvent.keyDown(window, { key: 'F1' });
      expect(mockUpdateQty).not.toHaveBeenCalled();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. REVIEW-02: Discount presets unit mismatch (% vs DZD)
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-02: NumpadModal discount units in DZD vs %', () => {
    it('displays DZD presets when title contains (دج)', () => {
      const onConfirm = vi.fn();
      render(
        <NumpadModal
          isOpen={true}
          onClose={vi.fn()}
          onConfirm={onConfirm}
          title="تعديل الخصم (دج)"
          isPrice={true}
          presets={[50, 100, 200, 500, 1000]}
          presetUnit="دج"
        />
      );

      // Verify preset buttons exist with دج label
      expect(screen.getByText('100 دج')).toBeDefined();
      expect(screen.getByText('500 دج')).toBeDefined();

      // Click 100 دج chip
      fireEvent.click(screen.getByText('100 دج'));

      // Click confirm
      fireEvent.click(screen.getByText('تأكيد'));
      expect(onConfirm).toHaveBeenCalledWith(100);
    });

    it('falls back to DZD default presets if title has خصم and دج without explicit presets', () => {
      const onConfirm = vi.fn();
      render(
        <NumpadModal
          isOpen={true}
          onClose={vi.fn()}
          onConfirm={onConfirm}
          title="تعديل الخصم (دج)"
          isPrice={true}
        />
      );

      expect(screen.getByText('50 دج')).toBeDefined();
      expect(screen.getByText('1000 دج')).toBeDefined();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. REVIEW-03: Cart resets wholesale prices back to retail when customer is cleared
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-03: Reset wholesale prices when customer is cleared', () => {
    const mockProduct: Product = {
      id: 'p-sugar',
      name: 'سكر 1 كغ',
      barcode: '123456',
      sellPrice: 100,
      wholesalePrice: 85,
      semiWholesalePrice: 90,
      buyPrice: 70,
      shopStock: 50,
      warehouseStock: 0,
      minStock: 5,
      category: 'مواد غذائية',
    };

    it('updates prices to wholesale when customer is wholesale, and restores retail when customer is cleared', () => {
      let customerCat: string | undefined = undefined;

      const { result, rerender } = renderHook(() => useCartLogic(customerCat));

      // Add product as normal retail
      act(() => {
        result.current.addToCart(mockProduct, 1);
      });
      expect(result.current.cart[0]?.price).toBe(100);
      expect(result.current.cart[0]?.isWholesale).toBe(false);

      // Customer category becomes wholesale
      customerCat = 'تاجر جملة';
      rerender();
      expect(result.current.cart[0]?.price).toBe(85);
      expect(result.current.cart[0]?.isWholesale).toBe(true);

      // Customer is cleared (customerCategory becomes undefined)
      customerCat = undefined;
      rerender();
      expect(result.current.cart[0]?.price).toBe(100);
      expect(result.current.cart[0]?.isWholesale).toBe(false);
    });

    it('preserves Divers (999999999) custom price and saved wholesale cart state on initial mount', () => {
      const diversProduct: Product = {
        id: 'p-divers',
        name: 'مواد عامة',
        barcode: '999999999',
        sellPrice: 0,
        wholesalePrice: 0,
        buyPrice: 0,
        shopStock: 9999,
        warehouseStock: 0,
        minStock: 0,
        category: 'متنوع',
      };

      let customerCat: string | undefined = 'تاجر جملة';
      const { result, rerender } = renderHook(() => useCartLogic(customerCat));

      act(() => {
        result.current.addToCart(diversProduct, 1, false, 250);
      });
      expect(result.current.cart[0]?.price).toBe(250);

      // Clearing customer must NOT zero out Divers item price to sellPrice (0)
      customerCat = undefined;
      rerender();
      expect(result.current.cart[0]?.price).toBe(250);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. REVIEW-04: CheckoutModal does not show false discount for wholesale sales
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-04: Accurate appliedDiscount in CheckoutModal', () => {
    it('does not display appliedDiscount when cart has wholesale pricing or manual price without global discount', () => {
      const wholesaleCartItem = {
        cartItemId: 'c-1',
        id: 'p-1',
        name: 'علبة حليب',
        sellPrice: 150, // retail is 150
        price: 130, // wholesale price is 130
        qty: 10,
        stock: 50,
        isWholesale: true,
      };
      const manualPriceItem = {
        cartItemId: 'c-2',
        id: 'p-2',
        name: 'جبن',
        sellPrice: 200,
        price: 180,
        qty: 1,
        stock: 10,
        isManualPrice: true,
      };

      // Total for 10 items at 130 DZD + 1 item at 180 DZD is 1480 DZD
      render(
        <CheckoutModal
          isOpen={true}
          onClose={vi.fn()}
          cart={[wholesaleCartItem as any, manualPriceItem as any]}
          total={1480}
          cashReceived={1480}
          setCashReceived={vi.fn()}
          paymentMethod="cash"
          setPaymentMethod={vi.fn()}
          onConfirmSale={vi.fn()}
          hasCustomer={true}
          selectedCustomer={
            {
              id: 'cust-1',
              name: 'متجر النجاح',
              category: 'wholesale',
            } as any
          }
          customers={[]}
        />
      );

      // Should NOT show "الخصم المطبق على الفاتورة" because it was a wholesale/manual price, not a global discount!
      expect(screen.queryByText(/الخصم المطبق على الفاتورة/)).toBeNull();
    });

    it('displays appliedDiscount when a real global discount is given', () => {
      const cartItem = {
        cartItemId: 'c-1',
        id: 'p-1',
        name: 'سلعة',
        sellPrice: 200,
        price: 200,
        qty: 5,
        stock: 50,
      };

      // Subtotal is 1000, but total is 900 (100 DZD discount)
      render(
        <CheckoutModal
          isOpen={true}
          onClose={vi.fn()}
          cart={[cartItem as any]}
          total={900}
          cashReceived={900}
          setCashReceived={vi.fn()}
          paymentMethod="cash"
          setPaymentMethod={vi.fn()}
          onConfirmSale={vi.fn()}
          hasCustomer={false}
          selectedCustomer={null}
          customers={[]}
        />
      );

      expect(screen.getByText('الخصم المطبق على الفاتورة:')).toBeDefined();
      expect(screen.getByText(/-100/)).toBeDefined();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. REVIEW-05: CustomerSelectModal Enter key & async creation
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-05: CustomerSelectModal button focus and async creation', () => {
    it('does not select a customer when Enter is pressed on a button', () => {
      const onSelectCustomer = vi.fn();
      const mockCustomers: Customer[] = [
        {
          id: 'cust-1',
          name: 'علي بن صالح',
          phone: '0555123456',
          debt: 0,
          creditBalance: 0,
        } as any,
      ];

      render(
        <CustomerSelectModal
          isOpen={true}
          onClose={vi.fn()}
          customers={mockCustomers}
          onSelectCustomer={onSelectCustomer}
          onAddCustomer={vi.fn()}
        />
      );

      const newCustomerBtn = screen.getByText('زبون جديد');
      newCustomerBtn.focus();

      fireEvent.keyDown(newCustomerBtn, { key: 'Enter' });
      // Should NOT select the highlighted customer because focus was on the button!
      expect(onSelectCustomer).not.toHaveBeenCalled();
    });

    it('submits new customer and invokes onAddCustomer with customer payload', () => {
      const onAddCustomer = vi.fn();

      render(
        <CustomerSelectModal
          isOpen={true}
          onClose={vi.fn()}
          customers={[]}
          onSelectCustomer={vi.fn()}
          onAddCustomer={onAddCustomer}
        />
      );

      // Open new customer form
      fireEvent.click(screen.getByText('زبون جديد'));
      const nameInput = screen.getByPlaceholderText('محمد كذا...');
      fireEvent.change(nameInput, { target: { value: 'زبون جديد للاختبار' } });

      // Click save
      const saveBtn = screen.getByText('حفظ واختيار');
      fireEvent.click(saveBtn);

      expect(onAddCustomer).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'زبون جديد للاختبار',
          debt: 0,
        })
      );
      expect(screen.queryByText('إضافة زبون جديد')).toBeNull();
    });

    it('keeps new customer form open and preserves inputs when async onAddCustomer returns false', async () => {
      const onAddCustomer = vi.fn().mockResolvedValue(false);

      render(
        <CustomerSelectModal
          isOpen={true}
          onClose={vi.fn()}
          customers={[]}
          onSelectCustomer={vi.fn()}
          onAddCustomer={onAddCustomer}
        />
      );

      fireEvent.click(screen.getByText('زبون جديد'));
      const nameInput = screen.getByPlaceholderText('محمد كذا...') as HTMLInputElement;
      fireEvent.change(nameInput, { target: { value: 'زبون فشل الحفظ' } });

      fireEvent.click(screen.getByText('حفظ واختيار'));

      await vi.waitFor(() => {
        expect(onAddCustomer).toHaveBeenCalledTimes(1);
      });

      // Form should still be open and input value preserved
      expect(screen.getByText('إضافة زبون جديد')).toBeDefined();
      expect(nameInput.value).toBe('زبون فشل الحفظ');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. REVIEW-06: CartPanel always shows Return (F3) button even with selected customer
  // ─────────────────────────────────────────────────────────────────────────────
  describe('REVIEW-06: CartPanel Return (F3) button visibility', () => {
    const defaultProps: any = {
      cart: [],
      total: 0,
      itemCount: 0,
      updateQty: vi.fn(),
      updatePrice: vi.fn(),
      removeFromCart: vi.fn(),
      onClearCustomer: vi.fn(),
      onOpenCustomerSelect: vi.fn(),
      paymentMethod: 'cash',
      setPaymentMethod: vi.fn(),
      clearCart: vi.fn(),
      globalDiscount: 0,
      setGlobalDiscount: vi.fn(),
      isReturnMode: false,
      onToggleReturnMode: vi.fn(),
      onConfirmSale: vi.fn(),
      onOpenCheckout: vi.fn(),
      onOpenHold: vi.fn(),
      onOpenCashflow: vi.fn(),
    };

    it('renders Return (F3) button when no customer is selected', () => {
      render(<CartPanel {...defaultProps} selectedCustomer={null} />);
      expect(screen.getByLabelText('تفعيل وضع الإرجاع (F3)')).toBeDefined();
    });

    it('renders Return (F3) button even when a customer is selected', () => {
      const selectedCustomer: Customer = {
        id: 'cust-99',
        name: 'أحمد التاجر',
        phone: '0661000000',
        debt: 5000,
        creditBalance: 0,
      } as any;

      render(<CartPanel {...defaultProps} selectedCustomer={selectedCustomer} />);

      // Both the customer badge AND the return button must be present!
      expect(screen.getByText('أحمد التاجر')).toBeDefined();
      expect(screen.getByLabelText('تفعيل وضع الإرجاع (F3)')).toBeDefined();
    });
  });
});
