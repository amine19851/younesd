import { describe, it, expect, vi, beforeEach } from 'vitest';
import { exportToExcel, exportToPDF, sanitizeExcelCell } from '../exportReports';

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

const mockAddImage = vi.fn();
const mockAddPage = vi.fn();
const mockSave = vi.fn();

vi.mock('jspdf', () => {
  return {
    default: class MockPDF {
      addImage = mockAddImage;
      addPage = mockAddPage;
      save = mockSave;
    },
  };
});

describe('exportReports with full financial breakdown & Arabic RTL PDF', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const fullData = {
    summary: {
      revenue: 1000,
      transactions: 10,
      grossProfit: 400,
      netProfit: 350,
      expenses: 50,
      returnsTotal: 20,
    },
    topProducts: [{ name: 'حليب طازج', qty: 1, revenue: 100, profit: 30 }],
    movements: [{ posting_date: '2026-08-11', productName: 'حليب طازج', qty_change: 1 }],
    valuation: { totalValue: 100, byCategory: { 'مواد غذائية': { qty: 10, value: 100 } } },
  };

  it('sanitizes dangerous Excel formula prefixes per OWASP guidelines', () => {
    expect(sanitizeExcelCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(sanitizeExcelCell('+cmd|/C calc')).toBe("'+cmd|/C calc");
    expect(sanitizeExcelCell('-1+1')).toBe("'-1+1");
    expect(sanitizeExcelCell('@IMPORTXML')).toBe("'@IMPORTXML");
    expect(sanitizeExcelCell(1250)).toBe(1250);
    expect(sanitizeExcelCell('منتج عادي')).toBe('منتج عادي');
  });

  it('should export to excel including grossProfit, netProfit, expenses, returns, RTL & sanitized cells', async () => {
    const formulaData = {
      ...fullData,
      topProducts: [{ name: '=HYPERLINK("http://evil")', qty: 2, revenue: 200, profit: 50 }],
    };

    await exportToExcel(
      formulaData as unknown as Parameters<typeof exportToExcel>[0],
      '2026-10-01 إلى 2026-10-31'
    );
    const XLSX = await import('@e965/xlsx');

    expect(XLSX.utils.book_new).toHaveBeenCalled();
    expect(XLSX.utils.aoa_to_sheet).toHaveBeenCalled();

    const calls = vi.mocked(XLSX.utils.aoa_to_sheet).mock.calls;
    const summarySheetRows = (calls[0]?.[0] ?? []) as Array<Array<string | number>>;

    const headerRow = summarySheetRows.find(r =>
      String(r[0]).includes('تقرير المبيعات والنشاط التحليلي')
    );
    expect(String(headerRow?.[1])).toContain('2026-10-01 إلى 2026-10-31');

    expect(summarySheetRows.find(r => String(r[0]).includes('مجمل الربح'))).toBeDefined();
    expect(summarySheetRows.find(r => String(r[0]).includes('المصاريف التشغيلية'))).toBeDefined();
    expect(summarySheetRows.find(r => String(r[0]).includes('صافي الربح'))).toBeDefined();
    expect(summarySheetRows.find(r => String(r[0]).includes('المرتجعات'))).toBeDefined();

    // Verify OWASP formula sanitization applied inside sheet data
    const injectedRow = summarySheetRows.find(r => String(r[1]).includes('HYPERLINK'));
    expect(injectedRow?.[1]).toBe('\'=HYPERLINK("http://evil")');

    const wb = vi.mocked(XLSX.utils.book_new).mock.results[0]?.value as {
      Workbook?: { Views?: Array<{ RTL?: boolean }> };
    };
    expect(wb?.Workbook?.Views?.[0]?.RTL).toBe(true);
  });

  it('should export Arabic RTL PDF via high-DPI Canvas pages embedded into jsPDF', async () => {
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      direction: 'ltr',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
    };

    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
          toDataURL: () => 'data:image/png;base64,MOCK_ARABIC_PAGE',
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    try {
      await exportToPDF(
        fullData as unknown as Parameters<typeof exportToPDF>[0],
        '2026-10-01 إلى 2026-10-31'
      );

      expect(mockCtx.direction).toBe('rtl');
      expect(mockCtx.fillText).toHaveBeenCalledWith(
        expect.stringContaining('التقرير المالي والتحليلي الشامل'),
        expect.any(Number),
        expect.any(Number)
      );
      expect(mockCtx.fillText).toHaveBeenCalledWith(
        expect.stringContaining('حليب طازج'),
        expect.any(Number),
        expect.any(Number)
      );
      expect(mockCtx.fillText).toHaveBeenCalledWith(
        expect.stringContaining('حركات المخزون خلال الفترة'),
        expect.any(Number),
        expect.any(Number)
      );
      expect(mockAddImage).toHaveBeenCalledWith(
        'data:image/png;base64,MOCK_ARABIC_PAGE',
        'PNG',
        0,
        0,
        210,
        297
      );
      expect(mockSave).toHaveBeenCalledWith('SuperPOS_Report_2026-10-01 إلى 2026-10-31.pdf');
    } finally {
      createSpy.mockRestore();
    }
  });

  it('handles empty summary gracefully', async () => {
    await expect(exportToExcel({}, '2026-10-01')).resolves.not.toThrow();
    await expect(exportToPDF({}, '2026-10-01')).resolves.not.toThrow();
  });
});
