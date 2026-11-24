import type { ErpDocument } from '../../../shared/types';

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

const typeLabelMap: Record<string, string> = {
  safe_deposit: 'توريد للخزينة المركزية',
  safe_withdrawal: 'تغذية الصندوق من الخزينة',
  cash_deposit: 'إيداع بنكي نقدي',
  check_deposit: 'إيداع شيك بنكي',
  bank_withdrawal: 'سحب نقدية من البنك',
};

/**
 * توليد محتوى CSV لسجل تحويلات وحركات الخزينة
 */
export function generateTreasuryHistoryCsv(
  documents: ErpDocument[],
  options?: {
    cashBalance?: number;
    safeBalance?: number;
    bankBalance?: number;
    totalLiquidity?: number;
  }
): string {
  const today = new Date().toISOString().split('T')[0];
  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(`${escapeCsvField('كشف حركة الخزينة والسيولة النقدية')},${escapeCsvField(today)}`);

  if (options) {
    if (options.cashBalance !== undefined) {
      lines.push(
        `${escapeCsvField('رصيد صندوق الوردية (د.ج)')},${escapeCsvField(options.cashBalance)}`
      );
    }
    if (options.safeBalance !== undefined) {
      lines.push(
        `${escapeCsvField('رصيد الخزينة المركزية (د.ج)')},${escapeCsvField(options.safeBalance)}`
      );
    }
    if (options.bankBalance !== undefined) {
      lines.push(
        `${escapeCsvField('رصيد الحساب البنكي (د.ج)')},${escapeCsvField(options.bankBalance)}`
      );
    }
    if (options.totalLiquidity !== undefined) {
      lines.push(
        `${escapeCsvField('إجمالي السيولة المتاحة (د.ج)')},${escapeCsvField(options.totalLiquidity)}`
      );
    }
    lines.push('');
  }

  // عناوين جدول الحركات
  const headers = [
    '#',
    'رقم الوثيقة',
    'التاريخ والوقت',
    'نوع المعاملة',
    'المبلغ المحول (د.ج)',
    'البيان والملاحظات',
    'الحالة',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف الحركات
  documents.forEach((doc, idx) => {
    const typeLabel = typeLabelMap[doc.type] || doc.type;
    const details = String(doc.details || doc.reference || 'تحويل مالي');
    const row = [
      escapeCsvField(idx + 1),
      escapeNumericId(doc.id),
      escapeCsvField(doc.date || '—'),
      escapeCsvField(typeLabel),
      escapeCsvField(doc.amount ?? 0),
      escapeCsvField(details),
      escapeCsvField(doc.status || 'مكتملة'),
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
 * تصدير وتنزيل سجل حركة الخزينة كملف CSV
 */
export function exportTreasuryHistoryToCsv(
  documents: ErpDocument[],
  options?: {
    cashBalance?: number;
    safeBalance?: number;
    bankBalance?: number;
    totalLiquidity?: number;
  },
  filename?: string
): void {
  const csvContent = generateTreasuryHistoryCsv(documents, options);
  const today = new Date().toISOString().split('T')[0];
  const finalFilename = filename || `كشف_حركة_الخزينة_${today}.csv`;
  triggerCsvDownload(csvContent, finalFilename);
}
