import React, { useState, useEffect } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';

interface ShiftOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenShift: (openingCash: number) => void;
}

const QUICK_OPENING_PRESETS = [0, 2000, 5000, 10000, 20000];

export const ShiftOpenModal = ({ isOpen, onClose, onOpenShift }: ShiftOpenModalProps) => {
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [openingCash, setOpeningCash] = useState(0);

  useEffect(() => {
    if (!isOpen || numpadOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        onOpenShift(openingCash);
        posSounds.playSuccess();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, numpadOpen, openingCash, onClose, onOpenShift]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl w-full max-w-md p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto custom-scrollbar pos-modal-container">
        <h2 className="text-2xl font-black text-slate-800 mb-2">فتح وردية جديدة</h2>
        <p className="text-slate-500 mb-6">أدخل المبلغ الموجود في درج النقود لبدء الوردية.</p>

        <div className="mb-3">
          <button
            type="button"
            onClick={() => setNumpadOpen(true)}
            className="w-full h-16 bg-slate-50 border-2 border-slate-200 rounded-xl text-3xl font-black text-slate-800 hover:border-indigo-400 hover:bg-indigo-50 transition-colors flex items-center justify-center"
          >
            {openingCash} دج
          </button>
        </div>

        <div className="mb-6">
          <label className="block text-xs font-bold text-slate-500 mb-2">
            إدخال مباشر أو اختيار سريع (دج):
          </label>
          <input
            type="number"
            min={0}
            aria-label="المبلغ الافتتاحي (دج)"
            value={openingCash}
            onChange={e => {
              const val = Number(e.target.value);
              setOpeningCash(Number.isFinite(val) && val >= 0 ? Math.round(val) : 0);
            }}
            className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-white text-lg font-bold text-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 outline-none mb-2.5"
          />
          <div className="flex flex-wrap gap-1.5">
            {QUICK_OPENING_PRESETS.map(preset => (
              <span
                key={preset}
                role="presentation"
                onClick={() => setOpeningCash(preset)}
                className={`cursor-pointer px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  openingCash === preset
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                +{preset} دج
              </span>
            ))}
          </div>
        </div>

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
            onClick={() => {
              onOpenShift(openingCash);
              posSounds.playSuccess();
            }}
            className="flex-1 h-12 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-indigo-600/30"
          >
            فتح الوردية
          </button>
        </div>
      </div>

      {numpadOpen && (
        <NumpadModal
          isOpen={true}
          onClose={() => setNumpadOpen(false)}
          title="المبلغ الافتتاحي (دج)"
          initialValue={openingCash}
          onConfirm={v => {
            setOpeningCash(v);
            setNumpadOpen(false);
          }}
        />
      )}
    </div>
  );
};
