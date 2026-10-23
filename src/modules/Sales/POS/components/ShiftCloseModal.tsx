import React, { useState } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';

export const MAX_CLOSING_CASH_DZD = 10_000_000; // 1,000,000,000 cents ceiling

interface ShiftCloseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCloseShift: (closingCash: number) => void;
  shiftData: { openedAt: string; openingCash: number; [key: string]: unknown } | null;
  serverError?: string | null;
  initialCash?: number;
}

export const ShiftCloseModal = ({
  isOpen,
  onClose,
  onCloseShift,
  shiftData,
  serverError,
  initialCash = 0,
}: ShiftCloseModalProps) => {
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [closingCash, setClosingCash] = useState(initialCash);
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!isOpen || !shiftData) return null;

  const validate = (val: number): string | null => {
    if (typeof val !== 'number' || isNaN(val)) {
      return 'المبلغ غير صالح';
    }
    if (val < 0) {
      return 'المبلغ لا يمكن أن يكون سالباً';
    }
    if (val > MAX_CLOSING_CASH_DZD) {
      return 'المبلغ يتجاوز الحد الأقصى المسموح به (10,000,000 دج)';
    }
    return null;
  };

  const handleConfirm = () => {
    const err = validate(closingCash);
    if (err) {
      setValidationError(err);
      return;
    }
    onCloseShift(closingCash);
    posSounds.playSuccess();
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl">
        <h2 className="text-2xl font-black text-rose-600 mb-2">إغلاق الوردية (Z-Report)</h2>
        <p className="text-slate-500 mb-6">احسب النقد الموجود فعلياً في الدرج واكتبه أدناه.</p>

        <div className="bg-slate-50 p-4 rounded-xl mb-6">
          <div className="flex justify-between text-sm mb-2">
            <span className="text-slate-500">تاريخ الفتح:</span>
            <span className="font-bold">
              {new Date(shiftData.openedAt).toLocaleString('ar-DZ')}
            </span>
          </div>
          <div className="flex justify-between text-sm mb-2">
            <span className="text-slate-500">المبلغ الافتتاحي:</span>
            <span className="font-bold">{(shiftData.openingCash / 100).toFixed(2)} دج</span>
          </div>
        </div>

        {(validationError || serverError) && (
          <div className="mb-4 p-3 bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold rounded-xl text-center">
            {validationError || serverError}
          </div>
        )}

        <div className="mb-6">
          <label className="block text-sm font-bold text-slate-700 mb-2">
            النقد الفعلي في الدرج (دج)
          </label>
          <button
            onClick={() => setNumpadOpen(true)}
            className="w-full h-16 bg-slate-50 border-2 border-slate-200 rounded-xl text-3xl font-black text-slate-800 hover:border-indigo-400 hover:bg-indigo-50 transition-colors flex items-center justify-center"
          >
            {closingCash} دج
          </button>
        </div>

        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 h-12 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
          >
            إلغاء
          </button>
          <button
            onClick={handleConfirm}
            className="flex-1 h-12 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-lg shadow-rose-600/30"
          >
            إغلاق الوردية
          </button>
        </div>
      </div>

      {numpadOpen && (
        <NumpadModal
          isOpen={true}
          onClose={() => setNumpadOpen(false)}
          title="النقد في الدرج (دج)"
          initialValue={closingCash}
          onConfirm={v => {
            setClosingCash(v);
            setValidationError(validate(v));
            setNumpadOpen(false);
          }}
        />
      )}
    </div>
  );
};
