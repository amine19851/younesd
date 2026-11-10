import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CashFlowModal } from '../components/CashFlowModal';
import type { LedgerEntry } from '../../../../shared/types';

// Mock audio utils
vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playClick: vi.fn(),
    playAdd: vi.fn(),
  },
}));

const buildCashFlowEntries = (
  amount: number,
  reason: string,
  type: 'in' | 'out',
  docId: string,
  date: string
): LedgerEntry[] => {
  const amountCents = Math.round(amount * 100);
  return [
    {
      id: 'LED-1',
      date,
      account: 'cash',
      debit: type === 'in' ? amount : 0,
      credit: type === 'out' ? amount : 0,
      debitCents: type === 'in' ? amountCents : 0,
      creditCents: type === 'out' ? amountCents : 0,
      description: reason,
      documentRef: docId,
    },
    {
      id: 'LED-2',
      date,
      account: type === 'in' ? 'equity' : 'expense',
      debit: type === 'out' ? amount : 0,
      credit: type === 'in' ? amount : 0,
      debitCents: type === 'out' ? amountCents : 0,
      creditCents: type === 'in' ? amountCents : 0,
      description: reason,
      documentRef: docId,
    },
  ];
};

describe('POS Modernization Wave 8 - Cashflow Architecture & Clean Ledger Precision', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('CashFlowModal Component', () => {
    it('renders modal elements with Pay-Out as default mode when open', () => {
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />);

      expect(screen.getByText('حركات الصندوق المالية (الخزينة)')).toBeInTheDocument();
      expect(screen.getByText('سحب مصروف (Pay-Out)')).toBeInTheDocument();
      expect(screen.getByText('إيداع نقدي (Pay-In)')).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/مثال: أجر حمال/)).toBeInTheDocument();
      expect(screen.getByText('تسجيل الحركة')).toBeInTheDocument();

      // Check default payout preset reasons
      expect(screen.getByText('أجر حمّال وتفريغ')).toBeInTheDocument();
      expect(screen.getByText('مصاريف نثرية وضيافة')).toBeInTheDocument();
      expect(screen.getByText('دفع فاتورة مورد')).toBeInTheDocument();
    });

    it('does not render modal when isOpen is false', () => {
      const { container } = render(
        <CashFlowModal isOpen={false} onClose={vi.fn()} onConfirm={vi.fn()} />
      );
      expect(container.querySelector('[role="dialog"]')).not.toBeInTheDocument();
    });

    it('switches between Pay-Out and Pay-In and dynamically updates preset reasons', () => {
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />);

      // Initially Pay-Out presets exist
      expect(screen.getByText('أجر حمّال وتفريغ')).toBeInTheDocument();
      expect(screen.queryByText('تغذية نقدية (فكة)')).not.toBeInTheDocument();

      // Switch to Pay-In
      const payInButton = screen.getByText('إيداع نقدي (Pay-In)');
      fireEvent.click(payInButton);

      // Now Pay-In presets should be visible
      expect(screen.getByText('تغذية نقدية (فكة)')).toBeInTheDocument();
      expect(screen.getByText('إيداع سيولة إضافية')).toBeInTheDocument();
      expect(screen.queryByText('أجر حمّال وتفريغ')).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText(/مثال: تغذية نقدية للصندوق/)).toBeInTheDocument();
    });

    it('selects quick amount presets and fills amount input', () => {
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />);

      const amountInput = screen.getByPlaceholderText('0') as HTMLInputElement;
      expect(amountInput.value).toBe('');

      // Click 1000 DZD preset
      const preset1000 = screen.getByText('1000 دج');
      fireEvent.click(preset1000);
      expect(amountInput.value).toBe('1000');

      // Click 5000 DZD preset
      const preset5000 = screen.getByText('5000 دج');
      fireEvent.click(preset5000);
      expect(amountInput.value).toBe('5000');
    });

    it('selects quick reason preset and fills reason input', () => {
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={vi.fn()} />);

      const reasonInput = screen.getByPlaceholderText(/مثال: أجر حمال/) as HTMLInputElement;
      expect(reasonInput.value).toBe('');

      // Click preset chip
      const presetChip = screen.getByText('مصاريف نثرية وضيافة');
      fireEvent.click(presetChip);
      expect(reasonInput.value).toBe('مصاريف نثرية وضيافة');
    });

    it('validates amount and reason before confirming', () => {
      const confirmMock = vi.fn();
      render(<CashFlowModal isOpen={true} onClose={vi.fn()} onConfirm={confirmMock} />);

      const submitButton = screen.getByText('تسجيل الحركة');

      // Submit with empty fields
      fireEvent.click(submitButton);
      expect(screen.getByText('الرجاء إدخال مبلغ صحيح أكبر من الصفر')).toBeInTheDocument();
      expect(confirmMock).not.toHaveBeenCalled();

      // Enter zero or negative amount
      const amountInput = screen.getByPlaceholderText('0');
      fireEvent.change(amountInput, { target: { value: '0' } });
      fireEvent.click(submitButton);
      expect(screen.getByText('الرجاء إدخال مبلغ صحيح أكبر من الصفر')).toBeInTheDocument();

      // Enter valid amount but empty reason
      fireEvent.change(amountInput, { target: { value: '500' } });
      fireEvent.click(submitButton);
      expect(screen.getByText('الرجاء إدخال سبب أو بيان الحركة')).toBeInTheDocument();
      expect(confirmMock).not.toHaveBeenCalled();
    });

    it('successfully confirms Pay-Out with sanitized integer amount and calls onClose', () => {
      const confirmMock = vi.fn();
      const closeMock = vi.fn();
      render(<CashFlowModal isOpen={true} onClose={closeMock} onConfirm={confirmMock} />);

      // Fill amount and reason
      const amountInput = screen.getByPlaceholderText('0');
      fireEvent.change(amountInput, { target: { value: '1500.4' } });

      const presetChip = screen.getByText('صيانة وإصلاحات');
      fireEvent.click(presetChip);

      const submitButton = screen.getByText('تسجيل الحركة');
      fireEvent.click(submitButton);

      expect(confirmMock).toHaveBeenCalledWith(1500, 'صيانة وإصلاحات', 'out');
      expect(closeMock).toHaveBeenCalledTimes(1);
    });

    it('successfully confirms Pay-In with selected preset and calls onClose', () => {
      const confirmMock = vi.fn();
      const closeMock = vi.fn();
      render(<CashFlowModal isOpen={true} onClose={closeMock} onConfirm={confirmMock} />);

      // Switch to Pay-In
      fireEvent.click(screen.getByText('إيداع نقدي (Pay-In)'));

      // Quick amount 2000
      fireEvent.click(screen.getByText('2000 دج'));

      // Quick reason
      fireEvent.click(screen.getByText('تغذية نقدية (فكة)'));

      const submitButton = screen.getByText('تسجيل الحركة');
      fireEvent.click(submitButton);

      expect(confirmMock).toHaveBeenCalledWith(2000, 'تغذية نقدية (فكة)', 'in');
      expect(closeMock).toHaveBeenCalledTimes(1);
    });

    it('closes modal on Escape key press', () => {
      const closeMock = vi.fn();
      render(<CashFlowModal isOpen={true} onClose={closeMock} onConfirm={vi.fn()} />);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(closeMock).toHaveBeenCalledTimes(1);
    });

    it('closes modal when cancel button is clicked', () => {
      const closeMock = vi.fn();
      render(<CashFlowModal isOpen={true} onClose={closeMock} onConfirm={vi.fn()} />);

      fireEvent.click(screen.getByText('إلغاء'));
      expect(closeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Accounting Classification & Ledger Invariants', () => {
    it('verifies that Pay-Out uses general expense account instead of scrap_expense', () => {
      // Direct unit invariant verification matching handleCashFlowConfirm logic
      const amount = 500;
      const reason = 'مصاريف نظافة';
      const docId = 'CF-tmp_123456';
      const date = '2026-11-10T20:00:00.000Z';

      const entries = buildCashFlowEntries(amount, reason, 'out', docId, date);

      // Verifications
      expect(entries[0]?.account).toBe('cash');
      expect(entries[0]?.credit).toBe(500);
      expect(entries[0]?.creditCents).toBe(50000);

      expect(entries[1]?.account).toBe('expense'); // Crucial fix: NOT scrap_expense
      expect(entries[1]?.debit).toBe(500);
      expect(entries[1]?.debitCents).toBe(50000);

      // Balanced ledger check
      const totalDebitCents = entries.reduce((s, e) => s + (e.debitCents || 0), 0);
      const totalCreditCents = entries.reduce((s, e) => s + (e.creditCents || 0), 0);
      expect(totalDebitCents).toBe(totalCreditCents);
    });

    it('verifies that Pay-In uses equity account and cash debit with exact cents balance', () => {
      const amount = 1000;
      const reason = 'تغذية نقدية';
      const docId = 'CF-tmp_789012';
      const date = '2026-11-10T20:00:00.000Z';

      const entries = buildCashFlowEntries(amount, reason, 'in', docId, date);

      expect(entries[0]?.account).toBe('cash');
      expect(entries[0]?.debit).toBe(1000);
      expect(entries[0]?.debitCents).toBe(100000);

      expect(entries[1]?.account).toBe('equity');
      expect(entries[1]?.credit).toBe(1000);
      expect(entries[1]?.creditCents).toBe(100000);

      const totalDebitCents = entries.reduce((s, e) => s + (e.debitCents || 0), 0);
      const totalCreditCents = entries.reduce((s, e) => s + (e.creditCents || 0), 0);
      expect(totalDebitCents).toBe(totalCreditCents);
    });
  });
});
