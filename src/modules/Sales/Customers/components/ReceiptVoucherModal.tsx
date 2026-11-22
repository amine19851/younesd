import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Printer, CheckCircle2 } from 'lucide-react';
import { formatDZD } from '../../../../shared/utils/format';
import { useStore } from '../../../../store/useStore';

interface ReceiptVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: { id: string; date: string; amount: number } | null;
  customerName: string;
}

export const ReceiptVoucherModal = ({
  isOpen,
  onClose,
  document,
  customerName,
}: ReceiptVoucherModalProps) => {
  const settings = useStore(state => state.settings);
  const storeName = settings?.storeName?.trim() || 'SuperPOS';
  const storeAddress = settings?.storeAddress?.trim() || '';
  const storePhone = settings?.storePhone?.trim() || '';
  const invoiceFooter = settings?.invoiceFooter?.trim() || '';

  const handlePrint = () => {
    window.print();
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && document && (
          <motion.div
            key="modal-overlay"
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 print:p-0 print:static print:inset-auto print:z-auto print:flex-none print:items-start print:justify-start"
            dir="rtl"
          >
            <div
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm print:hidden"
              onClick={onClose}
            />
            <motion.div
              key="modal-content"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative bg-white dark:bg-slate-900 w-full max-w-md rounded-3xl overflow-hidden print:overflow-visible shadow-2xl print:shadow-none print:w-[80mm] print:max-w-none print:rounded-none max-h-[92vh] flex flex-col pos-modal-container border border-transparent dark:border-slate-800"
            >
              {/* Header - Hidden on print */}
              <div className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-700/60 p-4 flex items-center justify-between print:hidden shrink-0">
                <h2 className="font-black text-lg text-slate-800 dark:text-slate-100">
                  سند قبض مالي
                </h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label="طباعة السند"
                    onClick={handlePrint}
                    className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    <Printer size={20} />
                  </button>
                  <button
                    type="button"
                    aria-label="إغلاق"
                    onClick={onClose}
                    className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              {/* Receipt Content */}
              <div className="p-6 print:p-2 print:w-[80mm] print:mx-auto bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 flex flex-col gap-4 text-center font-sans print-area flex-1 overflow-y-auto custom-scrollbar print:overflow-visible">
                <div className="mb-2 border-b-2 border-dashed border-slate-200 dark:border-slate-700 pb-4">
                  <h1 className="text-2xl font-black mb-1 tracking-tight">{storeName}</h1>
                  {storeAddress && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{storeAddress}</p>
                  )}
                  {storePhone && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{storePhone}</p>
                  )}
                  <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                    سند قبض لزبون
                  </p>
                </div>

                <div className="flex flex-col gap-2 text-sm text-right">
                  <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 py-2">
                    <span className="font-black text-slate-800 dark:text-slate-200">التاريخ:</span>
                    <span className="font-bold text-slate-600 dark:text-slate-400" dir="ltr">
                      {new Date(document.date).toLocaleString('en-GB')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 py-2">
                    <span className="font-black text-slate-800 dark:text-slate-200">
                      رقم السند:
                    </span>
                    <span
                      className="font-bold font-mono text-slate-600 dark:text-slate-400 truncate max-w-[200px]"
                      dir="ltr"
                    >
                      {document.id}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 py-2">
                    <span className="font-black text-slate-800 dark:text-slate-200">الزبون:</span>
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      {customerName}
                    </span>
                  </div>

                  <div className="flex flex-col items-center justify-center my-6 py-6 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-2">
                      المبلغ المدفوع (د.ج)
                    </span>
                    <span className="text-3xl font-black font-digital text-emerald-600 dark:text-emerald-400">
                      {formatDZD(document.amount)}
                    </span>
                    <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/40 px-3 py-1 rounded-full">
                      <CheckCircle2 size={14} /> مقبوض
                    </div>
                  </div>
                </div>

                <div className="text-xs font-bold text-slate-400 dark:text-slate-500 mt-4 border-t-2 border-dashed border-slate-200 dark:border-slate-700 pt-4">
                  <p>{invoiceFooter || 'شكراً لتعاملكم معنا.'}</p>
                  <p className="font-mono mt-1 text-[10px]">نظام SuperPOS لإدارة نقاط البيع</p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
