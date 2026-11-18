import { describe, it, expect, vi } from 'vitest';
import { exportToExcel, exportToPDF } from '../exportReports';

vi.mock('@e965/xlsx', () => {
  return {
    utils: {
      book_new: vi.fn(() => ({})),
      aoa_to_sheet: vi.fn(data => ({ data })),
      book_append_sheet: vi.fn(),
    },
    writeFile: vi.fn(),
  };
});

vi.mock('jspdf', () => {
  return {
    default: class MockPDF {
      setFontSize = vi.fn();
      text = vi.fn();
      addPage = vi.fn();
      save = vi.fn();
      lastAutoTable = { finalY: 100 };
    },
  };
});

vi.mock('jspdf-autotable', () => {
  return {
    default: vi.fn(),
  };
});

describe('exportReports with full financial breakdown', () => {
  const fullData = {
    summary: {
      revenue: 1000,
      transactions: 10,
      grossProfit: 400,
      netProfit: 350,
      expenses: 50,
      returnsTotal: 20,
    },
    topProducts: [{ name: 'A', qty: 1, revenue: 10, profit: 5 }],
    movements: [{ posting_date: '2026-08-11', productName: 'A', qty_change: 1 }],
    valuation: { totalValue: 100, byCategory: { Cat1: { qty: 10, value: 100 } } },
  };

  it('should export to excel including grossProfit, netProfit, expenses, returns and date range', async () => {
    await exportToExcel(
      fullData as unknown as Parameters<typeof exportToExcel>[0],
      '2026-10-01 to 2026-10-31'
    );
    const XLSX = await import('@e965/xlsx');

    expect(XLSX.utils.book_new).toHaveBeenCalled();
    expect(XLSX.utils.aoa_to_sheet).toHaveBeenCalled();

    // Verify aoa_to_sheet was called with rows containing financial fields
    const calls = vi.mocked(XLSX.utils.aoa_to_sheet).mock.calls;
    const firstCall = calls[0];
    expect(firstCall).toBeDefined();
    const summarySheetRows = (firstCall?.[0] ?? []) as string[][];

    // Find rows
    const headerRow = summarySheetRows.find(r => r[0]?.includes('تقرير المبيعات والنشاط التحليلي'));
    expect(headerRow?.[1]).toContain('2026-10-01 to 2026-10-31');

    const grossProfitRow = summarySheetRows.find(r => r[0]?.includes('مجمل الربح'));
    expect(grossProfitRow).toBeDefined();

    const expensesRow = summarySheetRows.find(r => r[0]?.includes('المصاريف التشغيلية'));
    expect(expensesRow).toBeDefined();

    const netProfitRow = summarySheetRows.find(r => r[0]?.includes('صافي الربح'));
    expect(netProfitRow).toBeDefined();

    const returnsRow = summarySheetRows.find(r => r[0]?.includes('المرتجعات'));
    expect(returnsRow).toBeDefined();

    const wb = vi.mocked(XLSX.utils.book_new).mock.results[0]?.value as {
      Workbook?: { Views?: Array<{ RTL?: boolean }> };
    };
    expect(wb?.Workbook?.Views?.[0]?.RTL).toBe(true);
    const summarySheetObj = vi.mocked(XLSX.utils.aoa_to_sheet).mock.results[0]?.value as {
      '!cols'?: Array<{ wch?: number }>;
    };
    expect(summarySheetObj?.['!cols']?.length).toBeGreaterThan(0);
  });

  it('should export to pdf with financial fields and date range using autoTable(doc, ...)', async () => {
    const autoTable = (await import('jspdf-autotable')).default;
    vi.mocked(autoTable).mockClear();

    await expect(
      exportToPDF(
        fullData as unknown as Parameters<typeof exportToPDF>[0],
        '2026-10-01 to 2026-10-31'
      )
    ).resolves.not.toThrow();

    expect(autoTable).toHaveBeenCalledTimes(2);
  });

  it('handles empty summary gracefully', async () => {
    await expect(exportToExcel({}, '2026-10-01')).resolves.not.toThrow();
    await expect(exportToPDF({}, '2026-10-01')).resolves.not.toThrow();
  });
});
