import { describe, it, expect, vi } from 'vitest';
import { exportToExcel, exportToPDF } from '../exportReports';

vi.mock('xlsx', () => {
  return {
    utils: {
      book_new: vi.fn(() => ({})),
      aoa_to_sheet: vi.fn(() => ({})),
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
      autoTable = vi.fn();
      lastAutoTable = { finalY: 100 };
    },
  };
});

vi.mock('jspdf-autotable', () => {
  return {
    default: vi.fn(),
  };
});

describe('exportReports', () => {
  const fullData = {
    summary: { revenue: 100, transactions: 1 },
    topProducts: [{ name: 'A', qty: 1, revenue: 10, profit: 5 }],
    movements: [{ posting_date: '2026-08-11', productName: 'A', qty_change: 1 }],
    valuation: { totalValue: 100, byCategory: { Cat1: { qty: 10, value: 100 } } },
  };

  it('should export to excel with all data without errors', () => {
    expect(() =>
      exportToExcel(fullData as unknown as Parameters<typeof exportToExcel>[0], 'TestReport')
    ).not.toThrow();
  });

  it('should export to excel with low stock data without errors', () => {
    const dataWithLowStock = {
      ...fullData,
      lowStock: [
        {
          id: 'p1',
          name: 'حليب',
          barcode: '123',
          category: 'ألبان',
          shopStock: 2,
          warehouseStock: 1,
          totalStock: 3,
          minStock: 10,
        },
      ],
    };
    expect(() =>
      exportToExcel(
        dataWithLowStock as unknown as Parameters<typeof exportToExcel>[0],
        'TestReport'
      )
    ).not.toThrow();
  });

  it('should export to excel with empty data without errors', () => {
    expect(() => exportToExcel({}, 'TestReport')).not.toThrow();
  });

  it('should export to pdf with all data without errors', () => {
    expect(() =>
      exportToPDF(fullData as unknown as Parameters<typeof exportToPDF>[0], 'TestReport')
    ).not.toThrow();
  });

  it('should export to pdf with empty data without errors', () => {
    expect(() => exportToPDF({}, 'TestReport')).not.toThrow();
  });
});
