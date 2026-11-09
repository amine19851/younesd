import React, { useState, useEffect } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';

export const MAX_CLOSING_CASH_DZD = 10_000_000; // 1,000,000,000 cents ceiling

const ALGERIAN_DENOMINATIONS = [2000, 1000, 500, 200, 100] as const;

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
  const [showDenomCounter, setShowDenomCounter] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, number>>({
    2000: 0,
    1000: 0,
    500: 0,
    200: 0,
    100: 0,
  });

  useEffect(() => {
    if (!isOpen || numpadOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, numpadOpen, onClose]);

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

  const handleDenomChange = (denom: number, count: number) => {
    const safeCount = Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
    const nextCounts = { ...denomCounts, [denom]: safeCount };
    setDenomCounts(nextCounts);
    const total = ALGERIAN_DENOMINATIONS.reduce((sum, d) => sum + d * (nextCounts[d] || 0), 0);
    setClosingCash(total);
    setValidationError(validate(total));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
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

        <div className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <label className="block text-sm font-bold text-slate-700">
              النقد الفعلي في الدرج (دج)
            </label>
            <span
              role="presentation"
              onClick={() => setShowDenomCounter(prev => !prev)}
              className="cursor-pointer text-xs font-bold text-indigo-600 hover:text-indigo-700 underline"
            >
              {showDenomCounter ? 'إخفاء حاسبة الفئات' : 'حاسبة الأوراق النقدية'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setNumpadOpen(true)}
            className="w-full h-16 bg-slate-50 border-2 border-slate-200 rounded-xl text-3xl font-black text-slate-800 hover:border-indigo-400 hover:bg-indigo-50 transition-colors flex items-center justify-center mb-2.5"
          >
            {closingCash} دج
          </button>
          <input
            type="number"
            aria-label="إدخال النقد الفعلي (دج)"
            value={closingCash}
            onChange={e => {
              const v = Number(e.target.value);
              setClosingCash(v);
              setValidationError(validate(v));
            }}
            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-base font-bold text-slate-800 focus:border-indigo-500 outline-none"
          />
        </div>

        {showDenomCounter && (
          <div
            data-testid="denomination-counter"
            className="mb-5 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2"
          >
            <p className="text-xs font-black text-slate-600 mb-2">
              عدّاد الأوراق والقطع النقدية الجزائرية:
            </p>
            <div className="grid grid-cols-2 gap-2">
              {ALGERIAN_DENOMINATIONS.map(denom => (
                <div
                  key={denom}
                  className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded-xl border border-slate-200"
                >
                  <span className="text-xs font-black text-slate-700">{denom} دج ×</span>
                  <input
                    type="number"
                    min={0}
                    aria-label={`فئة ${denom} دج`}
                    value={denomCounts[denom] || 0}
                    onChange={e => handleDenomChange(denom, Number(e.target.value))}
                    className="w-16 text-center font-bold text-sm bg-slate-50 border border-slate-200 rounded-lg py-0.5 outline-none focus:border-indigo-500"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-12 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
          >
            إلغاء
          </button>
          <button
            type="button"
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
