import React from 'react';
import { ArrowRight, Printer, FileSpreadsheet } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import { escapeHtml } from '../../../../shared/utils/escapeHtml';
import { notify } from '../../../../shared/notify';
import type { SupplierStatement } from '../utils/supplierLedger';
import { exportSupplierStatementToCSV } from '../utils/exportSuppliersCsv';

const kindLabel: Record<string, string> = {
  invoice: 'فاتورة مشتريات',
  payment: 'دفعة مسددة',
  return: 'مرتجع بضاعة',
  opening_balance: 'رصيد افتتاحي',
};

export default function SupplierStatementView({
  statement,
  supplierName,
  onBack,
}: {
  statement: SupplierStatement;
  supplierName: string;
  onBack: () => void;
}) {
  const { rows, totalDebt, aging } = statement;

  const cards = [
    { k: '0-30 يوم', v: aging.d0_30, c: 'text-emerald-600' },
    { k: '31-60 يوم', v: aging.d31_60, c: 'text-amber-600' },
    { k: '61-90 يوم', v: aging.d61_90, c: 'text-orange-600' },
    { k: 'أكثر من 90 يوم', v: aging.d90_plus, c: 'text-red-600' },
  ];

  // طباعة كشف حساب المورد الرسمي (Relevé de Compte)
  const handlePrintStatement = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      notify.error('تعذر فتح نافذة الطباعة. الرجاء السماح بالنوافذ المنبثقة.');
      return;
    }

    const printDate = new Date().toLocaleDateString('fr-DZ');

    printWindow.document.write(`
      <html dir="rtl">
        <head>
          <title>كشف حساب مورد - ${escapeHtml(supplierName)}</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 25px; text-align: right; color: #1e293b; }
            h1 { font-size: 20px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 12px; }
            .header-info { display: flex; justify-content: space-between; margin-bottom: 20px; font-size: 13px; color: #475569; }
            .aging-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
            .aging-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; text-align: center; background: #f8fafc; }
            .aging-card span { display: block; font-size: 11px; color: #64748b; font-weight: bold; }
            .aging-card strong { font-size: 14px; font-family: monospace; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 7px 10px; }
            th { background-color: #f1f5f9; font-weight: bold; }
            .text-center { text-align: center; }
            .text-left { text-align: left; }
            .total-banner { margin-top: 20px; padding: 12px; border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 8px; font-size: 15px; font-weight: bold; display: flex; justify-content: space-between; }
            .signatures { margin-top: 40px; display: flex; justify-content: space-between; font-size: 12px; }
            .sign-box { width: 200px; border-top: 1px dashed #94a3b8; padding-top: 5px; text-align: center; }
          </style>
        </head>
        <body>
          <h1>كشف حساب المورد (Relevé de Compte)</h1>
          <div class="header-info">
            <div>
              <strong>المورد:</strong> ${escapeHtml(supplierName)}<br/>
              <strong>تاريخ الاستخراج:</strong> ${escapeHtml(printDate)}
            </div>
            <div style="text-align: left;">
              <strong>الرصيد المستحق:</strong> ${escapeHtml(formatDZD(totalDebt))}
            </div>
          </div>

          <div class="aging-grid">
            <div class="aging-card">
              <span>0 - 30 يوم</span>
              <strong>${escapeHtml(formatDZD(aging.d0_30))}</strong>
            </div>
            <div class="aging-card">
              <span>31 - 60 يوم</span>
              <strong>${escapeHtml(formatDZD(aging.d31_60))}</strong>
            </div>
            <div class="aging-card">
              <span>61 - 90 يوم</span>
              <strong>${escapeHtml(formatDZD(aging.d61_90))}</strong>
            </div>
            <div class="aging-card" style="border-color: #fca5a5; background: #fef2f2;">
              <span style="color: #b91c1c;">أكثر من 90 يوم</span>
              <strong style="color: #b91c1c;">${escapeHtml(formatDZD(aging.d90_plus))}</strong>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 40px;" class="text-center">#</th>
                <th style="width: 100px;">التاريخ</th>
                <th>البيان / المرجع</th>
                <th style="width: 120px;">نوع الحركة</th>
                <th style="width: 120px;" class="text-left">المبلغ</th>
                <th style="width: 130px;" class="text-left">الرصيد بعد الحركة</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map((r, i) => {
                  const isPositive = r.kind === 'invoice' || r.kind === 'opening_balance';
                  return `
                    <tr>
                      <td class="text-center">${i + 1}</td>
                      <td>${new Date(r.date).toLocaleDateString('fr-DZ')}</td>
                      <td><strong>${escapeHtml(r.label)}</strong></td>
                      <td>${escapeHtml(kindLabel[r.kind] || r.kind)}</td>
                      <td class="text-left font-mono">${isPositive ? '+' : '-'}${escapeHtml(formatDZD(Math.abs(r.amount)))}</td>
                      <td class="text-left font-mono font-bold">${escapeHtml(formatDZD(r.runningBalance))}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>

          <div class="total-banner">
            <span>الرصيد النهائي المستحق:</span>
            <span style="color: ${totalDebt > 0 ? '#dc2626' : '#16a34a'};">${escapeHtml(formatDZD(totalDebt))}</span>
          </div>

          <div class="signatures">
            <div class="sign-box">خاتم وتوقيع المحل</div>
            <div class="sign-box">خاتم وتوقيع المورد / السائق</div>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    setTimeout(() => printWindow.close(), 600);
  };

  // تصدير كشف الحساب بصيغة Excel / CSV
  const handleExportCsv = () => {
    try {
      exportSupplierStatementToCSV(statement, supplierName);
      notify.success('تم تصدير كشف الحساب بصيغة Excel/CSV بنجاح');
    } catch (err) {
      console.error('Failed to export supplier statement CSV:', err);
      notify.error('فشل تصدير كشف الحساب');
    }
  };

  return (
    <div dir="rtl" className="space-y-4">
      {/* الرأس وأزرار التحكم */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white dark:bg-slate-800 p-4 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">
            كشف حساب دفتري — {supplierName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
            دفتر الأستاذ والمطابقة المحاسبية لحركات الفواتير والدفعات والمرتجعات
          </p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 dark:text-emerald-300 dark:border-emerald-800 px-3.5 py-2 text-xs sm:text-sm font-bold shadow-xs transition-all active:scale-95"
            title="تصدير كشف الحساب بملف Excel / CSV"
          >
            <FileSpreadsheet size={16} className="text-emerald-600 dark:text-emerald-400" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={handlePrintStatement}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white px-4 py-2 text-xs sm:text-sm font-bold shadow-md transition-all active:scale-95"
          >
            <Printer size={16} />
            <span>طباعة كشف الحساب</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            <span>رجوع</span>
            <ArrowRight size={16} />
          </button>
        </div>
      </div>

      {/* تقادم الديون */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map(c => (
          <div
            key={c.k}
            className="rounded-2xl bg-white dark:bg-slate-800 p-4 shadow-sm border border-slate-100 dark:border-slate-700 flex flex-col justify-center items-center"
          >
            <p className="text-xs font-bold text-gray-500 dark:text-slate-400">{c.k}</p>
            <p className={`mt-1 text-base sm:text-lg font-mono font-black ${c.c}`}>
              {formatDZD(c.v)}
            </p>
          </div>
        ))}
      </div>

      {/* الدفتر والحركات */}
      <div className="overflow-hidden rounded-2xl bg-white dark:bg-slate-800 shadow-sm border border-slate-100 dark:border-slate-700">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-gray-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700 text-xs">
              <tr>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">البيان</th>
                <th className="p-4 font-bold text-left">المبلغ</th>
                <th className="p-4 font-bold text-left">الرصيد بعد الحركة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50 dark:divide-slate-700/50 text-slate-700 dark:text-slate-300">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-gray-400 dark:text-slate-500">
                    لا توجد حركات مسجلة لهذا المورد.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const isPositive = r.kind === 'invoice' || r.kind === 'opening_balance';
                  return (
                    <tr
                      key={`${r.id}-${i}`}
                      className="hover:bg-slate-50/50 dark:hover:bg-slate-700/40 transition-colors"
                    >
                      <td className="p-4 font-mono text-gray-600 dark:text-slate-400 text-xs">
                        {new Date(r.date).toLocaleDateString('fr-DZ')}
                      </td>
                      <td className="p-4">
                        <span className="font-bold text-gray-800 dark:text-slate-200">
                          {r.label}
                        </span>
                        <span className="text-xs text-gray-400 dark:text-slate-400 mr-2">
                          ({kindLabel[r.kind] || r.kind})
                        </span>
                      </td>
                      <td
                        className={`p-4 font-mono font-bold text-left ${isPositive ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}
                      >
                        {isPositive ? '+' : '-'}
                        {formatDZD(Math.abs(r.amount))}
                      </td>
                      <td className="p-4 font-mono font-bold text-left text-indigo-700 dark:text-indigo-300 bg-indigo-50/30 dark:bg-indigo-950/30">
                        {formatDZD(r.runningBalance)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-slate-50 dark:bg-slate-900/60 p-4 sm:p-5 flex justify-between items-center border-t border-slate-100 dark:border-slate-700">
          <span className="font-bold text-gray-700 dark:text-slate-300 text-sm">
            الرصيد النهائي المستحق:
          </span>
          <span
            className={`text-lg sm:text-xl font-mono font-black ${totalDebt > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}
          >
            {formatDZD(totalDebt)}
          </span>
        </div>
      </div>
    </div>
  );
}
