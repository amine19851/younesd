import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { CartPanel } from '../components/CartPanel';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { notify } from '../../../../shared/notify';
import type { CartItem, Customer } from '../../../../shared/types';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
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

describe('POS Modernization Wave 4 Suite (Shift Shortcuts F10 & Audio Feedback)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('usePOSKeyboardShortcuts F10 Shift Management', () => {
    interface ShortcutWrapperProps {
      cart: CartItem[];
      shiftId: string | null;
      onCloseShift: (val: boolean) => void;
      onOpenShift: (val: boolean) => void;
    }

    const ShortcutWrapper: React.FC<ShortcutWrapperProps> = ({
      cart,
      shiftId,
      onCloseShift,
      onOpenShift,
    }) => {
      const cartLogicRef = React.useRef({
        cart,
        handleUpdateQty: vi.fn(),
        setIsReturnMode: vi.fn(),
        paymentMethod: 'cash',
        clearCart: vi.fn(),
        removeFromCart: vi.fn(),
      } as unknown as NonNullable<
        Parameters<typeof usePOSKeyboardShortcuts>[0]['cartLogicRef']['current']
      >);

      const activeCartItemIdRef = React.useRef<string | null>(null);
      const isSubmittingRef = React.useRef(false);
      const handleConfirmSaleRef = React.useRef(vi.fn());
      const handleHoldSaleRef = React.useRef(vi.fn());

      usePOSKeyboardShortcuts({
        cartLogicRef,
        activeCartItemIdRef,
        isSubmittingRef,
        setIsCheckoutOpen: vi.fn(),
        setIsHoldOpen: vi.fn(),
        setIsCashflowOpen: vi.fn(),
        handleConfirmSaleRef,
        handleHoldSaleRef,
        setIsShiftCloseModalOpen: onCloseShift,
        setIsShiftOpenModalOpen: onOpenShift,
        currentShiftId: shiftId,
        isAnyModalOpen: false,
      });

      return <div data-testid="pos-shortcut-container">POS Keyboard Active</div>;
    };

    it('opens ShiftCloseModal on F10 when shift is active and cart is empty', () => {
      const onCloseShift = vi.fn();
      const onOpenShift = vi.fn();

      render(
        <ShortcutWrapper
          cart={[]}
          shiftId="shift-100"
          onCloseShift={onCloseShift}
          onOpenShift={onOpenShift}
        />
      );

      fireEvent.keyDown(window, { key: 'F10' });

      expect(onCloseShift).toHaveBeenCalledWith(true);
      expect(onOpenShift).not.toHaveBeenCalled();
      expect(notify.warning).not.toHaveBeenCalled();
    });

    it('opens ShiftOpenModal on F10 when NO shift is active and cart is empty', () => {
      const onCloseShift = vi.fn();
      const onOpenShift = vi.fn();

      render(
        <ShortcutWrapper
          cart={[]}
          shiftId={null}
          onCloseShift={onCloseShift}
          onOpenShift={onOpenShift}
        />
      );

      fireEvent.keyDown(window, { key: 'F10' });

      expect(onOpenShift).toHaveBeenCalledWith(true);
      expect(onCloseShift).not.toHaveBeenCalled();
    });

    it('blocks F10 and warns cashier when cart has active items', () => {
      const onCloseShift = vi.fn();
      const onOpenShift = vi.fn();

      const activeCart: CartItem[] = [
        {
          cartItemId: 'item-1',
          id: 'prod-1',
          name: 'زيت المائدة 5 لتر',
          price: 650,
          qty: 1,
        } as unknown as CartItem,
      ];

      render(
        <ShortcutWrapper
          cart={activeCart}
          shiftId="shift-100"
          onCloseShift={onCloseShift}
          onOpenShift={onOpenShift}
        />
      );

      fireEvent.keyDown(window, { key: 'F10' });

      expect(onCloseShift).not.toHaveBeenCalled();
      expect(onOpenShift).not.toHaveBeenCalled();
      expect(posSounds.playError).toHaveBeenCalled();
      expect(notify.warning).toHaveBeenCalledWith(
        'يرجى تعليق السلة الحالية (F8) أو إتمامها قبل إدارة الوردية'
      );
    });
  });

  describe('CartPanel Audio Feedback on Mouse Actions', () => {
    const mockCart: CartItem[] = [
      {
        cartItemId: 'ci-1',
        id: 'p1',
        name: 'طماطم مصبرة',
        price: 140,
        qty: 2,
        isScale: false,
      } as unknown as CartItem,
    ];

    const defaultProps = {
      cart: mockCart,
      total: 280,
      subtotal: 280,
      changeDue: 0,
      cashReceived: 0,
      setCashReceived: vi.fn(),
      cardReceived: 0,
      setCardReceived: vi.fn(),
      updateQty: vi.fn(),
      updatePrice: vi.fn(),
      removeFromCart: vi.fn(),
      selectedCustomer: null as Customer | null,
      onClearCustomer: vi.fn(),
      onOpenCustomerSelect: vi.fn(),
      paymentMethod: 'cash' as const,
      setPaymentMethod: vi.fn(),
      onConfirmSale: vi.fn(),
      onHoldSale: vi.fn(),
      isSubmitting: false,
      clearCart: vi.fn(),
      globalDiscount: 0,
      setGlobalDiscount: vi.fn(),
      activeCartItemId: null,
      setActiveCartItemId: vi.fn(),
      isReturnMode: false,
      onOpenCashflow: vi.fn(),
      itemCount: 1,
      onOpenCheckout: vi.fn(),
      onOpenHold: vi.fn(),
      reorderCart: vi.fn(),
    };

    it('plays posSounds.playAdd when clicking the plus button in cart line', () => {
      render(<CartPanel {...defaultProps} />);

      const plusBtn = screen.getByLabelText('زيادة كمية طماطم مصبرة');
      fireEvent.click(plusBtn);

      expect(posSounds.playAdd).toHaveBeenCalled();
      expect(defaultProps.updateQty).toHaveBeenCalledWith('ci-1', 3);
    });

    it('plays posSounds.playRemove when clicking the minus button in cart line', () => {
      render(<CartPanel {...defaultProps} />);

      const minusBtn = screen.getByLabelText('تقليل كمية طماطم مصبرة');
      fireEvent.click(minusBtn);

      expect(posSounds.playRemove).toHaveBeenCalled();
      expect(defaultProps.updateQty).toHaveBeenCalledWith('ci-1', 1);
    });

    it('plays posSounds.playRemove when clicking delete row button', () => {
      render(<CartPanel {...defaultProps} />);

      const deleteBtn = screen.getByLabelText('حذف طماطم مصبرة من السلة');
      fireEvent.click(deleteBtn);

      expect(posSounds.playRemove).toHaveBeenCalled();
      expect(defaultProps.removeFromCart).toHaveBeenCalledWith('ci-1');
    });

    it('plays posSounds.playRemove when clicking clear cart button', () => {
      render(<CartPanel {...defaultProps} />);

      const clearBtn = screen.getByLabelText('إفراغ السلة (Esc)');
      fireEvent.click(clearBtn);

      expect(posSounds.playRemove).toHaveBeenCalled();
      expect(defaultProps.clearCart).toHaveBeenCalled();
    });
  });
});
