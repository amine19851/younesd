import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ArrowDownUp } from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';

interface CashFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (amount: number, reason: string, type: 'in' | 'out') => void;
}

export const CashFlowModal = ({ isOpen, onClose, onConfirm }: CashFlowModalProps) => {
  const [cfType, setCfType] = useState<'in' | 'out'>('out');
  const [cfAmount, setCfAmount] = useState('');
  const [cfReason, setCfReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      // Intentional: reset modal state when it opens
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCfType('out');
      setCfAmount('');
      setCfReason('');
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const rawAmount = parseFloat(cfAmount.replace(',', '.'));
    const amount = Math.round(rawAmount);
    if (!amount || amount <= 0) {
      setError('الرجاء إدخال مبلغ صحيح أكبر من الصفر');
      posSounds.playError();
      return;
    }
    if (!cfReason.trim()) {
      setError('الرجاء إدخال سبب أو بيان الحركة');
      posSounds.playError();
      return;
    }

    onConfirm(amount, cfReason.trim(), cfType);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ scale: 0.94, opacity: 0, y: 15 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.94, opacity: 0, y: 15 }}
            className="bg-white rounded-3xl p-6 w-full max-w-md text-right border border-slate-100 shadow-2xl relative overflow-hidden"
          >
            {/* Header */}
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <ArrowDownUp className="w-5 h-5 text-indigo-600" />
                <span>حركات الصندوق المالية (الخزينة)</span>
              </h2>
              <button
                onClick={onClose}
                className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full transition-all"
              >
                <X size={18} />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-100 rounded-xl text-rose-600 text-xs font-bold">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Type Switcher */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-2 block">
                  نوع الحركة المالية
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCfType('out');
                      posSounds.playAdd();
                    }}
                    className={`flex-1 py-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] ${
                      cfType === 'out'
                        ? 'bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-500/20'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    سحب مصروف (Pay-Out)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCfType('in');
                      posSounds.playAdd();
                    }}
                    className={`flex-1 py-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] ${
                      cfType === 'in'
                        ? 'bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-500/20'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    إيداع نقدي (Pay-In)
                  </button>
                </div>
              </div>

              {/* Amount Input */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-1.5 block">
                  المبلغ بالدينار الجزائري
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 font-bold text-xs font-sans">
                    DZD
                  </div>
                  <input
                    type="number"
                    value={cfAmount}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setCfAmount(e.target.value)
                    }
                    className="w-full pl-14 pr-4 py-3 text-xl font-black font-digital bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800"
                    placeholder="0"
                    autoFocus
                  />
                </div>
              </div>

              {/* Reason Input */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-1.5 block">
                  السبب / البيان
                </label>
                <input
                  type="text"
                  value={cfReason}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCfReason(e.target.value)}
                  className="w-full px-4 py-3 text-sm font-bold bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800"
                  placeholder="مثال: دفع أجر الحمال، شراء مستلزمات..."
                />
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-3.5 bg-slate-100 hover:bg-slate-200 font-bold rounded-2xl text-slate-600 transition-all text-sm active:scale-[0.98]"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className={`flex-1 py-3.5 text-white font-black rounded-2xl shadow-lg transition-all text-sm active:scale-[0.98] ${
                    cfType === 'in'
                      ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 shadow-emerald-500/20'
                      : 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 shadow-rose-500/20'
                  }`}
                >
                  تسجيل الحركة
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
