import React, { useState } from 'react';
import {
  Hash,
  Calendar,
  Users,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import type { InvoiceMeta } from '../../utils/ocrParser';

import type { Supplier } from '../../../../../data/procurementTypes';

interface OCRMetadataPanelProps {
  invoiceMeta: InvoiceMeta;
  detectedSupplier: { name: string; isVerified: boolean } | null;
  suppliers: Supplier[];
  handleSelectSupplier: (id: number) => void;
}

export function OCRMetadataPanel({
  invoiceMeta,
  detectedSupplier,
  suppliers,
  handleSelectSupplier,
}: OCRMetadataPanelProps) {
  const [showSupplierPicker, setShowSupplierPicker] = useState(false);

  return (
    <div className="space-y-4">
      {/* ── Invoice Meta Bar ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center gap-4 shadow-sm">
        {invoiceMeta.invoiceNumber && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <Hash className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-700">
              رقم الفاتورة:{' '}
              <span className="font-mono text-indigo-700">{invoiceMeta.invoiceNumber}</span>
            </span>
          </div>
        )}
        {invoiceMeta.invoiceDate && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-xs font-bold text-slate-700">
              التاريخ: <span className="font-mono text-indigo-700">{invoiceMeta.invoiceDate}</span>
            </span>
          </div>
        )}
        {/* Supplier badge with manual picker */}
        <div className="flex items-center gap-2 relative">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border cursor-pointer transition-colors ${detectedSupplier?.isVerified ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}
            onClick={() => setShowSupplierPicker(!showSupplierPicker)}
          >
            <Users className="w-3.5 h-3.5 text-slate-500" />
            <span className="text-xs font-bold text-slate-700">
              {detectedSupplier ? detectedSupplier.name : 'اختر المورد'}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
            {detectedSupplier?.isVerified && <CheckCircle2 className="w-3 h-3 text-emerald-500" />}
          </div>
          {/* Supplier Dropdown */}
          {showSupplierPicker && (
            <div className="absolute top-full right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 w-64 max-h-48 overflow-y-auto">
              {suppliers.map(s => (
                <button
                  key={s.id}
                  onClick={() => {
                    handleSelectSupplier(Number(s.id));
                    setShowSupplierPicker(false);
                  }}
                  className="w-full text-right px-4 py-2.5 hover:bg-indigo-50 text-xs font-bold text-slate-700 border-b border-slate-50 transition-colors flex justify-between items-center"
                >
                  <span>{s.name}</span>
                  <span className="text-[10px] text-slate-400 font-mono">{s.company || ''}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {invoiceMeta.tva > 0 && (
          <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
            <span className="text-xs font-bold text-slate-700">
              TVA:{' '}
              <span className="font-mono text-amber-700">
                {invoiceMeta.tva.toLocaleString()} دج
              </span>
            </span>
          </div>
        )}
      </div>

      {/* ERPNext-style Math Validation Warnings */}
      {(invoiceMeta.itemsSumMismatch || invoiceMeta.totalMismatch) && (
        <div className="flex flex-col gap-2 animate-fadeIn mb-4">
          {invoiceMeta.itemsSumMismatch && (
            <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <h4 className="text-xs font-black text-amber-800">
                  تحذير رياضي: خلل في مجموع المنتجات
                </h4>
                <p className="text-[10px] font-bold text-amber-700 mt-0.5">
                  مجموع المنتجات المحسوب ({invoiceMeta.totalCalculatedItems} دج) لا يتطابق مع
                  المجموع الفرعي (Subtotal) المستخرج من الفاتورة ({invoiceMeta.subtotal} دج). يرجى
                  مراجعة الكميات والأسعار.
                </p>
              </div>
            </div>
          )}
          {invoiceMeta.totalMismatch && (
            <div className="bg-rose-50 border border-rose-200 p-3 rounded-xl flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-rose-600 shrink-0" />
              <div>
                <h4 className="text-xs font-black text-rose-800">
                  تحذير مالي: خلل في الإجمالي النهائي
                </h4>
                <p className="text-[10px] font-bold text-rose-700 mt-0.5">
                  المجموع النهائي (TTC) المستخرج ({invoiceMeta.totalTTC} دج) لا يتطابق مع الحسابات
                  (المجموع + الضريبة - الخصم). راجع الخصومات والضرائب.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
