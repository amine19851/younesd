import React, { useState, useEffect, useMemo } from 'react';
import {
  DollarSign,
  CreditCard,
  Building,
  Banknote,
  AlertTriangle,
  Receipt,
  CheckCircle2,
  Calendar,
  Clock,
} from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { formatDZD } from '../../../../shared/utils/format';
import type { Supplier, SupplierInvoice } from '../../../../data/procurementTypes';
import { notify } from '../../../../shared/notify';
import { getInvoiceDueStatus, getInvoiceRemainingAmount } from '../utils/supplierInvoiceUtils';

interface SupplierPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  supplier: Supplier | null;
  currentBalance: number;
  invoices?: SupplierInvoice[];
  initialSelectedInvoiceId?: string;
  onConfirmPayment: (params: {
    amount: number;
    paymentMethod: 'cash' | 'safe' | 'bank';
    reference?: string;
    notes?: string;
    allowAdvancePayment?: boolean;
    allocatedInvoices?: Array<{
      invoiceId: string;
      allocatedAmount: number;
    }>;
  }) => Promise<void> | void;
}

export const SupplierPaymentModal: React.FC<SupplierPaymentModalProps> = ({
  isOpen,
  onClose,
  supplier,
  currentBalance,
  invoices = [],
  initialSelectedInvoiceId,
  onConfirmPayment,
}) => {
  const [paymentMode, setPaymentMode] = useState<'general' | 'specific_invoices'>('general');
  const [amountStr, setAmountStr] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'safe' | 'bank'>('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [allowAdvancePayment, setAllowAdvancePayment] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // خريطة مبالغ السداد المخصصة لكل فاتورة { invoiceId: amount }
  const [selectedInvoicesMap, setSelectedInvoicesMap] = useState<Record<string, number>>({});

  // استخراج فواتير هذا المورد غير المسددة بالكامل
  const unpaidInvoices = useMemo(() => {
    if (!supplier) return [];
    return invoices
      .filter(inv => {
        const invStatus = String(inv.status || '');
        return (
          String(inv.supplierId) === String(supplier.id) &&
          invStatus !== 'مدفوعة' &&
          invStatus !== 'cancelled' &&
          invStatus !== 'ملغاة' &&
          getInvoiceRemainingAmount(inv) > 0
        );
      })
      .sort((a, b) => {
        // ترتيب تصاعدي حسب تاريخ الاستحقاق (الأقدم استحقاقاً أولاً)
        const dateA = a.dueDate || a.date;
        const dateB = b.dueDate || b.date;
        return new Date(dateA).getTime() - new Date(dateB).getTime();
      });
  }, [supplier, invoices]);

  // مزامنة الفاتورة الأولية عند فتح النافذة
  useEffect(() => {
    if (isOpen && initialSelectedInvoiceId) {
      const target = unpaidInvoices.find(
        inv => String(inv.id) === String(initialSelectedInvoiceId)
      );
      if (target) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPaymentMode('specific_invoices');
        const rem = getInvoiceRemainingAmount(target);
        setSelectedInvoicesMap({ [String(target.id)]: rem });
        setAmountStr(String(rem));
      }
    }
  }, [isOpen, initialSelectedInvoiceId, unpaidInvoices]);

  const resetForm = () => {
    setPaymentMode('general');
    setAmountStr('');
    setPaymentMethod('cash');
    setReference('');
    setNotes('');
    setAllowAdvancePayment(false);
    setSelectedInvoicesMap({});
    setIsSubmitting(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // تبديل اختيار فاتورة معينة
  const handleToggleInvoice = (inv: SupplierInvoice) => {
    const invId = String(inv.id);
    const remaining = getInvoiceRemainingAmount(inv);
    const nextMap = { ...selectedInvoicesMap };

    if (nextMap[invId] !== undefined) {
      delete nextMap[invId];
    } else {
      nextMap[invId] = remaining;
    }

    setSelectedInvoicesMap(nextMap);

    // تحديث إجمالي المبلغ تلقائياً
    const totalSelected = Object.values(nextMap).reduce((sum, val) => sum + val, 0);
    setAmountStr(totalSelected > 0 ? String(totalSelected) : '');
  };

  // تعديل المبلغ المخصص لفاتورة محددة
  const handleInvoiceAmountChange = (inv: SupplierInvoice, newAmount: number) => {
    const invId = String(inv.id);
    const remaining = getInvoiceRemainingAmount(inv);
    const bounded = Math.max(0, Math.min(remaining, newAmount));

    const nextMap = {
      ...selectedInvoicesMap,
      [invId]: bounded,
    };

    if (bounded === 0) {
      delete nextMap[invId];
    }

    setSelectedInvoicesMap(nextMap);
    const totalSelected = Object.values(nextMap).reduce((sum, val) => sum + val, 0);
    setAmountStr(totalSelected > 0 ? String(totalSelected) : '');
  };

  // تحديد كامل المبلغ المتبقي لجميع الفواتير المفتوحة
  const handleSelectAllInvoices = () => {
    const nextMap: Record<string, number> = {};
    let total = 0;
    unpaidInvoices.forEach(inv => {
      const rem = getInvoiceRemainingAmount(inv);
      nextMap[String(inv.id)] = rem;
      total += rem;
    });
    setSelectedInvoicesMap(nextMap);
    setAmountStr(total > 0 ? String(total) : '');
  };

  const handleClearInvoicesSelection = () => {
    setSelectedInvoicesMap({});
    setAmountStr('');
  };

  if (!supplier) return null;

  const numAmount = parseFloat(amountStr) || 0;
  const isOverpaying = numAmount > Math.max(0, currentBalance);

  const handlePayFull = () => {
    if (currentBalance > 0) {
      setAmountStr(String(Math.round(currentBalance)));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) {
      notify.error('يرجى إدخال مبلغ دفع صالح وأكبر من الصفر');
      return;
    }

    if (isOverpaying && !allowAdvancePayment) {
      notify.error(
        'المبلغ المدخل يتجاوز رصيد دين المورد. يرجى تفعيل خيار الدفعة المسبقة للمتابعة.'
      );
      return;
    }

    try {
      setIsSubmitting(true);

      const allocatedInvoices =
        paymentMode === 'specific_invoices'
          ? Object.entries(selectedInvoicesMap)
              .filter(([, amt]) => amt > 0)
              .map(([invId, amt]) => ({
                invoiceId: invId,
                allocatedAmount: amt,
              }))
          : undefined;

      await onConfirmPayment({
        amount: Math.round(numAmount),
        paymentMethod,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        allowAdvancePayment: isOverpaying ? allowAdvancePayment : false,
        allocatedInvoices,
      });

      resetForm();
      onClose();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'تعذر تسجيل الدفعة';
      notify.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalInvoicesSelected = Object.keys(selectedInvoicesMap).length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="max-w-xl"
      title={
        <div className="flex items-center gap-3 text-slate-800 dark:text-slate-100">
          <div className="p-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800">
            <DollarSign size={22} />
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-base sm:text-lg">تسجيل دفعة للمورد</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              {supplier.name} {supplier.company ? `— ${supplier.company}` : ''}
            </span>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
        <div className="p-5 sm:p-6 space-y-4 flex-1 overflow-y-auto custom-scrollbar">
          {/* تبديل وضع السداد: عام أو فواتير محددة */}
          <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                setPaymentMode('general');
                setSelectedInvoicesMap({});
              }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all ${
                paymentMode === 'general'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              سداد عام على الحساب
            </button>
            <button
              type="button"
              onClick={() => setPaymentMode('specific_invoices')}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                paymentMode === 'specific_invoices'
                  ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Receipt size={14} />
              <span>تسديد فواتير محددة</span>
              {unpaidInvoices.length > 0 && (
                <span className="bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300 text-[10px] px-1.5 py-0.2 rounded-full font-mono">
                  {unpaidInvoices.length}
                </span>
              )}
            </button>
          </div>

          {/* بطاقة الرصيد المستحق */}
          <div className="bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-bold block mb-1">
                الرصيد المستحق في دفتر الأستاذ:
              </span>
              <span
                className={`text-xl sm:text-2xl font-mono font-black ${
                  currentBalance > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {formatDZD(currentBalance)}
              </span>
            </div>
            {currentBalance > 0 && paymentMode === 'general' && (
              <button
                type="button"
                onClick={handlePayFull}
                className="text-xs font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-850 border border-indigo-200/80 dark:border-indigo-700 px-3 py-1.5 rounded-lg transition-colors active:scale-95"
              >
                سداد كامل الدين
              </button>
            )}
          </div>

          {/* قائمة الفواتير غير المسددة عند اختيار وضع "تسديد فواتير محددة" */}
          {paymentMode === 'specific_invoices' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Receipt size={14} className="text-indigo-600 dark:text-indigo-400" />
                  <span>الفواتير المفتوحة للمورد ({unpaidInvoices.length})</span>
                </span>
                {unpaidInvoices.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectAllInvoices}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      تحديد الكل
                    </button>
                    {totalInvoicesSelected > 0 && (
                      <button
                        type="button"
                        onClick={handleClearInvoicesSelection}
                        className="text-[11px] font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                      >
                        إلغاء التحديد
                      </button>
                    )}
                  </div>
                )}
              </div>

              {unpaidInvoices.length === 0 ? (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800 text-center text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" />
                  <span>جميع فواتير هذا المورد مسددة بالكامل! لا توجد فواتير مستحقة حالياً.</span>
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-2 custom-scrollbar pr-0.5">
                  {unpaidInvoices.map(inv => {
                    const invId = String(inv.id);
                    const isSelected = selectedInvoicesMap[invId] !== undefined;
                    const remaining = getInvoiceRemainingAmount(inv);
                    const dueStatus = getInvoiceDueStatus(inv);

                    return (
                      <div
                        key={inv.id}
                        className={`p-3 rounded-xl border transition-all text-xs ${
                          isSelected
                            ? 'bg-indigo-50/60 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700 ring-1 ring-indigo-200 dark:ring-indigo-800'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 dark:text-slate-100 select-none">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleInvoice(inv)}
                              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600"
                            />
                            <span>{inv.invoiceNumber || inv.id}</span>
                            {inv.poId && (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 font-normal">
                                (أمر #{inv.poId})
                              </span>
                            )}
                          </label>

                          {/* شارة الاستحقاق الزمني */}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border flex items-center gap-1 ${dueStatus.bgClass} ${dueStatus.colorClass} ${dueStatus.borderClass}`}
                          >
                            <Clock size={10} />
                            <span>{dueStatus.label}</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-2">
                          <span className="flex items-center gap-1 font-mono">
                            <Calendar size={11} className="text-slate-400 dark:text-slate-500" />
                            <span>
                              {inv.date ? new Date(inv.date).toLocaleDateString('fr-DZ') : '—'}
                            </span>
                            {inv.dueDate && (
                              <span className="text-slate-400 dark:text-slate-500">
                                → استحقاق: {new Date(inv.dueDate).toLocaleDateString('fr-DZ')}
                              </span>
                            )}
                          </span>

                          <div className="flex items-center gap-2">
                            <span>
                              الإجمالي:{' '}
                              <strong className="font-mono text-slate-700 dark:text-slate-200">
                                {formatDZD(inv.totalAmount)}
                              </strong>
                            </span>
                            <span className="text-rose-600 dark:text-rose-400 font-bold">
                              المتبقي: <strong className="font-mono">{formatDZD(remaining)}</strong>
                            </span>
                          </div>
                        </div>

                        {/* خانة المبلغ المخصص عند تحديد الفاتورة */}
                        {isSelected && (
                          <div className="mt-2.5 pt-2 border-t border-indigo-100 dark:border-indigo-900/60 flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-indigo-900 dark:text-indigo-200">
                              المبلغ المراد سداده لهذه الفاتورة:
                            </span>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="1"
                                max={remaining}
                                value={selectedInvoicesMap[invId] ?? remaining}
                                onChange={e =>
                                  handleInvoiceAmountChange(inv, parseFloat(e.target.value) || 0)
                                }
                                className="w-28 py-1 px-2 bg-white dark:bg-slate-700 border border-indigo-300 dark:border-indigo-600 rounded-lg text-left font-mono font-bold text-xs text-indigo-900 dark:text-indigo-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                dir="ltr"
                              />
                              <span className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                                دج
                              </span>
                              <button
                                type="button"
                                onClick={() => handleInvoiceAmountChange(inv, remaining)}
                                className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 px-1.5 py-1 rounded"
                                title="سداد كامل المتبقي لهذه الفاتورة"
                              >
                                الكل
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* حقل إدخال المبلغ الإجمالي للسداد */}
          <div>
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5 flex items-center justify-between">
              <span>
                {paymentMode === 'specific_invoices'
                  ? 'إجمالي مبالغ الفواتير المحددة (دج)'
                  : 'المبلغ المدفوع (دج)'}{' '}
                <span className="text-rose-500">*</span>
              </span>
              {numAmount > 0 && (
                <span className="text-xs text-indigo-600 dark:text-indigo-400 font-mono font-semibold">
                  {formatDZD(numAmount)}
                </span>
              )}
            </label>
            <div className="relative">
              <input
                type="number"
                step="1"
                min="1"
                required
                autoFocus
                placeholder="0"
                value={amountStr}
                onChange={e => setAmountStr(e.target.value)}
                readOnly={paymentMode === 'specific_invoices' && totalInvoicesSelected > 0}
                className={`w-full py-3.5 px-4 rounded-2xl border transition-all font-digital text-3xl font-bold text-left ${
                  paymentMode === 'specific_invoices' && totalInvoicesSelected > 0
                    ? 'bg-indigo-50/40 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 cursor-default'
                    : 'bg-slate-50/50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-4 focus:ring-emerald-100 dark:focus:ring-emerald-950/40 focus:border-emerald-500'
                }`}
                dir="ltr"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400 pointer-events-none">
                دج
              </span>
            </div>
            {paymentMode === 'specific_invoices' && totalInvoicesSelected > 0 && (
              <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold mt-1">
                تم احتساب المبلغ تلقائياً بناءً على الفواتير المحددة أعلاه ({totalInvoicesSelected}{' '}
                فواتير).
              </p>
            )}
          </div>

          {/* تنبيه تجاوز الدين والدفعة المسبقة */}
          {isOverpaying && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl p-3.5 space-y-2 text-right">
              <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300 text-xs font-bold leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  المبلغ المدخل ({formatDZD(numAmount)}) يتجاوز رصيد الدين الحالي (
                  {formatDZD(currentBalance)}).
                </span>
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-1 text-xs font-bold text-amber-900 dark:text-amber-200">
                <input
                  type="checkbox"
                  checked={allowAdvancePayment}
                  onChange={e => setAllowAdvancePayment(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-amber-300 dark:border-amber-700"
                />
                <span>تأكيد تسجيل الفائض كدفعة مسبقة (Advance Payment) على حساب المورد</span>
              </label>
            </div>
          )}

          {/* طريقة الدفع */}
          <div>
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 mb-1.5 block">
              طريقة السداد / مصدر النقد
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'cash'
                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-750'
                }`}
              >
                <Banknote className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <span>صندوق الوردية</span>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('safe')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'safe'
                    ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-750'
                }`}
              >
                <Building className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <span>الخزينة المركزية</span>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('bank')}
                className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 ${
                  paymentMethod === 'bank'
                    ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-750'
                }`}
              >
                <CreditCard className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>تحويل / شيك</span>
              </button>
            </div>
          </div>

          {/* رقم السند المرجعي والملاحظات */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                رقم الوصل / السند (اختياري)
              </label>
              <input
                type="text"
                placeholder="مثال: REC-9842"
                value={reference}
                onChange={e => setReference(e.target.value)}
                className="w-full py-2.5 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-mono font-semibold focus:outline-none focus:border-indigo-400"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                ملاحظات أو بيان (اختياري)
              </label>
              <input
                type="text"
                placeholder="دفعة توريد بضاعة..."
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full py-2.5 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-semibold focus:outline-none focus:border-indigo-400"
              />
            </div>
          </div>
        </div>

        {/* أزرار الإجراءات في التذييل */}
        <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-850 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="px-5 py-2.5 font-bold text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-750 rounded-xl transition-all active:scale-95"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={isSubmitting || numAmount <= 0 || (isOverpaying && !allowAdvancePayment)}
            className="px-6 py-2.5 font-bold text-sm flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all shadow-md shadow-emerald-200 dark:shadow-none active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
          >
            <DollarSign size={16} />
            {isSubmitting
              ? 'جاري التسجيل...'
              : paymentMode === 'specific_invoices' && totalInvoicesSelected > 0
                ? `تسديد الفواتير (${formatDZD(numAmount)})`
                : 'تأكيد تسجيل الدفعة'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
