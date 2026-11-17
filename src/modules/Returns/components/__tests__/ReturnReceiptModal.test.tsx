import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { ReturnReceiptModal, type ReturnReceiptData } from '../ReturnReceiptModal';

describe('ReturnReceiptModal', () => {
  const mockReceiptData: ReturnReceiptData = {
    id: 'DOC-RET-2026-001',
    originalDocId: 'DOC-SAL-2026-999',
    date: '2026-11-15 10:30',
    amount: 2500,
    customerName: 'كمال بلقاسم',
    refundMethod: 'cash',
    reason: 'منتج معيب أو تالف',
    items: [
      {
        name: 'شاحن هاتف أصلي',
        returnQty: 1,
        refundPrice: 2500,
        lineRefund: 2500,
      },
    ],
  };

  it('renders receipt details correctly when open', () => {
    render(<ReturnReceiptModal isOpen={true} onClose={vi.fn()} receiptData={mockReceiptData} />);

    expect(screen.getByText('وصل إرجاع مبيعات')).toBeDefined();
    expect(screen.getByText('DOC-RET-2026-001')).toBeDefined();
    expect(screen.getByText('DOC-SAL-2026-999')).toBeDefined();
    expect(screen.getByText('كمال بلقاسم')).toBeDefined();
    expect(screen.getByText('شاحن هاتف أصلي')).toBeDefined();
    expect(screen.getByText(/استرداد نقدي من الصندوق/)).toBeDefined();
    expect(screen.getByText('منتج معيب أو تالف')).toBeDefined();
  });

  it('triggers window.print when print button is clicked', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<ReturnReceiptModal isOpen={true} onClose={vi.fn()} receiptData={mockReceiptData} />);

    const printBtn = screen.getByRole('button', { name: /طباعة الوصل/ });
    fireEvent.click(printBtn);

    expect(printSpy).toHaveBeenCalled();
    printSpy.mockRestore();
  });
});
