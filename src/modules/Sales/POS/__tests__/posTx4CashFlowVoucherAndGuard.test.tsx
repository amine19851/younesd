import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CashFlowModal } from '../components/CashFlowModal';
import { buildReceiptEscpos } from '../../../../core/hardware/escpos';
import { printerService } from '../../../../core/hardware/printerService';

describe('Wave POS-TX-4 — Thermal 80mm Cash Vouchers & CashFlowModal Float Error Surface', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('generates distinct ESC/POS thermal headers for voucher_out, voucher_in, and debt_payment', () => {
    const decoder = new TextDecoder();

    const outBytes = buildReceiptEscpos(
      {
        documentType: 'voucher_out',
        voucherReason: 'أجر حمّال',
        invoiceNumber: 'CF-OUT-1',
        items: [{ name: 'أجر حمّال', quantity: 1, unitPriceCents: 50000, totalCents: 50000 }],
        totalCents: 50000,
        payments: { cashCents: 50000 },
      },
      { storeName: 'SuperPOS', paperSize: '80mm' }
    );
    const outText = decoder.decode(outBytes);
    expect(outText).toContain('سند صرف نقدي / BON DE SORTIE CAISSE');
    expect(outText).toContain('أجر حمّال');

    const inBytes = buildReceiptEscpos(
      {
        documentType: 'voucher_in',
        voucherReason: 'تغذية فكة',
        invoiceNumber: 'CF-IN-1',
        items: [{ name: 'تغذية فكة', quantity: 1, unitPriceCents: 200000, totalCents: 200000 }],
        totalCents: 200000,
        payments: { cashCents: 200000 },
      },
      { storeName: 'SuperPOS', paperSize: '80mm' }
    );
    expect(decoder.decode(inBytes)).toContain("سند قبض نقدي / BON D'ENTREE CAISSE");

    const debtBytes = buildReceiptEscpos(
      {
        documentType: 'debt_payment',
        voucherReason: 'تسديد دفعة دين زبون',
        invoiceNumber: 'PAY-DEBT-1',
        customerName: 'أحمد بن علي',
        items: [{ name: 'تسديد دين', quantity: 1, unitPriceCents: 100000, totalCents: 100000 }],
        totalCents: 100000,
        payments: { cashCents: 100000 },
        remainingDebtCents: 250000,
      },
      { storeName: 'SuperPOS', paperSize: '80mm' }
    );
    const debtText = decoder.decode(debtBytes);
    expect(debtText).toContain('وصل تسديد دين زبون / RECU DE REGLEMENT');
    expect(debtText).toContain('2500.00 DZD');
  });

  it('prints thermal cash voucher cleanly via printerService.printCashVoucher', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const res = await printerService.printCashVoucher(
      {
        voucherType: 'voucher_out',
        reference: 'CF-VCH-1',
        amountCents: 75000,
        reason: 'شراء مستلزمات نظافة',
        cashierName: 'أمين',
      },
      { printMode: 'browser', storeName: 'SuperPOS' }
    );
    expect(res.success).toBe(true);
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('keeps CashFlowModal open and surfaces exact INSUFFICIENT_CASH_FLOAT Arabic message on rejection', async () => {
    const onClose = vi.fn();
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('الرصيد النقدي المتاح في درج الوردية (500 دج) لا يكفي لصرف مبلغ 800 دج')
      );

    render(<CashFlowModal isOpen={true} onClose={onClose} onConfirm={onConfirm} />);

    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '800' } });
    fireEvent.click(screen.getByText('أجر حمّال وتفريغ'));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /تسجيل الحركة/i }));
    });

    await waitFor(() => {
      expect(
        screen.getByText('الرصيد النقدي المتاح في درج الوردية (500 دج) لا يكفي لصرف مبلغ 800 دج')
      ).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
