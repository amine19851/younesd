import type {
  ZReportData,
  ZReportBreakdown,
  ZReportProfitability,
} from '../components/ZReportModal';
import { getAlgiersYMD } from '../../../Reports/utils/algiersDateRanges';

/**
 * دالة مساعدة لهروب نصوص حقول CSV وحمايتها من الفواصل والاقتباسات والأسطر الجديدة
 * مع حماية متقدمة ضد هجمات حقن معادلات جداول البيانات (CSV Formula Injection)
 */
export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `"${val}"`;
  }
  let str = String(val);

  // حماية ضد حقن المعادلات: إذا بدأ النص برمز خطير ولم يكن رقماً صريحاً، نسبقه بفاصلة عليا لمنع تنفيذه كمعادلة
  if (/^[=+\-@\t\r\n|]/.test(str)) {
    str = `'${str}`;
  }

  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * تنسيق المعرفات الرقمية الطويلة
 * بصيغة ="<val>" لمنع برنامج Excel من حذف الأصفار البادئة أو تحويل الأرقام لترميز علمي
 */
export function escapeNumericId(val?: unknown): string {
  if (val === null || val === undefined) return '""';
  const cleaned = String(val).trim();
  if (!cleaned || cleaned === '—') return escapeCsvField(cleaned || '—');
  if (/^[=+\-@\t\r\n|]/.test(cleaned) && !/^\+?\d+$/.test(cleaned)) {
    return escapeCsvField(cleaned);
  }
  return `"=""${cleaned.replace(/"/g, '""')}"""`;
}

/**
 * تحويل السنتيمات إلى دينار جزائري (دج)
 */
