import type { Customer } from '../../../../shared/types';
import type { LedgerEntry as CustomerLedgerEntry } from '../components/CustomerLedger';
import {
  computeCustomerAging,
  type CustomerAgingBuckets,
} from '../../../../core/financial/customerMath';
import { getAlgiersYMD } from '../../../Reports/utils/algiersDateRanges';
import { centsToDzd } from '../../../Reports/utils/exportInvoicesCsv';

const kindLabelMap: Record<string, string> = {
  credit_sale: 'بيع آجل (فاتورة)',
  payment: 'تسديد نقدي',
  return_credit: 'مرتجع بيع آجل',
};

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
  if (/^\s*[=+\-@\t\r\n|]/.test(str)) {
    str = `'${str}`;
  }

  // هروب علامات الاقتباس المزدوجة
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * تنسيق المعرفات الرقمية الطويلة وأرقام الهواتف (مثل 0550...، NIF، RC، NIS، Article)
 * بصيغة ="<val>" لمنع برنامج Excel من حذف الأصفار البادئة أو تحويل الأرقام لترميز علمي (e.g. 1.23E+14)
 * مع تأمين القيمة ضد حقن المعادلات.
 */
export function escapeNumericId(val?: unknown): string {
  if (val === null || val === undefined) return '""';
  const cleaned = String(val).trim();
  if (!cleaned) return '""';
  if (cleaned === '—') return escapeCsvField('—');
  if (/^\s*[=+\-@\t\r\n|]/.test(cleaned) && !/^\+?\d+$/.test(cleaned)) {
    return escapeCsvField(cleaned);
  }
  return `"=""${cleaned.replace(/"/g, '""')}"""`;
}

/**
 * توليد محتوى CSV لكشف حساب زبون تفصيلي مع دعم UTF-8 BOM للأحرف العربية
 * وجدول تحليلي لتقادم الديون
 */
