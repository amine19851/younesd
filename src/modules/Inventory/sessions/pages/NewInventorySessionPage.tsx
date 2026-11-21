import React from 'react';
import { NewSessionHeader } from '../components/NewSessionHeader';
import { ProductPicker } from '../components/ProductPicker';
import { CountTable } from '../components/CountTable';
import { SubmitProgress } from '../components/SubmitProgress';

interface Props {
  onBack: () => void;
  onSessionComplete: () => void;
}

export const NewInventorySessionPage = ({ onBack, onSessionComplete }: Props) => {
  return (
    <div className="flex flex-col h-full space-y-6" dir="rtl">
      {/* Header / Actions */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-800 dark:text-slate-100">جلسة جرد جديدة</h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1 font-medium">
            قم بجرد وعد المنتجات في المحل والمخزن لتحديث الأرصدة
          </p>
        </div>
        <button
          onClick={onBack}
          className="px-6 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 shadow-sm transition-colors"
        >
          رجوع للتقارير
        </button>
      </div>

      <NewSessionHeader onSessionComplete={onSessionComplete} />
      <SubmitProgress />
      <ProductPicker />
      <CountTable />
    </div>
  );
};
