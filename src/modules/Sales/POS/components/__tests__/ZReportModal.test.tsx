import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ZReportModal, type ZReportData } from '../ZReportModal';

describe('ZReportModal Component', () => {
  const mockReport: ZReportData = {
    shiftId: 'SHIFT-001',
    cashier: 'أحمد الكاشير',
    openedAt: '2026-10-17T08:00:00Z',
    closedAt: '2026-10-17T16:00:00Z',
    openingCashCents: 1000000,
    closingCashCents: 2500000,
    expectedCashCents: 2500000,
    cashDiffCents: 0,
    salesCount: 42,
    totalSalesCents: 1500000,
  };

  let originalOpen: typeof window.open;

  beforeEach(() => {
    originalOpen = window.open;
  });

  afterEach(() => {
    window.open = originalOpen;
    vi.restoreAllMocks();
  });

  it('renders correctly when isOpen is true and zReport is provided', () => {
    const { getByText } = render(
      <ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockReport} />
    );
    expect(getByText('تقرير إغلاق الوردية (Z-Report)')).toBeTruthy();
    expect(getByText(/أحمد الكاشير/)).toBeTruthy();
  });

  it('does not render anything when isOpen is false', () => {
    const { queryByText } = render(
      <ZReportModal isOpen={false} onClose={vi.fn()} zReport={mockReport} />
    );
    expect(queryByText('تقرير إغلاق الوردية (Z-Report)')).toBeNull();
  });

  it('calls onClose when clicking close button', () => {
    const onClose = vi.fn();
    const { getByText } = render(
      <ZReportModal isOpen={true} onClose={onClose} zReport={mockReport} />
    );
    const closeBtn = getByText('إنهاء');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prints via window.open popup without reloading the page', () => {
    const mockPrint = vi.fn();
    const mockClose = vi.fn();
    const mockDocumentWrite = vi.fn();
    const mockDocumentClose = vi.fn();
    const mockFocus = vi.fn();

    const mockWin = {
      document: {
        write: mockDocumentWrite,
        close: mockDocumentClose,
      },
      focus: mockFocus,
      print: mockPrint,
      close: mockClose,
    } as unknown as Window;

    window.open = vi.fn().mockReturnValue(mockWin);

    const { getByText } = render(
      <ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockReport} />
    );

    const printBtn = getByText(/طباعة التقرير/);
    fireEvent.click(printBtn);

    expect(window.open).toHaveBeenCalledWith('', '_blank', 'width=380,height=600');
    expect(mockDocumentWrite).toHaveBeenCalled();
    expect(mockPrint).toHaveBeenCalled();
  });

  it('renders export CSV button and triggers export', () => {
    const { getByText } = render(
      <ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockReport} />
    );

    const exportBtn = getByText('تصدير CSV');
    expect(exportBtn).toBeTruthy();
    expect(() => fireEvent.click(exportBtn)).not.toThrow();
  });

  it('hides oversold section when absent and renders it with zero-cost warning when present', () => {
    const { queryByTestId, rerender, getByText } = render(
      <ZReportModal isOpen={true} onClose={vi.fn()} zReport={mockReport} />
    );
    expect(queryByTestId('zreport-oversold-section')).toBeNull();

    rerender(
      <ZReportModal
        isOpen={true}
        onClose={vi.fn()}
        zReport={{
          ...mockReport,
          oversoldSummary: {
            oversoldSalesCount: 2,
            oversoldItemsCount: 1,
            totalOversoldQty: 4,
            hasZeroCostOversold: true,
            items: [
              {
                productId: 12,
                productName: 'زيت نباتي',
                totalOversoldQty: 4,
                occurrences: 2,
                minStockAfter: -4,
                hasMissingCost: true,
                lastSaleDocId: 'DOC-SALE-12',
              },
            ],
          },
        }}
      />
    );
    expect(getByText('أصناف بيعت بالسالب خلال الوردية')).toBeTruthy();
    expect(getByText('زيت نباتي')).toBeTruthy();
    expect(getByText(/بتكلفة شراء 0 دج/)).toBeTruthy();
  });
});
