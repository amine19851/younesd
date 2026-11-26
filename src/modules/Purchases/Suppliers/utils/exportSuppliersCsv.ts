import type { Supplier } from '../../../../data/procurementTypes';
import type { SupplierStatement } from './supplierLedger';
import { getAlgiersYMD } from '../../../Reports/utils/algiersDateRanges';

const kindLabelMap: Record<string, string> = {
  invoice: 'فاتورة مشتريات',
  payment: 'دفعة مسددة',
  return: 'مرتجع بضاعة',
  opening_balance: 'رصيد افتتاحي',
};

/**
 * دالة مساعدة لهروب نصوص حقول CSV وحمايتها من الفواصل والاقتباسات والأسطر الجديدة
 * مع حماية متقدمة ضد هجمات حقن معادلات جداول البيانات (CSV Formula Injection)
 */
export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);

  // حماية ضد حقن المعادلات: إذا بدأ النص برمز خطير، نسبقه بفاصلة عليا لمنع تنفيذه كمعادلة
  if (/^[=+\-@\t\r\n|]/.test(str)) {
    str = `'${str}`;
  }

  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * تنسيق الحقول الرقمية الصريحة (مثل أرقام الهواتف، NIF، RC، NIS، Article، CCP، و RIB المكون من 20 رقماً)
 * بصيغة ="<val>" لمنع برنامج Excel والبرمجيات المشابهة من إزالة الأصفار البادئة أو تحويل الأرقام الطويلة إلى ترميز علمي (e.g. 1.23E+19).
 * مع تأمين القيمة ضد حقن المعادلات.
 */
export function escapeNumericId(val?: unknown): string {
  if (val === null || val === undefined) return '""';
  const cleaned = String(val).trim();
  if (!cleaned || cleaned === '—') return escapeCsvField(cleaned || '—');
  if (/^[=+\-@\t\r\n|]/.test(cleaned)) {
    return escapeCsvField(cleaned);
  }
  return `"=""${cleaned.replace(/"/g, '""')}"""`;
}

/**
 * توليد محتوى CSV لكشف حساب مورد مع دعم UTF-8 BOM للأحرف العربية
 */
export function generateSupplierStatementCsv(
  statement: SupplierStatement,
  supplierName: string
): string {
  const { rows, totalDebt, aging } = statement;
  const today = getAlgiersYMD();

  const lines: string[] = [];

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('كشف حساب مورد دفتري (Relevé de Compte)')},${escapeCsvField(supplierName)}`
  );
  lines.push(`${escapeCsvField('تاريخ الاستخراج')},${escapeCsvField(today)}`);
  lines.push(`${escapeCsvField('إجمالي الرصيد المستحق (دج)')},${escapeCsvField(totalDebt)}`);
  lines.push('');

  // شريحة تقادم الديون
  lines.push(
    [
      escapeCsvField('تقادم الديون 0-30 يوم'),
      escapeCsvField('31-60 يوم'),
      escapeCsvField('61-90 يوم'),
      escapeCsvField('+90 يوم'),
    ].join(',')
  );
  lines.push(
    [
      escapeCsvField(aging.d0_30),
      escapeCsvField(aging.d31_60),
      escapeCsvField(aging.d61_90),
      escapeCsvField(aging.d90_plus),
    ].join(',')
  );
  lines.push('');

  // عناوين جدول الحركات الدفترية
  const headers = [
    '#',
    'التاريخ',
    'نوع الحركة',
    'البيان / المرجع',
    'المبلغ (دج)',
    'الرصيد التراكمي بعد الحركة (دج)',
  ];
  lines.push(headers.map(escapeCsvField).join(','));

  // صفوف الحركات
  rows.forEach((r, idx) => {
    const row = [
      idx + 1,
      r.date.slice(0, 10),
      kindLabelMap[r.kind] || r.kind,
      r.label || '—',
      r.amount,
      r.runningBalance,
    ];
    lines.push(row.map(escapeCsvField).join(','));
  });

  // إضافة UTF-8 BOM
  return '\uFEFF' + lines.join('\n');
}

/**
 * تصدير وتنزيل كشف حساب المورد كملف CSV
 */
export function exportSupplierStatementToCSV(
  statement: SupplierStatement,
  supplierName: string,
  filename?: string
): void {
  const csvContent = generateSupplierStatementCsv(statement, supplierName);
  const safeName = supplierName.trim().replace(/[/\\?%*:|"<>]/g, '_');
  const today = getAlgiersYMD();
  const finalFilename = filename || `كشف_حساب_${safeName}_${today}.csv`;

  triggerCsvDownload(csvContent, finalFilename);
}

/**
 * توليد محتوى CSV لقائمة الموردين الإجمالية
 */
export function generateSuppliersListCsv(
  suppliers: Supplier[],
  getBalance: (s: Supplier) => number
): string {
  const headers = [
    'المعرف',
    'اسم المورد',
    'الشركة / الاسم التجاري',
    'التصنيف',
    'رقم الهاتف',
    'هاتف ثانوي',
    'العنوان',
    'المنطقة',
    'الرقم الجبائي (NIF)',
    'السجل التجاري (RC)',
    'رقم التعريف الإحصائي (NIS)',
    'رقم المادة (Article)',
    'حساب CCP',
    'الحساب البنكي (RIB)',
    'شروط الدفع',
    'سائق التوزيع',
    'ترقيم الشاحنة',
    'رصيد الدين الحالي (دج)',
    'سقف الائتمان (دج)',
    'الحالة',
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(',')];

  suppliers.forEach(s => {
    const debt = getBalance(s);
    const row = [
      escapeCsvField(s.id),
      escapeCsvField(s.name),
      escapeCsvField(s.company || '—'),
      escapeCsvField(s.category || 'عام'),
      escapeNumericId(s.phone),
      escapeNumericId(s.phoneSecondary),
      escapeCsvField(s.address || '—'),
      escapeCsvField(s.marketRegion || '—'),
      escapeNumericId(s.nif),
      escapeNumericId(s.rc),
      escapeNumericId(s.nis),
      escapeNumericId(s.articleNo),
      escapeNumericId(s.ccp),
      escapeNumericId(s.rib),
      escapeCsvField(s.paymentTerms || 'نقدي'),
      escapeCsvField(s.driverName || '—'),
      escapeCsvField(s.driverPlate || '—'),
      escapeCsvField(debt),
      escapeCsvField(s.creditLimit ?? 0),
      escapeCsvField(s.status || 'نشط'),
    ];
    lines.push(row.join(','));
  });

  return '\uFEFF' + lines.join('\n');
}

/**
 * تصدير وتنزيل قائمة الموردين الإجمالية كملف CSV
 */
export function exportSuppliersListToCSV(
  suppliers: Supplier[],
  getBalance: (s: Supplier) => number,
  filename?: string
): void {
  const csvContent = generateSuppliersListCsv(suppliers, getBalance);
  const today = getAlgiersYMD();
  const finalFilename = filename || `قائمة_الموردين_SuperPOS_${today}.csv`;

  triggerCsvDownload(csvContent, finalFilename);
}

/**
 * تنفيذ التنزيل التلقائي في المتصفح عبر Blob ورابط مؤقت
 */
function triggerCsvDownload(csvContent: string, filename: string): void {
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
