import React, { useState } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';

interface ShiftOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenShift: (openingCash: number) => void;
}

export const ShiftOpenModal = ({ isOpen, onClose, onOpenShift }: ShiftOpenModalProps) => {
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [openingCash, setOpeningCash] = useState(0);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl">
        <h2 className="text-2xl font-black text-slate-800 mb-2">فتح وردية جديدة</h2>
        <p className="text-slate-500 mb-6">أدخل المبلغ الموجود في درج النقود لبدء الوردية.</p>

        <div className="mb-6">
          <button
            onClick={() => setNumpadOpen(true)}
            className="w-full h-16 bg-slate-50 border-2 border-slate-200 rounded-xl text-3xl font-black text-slate-800 hover:border-indigo-400 hover:bg-indigo-50 transition-colors flex items-center justify-center"
          >
            {openingCash} دج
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
