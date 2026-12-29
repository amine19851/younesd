import type { Product } from '../../../shared/types';
import type { LowStockProduct } from '../sessions/types';
import { centsToDzd } from '../../Reports/utils/exportInvoicesCsv';

/**
 * Sanitizes a string for CSV to prevent CSV Formula Injection (DDE).
 * If the value starts with =, +, -, @, \t, \r, \n, or |, it is prefixed with a single quote.
 * Quotes within the string are doubled.
 */
export function sanitizeCsvText(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  if (/^[=+\-@\t\r\n|]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Formats a barcode for CSV export.
 * Formats the barcode as a string formula `="<barcode>"` so that Excel, LibreOffice,
 * and other spreadsheet tools render long 13-digit EAN-13 barcodes as text without
 * converting them into scientific notation (e.g. 6.13E+12).
 * Also guards against formula injection if the barcode starts with formula characters.
 */
export function formatBarcodeForCsv(barcode?: string | null): string {
  if (!barcode) return '""';
  const cleaned = String(barcode).trim();
  if (!cleaned) return '""';
  if (/^[=+\-@\t\r\n|]/.test(cleaned)) {
    return sanitizeCsvText(cleaned);
  }
  return `"=""${cleaned.replace(/"/g, '""')}"""`;
}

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

  const rows = products.map((p, idx) => {
    const ext = p as Product & {
      buyPriceCents?: number;
      sellPriceCents?: number;
      wholesalePriceCents?: number;
    };
    const buyVal =
      typeof ext.buyPriceCents === 'number' && Number.isFinite(ext.buyPriceCents)
        ? centsToDzd(ext.buyPriceCents)
        : p.buyPrice || 0;
    const sellVal =
      typeof ext.sellPriceCents === 'number' && Number.isFinite(ext.sellPriceCents)
        ? centsToDzd(ext.sellPriceCents)
        : p.sellPrice || 0;
    const wholesaleVal =
      typeof ext.wholesalePriceCents === 'number' && Number.isFinite(ext.wholesalePriceCents)
        ? centsToDzd(ext.wholesalePriceCents)
        : p.wholesalePrice || 0;
    return [
      idx + 1,
      sanitizeCsvText(p.name),
      formatBarcodeForCsv(p.barcode),
      sanitizeCsvText(p.category),
      buyVal,
      sellVal,
      wholesaleVal,
      p.shopStock || 0,
      p.warehouseStock || 0,
      (p.shopStock || 0) + (p.warehouseStock || 0),
    ];
  });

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
    sanitizeCsvText(p.name),
    sanitizeCsvText(p.category),
    formatBarcodeForCsv(p.barcode),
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
  location?: 'shop' | 'warehouse' | string;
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
    'الموقع',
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

  const locationLabel = (loc?: string) => {
    if (loc === 'warehouse') return 'المستودع';
    if (loc === 'shop') return 'المحل';
    return loc || 'المحل';
  };

  const rows = batches.map((b, idx) => [
    idx + 1,
    sanitizeCsvText(b.productName),
    sanitizeCsvText(b.category),
    sanitizeCsvText(b.batchNo),
    sanitizeCsvText(locationLabel(b.location)),
    b.qty,
    sanitizeCsvText(b.expiryDate),
    b.daysLeft < 0 ? 'منتهية' : b.daysLeft === 0 ? 'تنتهي اليوم' : b.daysLeft,
    sanitizeCsvText(statusLabel(b.status)),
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