export function centsToDzd(cents?: number): number {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * توليد محتوى CSV لتقرير إغلاق الوردية والموازنة النقدية (Z-Report)
 */
export function generateShiftZReportCsv(
  zReport: ZReportData,
  storeName: string = 'SuperPOS'
): string {
  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField(`تقرير إغلاق الوردية والموازنة النقدية (Z-Report) - ${storeName}`)}`
  );
  lines.push('');

  // 1. البيانات العامة للوردية
  lines.push(`${escapeCsvField('=== بيانات الوردية العامة ===')}`);
  lines.push(`${escapeCsvField('رقم الوردية')},${escapeNumericId(zReport.shiftId)}`);
  lines.push(
    `${escapeCsvField('اسم الكاشير المسؤول')},${escapeCsvField(zReport.cashier || 'غير معروف')}`
  );
  lines.push(`${escapeCsvField('تاريخ وتوقيت الفتح')},${escapeCsvField(zReport.openedAt || '—')}`);
  lines.push(
    `${escapeCsvField('تاريخ وتوقيت الإغلاق')},${escapeCsvField(zReport.closedAt || '—')}`
  );
  lines.push(`${escapeCsvField('عدد عمليات البيع')},${escapeCsvField(zReport.salesCount || 0)}`);
  lines.push(
    `${escapeCsvField('إجمالي المبيعات (دج)')},${escapeCsvField(centsToDzd(zReport.totalSalesCents))}`
  );
  lines.push('');

  // 2. المطابقة النقدية وجرد الصندوق
  lines.push(`${escapeCsvField('=== المطابقة وجرد درج النقود ===')}`);
  lines.push(
    `${escapeCsvField('الرصيد الافتتاحي للصندوق (دج)')},${escapeCsvField(centsToDzd(zReport.openingCashCents))}`
  );
  lines.push(
    `${escapeCsvField('الرصيد المحسوب والمتوقع (دج)')},${escapeCsvField(centsToDzd(zReport.expectedCashCents))}`
  );
  lines.push(
    `${escapeCsvField('الرصيد الفعلي بعد الجرد (دج)')},${escapeCsvField(centsToDzd(zReport.closingCashCents))}`
  );

  const diffDzd = centsToDzd(zReport.cashDiffCents);
  const diffStatus =
    zReport.cashDiffCents === 0
      ? 'متطابق تماماً (0 دج)'
      : zReport.cashDiffCents < 0
        ? `عجز في الصندوق (${diffDzd} دج)`
        : `فائض في الصندوق (+${diffDzd} دج)`;

  lines.push(`${escapeCsvField('فرق الصندوق')},${escapeCsvField(diffDzd)}`);
  lines.push(`${escapeCsvField('حالة الموازنة النقدية')},${escapeCsvField(diffStatus)}`);
  lines.push('');

  // 3. كشف تسوية التدفقات النقدية المفصل (Reconciliation Breakdown)
  const b: ZReportBreakdown = zReport.breakdown || {
    openingCashCents: zReport.openingCashCents,
    cashSalesCents: zReport.totalSalesCents,
    customerPaymentsCents: 0,
    cashInEventsCents: 0,
    supplierPaymentsCents: 0,
    expensesCents: 0,
    cashReturnsCents: 0,
    expectedCashCents: zReport.expectedCashCents,
  };

  lines.push(`${escapeCsvField('=== كشف التدفقات النقدية للوردية ===')}`);
  lines.push(
    [
      escapeCsvField('بند التدفق النقدي'),
      escapeCsvField('المبلغ (دج)'),
      escapeCsvField('الأثر المالي'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('الرصيد الافتتاحي للصندوق'),
      escapeCsvField(centsToDzd(b.openingCashCents)),
      escapeCsvField('رصيد أساسي'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('مبيعات نقدية صافية بالصندوق'),
      escapeCsvField(centsToDzd(b.cashSalesCents)),
      escapeCsvField('وارد +'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('تحصيل ديون الزبائن نقداً'),
      escapeCsvField(centsToDzd(b.customerPaymentsCents)),
      escapeCsvField('وارد +'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('إيداعات نقدية يدوية (Cash In)'),
      escapeCsvField(centsToDzd(b.cashInEventsCents)),
      escapeCsvField('وارد +'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('سداد موردين نقداً من الصندوق'),
      escapeCsvField(centsToDzd(b.supplierPaymentsCents)),
      escapeCsvField('صادر -'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('مصاريف ونثريات الوردية'),
      escapeCsvField(centsToDzd(b.expensesCents)),
      escapeCsvField('صادر -'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('مرجوعات نقدية للزبائن'),
      escapeCsvField(centsToDzd(b.cashReturnsCents)),
      escapeCsvField('صادر -'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField('صافي النقد المتوقع بالصندوق'),
      escapeCsvField(centsToDzd(b.expectedCashCents)),
      escapeCsvField('إجمالي متوقع'),
    ].join(',')
  );
  lines.push('');

  // 4. تقرير أرباح الوردية (Profitability Analysis) إن توفر
  if (zReport.profitability) {
    const p: ZReportProfitability = zReport.profitability;
    lines.push(`${escapeCsvField('=== كشف أرباح وهوامش الوردية ===')}`);
    lines.push(
      [
        escapeCsvField('مؤشر الربحية'),
        escapeCsvField('القيمة (دج)'),
        escapeCsvField('النسبة المئوية'),
      ].join(',')
    );
    lines.push(
      [
        escapeCsvField('إجمالي الإيرادات الصافية'),
        escapeCsvField(centsToDzd(p.revenueCents)),
        escapeCsvField('100%'),
      ].join(',')
    );
    lines.push(
      [
        escapeCsvField('تكلفة البضاعة المباعة (COGS)'),
        escapeCsvField(centsToDzd(p.cogsCents)),
        escapeCsvField('—'),
      ].join(',')
    );
    lines.push(
      [
        escapeCsvField('إجمالي الربح (Gross Profit)'),
        escapeCsvField(centsToDzd(p.grossProfitCents)),
        escapeCsvField(`${p.grossMarginPercent}%`),
      ].join(',')
    );
    lines.push(
      [
        escapeCsvField('المصاريف التشغيلية'),
        escapeCsvField(centsToDzd(p.expensesCents)),
        escapeCsvField('—'),
      ].join(',')
    );
    lines.push(
      [
        escapeCsvField('صافي الربح النهائي (Net Profit)'),
        escapeCsvField(centsToDzd(p.netProfitCents)),
        escapeCsvField(`${p.netMarginPercent}%`),
      ].join(',')
    );
    lines.push('');
  }

  if (
    zReport.oversoldSummary &&
    (zReport.oversoldSummary.oversoldSalesCount > 0 || zReport.oversoldSummary.items.length > 0)
  ) {
    const o = zReport.oversoldSummary;
    lines.push('=== ملخص المبيعات بالمخزون السالب ===');
    lines.push([escapeCsvField('البيان'), escapeCsvField('القيمة')].join(','));
    lines.push(
      [escapeCsvField('عدد فواتير البيع بالسالب'), escapeCsvField(o.oversoldSalesCount)].join(',')
    );
    lines.push(
      [escapeCsvField('عدد الأصناف المتأثرة'), escapeCsvField(o.oversoldItemsCount)].join(',')
    );
    lines.push(
      [escapeCsvField('إجمالي الكمية المباعة بالسالب'), escapeCsvField(o.totalOversoldQty)].join(
        ','
      )
    );
    lines.push(
      [
        escapeCsvField('أصناف بتكلفة شراء مفقودة (0 دج)'),
        escapeCsvField(o.hasZeroCostOversold ? 'نعم' : 'لا'),
      ].join(',')
    );
    lines.push('');

    if (o.items.length > 0) {
      lines.push(
        [
          escapeCsvField('معرف المنتج'),
          escapeCsvField('اسم المنتج'),
          escapeCsvField('الكمية المباعة بالسالب'),
          escapeCsvField('عدد المرات'),
          escapeCsvField('أدنى رصيد بعد البيع'),
          escapeCsvField('تكلفة مفقودة'),
          escapeCsvField('آخر فاتورة'),
        ].join(',')
      );
      for (const item of o.items) {
        lines.push(
          [
            escapeNumericId(item.productId),
            escapeCsvField(item.productName),
            escapeCsvField(Number(item.totalOversoldQty)),
            escapeCsvField(Number(item.occurrences)),
            escapeCsvField(Number(item.minStockAfter)),
            escapeCsvField(item.hasMissingCost ? 'نعم (0 دج)' : 'لا'),
            escapeNumericId(item.lastSaleDocId),
          ].join(',')
        );
      }
      lines.push('');
    }
  }

  // إضافة UTF-8 BOM لضمان العرض السليم للغة العربية في برامج الجداول كـ Excel
  return '\uFEFF' + lines.join('\n');
}

/**
 * دالة مساعدة لتنزيل ملف CSV في المتصفح عبر عنصر رابط مؤقت
 */
function triggerCsvDownload(csvContent: string, filename: string): void {
  if (typeof document === 'undefined') return;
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
 * تصدير وتنزيل تقرير Z كملف CSV مؤمن
 */
export function exportShiftZReportToCsv(
  zReport: ZReportData,
  storeName: string = 'SuperPOS',
  filename?: string
): void {
  const csvContent = generateShiftZReportCsv(zReport, storeName);
  const safeShiftId = String(zReport.shiftId || 'shift').slice(0, 8);
  const today = getAlgiersYMD();
  const finalFilename = filename || `تقرير_إغلاق_الوردية_${safeShiftId}_${today}.csv`;
  triggerCsvDownload(csvContent, finalFilename);
}
