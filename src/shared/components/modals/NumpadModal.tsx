import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Delete } from 'lucide-react';
import { posSounds } from '../../utils/audioUtils';

export interface NumpadSecondaryMode {
  label: string;
  primaryLabel?: string;
  unitLabel: string;
  unitPrice: number;
  presets?: number[];
}

interface NumpadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (value: number) => void | boolean;
  title: string;
  initialValue?: number;
  isPrice?: boolean; // If true, allows decimals easily
  presets?: number[]; // Optional quick preset chips
  presetUnit?: string; // Optional unit for chips e.g. 'دج', '%', 'كغ'
  secondaryMode?: NumpadSecondaryMode;
}

export const NumpadModal = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  initialValue = 0,
  isPrice = false,
  presets,
  presetUnit,
  secondaryMode,
}: NumpadModalProps) => {
  const [value, setValue] = useState(initialValue.toString());
  const [useSecondaryMode, setUseSecondaryMode] = useState(false);

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setValue(initialValue > 0 ? initialValue.toString() : '');
      setUseSecondaryMode(false);
    }
  }, [isOpen, initialValue]);

  const handleKeyPress = useCallback((key: string) => {
    posSounds.playAdd();
    if (key === 'C') {
      setValue('');
    } else if (key === 'DEL') {
      setValue((prev: string) => prev.slice(0, -1));
    } else if (key === '.') {
      setValue((prev: string) => (prev.includes('.') ? prev : (prev || '0') + '.'));
    } else if (key === '00') {
      setValue((prev: string) => (prev === '0' || !prev ? '0' : prev + '00'));
    } else {
      setValue((prev: string) => (prev === '0' ? key : prev + key));
    }
  }, []);

  const computedSecondaryWeight =
    useSecondaryMode && secondaryMode && secondaryMode.unitPrice > 0
      ? (() => {
          const parsedAmt = parseFloat(value);
          if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) return 0;
          return Math.round((parsedAmt / secondaryMode.unitPrice) * 1000) / 1000;
        })()
      : null;

  const handleConfirm = useCallback(() => {
    const num = parseFloat(value);
    if (!isNaN(num)) {
      const finalValue =
        useSecondaryMode && secondaryMode && secondaryMode.unitPrice > 0
          ? Math.round((num / secondaryMode.unitPrice) * 1000) / 1000
          : num;
      const result = onConfirm(finalValue);
      if (result !== false) {
        posSounds.playSuccess();
      }
    }
    onClose();
  }, [value, useSecondaryMode, secondaryMode, onConfirm, onClose]);

  // Keyboard navigation listener (BUG-POS-07: cashier numpad accessibility)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      e.stopPropagation();
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKeyPress(e.key);
      } else if (e.key === '.' || e.key === ',') {
        e.preventDefault();
        if (isPrice || useSecondaryMode) {
          handleKeyPress('.');
        }
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKeyPress('DEL');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleConfirm();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        handleKeyPress('C');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isPrice, useSecondaryMode, handleKeyPress, handleConfirm, onClose]);

  const keys = [
    '7',
    '8',
    '9',
    '4',
    '5',
    '6',
    '1',
    '2',
    '3',
    'C',
    '0',
    isPrice || useSecondaryMode ? '.' : '00',
  ];

  const isDiscountDinar =
    (title.includes('خصم') || title.toLowerCase().includes('discount')) &&
    (title.includes('دج') || title.toLowerCase().includes('dzd'));
  const isDiscountPercent =
    (title.includes('خصم') || title.toLowerCase().includes('discount')) && !isDiscountDinar;
  const isWeight = title.includes('وزن') || title.toLowerCase().includes('weight');

  const defaultPresets = isDiscountDinar
    ? [50, 100, 200, 500, 1000]
    : isDiscountPercent
      ? [5, 10, 15, 20, 25, 50]
      : isWeight
        ? [0.25, 0.5, 1, 1.5, 2]
        : null;

  const activePresets =
    useSecondaryMode && secondaryMode?.presets && secondaryMode.presets.length > 0
      ? secondaryMode.presets
      : presets && presets.length > 0
        ? presets
        : defaultPresets;

  const getPresetLabel = (p: number) => {
    if (useSecondaryMode && secondaryMode) return `${p} ${secondaryMode.unitLabel}`;
    if (presetUnit) return `${p} ${presetUnit}`;
    if (isDiscountDinar) return `${p} دج`;
    if (isDiscountPercent) return `${p}%`;
    if (isWeight) return `${p} كغ`;
    return p.toString();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={e => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl w-full max-w-sm rounded-3xl shadow-2xl border border-white dark:border-slate-700 p-5 max-h-[92vh] overflow-y-auto custom-scrollbar pos-modal-container"
          >
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold text-gray-800 dark:text-slate-100">{title}</h3>
              <button
                type="button"
                onClick={onClose}
                className="p-2 text-gray-400 hover:text-red-500 bg-white/50 dark:bg-slate-800 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            {secondaryMode && secondaryMode.unitPrice > 0 && (
              <div className="grid grid-cols-2 gap-1.5 mb-3 p-1 rounded-xl bg-zinc-100 dark:bg-slate-800 border border-zinc-200 dark:border-slate-700">
                <button
                  type="button"
                  data-testid="numpad-mode-primary"
                  onClick={() => {
                    setUseSecondaryMode(false);
                    setValue(initialValue > 0 ? initialValue.toString() : '');
                  }}
                  className={`py-1.5 rounded-lg text-xs font-black transition-colors ${
                    !useSecondaryMode
                      ? 'bg-[#4f46e5] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                  }`}
                >
                  {secondaryMode.primaryLabel || 'الوزن (كغ)'}
                </button>
                <button
                  type="button"
                  data-testid="numpad-mode-secondary"
                  onClick={() => {
                    setUseSecondaryMode(true);
                    setValue('');
                  }}
                  className={`py-1.5 rounded-lg text-xs font-black transition-colors ${
                    useSecondaryMode
                      ? 'bg-[#4f46e5] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700'
                  }`}
                >
                  {secondaryMode.label}
                </button>
              </div>
            )}

            <div className="bg-[#fafafa] dark:bg-slate-800 p-4 rounded-2xl mb-4 border border-zinc-200 dark:border-slate-700 shadow-inner flex items-center justify-between">
              <div className="flex flex-col">
                <span
                  data-testid="numpad-display"
                  className="text-4xl font-sans tabular-nums text-[#4f46e5] dark:text-indigo-400 font-black tracking-tight"
                >
                  {value || '0'}
                </span>
                {computedSecondaryWeight !== null && (
                  <span
                    data-testid="numpad-computed-weight"
                    className="text-xs font-sans tabular-nums font-bold text-emerald-600 dark:text-emerald-400 mt-0.5"
                  >
                    الوزن المحسوب: {computedSecondaryWeight.toFixed(3)} كغ
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleKeyPress('DEL')}
                className="text-red-400 p-2"
              >
                <Delete size={24} />
              </button>
            </div>

            {activePresets && activePresets.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-4" dir="ltr">
                {activePresets.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setValue(p.toString());
                      posSounds.playAdd();
                    }}
                    className="flex-1 min-w-[50px] py-2 px-1 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-black text-xs rounded-xl border border-indigo-200 dark:border-indigo-800 transition-all active:scale-95 text-center shadow-xs"
                  >
                    {getPresetLabel(p)}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 mb-4">
              {keys.map((k, i) => (
                <button
                  key={i}
                  onClick={() => handleKeyPress(k)}
                  className={`h-11 sm:h-14 text-xl sm:text-2xl font-sans tabular-nums font-bold rounded-xl shadow-sm transition-all active:scale-95 ${
                    k === 'C'
                      ? 'bg-red-50 dark:bg-red-950/50 text-red-500 dark:text-red-400 border border-red-100 dark:border-red-900 hover:bg-red-100 dark:hover:bg-red-900/60'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-zinc-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-slate-700 hover:text-[#4f46e5] dark:hover:text-indigo-400'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>

            <button
              onClick={handleConfirm}
              className="w-full h-12 sm:h-14 bg-[#4f46e5] hover:bg-indigo-700 text-white text-lg sm:text-xl font-bold rounded-xl shadow-lg shadow-indigo-500/30 transition-all active:scale-95"
            >
              تأكيد
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
