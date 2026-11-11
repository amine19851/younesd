import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ShiftCloseModal } from '../components/ShiftCloseModal';
import { posSounds } from '../../../../shared/utils/audioUtils';

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playClick: vi.fn(),
    playAdd: vi.fn(),
  },
}));

describe('POS Modernization Wave 10 - Optional & Enhanced Algerian Denomination Counter', () => {
  const baseShift = {
    id: 'shift-w10-1',
    cashier: 'كريم',
    openedAt: '2026-11-11T08:00:00.000Z',
    openingCash: 500000, // 5000.00 DZD
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('supports rapid manual cash entry (including Arabic numerals) without opening denomination counter', () => {
    const onCloseShift = vi.fn();
    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );

    // Denomination counter starts collapsed by default
    expect(screen.queryByTestId('denomination-counter')).not.toBeInTheDocument();

    const toggleBtn = screen.getByRole('button', { name: /حاسبة الأوراق النقدية/i });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

    const manualInput = screen.getByLabelText('إدخال النقد الفعلي (دج)');
    fireEvent.change(manualInput, { target: { value: '٧٥٠٠' } });

    expect(screen.getByText('7500 دج')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق الوردية' }));

    expect(onCloseShift).toHaveBeenCalledTimes(1);
    expect(onCloseShift).toHaveBeenCalledWith(7500);
    // Sound must NOT fire prematurely inside ShiftCloseModal before server confirms
    expect(posSounds.playSuccess).not.toHaveBeenCalled();
  });

  it('remembers cashier toggle preference in localStorage per cashier', () => {
    const { unmount } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={baseShift}
      />
    );

    expect(screen.queryByTestId('denomination-counter')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));
    expect(screen.getByTestId('denomination-counter')).toBeInTheDocument();
    expect(window.localStorage.getItem('superpos_shift_denom_open_كريم')).toBe('true');
    unmount();

    // Reopen for same cashier -> automatically expanded
    const { unmount: unmountSame } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={baseShift}
      />
    );
    expect(screen.getByTestId('denomination-counter')).toBeInTheDocument();
    unmountSame();

    // Different cashier with no preference -> collapsed
    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={vi.fn()}
        shiftData={{ ...baseShift, id: 'shift-w10-2', cashier: 'ياسين' }}
      />
    );
    expect(screen.queryByTestId('denomination-counter')).not.toBeInTheDocument();
  });

  it('computes banknotes, coins (100..5 DZD), loose change, +/- stepper buttons, and Arabic numerals accurately', () => {
    const onCloseShift = vi.fn();
    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );

    fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));

    // Enter Arabic numeral '٢' in 1000 DZD banknote -> 2000 DZD
    fireEvent.change(screen.getByLabelText('فئة 1000 دج'), { target: { value: '٢' } });

    // Click '+' twice on 50 DZD coin -> 100 DZD
    const inc50 = screen.getByLabelText('زيادة فئة 50 دج');
    fireEvent.click(inc50);
    fireEvent.click(inc50);

    // Click '+' on 20 DZD coin and '+' on 5 DZD coin, then '-' on 50 DZD coin
    fireEvent.click(screen.getByLabelText('زيادة فئة 20 دج'));
    fireEvent.click(screen.getByLabelText('زيادة فئة 5 دج'));
    fireEvent.click(screen.getByLabelText('إنقاص فئة 50 دج'));

    // Enter decimal loose coins with Arabic numerals -> 2.5 DZD
    fireEvent.change(screen.getByLabelText('فكة إضافية (دج)'), { target: { value: '٢.٥' } });

    // Total = 2000 (banknote) + 50 + 20 + 5 + 2.5 = 2077.5 DZD
    expect(screen.getByTestId('denomination-counter-total')).toHaveTextContent('2077.5 دج');
    expect(screen.getByText('2077.5 دج')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق الوردية' }));
    expect(onCloseShift).toHaveBeenCalledWith(2077.5);
  });

  it('prevents silent overwrite when manual cash and denomination counter diverge, and lets cashier choose either', () => {
    const onCloseShift = vi.fn();
    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );

    // 1. Cashier enters manual cash first
    const manualInput = screen.getByLabelText('إدخال النقد الفعلي (دج)');
    fireEvent.change(manualInput, { target: { value: '8500' } });
    expect(screen.getByText('8500 دج')).toBeInTheDocument();

    // 2. Opens denomination counter and enters 2 x 2000 = 4000 DZD
    fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));
    fireEvent.change(screen.getByLabelText('فئة 2000 دج'), { target: { value: '2' } });

    // Manual cash MUST NOT be overwritten silently
    expect(screen.getByText('8500 دج')).toBeInTheDocument();
    expect(screen.getByTestId('counter-mismatch-banner')).toBeInTheDocument();

    // Closing now still submits the cashier's manual 8500 without blocking
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق الوردية' }));
    expect(onCloseShift).toHaveBeenLastCalledWith(8500);

    // Clicking "اعتماد مجموع العدّاد" syncs 4000 cleanly and removes mismatch banner
    fireEvent.click(screen.getByRole('button', { name: /اعتماد مجموع العدّاد/i }));
    expect(screen.queryByTestId('counter-mismatch-banner')).not.toBeInTheDocument();
    expect(screen.getByText('4000 دج')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق الوردية' }));
    expect(onCloseShift).toHaveBeenLastCalledWith(4000);
  });

  it('resets state cleanly across modal close/reopen and supports counter reset button', () => {
    const onCloseShift = vi.fn();
    const { rerender } = render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );

    fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));
    fireEvent.change(screen.getByLabelText('فئة 2000 دج'), { target: { value: '4' } });
    expect(screen.getByText('8000 دج')).toBeInTheDocument();

    // Reset button clears counter and synced closingCash
    fireEvent.click(screen.getByLabelText('تصفير العدّاد'));
    expect(screen.getByText('0 دج')).toBeInTheDocument();

    // Re-enter 1 note then close & reopen modal -> must reset cleanly
    fireEvent.change(screen.getByLabelText('فئة 500 دج'), { target: { value: '3' } });
    expect(screen.getByText('1500 دج')).toBeInTheDocument();

    rerender(
      <ShiftCloseModal
        isOpen={false}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );
    rerender(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={onCloseShift}
        shiftData={baseShift}
      />
    );

    expect(screen.getByText('0 دج')).toBeInTheDocument();
    expect((screen.getByLabelText('فئة 500 دج') as HTMLInputElement).value).toBe('');
  });

  it('guards against double submission while request is in progress', async () => {
    let resolvePromise: (() => void) | null = null;
    const pendingSubmit = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolvePromise = resolve;
        })
    );

    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={vi.fn()}
        onCloseShift={pendingSubmit}
        shiftData={baseShift}
        initialCash={3000}
      />
    );

    const submitBtn = screen.getByRole('button', { name: 'إغلاق الوردية' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(pendingSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'جارٍ الإغلاق...' })).toBeDisabled();

    await act(async () => {
      resolvePromise?.();
    });

    expect(screen.getByRole('button', { name: 'إغلاق الوردية' })).not.toBeDisabled();
  });

  it('disables cancel & Escape during submission, handles rejected submit cleanly, and enforces input precision guards', async () => {
    let rejectPromise: ((err: Error) => void) | null = null;
    const rejectingSubmit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPromise = reject;
        })
    );
    const onClose = vi.fn();

    render(
      <ShiftCloseModal
        isOpen={true}
        onClose={onClose}
        onCloseShift={rejectingSubmit}
        shiftData={baseShift}
      />
    );

    // Invalid manual text hides mismatch banner and shows validation error
    const manualInput = screen.getByLabelText('إدخال النقد الفعلي (دج)');
    fireEvent.click(screen.getByText('حاسبة الأوراق النقدية'));
    fireEvent.change(manualInput, { target: { value: 'abc' } });
    fireEvent.change(screen.getByLabelText('فئة 500 دج'), { target: { value: '1' } });
    expect(screen.getByText('المبلغ غير صالح')).toBeInTheDocument();
    expect(screen.queryByTestId('counter-mismatch-banner')).not.toBeInTheDocument();

    // Loose coins ignores > 2 decimal digits and rejects non-numeric text
    const looseInput = screen.getByLabelText('فكة إضافية (دج)') as HTMLInputElement;
    fireEvent.change(looseInput, { target: { value: '12.34' } });
    expect(looseInput.value).toBe('12.34');
    fireEvent.change(looseInput, { target: { value: '12.345' } });
    expect(looseInput.value).toBe('12.34');

    // Re-enter valid cash and trigger rejecting promise
    fireEvent.change(manualInput, { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق الوردية' }));

    // Cancel and Escape must be blocked while request is in flight
    const cancelBtn = screen.getByRole('button', { name: 'إلغاء' });
    expect(cancelBtn).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      rejectPromise?.(new Error('Network failure'));
    });

    // Modal recovers cleanly after rejection
    expect(screen.getByRole('button', { name: 'إلغاء' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'إغلاق الوردية' })).not.toBeDisabled();
  });
});
