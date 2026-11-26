import type { Expense } from '../../../shared/types/treasury';
import { getAlgiersYMD } from '../../Reports/utils/algiersDateRanges';
import { centsToDzd } from '../../Reports/utils/exportInvoicesCsv';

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

const paymentSourceMap: Record<string, string> = {
  cash: 'صندوق الوردية',
  safe: 'الخزينة المركزية',
  bank: 'الحساب البنكي',
};

/**
 * توليد محتوى CSV لقائمة وسجل المصاريف التشغيلية
 */
export function generateExpensesListCsv(
  expenses: Expense[],
  summary?: {
    totalExpenses?: number;
    monthExpenses?: number;
    todayExpenses?: number;
  }
): string {
  const today = getAlgiersYMD();
  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('سجل المصاريف التشغيلية (Journal des Dépenses)')},${escapeCsvField(today)}`
  );

  if (summary) {
    if (summary.totalExpenses !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي المصاريف الكلية (د.ج)')},${escapeCsvField(summary.totalExpenses)}`
      );
    }
    if (summary.monthExpenses !== undefined) {
      lines.push(
        `${escapeCsvField('مصاريف هذا الشهر (د.ج)')},${escapeCsvField(summary.monthExpenses)}`
      );
    }
    if (summary.todayExpenses !== undefined) {
      lines.push(
        `${escapeCsvField('مصاريف اليوم (د.ج)')},${escapeCsvField(summary.todayExpenses)}`
      );
    }
    lines.push('');
  }

  // عناوين جدول المصاريف
  const headers = [
    '#',
    'رقم السند',
    'تاريخ الصرف',
    'التصنيف المحاسبي',
    'مصدر السداد',
    'المستفيد / المستلم',
    'البيان والتفاصيل',
    'ملاحظات إضافية',
    'المبلغ المنصرف (د.ج)',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف المصاريف
  expenses.forEach((exp, idx) => {
    const sourceLabel = paymentSourceMap[exp.paymentSource || 'cash'] || 'صندوق الوردية';
    const amountVal =
      typeof exp.amountCents === 'number' && Number.isFinite(exp.amountCents)
        ? centsToDzd(exp.amountCents)
        : (exp.amount ?? 0);
    const row = [
      escapeCsvField(idx + 1),
      escapeNumericId(exp.id),
      escapeCsvField(exp.date || '—'),
      escapeCsvField(exp.category || 'عام'),
      escapeCsvField(sourceLabel),
      escapeCsvField(exp.recipient || '—'),
      escapeCsvField(exp.reference || '—'),
      escapeCsvField(exp.notes || '—'),
      escapeCsvField(amountVal),
    ];
    lines.push(row.join(','));
  });

  // إضافة UTF-8 BOM للأحرف العربية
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
 * تصدير وتنزيل سجل المصاريف كملف CSV
 */
export function exportExpensesListToCsv(
  expenses: Expense[],
  summary?: {
    totalExpenses?: number;
    monthExpenses?: number;
    todayExpenses?: number;
  },
  filename?: string
): void {
  const csvContent = generateExpensesListCsv(expenses, summary);
  const today = getAlgiersYMD();
  const finalFilename = filename || `سجل_المصاريف_التشغيلية_${today}.csv`;
  triggerCsvDownload(csvContent, finalFilename);
}
