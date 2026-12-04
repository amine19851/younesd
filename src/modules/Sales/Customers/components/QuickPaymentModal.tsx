import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  X,
  CornerDownLeft,
  User,
  Calculator,
  CheckCircle2,
  Banknote,
  Printer,
  RotateCcw,
  Camera,
  FileCheck,
  Loader2,
} from 'lucide-react';
import type { Customer } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { subMoney, addMoney, moneyGt } from '../../../../core/financial/money';
import { uuid } from '../../../../lib/uuid';
import { UnifiedCameraCapture } from '../../../../shared/components/ocr/UnifiedCameraCapture';
import { optimizeOcrImage, stripBase64Prefix } from '../../../../shared/utils/imageOptimizer';
import { AiAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { logger } from '../../../../shared/utils/logger';

export interface PaymentSlipDetails {
  paymentMethod?: string;
  transactionId?: string;
  senderName?: string;
  recipientAccount?: string;
}

interface QuickPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer | null;
  onConfirmPayment: (
    customerId: string | number,
    amount: number,
    idempotencyKey?: string,
    shouldPrintReceipt?: boolean,
    details?: PaymentSlipDetails
  ) => Promise<{ documentId?: string | number } | void> | void;
}

const ALGERIAN_DENOMINATIONS = [500, 1000, 2000, 5000, 10000];

