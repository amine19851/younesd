import React from 'react';
import { Printer, RotateCcw, CheckCircle2, Wallet, UserCheck, Package } from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';
import { formatDZD } from '../../../shared/utils/format';
import type { RefundMethod } from '../types';

export interface ReturnReceiptData {
  id: string;
  originalDocId?: string;
  date: string;
  amount: number;
  customerName?: string;
  refundMethod: RefundMethod;
  reason?: string;
  items: Array<{
    name: string;
    returnQty: number;
    refundPrice: number;
    lineRefund: number;
  }>;
}

export interface ReturnReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receiptData: ReturnReceiptData | null;
  shopName?: string;
}

export const ReturnReceiptModal: React.FC<ReturnReceiptModalProps> = ({
  isOpen,
  onClose,
  receiptData,
  shopName = 'سوبر بوس - إدارة المتاجر ونقاط البيع',
}) => {
  if (!receiptData) return null;

  const handlePrint = () => {
    window.print();
  };

  const getRefundBadge = () => {
    if (receiptData.refundMethod === 'credit') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <UserCheck className="w-3.5 h-3.5" />
          خصم من حساب وديون الزبون (Credit)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
        <Wallet className="w-3.5 h-3.5" />
        استرداد نقدي من الصندوق (Cash)
      </span>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-800">وصل إرجاع مبيعات</h3>
            <p className="text-xs text-slate-500 font-normal">
              معاينة وطباعة إيصال إرجاع البضاعة المعتمد
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 pt-1">
        {/* منطقة الوصل القابلة للطباعة */}
        <div
          id="return-receipt-print"
          className="print-area printable-area bg-white border-2 border-dashed border-slate-200 rounded-2xl p-5 space-y-4 text-slate-800"
        >
          {/* ترويسة الوصل */}
          <div className="flex justify-between items-start border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-sm font-black text-slate-900">{shopName}</h4>
              <p className="text-xs font-bold text-blue-600 mt-0.5">
                وصل إرجاع مبيعات / Bon de Retour
              </p>
            </div>
            <div className="text-left font-mono text-xs">
              <span className="text-slate-400 block text-[10px]">رقم الإرجاع:</span>
              <span className="font-bold text-slate-700">{receiptData.id}</span>
            </div>
          </div>

          {/* معلومات الفاتورة والعملية */}
          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-xl border border-slate-100">
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">
                تاريخ وساعة الإرجاع:
              </span>
              <span className="font-mono font-bold text-slate-800" dir="ltr">
                {receiptData.date}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">
                رقم الفاتورة الأصلية:
              </span>
              <span className="font-mono font-bold text-blue-700" dir="ltr">
                {receiptData.originalDocId || 'غير محدد'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">اسم الزبون:</span>
              <span className="font-bold text-slate-800">
                {receiptData.customerName || 'زبون عام (كاش)'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">طريقة الاسترداد:</span>
              <div className="mt-1">{getRefundBadge()}</div>
            </div>
            {receiptData.reason && (
              <div className="col-span-2">
                <span className="text-slate-400 block text-[11px] font-bold">سبب الإرجاع:</span>
                <span className="font-bold text-slate-700">{receiptData.reason}</span>
              </div>
            )}
          </div>

          {/* جدول البنود المرجعة */}
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-2">
              <Package className="w-4 h-4 text-slate-400" />
              <span>الأصناف والبنود المرجعة:</span>
            </div>
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100/75 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">المنتج</th>
                    <th className="py-2 px-3 text-center">الكمية</th>
                    <th className="py-2 px-3 text-center">سعر الوحدة</th>
                    <th className="py-2 px-3 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receiptData.items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-medium text-slate-800">{it.name}</td>
                      <td className="py-2 px-3 text-center font-bold text-blue-700 font-mono">
                        {it.returnQty}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-slate-600">
                        {formatDZD(it.refundPrice)}
                      </td>
                      <td className="py-2 px-3 text-left font-mono font-bold text-slate-800">
                        {formatDZD(it.lineRefund)}
                      </td>
                    </tr>
                  ))}
                  {receiptData.items.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-3 text-center text-slate-400">
                        لا توجد بنود مسجلة
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* إجمالي المبلغ المرجع */}
          <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <span className="text-xs text-blue-800 font-bold block">إجمالي المبلغ المسترد:</span>
              <span className="text-xl font-black text-blue-700 font-mono">
                {formatDZD(receiptData.amount)}
              </span>
            </div>
            <CheckCircle2 className="w-8 h-8 text-blue-500 shrink-0" />
          </div>

          {/* خانات التوقيع */}
          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 text-center text-xs">
            <div className="space-y-6">
              <span className="text-slate-500 font-bold block">توقيع الزبون</span>
              <div className="border-b border-dashed border-slate-300 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
            <div className="space-y-6">
              <span className="text-slate-500 font-bold block">توقيع البائع / الكاشير</span>
              <div className="border-b border-dashed border-slate-300 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات */}
        <div className="flex gap-2 pt-2 border-t border-slate-100 no-print">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition-colors"
          >
            إغلاق
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-sm transition-colors flex items-center justify-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة الوصل</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
