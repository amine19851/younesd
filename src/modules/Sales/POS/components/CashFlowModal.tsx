import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowDownUp,
  ArrowDownLeft,
  ArrowUpRight,
  Tag,
  Coins,
  Truck,
  Building2,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { useStore } from '../../../../store/useStore';
import type { Supplier } from '../../../../data/procurementTypes';

export interface CashFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    amount: number,
    reason: string,
    type: 'in' | 'out',
    supplierId?: string,
    supplierName?: string
  ) => void | Promise<unknown>;
  isSubmitting?: boolean;
}

const PAYOUT_PRESET_REASONS = [
  'أجر حمّال وتفريغ',
  'مستلزمات ونظافة',
  'مصاريف نثرية وضيافة',
  'صيانة وإصلاحات',
  'دفع فاتورة مورد',
];

const PAYIN_PRESET_REASONS = [
  'تغذية نقدية (فكة)',
  'إيداع سيولة إضافية',
  'استرداد مصروف',
  'رصيد إضافي للصندوق',
];

const PRESET_AMOUNTS = [200, 500, 1000, 2000, 5000];

export const CashFlowModal: React.FC<CashFlowModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isSubmitting = false,
}) => {
  const suppliers = useStore(state => state.suppliers) || [];
  const [cfType, setCfType] = useState<'in' | 'out'>('out');
  const [outCategory, setOutCategory] = useState<'expense' | 'supplier'>('expense');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [cfAmount, setCfAmount] = useState('');
  const [cfReason, setCfReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement>(null);

  const effectiveSubmitting = isSubmitting || localSubmitting;

  const activeSuppliers = suppliers.filter((s: Supplier) => !s.isArchived);
  const currentSupplier = selectedSupplierId
    ? activeSuppliers.find((s: Supplier) => String(s.id) === String(selectedSupplierId))
    : undefined;
  const currentSupplierDebt = currentSupplier
    ? (currentSupplier.debt ?? currentSupplier.outstandingBalance ?? 0)
    : 0;

  useEffect(() => {
    if (isOpen) {
      // Intentional: reset modal state when it opens
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCfType('out');
      setOutCategory('expense');
      setSelectedSupplierId('');
      setCfAmount('');
      setCfReason('');
      setError(null);
      setTimeout(() => amountInputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (effectiveSubmitting || isSubmittingRef.current) return;

    const rawAmount = parseFloat(cfAmount.replace(',', '.'));
    const amount = Math.round(rawAmount);
    if (!amount || amount <= 0 || isNaN(amount)) {
      setError('الرجاء إدخال مبلغ صحيح أكبر من الصفر');
      posSounds.playError();
      return;
    }
    if (!cfReason.trim()) {
      setError('الرجاء إدخال سبب أو بيان الحركة');
      posSounds.playError();
      return;
    }

    const isSupplier = cfType === 'out' && outCategory === 'supplier' && !!currentSupplier;
    let result: void | Promise<unknown>;
    try {
      result =
        isSupplier && currentSupplier
          ? onConfirm(
              amount,
              cfReason.trim(),
              cfType,
              String(currentSupplier.id),
              currentSupplier.name
            )
          : onConfirm(amount, cfReason.trim(), cfType);
    } catch {
      setError('حدث خطأ أثناء تسجيل حركة الصندوق');
      posSounds.playError();
      return;
    }

    if (result && typeof (result as Promise<unknown>).then === 'function') {
      isSubmittingRef.current = true;
      setLocalSubmitting(true);
      (result as Promise<unknown>)
        .then(() => {
          onClose();
        })
        .catch((err: unknown) => {
          const msg =
            err instanceof Error && err.message.trim()
              ? err.message
              : 'حدث خطأ أثناء تسجيل حركة الصندوق';
          setError(msg);
          posSounds.playError();
        })
        .finally(() => {
          isSubmittingRef.current = false;
          setLocalSubmitting(false);
        });
    } else {
      onClose();
    }
  };

  const handleSelectPresetReason = (reasonText: string) => {
    if (reasonText === 'دفع فاتورة مورد') {
      setOutCategory('supplier');
      if (activeSuppliers.length > 0 && !selectedSupplierId) {
        const first = activeSuppliers[0];
        if (first) {
          setSelectedSupplierId(String(first.id));
          setCfReason(`تسديد دفعة للمورد: ${first.name}`);
        }
      } else {
        setCfReason(reasonText);
      }
    } else {
      setCfReason(reasonText);
    }
    setError(null);
    posSounds.playAdd();
    if (!cfAmount) {
      amountInputRef.current?.focus();
    }
  };

  const handleSupplierChange = (supId: string) => {
    setSelectedSupplierId(supId);
    setError(null);
    const sup = activeSuppliers.find((s: Supplier) => String(s.id) === supId);
    if (sup) {
      setCfReason(`تسديد دفعة للمورد: ${sup.name}`);
      const debt = sup.debt ?? sup.outstandingBalance ?? 0;
      if (debt > 0 && !cfAmount) {
        setCfAmount(String(Math.round(debt)));
      }
    }
  };

  const handleSelectPresetAmount = (presetVal: number) => {
    setCfAmount(String(presetVal));
    setError(null);
    posSounds.playAdd();
  };

  const activeReasons = cfType === 'out' ? PAYOUT_PRESET_REASONS : PAYIN_PRESET_REASONS;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-md"
      title={
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-100 dark:border-indigo-800">
            <ArrowDownUp className="w-5 h-5" />
          </div>
          <span className="text-lg font-black text-slate-800 dark:text-white">
            حركات الصندوق المالية (الخزينة)
          </span>
        </div>
      }
    >
      <form
        onSubmit={handleSubmit}
        className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4"
      >
        {error && (
          <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-800 rounded-xl text-rose-600 dark:text-rose-300 text-xs font-bold">
            {error}
          </div>
        )}
        {/* Type Switcher */}
        <div>
          <label className="text-xs font-black text-slate-500 dark:text-slate-400 mb-1.5 block">
            نوع الحركة المالية
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setCfType('out');
                setCfReason('');
                posSounds.playAdd();
              }}
              className={`flex-1 py-3 px-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 ${
                cfType === 'out'
                  ? 'bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-500/20'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>سحب مصروف (Pay-Out)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCfType('in');
                setCfReason('');
                posSounds.playAdd();
              }}
              className={`flex-1 py-3 px-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 ${
                cfType === 'in'
                  ? 'bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-500/20'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>إيداع نقدي (Pay-In)</span>
            </button>
          </div>

          {cfType === 'out' && (
            <div className="mt-2.5 p-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOutCategory('expense');
                    setSelectedSupplierId('');
                    setCfReason('');
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    outCategory === 'expense'
                      ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm border border-slate-200 dark:border-slate-600 font-black'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                  <span>مصاريف ونثريات</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOutCategory('supplier');
                    if (activeSuppliers.length > 0 && !selectedSupplierId) {
                      const first = activeSuppliers[0];
                      if (first) {
                        setSelectedSupplierId(String(first.id));
                        setCfReason(`تسديد دفعة للمورد: ${first.name}`);
                        const debt = first.debt ?? first.outstandingBalance ?? 0;
                        if (debt > 0 && !cfAmount) setCfAmount(String(Math.round(debt)));
                      }
                    }
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                    outCategory === 'supplier'
                      ? 'bg-indigo-600 text-white shadow-sm font-black'
                      : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/40'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>تسديد لمورد (Décaissement)</span>
                </button>
              </div>

              {outCategory === 'supplier' && (
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700 space-y-2">
                  <label className="text-[11px] font-black text-slate-600 dark:text-slate-300 block">
                    اختر المورد المستفيد:
                  </label>
                  {activeSuppliers.length === 0 ? (
                    <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg font-bold">
                      لا يوجد موردون مسجلون حالياً.
                    </div>
                  ) : (
                    <select
                      aria-label="اختر المورد"
                      value={selectedSupplierId}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        handleSupplierChange(e.target.value)
                      }
                      className="w-full h-10 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 focus:border-indigo-500 outline-none"
                    >
                      <option value="">-- اختر المورد من القائمة --</option>
                      {activeSuppliers.map((sup: Supplier) => (
                        <option key={sup.id} value={String(sup.id)}>
                          {sup.name} {sup.phone ? `(${sup.phone})` : ''} - (الدين:{' '}
                          {sup.debt ?? sup.outstandingBalance ?? 0} دج)
                        </option>
                      ))}
                    </select>
                  )}

                  {currentSupplier && (
                    <div className="p-2.5 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-800 rounded-xl flex items-center justify-between text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 font-bold">
                          الدين المستحق للمورد:{' '}
                        </span>
                        <span className="font-black text-indigo-700 dark:text-indigo-300">
                          {currentSupplierDebt.toLocaleString('ar-DZ')} دج
                        </span>
                      </div>
                      {currentSupplierDebt > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCfAmount(String(Math.round(currentSupplierDebt)));
                            posSounds.playAdd();
                          }}
                          className="px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[11px] transition-colors"
                        >
                          تسديد كامل الدين
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Amount Input */}
        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label className="text-xs font-black text-slate-500 dark:text-slate-400">
              المبلغ بالدينار الجزائري
            </label>
            <span className="text-[11px] font-bold text-slate-400 dark:text-slate-500 flex items-center gap-1">
              <Coins className="w-3 h-3" />
              فئات سريعة:
            </span>
          </div>
          <div className="relative mb-2">
            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 dark:text-slate-500 font-bold text-xs font-sans">
              DZD
            </div>
            <input
              ref={amountInputRef}
              type="number"
              step="any"
              value={cfAmount}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCfAmount(e.target.value)}
              className="w-full pl-14 pr-4 py-3 text-xl font-black font-digital bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800 dark:text-white"
              placeholder="0"
              autoFocus
            />
          </div>

          {/* Quick amount preset buttons */}
          <div className="flex flex-wrap gap-1.5">
            {PRESET_AMOUNTS.map(preset => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSelectPresetAmount(preset)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all border ${
                  cfAmount === String(preset)
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:text-indigo-700 dark:hover:text-indigo-300'
                }`}
              >
                {preset} دج
              </button>
            ))}
          </div>
        </div>

        {/* Reason Input */}
        <div>
          <label className="text-xs font-black text-slate-500 dark:text-slate-400 mb-1.5 block">
            السبب / البيان
          </label>
          <input
            type="text"
            value={cfReason}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCfReason(e.target.value)}
            className="w-full px-4 py-2.5 text-sm font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800 dark:text-white mb-2"
            placeholder={
              cfType === 'out'
                ? 'مثال: أجر حمال، شراء مستلزمات نظافة...'
                : 'مثال: تغذية نقدية للصندوق، فكة...'
            }
          />

          {/* Quick reason preset chips */}
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-400 dark:text-slate-500 flex items-center gap-1">
              <Tag className="w-3 h-3" />
              <span>أسباب شائعة:</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeReasons.map(reasonText => (
                <button
                  key={reasonText}
                  type="button"
                  onClick={() => handleSelectPresetReason(reasonText)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border ${
                    cfReason === reasonText
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700 shadow-sm font-black'
                      : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {reasonText}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            disabled={effectiveSubmitting}
            onClick={onClose}
            className="flex-1 py-3.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed font-bold rounded-2xl text-slate-600 dark:text-slate-300 transition-all text-sm active:scale-[0.98]"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={effectiveSubmitting}
            className={`flex-1 py-3.5 text-white font-black rounded-2xl shadow-lg disabled:opacity-60 disabled:cursor-not-allowed transition-all text-sm active:scale-[0.98] ${
              cfType === 'in'
                ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 shadow-emerald-500/20'
                : 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 shadow-rose-500/20'
            }`}
          >
            {effectiveSubmitting ? 'جاري التسجيل...' : 'تسجيل الحركة'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
