import React from 'react';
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
} from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import { generateSupplierWhatsAppLink } from '../../../../utils/whatsapp';
import type { AgingBuckets, LedgerDocument } from '../utils/supplierLedger';
import type { Supplier } from '../../../../data/procurementTypes';

interface Props {
  supplier: Supplier;
  balance: number;
  aging: AgingBuckets;
  recentDocs: LedgerDocument[];
  onEdit: () => void;
  onViewStatement: () => void;
  onMakePayment: () => void;
  onReturnGoods?: () => void;
  onBack?: () => void;
}

const Field = ({ label, value }: { label: string; value?: string }) => (
  <div className="flex flex-col bg-slate-50/70 p-2.5 rounded-xl border border-slate-100">
    <span className="text-slate-400 text-xs font-bold">{label}</span>
    <span
      className="font-mono font-bold text-slate-800 text-xs sm:text-sm mt-0.5 truncate"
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
  onEdit,
  onViewStatement,
  onMakePayment,
  onReturnGoods,
  onBack,
}: Props) {
  const limit = supplier.creditLimit ?? 0;
  const usage = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;
  const overdue = aging.d90_plus > 0;

  const phoneToCall = supplier.phone || supplier.phoneSecondary;
  const whatsappUrl = generateSupplierWhatsAppLink({
    name: supplier.name,
    phone: phoneToCall,
    company: supplier.company,
  });

  return (
    <div dir="rtl" className="space-y-4">
      {/* رأس الصفحة وبيانات المورد الأساسية */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <div className="flex items-center gap-4">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors flex items-center gap-1.5 text-xs font-bold active:scale-95"
              title="الرجوع لقائمة الموردين"
            >
              <ArrowRight size={16} />
              <span className="hidden sm:inline">قائمة الموردين</span>
            </button>
          )}
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-xl font-black text-indigo-600 shadow-sm border border-indigo-100/50">
            {supplier.name.charAt(0)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900">{supplier.name}</h2>
              {supplier.company && (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {supplier.company}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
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
              className="flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-2 text-xs font-bold transition-colors"
              title="اتصال هاتفي بالمورد"
            >
              <Phone size={14} className="text-emerald-600" />
              <span>اتصال</span>
            </a>
          )}

          {phoneToCall && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-3 py-2 text-xs font-bold transition-colors"
              title="مراسلة عبر واتساب"
            >
              <MessageCircle size={14} className="text-emerald-600" />
              <span>واتساب</span>
            </a>
          )}

          {onReturnGoods && (
            <button
              type="button"
              onClick={onReturnGoods}
              className="flex items-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-3.5 py-2 text-xs sm:text-sm font-bold transition-all active:scale-95"
              title="إرجاع بضاعة لهذا المورد وخصمها من حسابه والمخزون"
            >
              <Undo2 size={16} />
              <span>إرجاع بضاعة</span>
            </button>
          )}

          <button
            type="button"
            onClick={onMakePayment}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs sm:text-sm font-bold shadow-md shadow-emerald-100 transition-all active:scale-95"
          >
            <DollarSign size={16} />
            <span>تسجيل دفعة</span>
          </button>

          <button
            type="button"
            onClick={onViewStatement}
            className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-xs sm:text-sm font-bold shadow-md shadow-indigo-100 transition-all active:scale-95"
          >
            <FileText size={16} />
            <span>كشف الحساب</span>
          </button>

          <button
            type="button"
            onClick={onEdit}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-50 transition-colors"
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
            overdue ? 'bg-rose-50/80 border-rose-200' : 'bg-white border-slate-100'
          }`}
        >
          <p className="text-xs font-bold text-slate-500">الرصيد المستحق في الدفتر</p>
          <p
            className={`mt-1.5 text-2xl font-black font-mono ${
              balance > 0 ? 'text-rose-600' : 'text-emerald-600'
            }`}
          >
            {formatDZD(balance)}
          </p>
          {overdue && (
            <p className="mt-1 text-xs font-bold text-rose-600 animate-pulse">
              ⚠️ تنبيه: توجد ديون متأخرة لأكثر من 90 يوماً
            </p>
          )}
        </div>

        <div className="col-span-2 rounded-2xl bg-white p-5 shadow-sm border border-slate-100 flex flex-col justify-center">
          <div className="mb-2 flex justify-between text-xs sm:text-sm">
            <span className="text-slate-600 font-bold">استهلاك سقف الائتمان (Crédit Max)</span>
            <span className="font-mono text-slate-800 font-bold">
              {limit > 0 ? `${formatDZD(balance)} / ${formatDZD(limit)} (${usage}%)` : 'غير محدد'}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 mt-2">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                usage >= 90 ? 'bg-rose-500' : usage >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${usage}%` }}
            />
          </div>
        </div>
      </div>

      {/* بيانات الاتصال + شاحنة التوزيع وسائق التسليم */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* معلومات الاتصال والمقر */}
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100 space-y-3">
          <h3 className="text-xs font-bold text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-2">
            <Building2 size={16} className="text-indigo-600" />
            <span>معلومات الاتصال والمقر التجاري</span>
          </h3>
          <div className="space-y-2.5 text-xs text-slate-700 pt-1">
            <p className="flex items-center gap-3">
              <Phone size={16} className="text-emerald-500 shrink-0" />
              <span className="font-mono font-bold text-slate-800">{supplier.phone || '—'}</span>
            </p>
            {supplier.phoneSecondary && (
              <p className="flex items-center gap-3">
                <Phone size={16} className="text-slate-400 shrink-0" />
                <span className="font-mono text-slate-600">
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
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100 space-y-3">
          <h3 className="text-xs font-bold text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-2">
            <Truck size={16} className="text-indigo-600" />
            <span>سائق التوزيع وشاحنة التسليم (Livreur & Véhicule)</span>
          </h3>
          <div className="space-y-2.5 text-xs text-slate-700 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">اسم السائق:</span>
              <span className="font-bold text-slate-800">{supplier.driverName || 'غير مسجل'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">لوحة الشاحنة (Matricule):</span>
              <span
                className="font-mono font-bold text-slate-800 px-2 py-0.5 rounded-lg bg-slate-100"
                dir="ltr"
              >
                {supplier.driverPlate || '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-bold">وسيلة التواصل المفضلة:</span>
              <span className="font-bold text-indigo-700">
                {supplier.communicationMethod || 'الهاتف'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* البيانات الجبائية والبنكية الرسمية */}
      <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100 space-y-3">
        <h3 className="text-xs font-bold text-slate-700 border-b border-slate-100 pb-2 flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-teal-600" />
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
        <div className="rounded-2xl bg-amber-50/80 p-4 text-xs text-amber-900 border border-amber-200/80 shadow-sm space-y-1">
          <span className="font-bold block">ملاحظات الإدارة الداخلية:</span>
          <p>{supplier.internalNotes}</p>
        </div>
      )}

      {/* آخر الحركات الدفترية */}
      <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
          <h3 className="text-xs font-bold text-slate-700">
            آخر الحركات الدفترية (الفواتير والدفعات)
          </h3>
          <button
            type="button"
            onClick={onViewStatement}
            className="text-xs text-indigo-600 hover:text-indigo-700 font-bold"
          >
            عرض كشف الحساب الكامل ←
          </button>
        </div>
        {recentDocs.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            لا توجد حركات مسجلة لهذا المورد بعد.
          </p>
        ) : (
          <ul className="divide-y divide-slate-50 text-xs">
            {recentDocs.slice(0, 5).map(d => (
              <li
                key={d.id}
                className="flex items-center justify-between py-3 hover:bg-slate-50/50 px-2 rounded-xl transition-colors"
              >
                <div className="flex flex-col">
                  <span className="font-bold text-slate-800">{d.label ?? d.ref ?? d.type}</span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {new Date(d.date).toLocaleDateString('fr-DZ')}
                  </span>
                </div>
                <span
                  className={`font-mono font-bold ${
                    d.type === 'payment' ? 'text-emerald-600' : 'text-slate-800'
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
