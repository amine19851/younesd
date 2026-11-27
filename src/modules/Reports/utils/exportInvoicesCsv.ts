import type { ErpDocument } from '../../../shared/types';
import type { ReturnHistoryItem, ReturnsSummaryStats } from '../../Returns/types';
import { getAlgiersYMD } from './algiersDateRanges';
import { isCancelledDocument } from './reportDocUtils';

/**
 * دالة مساعدة لهروب نصوص حقول CSV وحمايتها من الفواصل والاقتباسات والأسطر الجديدة
 * مع حماية متقدمة ضد هجمات حقن معادلات جداول البيانات (OWASP CSV Formula Injection)
 */
export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `"${val}"`;
  }
  let str = String(val);

  // حماية ضد حقن المعادلات: إذا بدأ النص برمز خطير ولم يكن رقماً صريحاً، نسبقه بفاصلة عليا لمنع تنفيذه كمعادلة
  if (/^\s*[=+\-@\t\r\n|]/.test(str)) {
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
  if (/^\s*[=+\-@\t\r\n|]/.test(cleaned) && !/^\+?\d+$/.test(cleaned)) {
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

const docTypeLabels: Record<string, string> = {
  sale: 'فاتورة بيع',
  return: 'مرتجع مبيعات',
  purchase: 'فاتورة شراء',
  expense: 'مصروف تشغيلي',
  payment: 'سند قبض / دفع',
};

const docStatusLabels: Record<string, string> = {
  posted: 'مرحلة ومعتمدة',
  cancelled: 'ملغاة',
  ملغاة: 'ملغاة',
  draft: 'مسودة',
  pending: 'معلقة',
};

const paymentMethodLabels: Record<string, string> = {
  cash: 'نقدي',
  card: 'بطاقة بنكية',
  credit: 'دين (آجل)',
  split: 'مختلط (نقد + بطاقة)',
};

const refundMethodLabels: Record<string, string> = {
  cash: 'نقداً',
  credit: 'خصم من الدين / رصيد آجل',
};

const returnReasonLabels: Record<string, string> = {
  customer_change: 'رغبة وتراجع الزبون',
  damaged: 'منتج معيب أو تالف',
  wrong_item: 'صنف خاطئ أو غير مطابق',
  expired: 'منتهي الصلاحية أو تالف',
  other: 'سبب آخر',
};

/**
 * استخراج طريقة الدفع من بيانات المستند (يدعم metadata و details)
 */
function extractPaymentMethod(doc: ErpDocument): string {
  let method = 'cash';
  if (doc.details) {
    try {
      const det =
        typeof doc.details === 'string'
          ? JSON.parse(doc.details)
          : (doc.details as Record<string, unknown>);
      if (det && !Array.isArray(det) && det.paymentMethod) {
        method = String(det.paymentMethod).toLowerCase();
      }
    } catch {
      // ignore
    }
  }
  if (doc.metadata) {
    try {
      const meta =
        typeof doc.metadata === 'string'
          ? JSON.parse(doc.metadata)
          : (doc.metadata as Record<string, unknown>);
      if (meta?.paymentMethod) {
        method = String(meta.paymentMethod).toLowerCase();
      }
    } catch {
      // ignore
    }
  }
  return paymentMethodLabels[method] || method;
}

/**
 * استخراج قيمة الفاتورة الدقيقة بالدينار الجزائري مع تفضيل حقول السنتيم
 */
export function getDocumentAmount(doc: ErpDocument): number {
  if (doc.totalCents !== undefined && Number.isFinite(doc.totalCents)) {
    return centsToDzd(doc.totalCents);
  }
  if (doc.amountCents !== undefined && Number.isFinite(doc.amountCents)) {
    return centsToDzd(doc.amountCents);
  }
  if (doc.total !== undefined && Number.isFinite(doc.total)) {
    return doc.total;
  }
  return doc.amount ?? 0;
}

/**
 * توليد محتوى CSV لقائمة فواتير البيع ومستندات الحركات
 */
export function generateInvoicesListCsv(
  documents: ErpDocument[],
  summary?: {
    salesTotal?: number;
    returnsTotal?: number;
    netTotal?: number;
    totalInvoices?: number;
  }
): string {
  const today = getAlgiersYMD();
  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('سجل الفواتير والمعاملات التجارية (Journal des Ventes & Factures)')},${escapeCsvField(today)}`
  );

  if (summary) {
    if (summary.salesTotal !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي المبيعات (د.ج)')},${escapeCsvField(summary.salesTotal)}`
      );
    }
    if (summary.returnsTotal !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي المرتجعات (د.ج)')},${escapeCsvField(summary.returnsTotal)}`
      );
    }
    if (summary.netTotal !== undefined) {
      lines.push(`${escapeCsvField('صافي المبيعات (د.ج)')},${escapeCsvField(summary.netTotal)}`);
    }
    if (summary.totalInvoices !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي عدد الفواتير')},${escapeCsvField(summary.totalInvoices)}`
      );
    }
    lines.push('');
  }

  // عناوين الأعمدة
  const headers = [
    '#',
    'رقم الفاتورة',
    'تاريخ الفاتورة',
    'نوع المستند',
    'الحالة',
    'الزبون / العميل',
    'طريقة السداد',
    'المبلغ الإجمالي (د.ج)',
    'الكاشير / البائع',
    'ملاحظات الإلغاء',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف الفواتير
  documents.forEach((doc, idx) => {
    const typeLabel = docTypeLabels[doc.type] || doc.type || 'فاتورة';
    const cancelled = isCancelledDocument(doc);
    const statusLabel = cancelled
      ? 'ملغاة'
      : docStatusLabels[doc.status || 'posted'] || doc.status || 'مرحلة';
    const paymentLabel = extractPaymentMethod(doc);
    const rawAmount = getDocumentAmount(doc);
    const amountVal = doc.type === 'return' && rawAmount > 0 ? -rawAmount : rawAmount;

    const row = [
      escapeCsvField(idx + 1),
      escapeNumericId(doc.id),
      escapeCsvField(doc.date || '—'),
      escapeCsvField(typeLabel),
      escapeCsvField(statusLabel),
      escapeCsvField(doc.customerName || 'زبون عام (نقدي)'),
      escapeCsvField(paymentLabel),
      escapeCsvField(amountVal),
      escapeCsvField(doc.cashier || '—'),
      escapeCsvField(doc.cancelReason || (cancelled ? 'تم إلغاء المستند' : '—')),
    ];
    lines.push(row.join(','));
  });

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * توليد محتوى CSV لسجل وتاريخ مرتجعات المبيعات
 */
export function generateReturnsListCsv(
  returns: ReturnHistoryItem[],
  summary?: ReturnsSummaryStats
): string {
  const today = getAlgiersYMD();
  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('سجل عمليات مرتجعات المبيعات (Historique des Retours)')},${escapeCsvField(today)}`
  );

  if (summary) {
    if (summary.totalAmount !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي مبالغ المرتجعات (د.ج)')},${escapeCsvField(summary.totalAmount)}`
      );
    }
    if (summary.todayAmount !== undefined) {
      lines.push(`${escapeCsvField('مرتجعات اليوم (د.ج)')},${escapeCsvField(summary.todayAmount)}`);
    }
    if (summary.totalCount !== undefined) {
      lines.push(`${escapeCsvField('عدد عمليات المرتجعات')},${escapeCsvField(summary.totalCount)}`);
    }
    if (summary.totalItemsCount !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي القطع المستردة')},${escapeCsvField(summary.totalItemsCount)}`
      );
    }
    lines.push('');
  }

  // عناوين الأعمدة
  const headers = [
    '#',
    'رقم سند الإرجاع',
    'رقم الفاتورة الأصلية',
    'تاريخ الإرجاع',
    'الزبون',
    'طريقة الاسترداد',
    'سبب الإرجاع',
    'عدد الأصناف',
    'مبلغ المرتجع (د.ج)',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف المرتجعات
  returns.forEach((ret, idx) => {
    const refundLabel = refundMethodLabels[ret.refundMethod] || ret.refundMethod || 'نقداً';
    const reasonLabel = returnReasonLabels[ret.reason || ''] || ret.reason || '—';

    const row = [
      escapeCsvField(idx + 1),
      escapeNumericId(ret.id),
      escapeNumericId(ret.originalDocId),
      escapeCsvField(ret.date || '—'),
      escapeCsvField(ret.customerName || 'زبون عام (نقدي)'),
      escapeCsvField(refundLabel),
      escapeCsvField(reasonLabel),
      escapeCsvField(ret.itemsCount ?? ret.items?.length ?? 0),
      escapeCsvField(ret.amount ?? 0),
    ];
    lines.push(row.join(','));
  });

  return '\uFEFF' + lines.join('\r\n');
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
 * تصدير وتنزيل سجل الفواتير كملف CSV
 */
export function exportInvoicesListToCsv(
  documents: ErpDocument[],
  summary?: {
    salesTotal?: number;
    returnsTotal?: number;
    netTotal?: number;
    totalInvoices?: number;
  },
  filename?: string
): void {
  const csvContent = generateInvoicesListCsv(documents, summary);
  const today = getAlgiersYMD();
  const finalFilename = filename || `سجل_الفواتير_والمعاملات_${today}.csv`;
  triggerCsvDownload(csvContent, finalFilename);
}

/**
 * تصدير وتنزيل سجل مرتجعات المبيعات كملف CSV
 */
export function exportReturnsListToCsv(
  returns: ReturnHistoryItem[],
  summary?: ReturnsSummaryStats,
  filename?: string
): void {
  const csvContent = generateReturnsListCsv(returns, summary);
  const today = getAlgiersYMD();
  const finalFilename = filename || `سجل_مرتجعات_المبيعات_${today}.csv`;
  triggerCsvDownload(csvContent, finalFilename);
}
