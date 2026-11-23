import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Modal } from '../../../../shared/components/Modal';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';

export interface ShiftOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenShift: (openingCash: number) => void | Promise<unknown>;
  isSubmitting?: boolean;
}

const QUICK_OPENING_PRESETS = [0, 2000, 5000, 10000, 20000];

export const ShiftOpenModal = ({
  isOpen,
  onClose,
  onOpenShift,
  isSubmitting = false,
}: ShiftOpenModalProps) => {
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [openingCash, setOpeningCash] = useState(0);
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);

  const effectiveSubmitting = isSubmitting || localSubmitting;

  const handleConfirm = useCallback(async () => {
    if (effectiveSubmitting || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setLocalSubmitting(true);
    try {
      await onOpenShift(openingCash);
      posSounds.playSuccess();
    } finally {
      isSubmittingRef.current = false;
      setLocalSubmitting(false);
    }
  }, [effectiveSubmitting, onOpenShift, openingCash]);

  useEffect(() => {
    if (!isOpen || numpadOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !effectiveSubmitting && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        handleConfirm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, numpadOpen, effectiveSubmitting, handleConfirm]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="فتح وردية جديدة" maxWidth="max-w-md">
      <div className="p-5 sm:p-6">
        <p className="text-slate-500 dark:text-slate-400 mb-6 text-sm">
          أدخل المبلغ الموجود في درج النقود لبدء الوردية.
        </p>

        <div className="mb-3">
          <button
            type="button"
            disabled={effectiveSubmitting}
            onClick={() => setNumpadOpen(true)}
            className="w-full h-16 bg-slate-50 dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 rounded-xl text-3xl font-black text-slate-800 dark:text-white hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-slate-700/50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
          >
            {openingCash} دج
          </button>
        </div>

        <div className="mb-6">
          <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-2">
            إدخال مباشر أو اختيار سريع (دج):
          </label>
          <input
            type="number"
            min={0}
            disabled={effectiveSubmitting}
            aria-label="المبلغ الافتتاحي (دج)"
            value={openingCash}
            onChange={e => {
              const val = Number(e.target.value);
              setOpeningCash(Number.isFinite(val) && val >= 0 ? Math.round(val) : 0);
            }}
            className="w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-lg font-bold text-slate-800 dark:text-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 outline-none mb-2.5 disabled:opacity-60 disabled:cursor-not-allowed"
          />
          <div className="flex flex-wrap gap-1.5">
            {QUICK_OPENING_PRESETS.map(preset => (
              <span
                key={preset}
                role="presentation"
                onClick={() => {
                  if (!effectiveSubmitting) setOpeningCash(preset);
                }}
                className={`cursor-pointer px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  effectiveSubmitting ? 'opacity-50 cursor-not-allowed' : ''
                } ${
                  openingCash === preset
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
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
            disabled={effectiveSubmitting}
            onClick={onClose}
            className="flex-1 h-12 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 font-bold rounded-xl"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={effectiveSubmitting}
            onClick={handleConfirm}
            className="flex-1 h-12 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-lg shadow-indigo-600/30"
          >
            {effectiveSubmitting ? 'جاري فتح الوردية...' : 'فتح الوردية'}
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
    </Modal>
  );
};