export function generateCustomerStatementCsv(
  customer: Customer,
  ledgerEntries: CustomerLedgerEntry[],
  aging?: CustomerAgingBuckets
): string {
  const today = getAlgiersYMD();
  const lines: string[] = [];

  const ext = customer as Customer & {
    currentDebtCents?: number;
    creditBalanceCents?: number;
    creditLimitCents?: number;
  };
  const currentDebt =
    typeof ext.currentDebtCents === 'number' && Number.isFinite(ext.currentDebtCents)
      ? centsToDzd(ext.currentDebtCents)
      : (customer.debt ?? customer.balance ?? 0);
  const creditBalance =
    typeof ext.creditBalanceCents === 'number' && Number.isFinite(ext.creditBalanceCents)
      ? centsToDzd(ext.creditBalanceCents)
      : (customer.creditBalance ?? 0);
  const creditLimit =
    typeof ext.creditLimitCents === 'number' && Number.isFinite(ext.creditLimitCents)
      ? centsToDzd(ext.creditLimitCents)
      : (customer.creditLimit ?? 0);

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('كشف حساب زبون (Relevé de Compte Client)')},${escapeCsvField(customer.name)}`
  );
  lines.push(`${escapeCsvField('تاريخ الاستخراج')},${escapeCsvField(today)}`);
  lines.push(`${escapeCsvField('رقم الهاتف')},${escapeNumericId(customer.phone)}`);
  lines.push(`${escapeCsvField('فئة الزبون')},${escapeCsvField(customer.category || 'عادي')}`);
  lines.push(`${escapeCsvField('الديون الحالية المستحقة (دج)')},${escapeCsvField(currentDebt)}`);
  if (creditBalance > 0) {
    lines.push(`${escapeCsvField('رصيد التسبيق الدائن (دج)')},${escapeCsvField(creditBalance)}`);
  }
  lines.push(`${escapeCsvField('سقف الائتمان المسموح (دج)')},${escapeCsvField(creditLimit)}`);

  // تقادم الديون إذا توفرت بياناته أو حسابه تلقائياً عند وجود ديون قائمة
  const resolvedAging =
    aging ??
    (currentDebt > 0
      ? computeCustomerAging(
          ledgerEntries.filter(e => e.type === 'credit_sale'),
          ledgerEntries.filter(e => e.type === 'payment'),
          ledgerEntries.filter(e => e.type === 'return_credit')
        )
      : undefined);

  if (resolvedAging) {
    lines.push('');
    lines.push(escapeCsvField('تحليل تقادم الديون المستحقة (Aging Analysis)'));
    lines.push(['0-30 يوم', '31-60 يوم', '61-90 يوم', '+90 يوم'].map(escapeCsvField).join(','));
    lines.push(
      [resolvedAging.d0_30, resolvedAging.d31_60, resolvedAging.d61_90, resolvedAging.d90_plus]
        .map(escapeCsvField)
        .join(',')
    );
  }

  lines.push('');

  // عناوين جدول الحركات الدفترية
  const headers = [
    '#',
    'التاريخ',
    'نوع الحركة',
    'البيان / الفاتورة',
    'المبلغ (دج)',
    'الرصيد بعد الحركة (دج)',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف الحركات
  ledgerEntries.forEach((entry, idx) => {
    const row = [
      idx + 1,
      entry.date ? entry.date.slice(0, 10) : '—',
      kindLabelMap[entry.type] || entry.type,
      entry.description || '—',
      entry.amount,
      entry.balanceAfter,
    ];
    lines.push(row.map(escapeCsvField).join(','));
  });

  // إضافة UTF-8 BOM لمنع تشوه الأحرف العربية في Microsoft Excel
  return '\uFEFF' + lines.join('\n');
}

/**
 * تصدير وتنزيل كشف حساب الزبون كملف CSV
 */
export function exportCustomerStatementToCsv(
  customer: Customer,
  ledgerEntries: CustomerLedgerEntry[],
  aging?: CustomerAgingBuckets,
  filename?: string
): void {
  const csvContent = generateCustomerStatementCsv(customer, ledgerEntries, aging);
  const safeName = (customer.name || 'عميل').trim().replace(/[/\\?%*:|"<>]/g, '_');
  const today = getAlgiersYMD();
  const finalFilename = filename || `كشف_حساب_زبون_${safeName}_${today}.csv`;

  triggerCsvDownload(csvContent, finalFilename);
}

/**
 * توليد محتوى CSV لقائمة الزبائن الإجمالية
 */
export function generateCustomersListCsv(customers: Customer[]): string {
  const headers = [
    'المعرف',
    'اسم الزبون',
    'رقم الهاتف',
    'الفئة',
    'سقف الائتمان (دج)',
    'الديون الحالية المستحقة (دج)',
    'رصيد التسبيق الدائن (دج)',
    'الرقم الجبائي (NIF)',
    'السجل التجاري (RC)',
    'رقم التعريف الإحصائي (NIS)',
    'رقم المادة (Article)',
    'العنوان',
    'ملاحظات',
    'الحالة',
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(',')];

  customers.forEach(c => {
    const ext = c as Customer & {
      currentDebtCents?: number;
      creditBalanceCents?: number;
      creditLimitCents?: number;
    };
    const debt =
      typeof ext.currentDebtCents === 'number' && Number.isFinite(ext.currentDebtCents)
        ? centsToDzd(ext.currentDebtCents)
        : (c.debt ?? c.balance ?? 0);
    const credit =
      typeof ext.creditBalanceCents === 'number' && Number.isFinite(ext.creditBalanceCents)
        ? centsToDzd(ext.creditBalanceCents)
        : (c.creditBalance ?? 0);
    const limitVal =
      typeof ext.creditLimitCents === 'number' && Number.isFinite(ext.creditLimitCents)
        ? centsToDzd(ext.creditLimitCents)
        : (c.creditLimit ?? 0);
    const row = [
      escapeCsvField(c.id),
      escapeCsvField(c.name),
      escapeNumericId(c.phone),
      escapeCsvField(c.category || 'عادي'),
      escapeCsvField(limitVal),
      escapeCsvField(debt),
      escapeCsvField(credit),
      escapeNumericId(c.nif),
      escapeNumericId(c.rc),
      escapeNumericId(c.nis),
      escapeNumericId(c.art),
      escapeCsvField(c.address || '—'),
      escapeCsvField(c.note || '—'),
      escapeCsvField(c.blacklist ? 'محظور (القائمة السوداء)' : 'نشط'),
    ];
    lines.push(row.join(','));
  });

  return '\uFEFF' + lines.join('\n');
}

/**
 * تصدير وتنزيل قائمة الزبائن والديون كملف CSV
 */
export function exportCustomersListToCsv(customers: Customer[], filename?: string): void {
  const csvContent = generateCustomersListCsv(customers);
  const today = getAlgiersYMD();
  const finalFilename = filename || `قائمة_الزبائن_والديون_${today}.csv`;

  triggerCsvDownload(csvContent, finalFilename);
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
