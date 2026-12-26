import React from 'react';
import {
  Printer,
  RotateCcw,
  CheckCircle2,
  Wallet,
  UserCheck,
  Package,
  CreditCard,
} from 'lucide-react';
import { Modal } from '../../../shared/components/Modal';
import { formatDZD } from '../../../shared/utils/format';
import { printerService, type PrinterConfig } from '../../../core/hardware/printerService';
import { toCents } from '../../../core/financial/money';
import { useStore } from '../../../store/useStore';
import { notify } from '../../../shared/notify';
import type { RefundMethod, RestockDisposition } from '../types';

export interface ReturnReceiptData {
  id: string;
  originalDocId?: string;
  date: string;
  amount: number;
  customerName?: string;
  refundMethod: RefundMethod;
  restockDisposition?: RestockDisposition;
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

  const handleThermalPrint = async () => {
    const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
    const currentUser = (
      useStore.getState() as unknown as { currentUser?: { fullName?: string; username?: string } }
    ).currentUser;
    const totalCents = toCents(Math.abs(receiptData.amount || 0));
    const res = await printerService.printReceipt(
      {
        documentType: 'return',
        refundMethod: receiptData.refundMethod,
        invoiceNumber: receiptData.id,
        date: new Date(),
        cashierName: currentUser?.fullName || currentUser?.username || 'النظام',
        customerName: receiptData.customerName,
        items: receiptData.items.map(it => ({
          name: it.name,
          quantity: -Math.abs(it.returnQty),
          unitPriceCents: toCents(it.refundPrice || 0),
          totalCents: -toCents(Math.abs(it.lineRefund || 0)),
        })),
        subtotalCents: totalCents,
        discountCents: 0,
        totalCents,
        payments: {
          cashCents: receiptData.refundMethod === 'cash' ? totalCents : 0,
          cardCents: receiptData.refundMethod === 'bank' ? totalCents : 0,
          creditCents: receiptData.refundMethod === 'credit' ? totalCents : 0,
          changeCents: 0,
        },
      },
      storeSettings as unknown as PrinterConfig
    );
    if (res && !res.success) {
      notify.error(res.error || 'تعذرت الطباعة الحرارية لوصل الإرجاع');
    } else {
      notify.success('تم إرسال وصل الإرجاع للطابعة الحرارية 80mm');
    }
  };

  const getRefundBadge = () => {
    if (receiptData.refundMethod === 'credit') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
          <UserCheck className="w-3.5 h-3.5" />
          خصم من حساب وديون الزبون (Credit)
        </span>
      );
    }
    if (receiptData.refundMethod === 'bank') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
          <CreditCard className="w-3.5 h-3.5" />
          استرداد بطاقة / بنك (Bank)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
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
          <div className="p-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-800 dark:text-white">
              وصل إرجاع مبيعات
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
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
          className="print-area printable-area bg-white dark:bg-slate-850 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4 text-slate-800 dark:text-slate-200 print:bg-white print:text-black print:border-black print:p-0 print:border-none"
        >
          {/* ترويسة الوصل */}
          <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-700 pb-3">
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white">{shopName}</h4>
              <p className="text-xs font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                وصل إرجاع مبيعات / Bon de Retour
              </p>
            </div>
            <div className="text-left font-mono text-xs">
              <span className="text-slate-400 block text-[10px]">رقم الإرجاع:</span>
              <span className="font-bold text-slate-700 dark:text-slate-300">{receiptData.id}</span>
            </div>
          </div>

          {/* معلومات الفاتورة والعملية */}
          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/80 p-3 rounded-xl border border-slate-100 dark:border-slate-700">
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">
                تاريخ وساعة الإرجاع:
              </span>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200" dir="ltr">
                {receiptData.date}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">
                رقم الفاتورة الأصلية:
              </span>
              <span className="font-mono font-bold text-blue-700 dark:text-blue-400" dir="ltr">
                {receiptData.originalDocId || 'غير محدد'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">اسم الزبون:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {receiptData.customerName || 'زبون عام (كاش)'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block text-[11px] font-bold">طريقة الاسترداد:</span>
              <div className="mt-1">{getRefundBadge()}</div>
            </div>
            {receiptData.reason && (
              <div className="col-span-2 flex items-center justify-between gap-2">
                <div>
                  <span className="text-slate-400 block text-[11px] font-bold">سبب الإرجاع:</span>
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    {receiptData.reason}
                  </span>
                </div>
                {receiptData.restockDisposition === 'damaged' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-200">
                    تالف / إتلاف (بدون إعادة للمخزون)
                  </span>
                )}
              </div>
            )}
          </div>

          {/* جدول البنود المرجعة */}
          <div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
              <Package className="w-4 h-4 text-slate-400" />
              <span>الأصناف والبنود المرجعة:</span>
            </div>
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100/75 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-2 px-3">المنتج</th>
                    <th className="py-2 px-3 text-center">الكمية</th>
                    <th className="py-2 px-3 text-center">سعر الوحدة</th>
                    <th className="py-2 px-3 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {receiptData.items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                        {it.name}
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-blue-700 dark:text-blue-400 font-mono">
                        {it.returnQty}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-slate-600 dark:text-slate-400">
                        {formatDZD(it.refundPrice)}
                      </td>
                      <td className="py-2 px-3 text-left font-mono font-bold text-slate-800 dark:text-slate-200">
                        {formatDZD(it.lineRefund)}
                      </td>
                    </tr>
                  ))}
                  {receiptData.items.length === 0 && (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-3 text-center text-slate-400 dark:text-slate-500"
                      >
                        لا توجد بنود مسجلة
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* إجمالي المبلغ المرجع */}
          <div className="bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl p-3.5 flex items-center justify-between">
            <div>
              <span className="text-xs text-blue-800 dark:text-blue-300 font-bold block">
                إجمالي المبلغ المسترد:
              </span>
              <span className="text-xl font-black text-blue-700 dark:text-blue-400 font-mono">
                {formatDZD(receiptData.amount)}
              </span>
            </div>
            <CheckCircle2 className="w-8 h-8 text-blue-500 shrink-0" />
          </div>

          {/* خانات التوقيع */}
          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-700 text-center text-xs">
            <div className="space-y-6">
              <span className="text-slate-500 dark:text-slate-400 font-bold block">
                توقيع الزبون
              </span>
              <div className="border-b border-dashed border-slate-300 dark:border-slate-600 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
            <div className="space-y-6">
              <span className="text-slate-500 dark:text-slate-400 font-bold block">
                توقيع البائع / الكاشير
              </span>
              <div className="border-b border-dashed border-slate-300 dark:border-slate-600 w-3/4 mx-auto pb-1 text-[10px] text-slate-400">
                ............................
              </div>
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات */}
        <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 no-print">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            إغلاق
          </button>
          <button
            type="button"
            data-testid="print-thermal-return-btn"
            onClick={handleThermalPrint}
            className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm transition-colors flex items-center justify-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة حرارية 80mm</span>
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
