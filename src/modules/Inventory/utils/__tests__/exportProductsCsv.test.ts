import { describe, it, expect } from 'vitest';
import {
  generateProductsCsv,
  generateLowStockCsv,
  generateBatchesCsv,
  sanitizeCsvText,
  formatBarcodeForCsv,
  type ExpirationBatchExportItem,
} from '../exportProductsCsv';
import type { Product } from '../../../../shared/types';
import type { LowStockProduct } from '../../sessions/types';

describe('exportProductsCsv utility', () => {
  const mockProducts: Product[] = [
    {
      id: 1,
      name: 'حليب كانديا 1ل',
      barcode: '6131234567890',
      category: 'ألبان',
      buyPrice: 110,
      sellPrice: 125,
      wholesalePrice: 120,
      shopStock: 30,
      warehouseStock: 70,
    } as unknown as Product,
    {
      id: 2,
      name: 'سكر "البلور" 1كغ',
      barcode: '6139876543210',
      category: 'مواد أساسية',
      buyPrice: 90,
      sellPrice: 100,
      wholesalePrice: 95,
      shopStock: 15,
      warehouseStock: 0,
    } as unknown as Product,
  ];

  it('starts with UTF-8 BOM character \\uFEFF for Excel compatibility', () => {
    const csv = generateProductsCsv(mockProducts);
    expect(csv.startsWith('\uFEFF')).toBe(true);
  });

  it('includes proper CSV header row in Arabic', () => {
    const csv = generateProductsCsv(mockProducts);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('الاسم');
    expect(lines[0]).toContain('الباركود');
    expect(lines[0]).toContain('مخزون المستودع');
  });

  it('escapes quotes in product names correctly', () => {
    const csv = generateProductsCsv(mockProducts);
    expect(csv).toContain('""البلور""');
  });

  it('formats rows with accurate numbers and computed total stock', () => {
    const csv = generateProductsCsv(mockProducts);
    const lines = csv.split('\n');
    expect(lines.length).toBe(3); // BOM+header + 2 rows
    // Row 1: total stock is 30 + 70 = 100
    expect(lines[1]).toContain(',100');
    // Row 2: total stock is 15 + 0 = 15
    expect(lines[2]).toContain(',15');
  });

  it('generates low stock CSV with deficit amounts and proper headers', () => {
    const mockLowStock: LowStockProduct[] = [
      {
        id: 1,
        name: 'زيت سيم 5ل',
        barcode: '6131112223334',
        shopStock: 2,
        warehouseStock: 1,
        totalStock: 3,
        minStock: 10,
        deficit: 7,
      },
    ];

    const csv = generateLowStockCsv(mockLowStock);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('كمية النقص (العجز)');
    expect(csv).toContain('زيت سيم 5ل');
    expect(csv).toContain(',7'); // deficit is 7
  });

  it('generates batches CSV with UTF-8 BOM, headers, and translated status', () => {
    const mockBatches: ExpirationBatchExportItem[] = [
      {
        productName: 'حليب كانديا 1ل',
        category: 'ألبان',
        batchNo: 'B-2026-01',
        qty: 24,
        expiryDate: '2026-11-20',
        daysLeft: 5,
        status: 'critical',
      },
      {
        productName: 'زبادي طبيعي',
        category: 'ألبان',
        batchNo: 'B-2026-EX',
        qty: 10,
        expiryDate: '2026-11-01',
        daysLeft: -14,
        status: 'expired',
      },
    ];

    const csv = generateBatchesCsv(mockBatches);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('تاريخ الانتهاء');
    expect(csv).toContain('الأيام المتبقية');
    expect(csv).toContain('حرجة (30 يوماً)');
    expect(csv).toContain('منتهية الصلاحية (تالفة)');
    expect(csv).toContain('B-2026-01');
  });

  it('neutralizes formula injection characters (=, +, -, @) with single quote prefix', () => {
    expect(sanitizeCsvText('=cmd|calc')).toBe('"\'=cmd|calc"');
    expect(sanitizeCsvText('+12345')).toBe('"\'+12345"');
    expect(sanitizeCsvText('-99.9')).toBe('"\'-99.9"');
    expect(sanitizeCsvText('@SUM(A1:A10)')).toBe('"\'@SUM(A1:A10)"');
    expect(sanitizeCsvText('منتج عادي')).toBe('"منتج عادي"');
  });

  it('formats barcodes with ="..." formula to prevent Excel scientific notation', () => {
    expect(formatBarcodeForCsv('6131234567890')).toBe('"=""6131234567890"""');
    expect(formatBarcodeForCsv('')).toBe('""');
    expect(formatBarcodeForCsv(null)).toBe('""');
    // If barcode begins with formula trigger, it sanitizes safely
    expect(formatBarcodeForCsv('=12345')).toBe('"\'=12345"');

    const csv = generateProductsCsv(mockProducts);
    expect(csv).toContain('"=""6131234567890"""');
  });
});
