import type { Product } from '../../../shared/types';
import type { LowStockProduct } from '../sessions/types';

/**
 * Generates CSV string from products with UTF-8 BOM for proper Arabic display in Excel.
 */
export function generateProductsCsv(products: Product[]): string {
  const headers = [
    'الرقم',
    'الاسم',
    'الباركود',
    'التصنيف',
    'سعر الشراء (دج)',
    'سعر البيع (دج)',
    'سعر الجملة (دج)',
    'مخزون المحل',
    'مخزون المستودع',
    'المخزون الإجمالي',
  ];

  const rows = products.map((p, idx) => [
    idx + 1,
    `"${(p.name || '').replace(/"/g, '""')}"`,
    `"${p.barcode || ''}"`,
    `"${p.category || ''}"`,
    p.buyPrice || 0,
    p.sellPrice || 0,
    p.wholesalePrice || 0,
    p.shopStock || 0,
    p.warehouseStock || 0,
    (p.shopStock || 0) + (p.warehouseStock || 0),
  ]);

  return '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

/**
 * Generates CSV string from low stock products with UTF-8 BOM for Excel.
 */
export function generateLowStockCsv(products: LowStockProduct[]): string {
  const headers = [
    'الرقم',
    'الاسم',
    'الباركود',
    'المخزون الإجمالي',
    'مخزون المحل',
    'مخزون المستودع',
    'الحد الأدنى',
    'كمية النقص (العجز)',
  ];

  const rows = products.map((p, idx) => [
    idx + 1,
    `"${(p.name || '').replace(/"/g, '""')}"`,
    `"${p.barcode || ''}"`,
    p.totalStock,
    p.shopStock,
    p.warehouseStock,
    p.minStock,
    p.deficit,
  ]);

  return '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

/**
 * Triggers browser download for low stock CSV file.
 */
export function exportLowStockToCSV(
  products: LowStockProduct[],
  filename = 'low_stock_report.csv'
): void {
  const csvContent = generateLowStockCsv(products);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Triggers browser download for products CSV file.
 */
export function exportProductsToCSV(products: Product[], filename = 'products.csv'): void {
  const csvContent = generateProductsCsv(products);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
