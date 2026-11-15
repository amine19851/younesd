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
    'التصنيف',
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
    `"${(p.category || '').replace(/"/g, '""')}"`,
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

export type ExpirationBatchExportItem = {
  productName: string;
  category: string;
  batchNo: string;
  qty: number;
  expiryDate: string;
  daysLeft: number;
  status: 'expired' | 'critical' | 'warning' | 'safe';
};

/**
 * Generates CSV string from expiration batches with UTF-8 BOM for Excel.
 */
export function generateBatchesCsv(batches: ExpirationBatchExportItem[]): string {
  const headers = [
    'الرقم',
    'المنتج',
    'التصنيف',
    'رقم الدفعة',
    'الكمية',
    'تاريخ الانتهاء',
    'الأيام المتبقية',
    'الحالة',
  ];

  const statusLabel = (status: ExpirationBatchExportItem['status']) => {
    switch (status) {
      case 'expired':
        return 'منتهية الصلاحية (تالفة)';
      case 'critical':
        return 'حرجة (30 يوماً)';
      case 'warning':
        return 'مراقبة (90 يوماً)';
      case 'safe':
        return 'سليمة وآمنة';
      default:
        return status;
    }
  };

  const rows = batches.map((b, idx) => [
    idx + 1,
    `"${(b.productName || '').replace(/"/g, '""')}"`,
    `"${(b.category || '').replace(/"/g, '""')}"`,
    `"${b.batchNo || ''}"`,
    b.qty,
    `"${b.expiryDate || ''}"`,
    b.daysLeft <= 0 ? 'منتهية' : b.daysLeft,
    `"${statusLabel(b.status)}"`,
  ]);

  return '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

/**
 * Triggers browser download for batches CSV file.
 */
export function exportBatchesToCSV(
  batches: ExpirationBatchExportItem[],
  filename = 'inventory_batches.csv'
): void {
  const csvContent = generateBatchesCsv(batches);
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
