import React, { useMemo } from 'react';
import {
  Edit,
  FileText,
  DollarSign,
  Phone,
  Mail,
  MapPin,
  ArrowRight,
  Truck,
  MessageCircle,
  Building2,
  FileSpreadsheet,
  Undo2,
  Receipt,
  Clock,
  AlertCircle,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import { generateSupplierWhatsAppLink } from '../../../../utils/whatsapp';
import type { AgingBuckets, LedgerDocument } from '../utils/supplierLedger';
import type { Supplier, SupplierInvoice } from '../../../../data/procurementTypes';
import {
  getInvoiceDueStatus,
  getInvoiceRemainingAmount,
  computeSupplierInvoicesSummary,
} from '../utils/supplierInvoiceUtils';

interface Props {
  supplier: Supplier;
  balance: number;
  aging: AgingBuckets;
  recentDocs: LedgerDocument[];
  invoices?: SupplierInvoice[];
  onEdit: () => void;
  onViewStatement: () => void;
  onMakePayment: () => void;
  onPayInvoice?: (invoiceId: string) => void;
  onReturnGoods?: () => void;
  onBack?: () => void;
}

const Field = ({ label, value }: { label: string; value?: string }) => (
  <div className="flex flex-col bg-slate-50/70 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700">
    <span className="text-slate-400 dark:text-slate-400 text-xs font-bold">{label}</span>
    <span
      className="font-mono font-bold text-slate-800 dark:text-slate-200 text-xs sm:text-sm mt-0.5 truncate"
      dir="ltr"
    >
      {value || '—'}
    </span>
  </div>
);

export default function SupplierProfile({
  supplier,
  balance,
  aging,
  recentDocs,
  invoices = [],
  onEdit,
  onViewStatement,
  onMakePayment,
  onPayInvoice,
  onReturnGoods,
  onBack,
}: Props) {
  const limit = supplier.creditLimit ?? 0;
  const usage = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;
  const overdue = aging.d90_plus > 0;

  // فواتير هذا المورد وملخص آجال استحقاقها (المرحلة 4)
  const supplierInvoices = useMemo(() => {
    return invoices
      .filter(inv => String(inv.supplierId) === String(supplier.id))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [invoices, supplier.id]);

  const invoicesSummary = useMemo(() => {
    return computeSupplierInvoicesSummary(invoices, supplier.id);
  }, [invoices, supplier.id]);

  const phoneToCall = supplier.phone || supplier.phoneSecondary;
  const whatsappUrl = generateSupplierWhatsAppLink({
    name: supplier.name,
    phone: phoneToCall,
    company: supplier.company,
  });

  return (
    <div dir="rtl" className="space-y-4">
      {/* رأس الصفحة وبيانات المورد الأساسية */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700">
        <div className="flex items-center gap-4">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-1.5 text-xs font-bold active:scale-95"
              title="الرجوع لقائمة الموردين"
            >
              <ArrowRight size={16} />
              <span className="hidden sm:inline">قائمة الموردين</span>
            </button>
          )}
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-xl font-black text-indigo-600 dark:text-indigo-400 shadow-sm border border-indigo-100/50 dark:border-indigo-900/50">
            {supplier.name.charAt(0)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900 dark:text-white">{supplier.name}</h2>
              {supplier.company && (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                  {supplier.company}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              التصنيف: {supplier.category || 'مواد عامة'} | شروط الدفع:{' '}
              {supplier.paymentTerms || 'نقدي'}
            </p>
          </div>
        </div>

        {/* أزرار الإجراءات السريعة */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {phoneToCall && (
            <a
              href={`tel:${phoneToCall}`}
              className="flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 px-3 py-2 text-xs font-bold transition-colors"
              title="اتصال هاتفي بالمورد"
            >
              <Phone size={14} className="text-emerald-600 dark:text-emerald-400" />
              <span>اتصال</span>
            </a>
          )}

          {phoneToCall && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-xs font-bold transition-colors"
              title="مراسلة عبر واتساب"
            >
              <MessageCircle size={14} className="text-emerald-600 dark:text-emerald-400" />
              <span>واتساب</span>
            </a>
          )}

          {onReturnGoods && (
            <button
              type="button"
              onClick={onReturnGoods}
              className="flex items-center gap-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 px-3.5 py-2 text-xs sm:text-sm font-bold transition-all active:scale-95"
              title="إرجاع بضاعة لهذا المورد وخصمها من حسابه والمخزون"
            >
              <Undo2 size={16} />
              <span>إرجاع بضاعة</span>
            </button>
          )}

          <button
            type="button"
            onClick={onMakePayment}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs sm:text-sm font-bold shadow-md shadow-emerald-100 dark:shadow-none transition-all active:scale-95"
          >
            <DollarSign size={16} />
            <span>تسجيل دفعة</span>
          </button>

          <button
            type="button"
            onClick={onViewStatement}
            className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-xs sm:text-sm font-bold shadow-md shadow-indigo-100 dark:shadow-none transition-all active:scale-95"
          >
            <FileText size={16} />
            <span>كشف الحساب</span>
          </button>

          <button
            type="button"
            onClick={onEdit}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            <Edit size={16} />
            <span>تعديل</span>
          </button>
        </div>
      </div>

      {/* بطاقة الدين + استهلاك سقف الائتمان */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div
          className={`rounded-2xl p-5 shadow-sm border ${
            overdue || invoicesSummary.overdueInvoices > 0
              ? 'bg-rose-50/80 border-rose-200 dark:bg-rose-950/40 dark:border-rose-900'
              : 'bg-white border-slate-100 dark:bg-slate-800 dark:border-slate-700'
          }`}
        >
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
            الرصيد المستحق في الدفتر
          </p>
          <p
            className={`mt-1.5 text-2xl font-black font-mono ${
              balance > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {formatDZD(balance)}
          </p>
          {invoicesSummary.overdueInvoices > 0 ? (
            <p className="mt-1 text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1">
              <AlertCircle size={13} className="shrink-0" />
              <span>
                توجد {invoicesSummary.overdueInvoices} فواتير متأخرة عن الاستحقاق (
                {formatDZD(invoicesSummary.totalOverdueAmount)})
              </span>
            </p>
          ) : overdue ? (
            <p className="mt-1 text-xs font-bold text-rose-600 dark:text-rose-400 animate-pulse">
              ⚠️ تنبيه: توجد ديون متأخرة لأكثر من 90 يوماً
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-400 font-medium">
              شروط الدفع المعمول بها: {supplier.paymentTerms || 'دفع نقدي'}
            </p>
          )}
        </div>

        <div className="col-span-2 rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700 flex flex-col justify-center">
          <div className="mb-2 flex justify-between text-xs sm:text-sm">
            <span className="text-slate-600 dark:text-slate-300 font-bold">
              استهلاك سقف الائتمان (Crédit Max)
            </span>
            <span className="font-mono text-slate-800 dark:text-slate-200 font-bold">
              {limit > 0 ? `${formatDZD(balance)} / ${formatDZD(limit)} (${usage}%)` : 'غير محدد'}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700 mt-2">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                usage >= 90 ? 'bg-rose-500' : usage >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${usage}%` }}
            />
          </div>
        </div>
      </div>

      {/* قسم فواتير المشتريات وآجال الاستحقاق (المرحلة 4) */}
      <div className="rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-3">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <Receipt size={18} />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-white">
                فواتير الشراء وآجال الاستحقاق (Échéances & Factures)
              </h3>
              <p className="text-[11px] text-slate-400">
                متابعة تواريخ استحقاق الفواتير وسداد الفواتير المحددة
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-mono">
              إجمالي: {supplierInvoices.length}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/60 font-mono">
              مفتوحة: {invoicesSummary.unpaidInvoices}
            </span>
            {invoicesSummary.overdueInvoices > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 font-mono">
                متأخرة: {invoicesSummary.overdueInvoices}
              </span>
            )}
          </div>
        </div>

        {supplierInvoices.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            لا توجد فواتير شراء مسجلة لهذا المورد حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50/70 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-700">
                  <th className="p-3">رقم الفاتورة</th>
                  <th className="p-3">تاريخ الإصدار</th>
                  <th className="p-3">تاريخ الاستحقاق</th>
                  <th className="p-3">الحالة الزمنية</th>
                  <th className="p-3">المبلغ الكلي</th>
                  <th className="p-3">المسدد</th>
                  <th className="p-3">المتبقي</th>
                  <th className="p-3 text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {supplierInvoices.map(inv => {
                  const remaining = getInvoiceRemainingAmount(inv);
                  const dueStatus = getInvoiceDueStatus(inv);
                  const isPaid = dueStatus.status === 'paid' || remaining <= 0;

                  return (
                    <tr
                      key={inv.id}
                      className={`hover:bg-slate-50/50 dark:hover:bg-slate-700/40 transition-colors ${
                        dueStatus.status === 'overdue' ? 'bg-rose-50/30 dark:bg-rose-950/30' : ''
                      }`}
                    >
                      <td className="p-3 font-bold text-slate-800 dark:text-slate-200">
                        {inv.invoiceNumber || inv.id}
                        {inv.poId && (
                          <span className="block text-[10px] text-slate-400 font-mono font-normal">
                            أمر شراء: #{inv.poId}
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-mono text-slate-600 dark:text-slate-400">
                        {inv.date ? new Date(inv.date).toLocaleDateString('fr-DZ') : '—'}
                      </td>
                      <td className="p-3 font-mono text-slate-700 dark:text-slate-300 font-bold">
                        {inv.dueDate ? new Date(inv.dueDate).toLocaleDateString('fr-DZ') : '—'}
                      </td>
                      <td className="p-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${dueStatus.bgClass} ${dueStatus.colorClass} ${dueStatus.borderClass}`}
                        >
                          {isPaid ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                          <span>{dueStatus.label}</span>
                        </span>
                      </td>
                      <td className="p-3 font-mono font-bold text-slate-800 dark:text-slate-200">
                        {formatDZD(inv.totalAmount)}
                      </td>
                      <td className="p-3 font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                        {formatDZD(inv.paidAmount || 0)}
                      </td>
                      <td className="p-3 font-mono font-bold text-rose-600 dark:text-rose-400">
                        {formatDZD(remaining)}
                      </td>
                      <td className="p-3 text-center">
                        {!isPaid && onPayInvoice ? (
                          <button
                            type="button"
                            onClick={() => onPayInvoice(inv.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200/80 dark:border-emerald-800 font-bold text-[11px] transition-all active:scale-95"
                            title="تسديد هذه الفاتورة المحددة"
                          >
                            <DollarSign size={12} />
                            <span>سداد</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold">
                            ✓ مسددة
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* بيانات الاتصال + شاحنة التوزيع وسائق التسليم */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* معلومات الاتصال والمقر */}
        <div className="rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-700 pb-2 flex items-center gap-2">
            <Building2 size={16} className="text-indigo-600 dark:text-indigo-400" />
            <span>معلومات الاتصال والمقر التجاري</span>
          </h3>
          <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <p className="flex items-center gap-3">
              <Phone size={16} className="text-emerald-500 shrink-0" />
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                {supplier.phone || '—'}
              </span>
            </p>
            {supplier.phoneSecondary && (
              <p className="flex items-center gap-3">
                <Phone size={16} className="text-slate-400 shrink-0" />
                <span className="font-mono text-slate-600 dark:text-slate-400">
                  {supplier.phoneSecondary} (هاتف إضافي)
                </span>
              </p>
            )}
            <p className="flex items-center gap-3">
              <Mail size={16} className="text-indigo-400 shrink-0" />
              <span>{supplier.email || '—'}</span>
            </p>
            <p className="flex items-center gap-3">
              <MapPin size={16} className="text-rose-400 shrink-0" />
              <span>{supplier.address || '—'}</span>
            </p>
          </div>
        </div>

        {/* سائق التوزيع وشاحنة التسليم (Livreur) */}
        <div className="rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-3">
          <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-700 pb-2 flex items-center gap-2">
            <Truck size={16} className="text-indigo-600 dark:text-indigo-400" />
            <span>سائق التوزيع وشاحنة التسليم (Livreur & Véhicule)</span>
          </h3>
          <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">اسم السائق:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {supplier.driverName || 'غير مسجل'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">لوحة الشاحنة (Matricule):</span>
              <span
                className="font-mono font-bold text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700"
                dir="ltr"
              >
                {supplier.driverPlate || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">وسيلة التواصل المفضلة:</span>
              <span className="font-bold text-indigo-700 dark:text-indigo-400">
                {supplier.communicationMethod || 'الهاتف'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* البيانات الجبائية والبنكية الرسمية */}
      <div className="rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-3">
        <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-700 pb-2 flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-teal-600 dark:text-teal-400" />
          <span>البيانات الجبائية والبنكية الرسمية (NIF / RC / NIS / CCP / RIB)</span>
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 pt-1">
          <Field label="NIF" value={supplier.nif} />
          <Field label="RC" value={supplier.rc} />
          <Field label="NIS" value={supplier.nis} />
          <Field label="Article" value={supplier.articleNo} />
          <Field label="CCP" value={supplier.ccp} />
          <Field label="RIB" value={supplier.rib} />
        </div>
      </div>

      {/* ملاحظات الإدارة */}
      {supplier.internalNotes && (
        <div className="rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/80 shadow-sm space-y-1">
          <span className="font-bold block">ملاحظات الإدارة الداخلية:</span>
          <p>{supplier.internalNotes}</p>
        </div>
      )}

      {/* آخر الحركات الدفترية */}
      <div className="rounded-2xl bg-white dark:bg-slate-800 p-5 shadow-sm border border-slate-100 dark:border-slate-700">
        <div className="flex items-center justify-between mb-3 border-b border-slate-100 dark:border-slate-700 pb-2">
          <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">
            آخر الحركات الدفترية (الفواتير والدفعات)
          </h3>
          <button
            type="button"
            onClick={onViewStatement}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 font-bold"
          >
            عرض كشف الحساب الكامل ←
          </button>
        </div>
        {recentDocs.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            لا توجد حركات مسجلة لهذا المورد بعد.
          </p>
        ) : (
          <ul className="divide-y divide-slate-50 dark:divide-slate-700 text-xs">
            {recentDocs.slice(0, 5).map(d => (
              <li
                key={d.id}
                className="flex items-center justify-between py-3 hover:bg-slate-50/50 dark:hover:bg-slate-700/40 px-2 rounded-xl transition-colors"
              >
                <div className="flex flex-col">
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {d.label ?? d.ref ?? d.type}
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono flex items-center gap-1">
                    <Calendar size={11} className="text-slate-400" />
                    <span>{new Date(d.date).toLocaleDateString('fr-DZ')}</span>
                  </span>
                </div>
                <span
                  className={`font-mono font-bold ${
                    d.type === 'payment'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {d.type === 'payment' ? '-' : '+'}
                  {formatDZD(d.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
