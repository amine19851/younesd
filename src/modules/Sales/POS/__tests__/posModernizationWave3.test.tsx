import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import HeldCartsPanel from '../HeldCartsPanel';
import { ShiftOpenModal } from '../components/ShiftOpenModal';
import { ShiftCloseModal } from '../components/ShiftCloseModal';
import { CashFlowModal } from '../components/CashFlowModal';
import { ZReportModal } from '../components/ZReportModal';
import type { HeldCart, Customer } from '../../../../shared/types';
import { notify } from '../../../../shared/notify';

const mockCustomer = {
  id: 'cust-1',
  name: 'سفيان بن عمر',
  phone: '0550112233',
  debt: 0,
} as unknown as Customer;

const mockHeldCarts: HeldCart[] = [
  {
    id: 'cart-101',
    timestamp: 1700000000000,
    cart: [
      { cartItemId: 'ci-1', id: 'p1', name: 'قهوة 250غ', price: 320, qty: 2 },
      { cartItemId: 'ci-2', id: 'p2', name: 'حليب 1 لتر', price: 110, qty: 1 },
    ] as unknown as HeldCart['cart'],
    customer: mockCustomer,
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
    listSuspended: vi.fn().mockReturnValue(new Promise(() => {})),
    resume: vi.fn().mockResolvedValue({ ok: true }),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
  },
}));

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
  },
}));

describe('POS Modernization Wave 3 Suite (HeldCarts, Shifts, Denominations, Accessibility)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('1. HeldCartsPanel Modernization (Item Preview & Non-Empty Cart Protection)', () => {
    it('toggles item preview list when clicking "معاينة الأصناف"', () => {
      render(<HeldCartsPanel isOpen={true} onClose={vi.fn()} onResume={vi.fn()} />);

      // Initially items are collapsed
      expect(screen.queryByText('قهوة 250غ')).toBeNull();

      // Click preview
      fireEvent.click(screen.getByText('معاينة الأصناف'));
      expect(screen.getByText('قهوة 250غ')).toBeDefined();
      expect(screen.getByText('حليب 1 لتر')).toBeDefined();

      // Click hide
      fireEvent.click(screen.getByText('إخفاء الأصناف'));
      expect(screen.queryByText('قهوة 250غ')).toBeNull();
    });

    it('prompts confirmation before replacing a non-empty active cart and supports "دمج" (merge) mode', async () => {
      const onResume = vi.fn();
      const onClose = vi.fn();

      // Simulate user rejecting replacement first
      vi.mocked(notify.confirm).mockResolvedValueOnce(false);

      render(
        <HeldCartsPanel
          isOpen={true}
          onClose={onClose}
          onResume={onResume}
          activeCartItemsCount={3}
        />
      );

      // Click replace ("استئناف") -> should ask confirmation and abort when false
      fireEvent.click(screen.getByText('استئناف'));
      await waitFor(() => {
        expect(notify.confirm).toHaveBeenCalledWith(
          expect.stringContaining('السلة الحالية تحتوي على أصناف')
        );
      });
      expect(onResume).not.toHaveBeenCalled();

      // Click merge ("دمج") -> should resume with 'merge' mode without destructive replacement prompt
      const mergeBtn = screen.getByText('دمج');
      fireEvent.click(mergeBtn);
      await waitFor(() => {
        expect(onResume).toHaveBeenCalledWith(mockHeldCarts[0], 'merge');
      });
    });
  });

  describe('2. ShiftOpenModal Direct Input & Quick Presets', () => {
    it('allows direct keyboard input and preset selection for opening cash', () => {
      const onOpenShift = vi.fn();
      render(<ShiftOpenModal isOpen={true} onClose={vi.fn()} onOpenShift={onOpenShift} />);

      // Click +5000 دج preset
      fireEvent.click(screen.getByText('+5000 دج'));
      expect(screen.getByText('5000 دج')).toBeDefined();

      // Type 7500 directly in input
      const input = screen.getByLabelText('المبلغ الافتتاحي (دج)');
      fireEvent.change(input, { target: { value: '7500' } });

      fireEvent.click(screen.getByText('فتح الوردية'));
      expect(onOpenShift).toHaveBeenCalledWith(7500);
    });
  });

  describe('3. ShiftCloseModal Algerian Denomination Counter', () => {
    const mockShift = {
      id: 'shift-1',
      cashier: 'أمين',
      openedAt: '2026-11-09T08:00:00Z',
      openingCash: 500000, // 5000 DZD in cents
    };

    it('computes closing cash automatically from Algerian banknote denominations (2000, 1000, 500, 200, 100)', () => {
      const onCloseShift = vi.fn();
      render(
        <ShiftCloseModal
          isOpen={true}
          onClose={vi.fn()}
          onCloseShift={onCloseShift}
          shiftData={mockShift}
        />
      );

      // Open denomination counter
      fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));
      expect(screen.getByTestId('denomination-counter')).toBeDefined();

      // Enter 3 notes of 2000 DZD (= 6000) and 2 notes of 500 DZD (= 1000) -> Total = 7000 DZD
      const input2000 = screen.getByLabelText('فئة 2000 دج');
      const input500 = screen.getByLabelText('فئة 500 دج');

      fireEvent.change(input2000, { target: { value: '3' } });
      fireEvent.change(input500, { target: { value: '2' } });

      expect(screen.getByText('7000 دج')).toBeDefined();

      fireEvent.click(screen.getByText('إغلاق الوردية'));
      expect(onCloseShift).toHaveBeenCalledWith(7000);
    });
  });

  describe('4. Modal Dialog Accessibility Attributes (role="dialog" & aria-modal="true")', () => {
    it('ensures CashFlowModal and ZReportModal expose role="dialog" and aria-modal="true"', () => {
      const { unmount } = render(
        <CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />
      );
      const cfDialog = screen.getByRole('dialog');
      expect(cfDialog.getAttribute('aria-modal')).toBe('true');
      unmount();

      render(
        <ZReportModal
          isOpen={true}
          onClose={vi.fn()}
          zReport={{
            shiftId: 's-1',
            cashier: 'Admin',
            openedAt: '2026-11-09T08:00:00Z',
            closedAt: '2026-11-09T16:00:00Z',
            openingCashCents: 100000,
            closingCashCents: 200000,
            expectedCashCents: 200000,
            cashDiffCents: 0,
            salesCount: 5,
            totalSalesCents: 100000,
          }}
        />
      );
      const zrDialog = screen.getByRole('dialog');
      expect(zrDialog.getAttribute('aria-modal')).toBe('true');
    });

    it('closes CashFlowModal and ZReportModal when Escape key is pressed', () => {
      const onCfClose = vi.fn();
      const { unmount } = render(
        <CashFlowModal isOpen={true} onClose={onCfClose} onConfirm={vi.fn()} />
      );
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
      expect(onCfClose).toHaveBeenCalledTimes(1);
      unmount();

      const onZrClose = vi.fn();
      render(
        <ZReportModal
          isOpen={true}
          onClose={onZrClose}
          zReport={{
            shiftId: 's-1',
            cashier: 'Admin',
            openedAt: '2026-11-09T08:00:00Z',
            closedAt: '2026-11-09T16:00:00Z',
            openingCashCents: 100000,
            closingCashCents: 200000,
            expectedCashCents: 200000,
            cashDiffCents: 0,
            salesCount: 5,
            totalSalesCents: 100000,
          }}
        />
      );
      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
      expect(onZrClose).toHaveBeenCalledTimes(1);
    });
  });
});
