import React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, FileText, Package } from 'lucide-react';
import type { ReturnResult } from '../types';
import { formatDZD } from '../../../shared/utils/format';

export function ReturnResultView({
  result,
  onClose,
}: {
  result: ReturnResult;
  onClose: () => void;
}) {
  const doc = result.document;
  const items = doc.details?.items || [];

  return (
    <motion.div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden"
        initial={{ scale: 0.9, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
      >
        <div className="bg-emerald-500 p-8 text-center text-white">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', bounce: 0.5, delay: 0.2 }}
            className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4"
          >
            <CheckCircle2 className="w-12 h-12 text-white" />
          </motion.div>
          <h2 className="text-2xl font-bold mb-2">تمت عملية الإرجاع بنجاح</h2>
          <p className="text-emerald-100 opacity-90 text-sm">
            تم تحديث المخزون والقيود المحاسبية تلقائياً
          </p>
        </div>

        <div className="p-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <FileText className="text-blue-500 w-5 h-5" />
                <span className="text-gray-600 dark:text-gray-300 font-medium">
                  رقم مستند الإرجاع
                </span>
              </div>
              <span className="font-mono font-bold text-gray-900 dark:text-white">{doc.id}</span>
            </div>

            <div className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="text-emerald-500 w-5 h-5" />
                <span className="text-gray-600 dark:text-gray-300 font-medium">المبلغ المرجع</span>
              </div>
              <span className="text-xl font-bold text-emerald-600">{formatDZD(doc.amount)}</span>
            </div>

            {items.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white mb-3 flex items-center gap-2">
                  <Package className="w-4 h-4 text-gray-400" />
                  تفاصيل المرتجعات
                </h3>
                <div className="border border-gray-100 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-800">
                  {items.map((it, idx) => (
                    <div key={idx} className="flex justify-between items-center p-3 text-sm">
                      <span className="text-gray-700 dark:text-gray-300 font-medium">
                        {it.name}
                      </span>
                      <div className="flex gap-4 text-gray-500">
                        <span>
                          الكمية: <b className="text-gray-900 dark:text-white">{it.returnQty}</b>
                        </span>
                        <span>
                          إجمالي:{' '}
                          <b className="text-gray-900 dark:text-white">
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
        </div>

        <div className="p-6 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50">
          <button
            onClick={onClose}
            className="w-full py-3 bg-gray-900 hover:bg-black dark:bg-white dark:hover:bg-gray-100 dark:text-gray-900 text-white font-bold rounded-xl transition-colors shadow-lg"
          >
            إغلاق
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
