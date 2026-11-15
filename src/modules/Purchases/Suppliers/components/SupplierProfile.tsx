import React from 'react';
import { Edit, FileText, DollarSign, Phone, Mail, MapPin, ArrowRight } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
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
  onBack?: () => void;
}

const Field = ({ label, value }: { label: string; value?: string }) => (
  <div className="flex flex-col">
    <span className="text-gray-500 text-xs">{label}</span>
    <span className="font-medium text-sm">{value || '—'}</span>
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
  onBack,
}: Props) {
  const limit = supplier.creditLimit ?? 0;
  const usage = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;
  const overdue = aging.d90_plus > 0;

  return (
    <div dir="rtl" className="space-y-4">
      {/* الرأس */}
      <div className="flex items-center justify-between rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <div className="flex items-center gap-4">
          {onBack && (
            <button
              onClick={onBack}
              className="p-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors flex items-center gap-1.5 text-xs font-bold active:scale-95"
              title="الرجوع لقائمة الموردين"
            >
              <ArrowRight size={16} />
              <span className="hidden sm:inline">قائمة الموردين</span>
            </button>
          )}
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-indigo-100 text-xl font-bold text-indigo-600">
            {supplier.name.charAt(0)}
          </div>
          <div>
            <h2 className="text-lg font-bold text-gray-900">{supplier.name}</h2>
            <p className="text-sm text-gray-500">{supplier.category || 'مورد'}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onMakePayment}
            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white hover:bg-emerald-700 transition-colors"
          >
            <DollarSign size={16} /> تسجيل دفعة
          </button>
          <button
            onClick={onViewStatement}
            className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white hover:bg-indigo-700 transition-colors"
          >
            <FileText size={16} /> كشف الحساب
          </button>
          <button
            onClick={onEdit}
            className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            <Edit size={16} /> تعديل
          </button>
        </div>
      </div>

      {/* الدين + استهلاك السقف */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div
          className={`rounded-2xl p-5 shadow-sm border ${overdue ? 'bg-red-50 border-red-100' : 'bg-white border-slate-100'}`}
        >
          <p className="text-sm text-gray-500">الرصيد المستحق</p>
          <p
            className={`mt-1 text-2xl font-bold ${balance > 0 ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZD(balance)}
          </p>
          {overdue && (
            <p className="mt-1 text-xs font-medium text-red-500">⚠ يوجد متأخر أكثر من 90 يومًا</p>
          )}
        </div>
        <div className="col-span-2 rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <div className="mb-2 flex justify-between text-sm">
            <span className="text-gray-600 font-medium">استهلاك سقف الائتمان</span>
            <span className="font-mono text-gray-800 font-bold">
              {limit > 0 ? `${formatDZD(balance)} / ${formatDZD(limit)}` : 'بلا سقف'}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 mt-3">
            <div
              className={`h-full rounded-full transition-all duration-500 ${usage >= 90 ? 'bg-red-500' : usage >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              style={{ width: `${usage}%` }}
            />
          </div>
        </div>
      </div>

      {/* الاتصال + البيانات الجبائية */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">معلومات الاتصال</h3>
          <div className="space-y-3 text-sm text-gray-700 pt-1">
            <p className="flex items-center gap-3">
              <Phone size={16} className="text-indigo-400" /> {supplier.phone || '—'}
            </p>
            <p className="flex items-center gap-3">
              <Mail size={16} className="text-indigo-400" /> {supplier.email || '—'}
            </p>
            <p className="flex items-center gap-3">
              <MapPin size={16} className="text-indigo-400" /> {supplier.address || '—'}
            </p>
          </div>
        </div>
        <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
          <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">البيانات الجبائية</h3>
          <div className="grid grid-cols-2 gap-4 pt-1">
            <Field label="NIF" value={supplier.nif} />
            <Field label="RC" value={supplier.rc} />
            <Field label="NIS" value={supplier.nis} />
            <Field label="CCP" value={supplier.ccp} />
            <Field label="RIB" value={supplier.rib} />
          </div>
        </div>
      </div>

      {/* ملاحظات */}
      {supplier.internalNotes && (
        <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-800 border border-amber-100 shadow-sm">
          <span className="font-bold block mb-1">ملاحظات:</span>
          {supplier.internalNotes}
        </div>
      )}

      {/* آخر الحركات */}
      <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
        <h3 className="mb-3 text-sm font-bold text-gray-700 border-b pb-2">آخر الحركات</h3>
        {recentDocs.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center">لا توجد حركات مسجلة بعد.</p>
        ) : (
          <ul className="divide-y divide-slate-50">
            {recentDocs.slice(0, 5).map(d => (
              <li
                key={d.id}
                className="flex items-center justify-between py-3 text-sm hover:bg-slate-50/50 px-2 rounded-lg transition-colors"
              >
                <div className="flex flex-col">
                  <span className="font-bold text-slate-700">{d.label ?? d.ref ?? d.type}</span>
                  <span className="text-xs text-slate-400">
                    {new Date(d.date).toLocaleDateString('fr-DZ')}
                  </span>
                </div>
                <span
                  className={`font-mono font-bold ${d.type === 'payment' ? 'text-emerald-600' : 'text-slate-700'}`}
                >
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
