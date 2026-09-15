import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, X, Download, Trash2 } from 'lucide-react';
import {
  secureFactoryReset,
  generateBackupData,
  downloadBackup,
} from '../../../db/repositories/reset';
import { useStore } from '../../../store/useStore';

interface FactoryResetModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function FactoryResetModal({ isOpen, onClose }: FactoryResetModalProps) {
  const [confirmText, setConfirmText] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  const store = useStore();
  const totalRecords =
    store.products.length +
    store.customers.length +
    store.documents.length +
    store.transactions.length;

  const handleReset = async () => {
    if (confirmText !== 'أوافق على مسح البيانات') return;

    setIsResetting(true);
    await secureFactoryReset();
    // The page will reload in secureFactoryReset
  };

  const handleBackup = async () => {
    const data = await generateBackupData();
    downloadBackup(data);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col"
        >
          <div className="bg-rose-50 border-b border-rose-100 p-6 relative">
            <button
              onClick={onClose}
              className="absolute top-4 left-4 p-2 text-rose-400 hover:text-rose-600 hover:bg-rose-100 rounded-full transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold text-rose-700 text-center">إعادة ضبط المصنع</h2>
            <p className="text-rose-500 text-sm text-center mt-2 font-medium">
              تحذير: هذا الإجراء لا يمكن التراجع عنه وسيمسح جميع بيانات النظام.
            </p>
          </div>

          <div className="p-6 flex-1 overflow-y-auto">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6">
              <h3 className="font-bold text-slate-800 mb-2">سيتم حذف السجلات التالية:</h3>
              <ul className="text-sm text-slate-600 space-y-1 font-mono">
                <li>• {store.products.length} منتج</li>
                <li>• {store.customers.length} عميل</li>
                <li>• {store.documents.length} فاتورة/مستند</li>
                <li>• {store.transactions.length} معاملة مالية</li>
              </ul>
              <div className="mt-3 pt-3 border-t border-slate-200 text-sm font-bold text-rose-600">
                إجمالي السجلات: {totalRecords}
              </div>
            </div>

            <div className="mb-6">
              <button
                type="button"
                onClick={handleBackup}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl hover:bg-indigo-100 transition-colors font-bold text-sm"
              >
                <Download className="w-4 h-4" />
                تحميل نسخة احتياطية قبل المسح
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-bold text-slate-700">
                لتأكيد المسح، يرجى كتابة:{' '}
                <span className="text-rose-600 select-all font-black">أوافق على مسح البيانات</span>
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setConfirmText(e.target.value)
                }
                placeholder="أوافق على مسح البيانات"
                className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 text-center font-bold text-slate-800"
                disabled={isResetting}
              />
            </div>
          </div>

          <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-3 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-50 transition-colors"
              disabled={isResetting}
            >
              إلغاء
            </button>
            <button
              onClick={handleReset}
              disabled={confirmText !== 'أوافق على مسح البيانات' || isResetting}
              className="flex-1 py-3 bg-rose-600 text-white rounded-xl font-bold hover:bg-rose-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              {isResetting ? 'جاري المسح...' : 'تأكيد المسح'}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
