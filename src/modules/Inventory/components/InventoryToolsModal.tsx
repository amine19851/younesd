import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Sparkles, Stethoscope, Wrench } from 'lucide-react';
import { BulkCategorizeTab } from './tools/BulkCategorizeTab';
import { DataDoctorTab } from './tools/DataDoctorTab';

interface InventoryToolsModalProps {
  onClose: () => void;
  initialTab?: 'categorize' | 'doctor';
}

export const InventoryToolsModal = ({
  onClose,
  initialTab = 'doctor',
}: InventoryToolsModalProps) => {
  const [activeTab, setActiveTab] = useState<'categorize' | 'doctor'>(initialTab);

  return (
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-slate-50 dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-6xl overflow-hidden flex flex-col h-[90vh]"
        >
          {/* Header */}
          <div className="bg-white dark:bg-slate-900 px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/60 rounded-xl flex items-center justify-center">
                <Wrench className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div>
                <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">
                  أدوات المخزون المتقدمة
                </h2>
                <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                  إدارة وتنظيف بيانات المخزون
                </p>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                onClick={() => setActiveTab('doctor')}
                className={`flex items-center gap-2 px-6 py-2 rounded-lg font-bold transition-all ${
                  activeTab === 'doctor'
                    ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Stethoscope className="w-4 h-4" />
                طبيب البيانات
              </button>
              <button
                onClick={() => setActiveTab('categorize')}
                className={`flex items-center gap-2 px-6 py-2 rounded-lg font-bold transition-all ${
                  activeTab === 'categorize'
                    ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                التصنيف الذكي
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors"
            >
              <X className="w-6 h-6 text-slate-500 dark:text-slate-400" />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-hidden p-6 bg-slate-100 dark:bg-slate-950">
            <div className="h-full bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden">
              {activeTab === 'doctor' && <DataDoctorTab onCloseModal={onClose} />}
              {activeTab === 'categorize' && <BulkCategorizeTab />}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
