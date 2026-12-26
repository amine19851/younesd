import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, FileText, Package, Printer, RotateCcw } from 'lucide-react';
import type { ReturnResult } from '../types';
import { formatDZD } from '../../../shared/utils/format';
import { ReturnReceiptModal, type ReturnReceiptData } from './ReturnReceiptModal';
import { printerService, type PrinterConfig } from '../../../core/hardware/printerService';
import { toCents } from '../../../core/financial/money';
import { useStore } from '../../../store/useStore';
import { notify } from '../../../shared/notify';

export function ReturnResultView({
  result,
  onClose,
  onNewReturn,
  onViewHistory,
}: {
  result: ReturnResult;
  onClose: () => void;
  onNewReturn?: () => void;
  onViewHistory?: () => void;
}) {
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const doc = result.document;
  const items = doc.details?.items || [];

  const receiptData: ReturnReceiptData = {
    id: doc.id,
    originalDocId: doc.details?.originalDocId,
    date: doc.date || new Date().toLocaleString('ar-DZ'),
    amount: doc.amount,
    customerName: doc.metadata?.customerName,
    refundMethod: doc.metadata?.refundMethod || 'cash',
    restockDisposition:
      doc.details?.restockDisposition || doc.metadata?.restockDisposition || 'restock',
    reason: doc.details?.reason,
    items: items.map(it => ({
      name: it.name,
      returnQty: it.returnQty,
      refundPrice: it.refundPrice,
      lineRefund: it.lineRefund,
    })),
  };

  const handleThermalPrint = async () => {
    const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
    const currentUser = (
      useStore.getState() as unknown as { currentUser?: { fullName?: string; username?: string } }
    ).currentUser;
    const totalCents = toCents(Math.abs(doc.amount || 0));
    const method = doc.metadata?.refundMethod || 'cash';
    const res = await printerService.printReceipt(
      {
        documentType: 'return',
        refundMethod: method,
        invoiceNumber: doc.id,
        date: new Date(),
        cashierName: currentUser?.fullName || currentUser?.username || 'النظام',
        customerName: doc.metadata?.customerName,
        items: items.map(it => ({
          name: it.name,
          quantity: -Math.abs(it.returnQty),
          unitPriceCents: toCents(it.refundPrice || 0),
          totalCents: -toCents(Math.abs(it.lineRefund || 0)),
        })),
        subtotalCents: totalCents,
        discountCents: 0,
        totalCents,
        payments: {
          cashCents: method === 'cash' ? totalCents : 0,
          cardCents: method === 'bank' ? totalCents : 0,
          creditCents: method === 'credit' ? totalCents : 0,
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

  return (
    <>
      <motion.div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-gray-100 dark:border-gray-800"
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
        >
          <div className="bg-emerald-600 p-6 text-center text-white">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', bounce: 0.5, delay: 0.2 }}
              className="w-16 h-16 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-3"
            >
              <CheckCircle2 className="w-10 h-10 text-white" />
            </motion.div>
            <h2 className="text-xl font-bold mb-1">تمت عملية الإرجاع بنجاح</h2>
            <p className="text-emerald-100 text-xs">
              تم تحديث المخزون والقيود المحاسبية تلقائياً في النظام
            </p>
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-2.5">
                <FileText className="text-blue-500 w-4 h-4" />
                <span className="text-gray-600 dark:text-gray-300 text-xs font-medium">
                  رقم مستند الإرجاع
                </span>
              </div>
              <span className="font-mono font-bold text-gray-900 dark:text-white text-xs">
                {doc.id}
              </span>
            </div>

            <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="text-emerald-500 w-4 h-4" />
                <span className="text-gray-600 dark:text-gray-300 text-xs font-medium">
                  المبلغ المرجع
                </span>
              </div>
              <span className="text-lg font-bold text-emerald-600 font-mono">
                {formatDZD(doc.amount)}
              </span>
            </div>

            {items.length > 0 && (
              <div className="mt-4">
                <h3 className="text-xs font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-gray-400" />
                  تفاصيل الأصناف المرجعة:
                </h3>
                <div className="max-h-40 overflow-y-auto border border-gray-100 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-800">
                  {items.map((it, idx) => (
                    <div key={idx} className="flex justify-between items-center p-2.5 text-xs">
                      <span className="text-gray-700 dark:text-gray-300 font-medium">
                        {it.name}
                      </span>
                      <div className="flex gap-3 text-gray-500">
                        <span>
                          الكمية: <b className="text-gray-900 dark:text-white">{it.returnQty}</b>
                        </span>
                        <span>
                          المبلغ:{' '}
                          <b className="text-gray-900 dark:text-white font-mono">
                            {formatDZD(it.lineRefund)}
                          </b>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="p-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 flex flex-col gap-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="print-thermal-return-btn"
                title="طباعة حرارية 80mm"
                onClick={handleThermalPrint}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2 text-xs"
              >
                <Printer className="w-4 h-4" />
                <span>تذكرة حرارية 80mm</span>
              </button>
              <button
                type="button"
                onClick={() => setIsReceiptModalOpen(true)}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2 text-xs"
              >
                <Printer className="w-4 h-4" />
                <span>معاينة وطباعة وصل الإرجاع</span>
              </button>
            </div>

            <div className="flex gap-2">
              {onNewReturn && (
                <button
                  type="button"
                  onClick={onNewReturn}
                  className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors text-xs flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إرجاع آخر</span>
                </button>
              )}
              {onViewHistory && (
                <button
                  type="button"
                  onClick={onViewHistory}
                  className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition-colors text-xs flex items-center justify-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>سجل المرتجعات</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2 bg-gray-900 dark:bg-slate-700 hover:bg-black dark:hover:bg-slate-600 text-white font-bold rounded-xl transition-colors text-xs"
              >
                إغلاق
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>

      {/* مودال معاينة الوصل */}
      <ReturnReceiptModal
        isOpen={isReceiptModalOpen}
        onClose={() => setIsReceiptModalOpen(false)}
        receiptData={receiptData}
      />
    </>
  );
}
