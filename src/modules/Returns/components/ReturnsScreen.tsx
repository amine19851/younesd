import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, RotateCcw, AlertCircle } from 'lucide-react';
import { useReturn } from '../hooks/useReturn';
import { ReturnResultView } from './ReturnResultView';
import type { ReturnLineDraft } from '../types';

export function ReturnsScreen({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const r = useReturn();

  if (!isOpen) return null;

  if (r.status === 'done' && r.result) {
    return (
      <ReturnResultView
        result={r.result}
        onClose={() => {
          onClose();
          r.setDocId('');
          r.loadSale(); /* reset */
        }}
      />
    );
  }

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-4xl flex flex-col overflow-hidden max-h-[90vh]"
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
        >
          <header className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-800/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center">
                <RotateCcw className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">إرجاع المبيعات</h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors text-gray-500"
            >
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="p-6 flex-1 overflow-y-auto">
            <div className="flex gap-4 mb-6">
              <div className="flex-1 relative">
                <input
                  type="text"
                  value={r.docId}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => r.setDocId(e.target.value)}
                  placeholder="أدخل رقم الفاتورة (مثال: DOC-SAL-...)"
                  className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 focus:ring-2 focus:ring-blue-500 outline-none text-right"
                  dir="ltr"
                />
                <Search className="absolute right-4 top-3.5 text-gray-400 w-5 h-5" />
              </div>
              <button
                onClick={r.loadSale}
                disabled={!r.docId.trim() || r.status === 'loading'}
                className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl disabled:opacity-50 transition-colors"
              >
                {r.status === 'loading' ? 'جاري البحث...' : 'بحث'}
              </button>
            </div>

            {r.error && (
              <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-xl flex items-center gap-3 border border-red-100">
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                <p>{r.error}</p>
              </div>
            )}

            {r.lines.length > 0 && (
              <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden mb-6">
                <table className="w-full text-right">
                  <thead className="bg-gray-50 dark:bg-gray-800 text-gray-500 text-sm">
                    <tr>
                      <th className="py-3 px-4 font-medium">المنتج</th>
                      <th className="py-3 px-4 font-medium text-center">الكمية المباعة</th>
                      <th className="py-3 px-4 font-medium text-center">تم إرجاعه مسبقاً</th>
                      <th className="py-3 px-4 font-medium text-center">المتبقي للإرجاع</th>
                      <th className="py-3 px-4 font-medium text-center">كمية الإرجاع الآن</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {r.lines.map((l: ReturnLineDraft) => (
                      <tr key={l.id} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/50">
                        <td className="py-3 px-4 text-gray-900 dark:text-white font-medium">
                          {l.name}
                        </td>
                        <td className="py-3 px-4 text-center text-gray-600 dark:text-gray-400">
                          {l.soldQty}
                        </td>
                        <td className="py-3 px-4 text-center text-orange-600 font-medium">
                          {l.returnedQty}
                        </td>
                        <td className="py-3 px-4 text-center text-blue-600 font-medium">
                          {l.remaining}
                        </td>
                        <td className="py-3 px-4 flex justify-center">
                          <input
                            type="number"
                            min={0}
                            max={l.remaining}
                            value={l.qtyToReturn === 0 ? '' : l.qtyToReturn}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                              r.setQty(l.id, Number(e.target.value))
                            }
                            className="w-20 text-center py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700"
                            placeholder="0"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {r.lines.length > 0 && r.isCreditSale && (
              <div className="flex gap-4 bg-amber-50 dark:bg-amber-900/30 p-4 rounded-xl border border-amber-200 dark:border-amber-700">
                <AlertCircle className="w-5 h-5 text-amber-600" />
                <span className="text-amber-800 dark:text-amber-200 font-medium">
                  هذا الزبون لديه ديون، سيتم الخصم تلقائياً من حسابه
                </span>
              </div>
            )}
            {r.lines.length > 0 && !r.isCreditSale && (
              <div className="flex gap-4 bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-200 dark:border-gray-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="refund"
                    checked={r.refundMethod === 'cash'}
                    onChange={() => r.setRefundMethod('cash')}
                    className="w-4 h-4 text-blue-600"
                  />
                  <span className="text-gray-700 dark:text-gray-300">إرجاع نقدي (Cash)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer ml-6">
                  <input
                    type="radio"
                    name="refund"
                    checked={r.refundMethod === 'credit'}
                    onChange={() => r.setRefundMethod('credit')}
                    className="w-4 h-4 text-amber-600"
                  />
                  <span className="text-gray-700 dark:text-gray-300">
                    إرجاع لحساب الزبون (Credit)
                  </span>
                </label>
              </div>
            )}
          </div>

          <footer className="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="px-6 py-2.5 text-gray-600 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl font-medium transition-colors"
            >
              إلغاء
            </button>
            <button
              disabled={!r.canSubmit}
              onClick={r.submit}
              className="px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white font-medium rounded-xl disabled:opacity-50 transition-colors flex items-center gap-2"
            >
              {r.status === 'submitting' ? <>جاري التنفيذ...</> : <>تأكيد الإرجاع</>}
            </button>
          </footer>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
