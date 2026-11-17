import type { Customer } from '../../../../shared/types';
import type { LedgerEntry as CustomerLedgerEntry } from '../components/CustomerLedger';

const kindLabelMap: Record<string, string> = {
  credit_sale: 'بيع بالكريدي (فاتورة)',
  payment: 'تسديد نقدي',
  return_credit: 'مرتجع كريدي',
};

/**
 * دالة مساعدة لهروب نصوص حقول CSV وحمايتها من الفواصل والاقتباسات والأسطر الجديدة
 * مع حماية متقدمة ضد هجمات حقن معادلات جداول البيانات (CSV Formula Injection)
 */
export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);

  // حماية ضد حقن المعادلات: إذا بدأ النص برمز خطير، نسبقه بفاصلة عليا لمنع تنفيذه كمعادلة
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  // هروب علامات الاقتباس المزدوجة
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * توليد محتوى CSV لكشف حساب زبون تفصيلي مع دعم UTF-8 BOM للأحرف العربية
 */
export function generateCustomerStatementCsv(
  customer: Customer,
  ledgerEntries: CustomerLedgerEntry[]
): string {
  const today = new Date().toISOString().split('T')[0];
  const lines: string[] = [];

  const currentDebt = customer.debt ?? customer.balance ?? 0;
  const creditBalance = customer.creditBalance ?? 0;
  const creditLimit = customer.creditLimit ?? 0;

  // ترويسة التقرير
  lines.push(
    `${escapeCsvField('كشف حساب زبون (Relevé de Compte Client)')},${escapeCsvField(customer.name)}`
  );
  lines.push(`${escapeCsvField('تاريخ الاستخراج')},${escapeCsvField(today)}`);
  lines.push(`${escapeCsvField('رقم الهاتف')},${escapeCsvField(customer.phone || '—')}`);
  lines.push(`${escapeCsvField('فئة الزبون')},${escapeCsvField(customer.category || 'عادي')}`);
  lines.push(`${escapeCsvField('الكريدي الحالي المستحق (دج)')},${escapeCsvField(currentDebt)}`);
  if (creditBalance > 0) {
    lines.push(`${escapeCsvField('رصيد التسبيق الدائن (دج)')},${escapeCsvField(creditBalance)}`);
  }
  lines.push(`${escapeCsvField('سقف الكريدي المسموح (دج)')},${escapeCsvField(creditLimit)}`);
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
  filename?: string
): void {
  const csvContent = generateCustomerStatementCsv(customer, ledgerEntries);
  const safeName = (customer.name || 'عميل').trim().replace(/[/\\?%*:|"<>]/g, '_');
  const today = new Date().toISOString().split('T')[0];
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
    'سقف الكريدي (دج)',
    'الكريدي الحالي المستحق (دج)',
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
    const debt = c.debt ?? c.balance ?? 0;
    const credit = c.creditBalance ?? 0;
    const row = [
      c.id,
      c.name,
      c.phone || '—',
      c.category || 'عادي',
      c.creditLimit ?? 0,
      debt,
      credit,
      c.nif || '—',
      c.rc || '—',
      c.nis || '—',
      c.art || '—',
      c.address || '—',
      c.note || '—',
      c.blacklist ? 'محظور (القائمة السوداء)' : 'نشط',
    ];
    lines.push(row.map(escapeCsvField).join(','));
  });

  return '\uFEFF' + lines.join('\n');
}

/**
 * تصدير وتنزيل قائمة الزبائن والديون كملف CSV
 */
export function exportCustomersListToCsv(customers: Customer[], filename?: string): void {
  const csvContent = generateCustomersListCsv(customers);
  const today = new Date().toISOString().split('T')[0];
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