export const QuickPaymentModal = ({
  isOpen,
  onClose,
  customer,
  onConfirmPayment,
}: QuickPaymentModalProps) => {
  const [cashReceived, setCashReceived] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => uuid());

  // OCR Scan States
  const [showOcrCapture, setShowOcrCapture] = useState(false);
  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [scannedSlipImage, setScannedSlipImage] = useState<string | null>(null);
  const [scannedSlipData, setScannedSlipData] = useState<{
    transactionId?: string;
    date?: string;
    amount?: number;
    senderName?: string;
    recipientAccount?: string;
    paymentMethod?: string;
  } | null>(null);

  // Reset when opened
  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCashReceived(0);
      setIsSubmitting(false);
      setIdempotencyKey(uuid());
      setShowOcrCapture(false);
      setIsScanningOcr(false);
      setScannedSlipImage(null);
      setScannedSlipData(null);
    }
  }, [isOpen]);

  if (!isOpen || !customer) return null;

  const handleAmountChange = (val: number) => {
    setCashReceived(Math.max(0, val));
    setIdempotencyKey(uuid());
  };

  const handleAddDenomination = (d: number) => {
    handleAmountChange(cashReceived + d);
  };

  const handleOcrPaymentSlipCapture = async (dataUrl: string) => {
    setShowOcrCapture(false);
    setIsScanningOcr(true);
    try {
      const optimized = await optimizeOcrImage(dataUrl, { preset: 'receipt' });
      setScannedSlipImage(optimized.dataUrl);
      const response = await AiAPI.scanPaymentSlip(optimized.base64Data, optimized.mimeType);

      if (response && response.success && response.data) {
        const data = response.data;
        const rawAmount = Number(data.amount) || 0;
        const roundedAmount = Math.max(0, Math.round(rawAmount));
        if (roundedAmount > 0) {
          handleAmountChange(roundedAmount);
        }
        setScannedSlipData(data);
        if (rawAmount > 0 && rawAmount !== roundedAmount) {
          notify.success(
            `تم استخراج المبلغ (${rawAmount} دج وتقريبه إلى ${roundedAmount} دج) وبيانات التحويل بنجاح عبر OCR`
          );
        } else {
          notify.success('تم استخراج مبلغ التحويل والبيانات بنجاح عبر OCR');
        }
      } else {
        notify.error(
          response?.error || 'تعذر التعرف على بيانات إشعار التحويل، يرجى المحاولة بصورة أوضح'
        );
      }
    } catch (err) {
      logger.error('Payment slip OCR scan failed:', err);
      notify.error('حدث خطأ أثناء مسح إشعار التحويل بالذكاء الاصطناعي');
    } finally {
      setIsScanningOcr(false);
    }
  };

  const handleConfirm = async (shouldPrint: boolean = false) => {
    if (cashReceived <= 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const details: PaymentSlipDetails | undefined = scannedSlipData
        ? {
            paymentMethod: scannedSlipData.paymentMethod || 'cash',
            transactionId: scannedSlipData.transactionId,
            senderName: scannedSlipData.senderName,
            recipientAccount: scannedSlipData.recipientAccount,
          }
        : undefined;

      let paymentResult: { documentId?: string | number } | void;
      if (shouldPrint) {
        if (details) {
          paymentResult = await onConfirmPayment(
            customer.id,
            cashReceived,
            idempotencyKey,
            true,
            details
          );
        } else {
          paymentResult = await onConfirmPayment(customer.id, cashReceived, idempotencyKey, true);
        }
      } else {
        if (details) {
          paymentResult = await onConfirmPayment(
            customer.id,
            cashReceived,
            idempotencyKey,
            false,
            details
          );
        } else {
          paymentResult = await onConfirmPayment(customer.id, cashReceived, idempotencyKey);
        }
      }

      if (scannedSlipImage && typeof AiAPI.attachDocument === 'function') {
        try {
          const { base64Data, mimeType } = stripBase64Prefix(scannedSlipImage);
          const resolvedEntityId =
            paymentResult &&
            typeof paymentResult === 'object' &&
            'documentId' in paymentResult &&
            paymentResult.documentId
              ? String(paymentResult.documentId)
              : idempotencyKey;
          await AiAPI.attachDocument({
            entityType: 'customer_payment',
            entityId: resolvedEntityId,
            imageBase64: base64Data,
            mimeType,
          });
        } catch (attachErr) {
          logger.warn('Failed to attach payment slip image:', attachErr);
        }
      }

      onClose();
    } catch {
      // Keep modal open and preserve cashReceived on failure
    } finally {
      setIsSubmitting(false);
    }
  };

  const cDebt = customer.debt || 0;
  const cCred = customer.creditBalance || 0;
  const remainingDebt = Math.max(0, subMoney(cDebt, cashReceived));
  const newCredit = moneyGt(cashReceived, cDebt)
    ? addMoney(cCred, subMoney(cashReceived, cDebt))
    : cCred;
  const isFullySettled = remainingDebt === 0 && cDebt > 0;
  const isConfirmDisabled = cashReceived <= 0 || isSubmitting;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6" dir="rtl">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { type: 'spring', damping: 28, stiffness: 340 },
        }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        className="relative w-full max-w-4xl bg-slate-50 dark:bg-slate-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] border border-slate-200/90 dark:border-slate-800 pos-modal-container"
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800/40">
              <Banknote size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
                  تسوية الديون
                </h2>
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/40">
                  نقداً (كاش)
                </span>
              </div>
              <p className="text-slate-400 dark:text-slate-400 text-xs font-bold mt-0.5">
                أدخل المبلغ المستلم نقداً لتسوية الديون وحساب الزبون
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-full transition-all cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
          {/* RIGHT COLUMN: Settings & Input */}
          <div className="md:w-[48%] p-6 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col gap-5 overflow-y-auto custom-scrollbar">
            {/* Customer Widget */}
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">
                معلومات الزبون
              </h3>
              <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 relative">
                <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center shrink-0">
                  <User size={24} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-black text-lg text-slate-800 dark:text-slate-100 truncate">
                    {customer.name}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs font-bold text-slate-400 font-mono" dir="ltr">
                      {customer.phone || 'لا يوجد هاتف'}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                      {customer.category || 'عادي'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* زر ومسح إشعار التحويل / الشيك بالذكاء الاصطناعي */}
            <div className="pt-1">
              {scannedSlipData ? (
                <div className="p-3 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800/60 shadow-sm space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-violet-100 dark:bg-violet-900/60 text-violet-600 dark:text-violet-300 flex items-center justify-center">
                        <FileCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="font-bold text-xs text-violet-900 dark:text-violet-200">
                          {scannedSlipData.paymentMethod === 'baridimob'
                            ? 'إشعار تحويل بريدي موب'
                            : scannedSlipData.paymentMethod === 'cheque'
                              ? 'شيك بنكي موثق'
                              : scannedSlipData.paymentMethod === 'ccp'
                                ? 'حوالة بريدية CCP'
                                : 'إشعار تحويل مالي'}
                        </span>
                        {scannedSlipData.transactionId && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono block">
                            معاملة: {scannedSlipData.transactionId}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setScannedSlipData(null);
                        setScannedSlipImage(null);
                      }}
                      className="text-xs text-rose-500 hover:text-rose-700 dark:text-rose-400 font-bold px-2 py-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                    >
                      إلغاء المرفق
                    </button>
                  </div>
                  {scannedSlipData.senderName && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 border-t border-violet-100 dark:border-violet-900/40 pt-1.5 flex justify-between">
                      <span>المرسل / صاحب الحساب:</span>
                      <span className="font-semibold">{scannedSlipData.senderName}</span>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowOcrCapture(true)}
                  disabled={isScanningOcr || isSubmitting}
                  className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-violet-50 to-indigo-50 dark:from-violet-950/30 dark:to-indigo-950/30 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 font-bold text-xs flex items-center justify-center gap-2 hover:bg-violet-100/70 transition-all shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {isScanningOcr ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                  <span>
                    {isScanningOcr
                      ? 'جارٍ قراءة بيانات التحويل...'
                      : 'مسح إشعار التحويل / الشيك (OCR)'}
                  </span>
                  <span className="text-[10px] bg-violet-200/70 dark:bg-violet-900/60 px-1.5 py-0.5 rounded text-violet-800 dark:text-violet-200 font-normal">
                    بريدي موب • CCP • شيك بنكي
                  </span>
                </button>
              )}
            </div>

            {/* Big Amount Input */}
            <div className="pt-2">
              <label className="text-sm font-black text-slate-600 dark:text-slate-300 mb-2 block text-center">
                المبلغ المُستلم نقداً (د.ج)
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-5 flex items-center pointer-events-none">
                  <span className="text-emerald-600/40 dark:text-emerald-400/40 font-black text-xl group-focus-within:text-emerald-500 transition-colors">
                    DZD
                  </span>
                </div>
                <input
                  type="number"
                  value={cashReceived || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    handleAmountChange(Number(e.target.value))
                  }
                  className="w-full text-center py-6 text-5xl font-black font-digital bg-slate-50 dark:bg-slate-800/60 border-2 border-slate-200 dark:border-slate-700 text-emerald-600 dark:text-emerald-400 focus:bg-white dark:focus:bg-slate-900 focus:border-emerald-500 focus:ring-8 focus:ring-emerald-500/10 rounded-2xl outline-none transition-all shadow-inner focus:shadow-sm placeholder:text-slate-300 dark:placeholder:text-slate-600"
                  placeholder="0"
                />
              </div>
            </div>

            {/* Algerian Cash Shortcuts */}
            <div className="flex flex-col gap-2 pt-1">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
                <span>فئات نقدية سريعة:</span>
                {cashReceived > 0 && (
                  <button
                    type="button"
                    onClick={() => handleAmountChange(0)}
                    className="text-rose-500 hover:text-rose-700 flex items-center gap-1 cursor-pointer font-bold"
                  >
                    <RotateCcw size={12} /> مسح (0)
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {ALGERIAN_DENOMINATIONS.map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleAddDenomination(d)}
                    className="py-2 px-1 bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300 hover:border-emerald-300 dark:hover:border-emerald-700 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-black text-slate-700 dark:text-slate-200 transition-all active:scale-95 cursor-pointer text-center"
                  >
                    +{d.toLocaleString('en-US')}
                  </button>
                ))}
              </div>

              {/* Debt-based Shortcuts */}
              {cDebt > 0 && (
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => handleAmountChange(Math.round(cDebt / 2))}
                    className="py-2.5 px-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition-colors border border-slate-200 dark:border-slate-700 text-center cursor-pointer"
                  >
                    نصف الدين ({formatDZD(Math.round(cDebt / 2))})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAmountChange(cDebt)}
                    className="py-2.5 px-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-black text-xs transition-colors border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-center gap-1 cursor-pointer text-center"
                  >
                    <CheckCircle2 size={14} /> كامل الدين ({formatDZD(cDebt)})
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* LEFT COLUMN: Summary & Confirm */}
          <div className="md:w-[52%] p-6 bg-slate-50 dark:bg-slate-900/50 flex flex-col justify-between overflow-y-auto custom-scrollbar relative">
            <div className="relative z-10 flex flex-col gap-5">
              {/* Top Status */}
              <div className="bg-white dark:bg-slate-800/80 rounded-2xl p-5 border border-slate-200 dark:border-slate-700/80 shadow-sm flex flex-col justify-center overflow-hidden">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-3">
                  الوضعية المالية للزبون حالياً
                </h3>
                {cDebt > 0 ? (
                  <div className="bg-rose-50 dark:bg-rose-950/40 p-4 rounded-xl border border-rose-100 dark:border-rose-800/40 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-rose-800/80 dark:text-rose-300 font-bold text-xs">
                        ديون متراكمة (مستحقة على الزبون)
                      </span>
                      <span className="font-black font-digital text-3xl text-rose-600 dark:text-rose-400 mt-1">
                        {formatDZD(cDebt)}
                      </span>
                    </div>
                  </div>
                ) : cCred > 0 ? (
                  <div className="bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl border border-emerald-100 dark:border-emerald-800/40 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-emerald-800/80 dark:text-emerald-300 font-bold text-xs">
                        تسبيق متوفر (رصيد دائن للزبون)
                      </span>
                      <span className="font-black font-digital text-3xl text-emerald-600 dark:text-emerald-400 mt-1">
                        +{formatDZD(cCred)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-center">
                    <p className="font-black text-base text-slate-600 dark:text-slate-300">
                      الحساب مسوّى بالكامل (صفر دج)
                    </p>
                  </div>
                )}
              </div>

              {/* Smart Results Logic */}
              <div className="bg-white dark:bg-slate-800/80 rounded-2xl p-5 border border-slate-200 dark:border-slate-700/80 shadow-sm">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-3 border-b border-slate-100 dark:border-slate-700 pb-2">
                  الوضعية الناتجة بعد السداد النقدي
                </h3>

                {cashReceived > 0 ? (
                  <div
                    className={`p-5 rounded-xl border ${
                      remainingDebt === 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/40'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/40'
                    }`}
                  >
                    <div className="flex justify-between items-center mb-4">
                      <span
                        className={`text-xs font-bold ${
                          remainingDebt === 0
                            ? 'text-emerald-800 dark:text-emerald-300'
                            : 'text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        حالة الحساب بعد الدفع:
                      </span>
                      {isFullySettled ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-emerald-200 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 rounded-lg flex items-center gap-1">
                          <CheckCircle2 size={13} /> تمت تصفية كافة الديون
                        </span>
                      ) : remainingDebt > 0 ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-amber-200 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 rounded-lg">
                          توجد ديون متبقية
                        </span>
                      ) : newCredit > 0 ? (
                        <span className="text-xs font-black px-2.5 py-1 bg-emerald-200 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 rounded-lg">
                          تسبيق إضافي (دائن)
                        </span>
                      ) : null}
                    </div>

                    {remainingDebt > 0 ? (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-rose-800 dark:text-rose-300 text-base">
                          الدين المتبقي:
                        </span>
                        <span className="font-black font-digital text-3xl text-rose-600 dark:text-rose-400 tracking-tight">
                          {formatDZD(remainingDebt)}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between items-baseline">
                        <span className="font-black text-emerald-800 dark:text-emerald-300 text-base">
                          إجمالي التسبيق (دائن):
                        </span>
                        <span className="font-black font-digital text-3xl text-emerald-600 dark:text-emerald-400 tracking-tight">
                          +{formatDZD(newCredit)}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 text-slate-400 dark:text-slate-500 gap-2">
                    <Calculator size={36} className="opacity-40" />
                    <p className="font-bold text-xs">أدخل المبلغ المستلم لرؤية الحساب الناتج</p>
                  </div>
                )}
              </div>
            </div>

            {/* Confirm Actions */}
            <div className="flex flex-col gap-2.5 mt-5 pt-2">
              <button
                disabled={isConfirmDisabled}
                onClick={() => handleConfirm(false)}
                className="w-full h-14 rounded-2xl font-black text-lg text-white dark:text-slate-900 shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed bg-slate-900 hover:bg-black dark:bg-slate-100 dark:hover:bg-white flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <CornerDownLeft size={20} className="opacity-90" />
                <span>{isSubmitting ? 'جارٍ تسجيل التسوية...' : 'تأكيد التسوية'}</span>
              </button>

              <button
                disabled={isConfirmDisabled}
                onClick={() => handleConfirm(true)}
                className="w-full h-12 rounded-xl font-bold text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 hover:bg-emerald-200 dark:hover:bg-emerald-900 border border-emerald-300 dark:border-emerald-700/60 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer size={16} />
                <span>تأكيد وطباعة سند القبض</span>
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {showOcrCapture && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          dir="rtl"
        >
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl p-6 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-black text-slate-800 dark:text-slate-100 text-base">
                مسح إشعار التحويل أو الشيك (OCR)
              </h3>
              <button
                type="button"
                onClick={() => setShowOcrCapture(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <UnifiedCameraCapture
              onCapture={handleOcrPaymentSlipCapture}
              onCancel={() => setShowOcrCapture(false)}
              title="تصوير إشعار تحويل بريدي موب أو شيك"
              description="وجه الكاميرا نحو إشعار التحويل أو رسالة بريدي موب أو الشيك لاستخراج المبلغ والبيانات تلقائياً"
              acceptPdf={true}
            />
          </div>
        </div>
      )}
    </div>
  );
};
