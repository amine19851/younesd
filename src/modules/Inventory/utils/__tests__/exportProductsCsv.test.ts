import { describe, it, expect } from 'vitest';
import { generateProductsCsv } from '../exportProductsCsv';
import type { Product } from '../../../../shared/types';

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
});
