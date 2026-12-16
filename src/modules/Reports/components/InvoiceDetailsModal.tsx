import { notify } from '../../../shared/notify';
import React, { useState, useEffect, useRef } from 'react';
import { formatDZD } from '../../../shared/utils/format';
import {
  Receipt,
  CornerDownLeft,
  CreditCard,
  Banknote,
  History,
  Printer,
  Copy,
  Check,
  User,
  ShieldCheck,
  Calendar,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type { ErpDocument, Product } from '../../../shared/types';
import { useStore, type AppState } from '../../../store/useStore';
import { Modal } from '../../../shared/components/Modal';
import { fromCents, mulCents, subCents, toCents } from '../../../core/financial/money';
import {
  extractDocumentItems,
  extractPaymentInfo,
  getDocumentDinarAmount,
  isCancelledDocument,
  safeParseJsonObject,
  type ParsedDocumentItem,
} from '../utils/reportDocUtils';
import toast from 'react-hot-toast';

type InvoiceDetailItem = ParsedDocumentItem;

export interface InvoiceDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ErpDocument | null;
  onRefund?: (doc: ErpDocument, supervisorPin?: string) => void | Promise<void>;
  isOffline?: boolean;
  autoPrint?: boolean;
}

export function InvoiceDetailsModal({
  isOpen,
  onClose,
  document,
  onRefund,
  isOffline = false,
  autoPrint = false,
}: InvoiceDetailsModalProps) {
  const products = useStore((state: AppState) => state.products) as Product[];
  const settings = useStore((state: AppState) => state.settings);
  const storeName = settings?.storeName?.trim() || 'SuperPOS';
  const storeAddress = settings?.storeAddress?.trim() || '';
  const storePhone = settings?.storePhone?.trim() || '';
  const taxId = settings?.taxId?.trim() || '';
  const invoiceFooter = settings?.invoiceFooter?.trim() || '';
  const requirePinForVoid = Boolean(settings?.requirePinForVoid);
  const [copiedId, setCopiedId] = useState(false);
  const [showVoidPinPrompt, setShowVoidPinPrompt] = useState(false);
  const [voidPin, setVoidPin] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [isRefunding, setIsRefunding] = useState(false);
  const isRefundingRef = useRef(false);

  const handleClose = () => {
    setShowVoidPinPrompt(false);
    setVoidPin('');
    setVoidError(null);
    onClose();
  };

  const handleConfirmRefund = async (supervisorPin?: string) => {
    if (isRefundingRef.current || !onRefund || !document) return;
    isRefundingRef.current = true;
    setIsRefunding(true);
    setVoidError(null);
    try {
      if (supervisorPin !== undefined) {
        await onRefund(document, supervisorPin);
      } else {
        await onRefund(document);
      }
      setShowVoidPinPrompt(false);
      setVoidPin('');
      setVoidError(null);
    } catch (err: unknown) {
      const errObj = err as {
        code?: string;
        message?: string;
        payload?: { code?: string; error?: string };
      } | null;
      const code = errObj?.payload?.code || errObj?.code;
      if (code === 'SELF_APPROVAL_FORBIDDEN') {
        setVoidError(
          'لا يمكنك اعتماد إلغاء فاتورة أنشأتها بنفسك — يجب تسجيل الدخول بحساب مدير أو مستخدم آخر لإتمام الإلغاء.'
        );
      } else if (code === 'SUPERVISOR_PIN_REQUIRED' || code === 'INVALID_SUPERVISOR_PIN') {
        setShowVoidPinPrompt(true);
        setVoidError(
          code === 'INVALID_SUPERVISOR_PIN'
            ? 'رمز المشرف (PIN) غير صحيح — يرجى المحاولة مرة أخرى.'
            : 'يلزم إدخال رمز المشرف (PIN) لإتمام إلغاء الفاتورة.'
        );
      } else if (errObj?.payload?.error || errObj?.message) {
        setVoidError(String(errObj?.payload?.error || errObj?.message));
      } else {
        setVoidError('تعذر إلغاء الفاتورة. يرجى المحاولة مرة أخرى.');
      }
    } finally {
      isRefundingRef.current = false;
      setIsRefunding(false);
    }
  };

  const docId = document?.id;
  useEffect(() => {
    if (!isOpen || !autoPrint || !docId) return;
    const timer = window.setTimeout(() => {
      window.print();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen, autoPrint, docId]);

  if (!isOpen || !document) return null;

  // Parse Metadata & Details objects
  const metaRecord = safeParseJsonObject(document.metadata);
  const detailsObj = safeParseJsonObject(document.details);

  // Parse Details items (supports both `{ cart: [...] }` and `[...]` array shapes)
  const details: InvoiceDetailItem[] = extractDocumentItems(document);

  const isReturn = document.type === 'return';
  const isCancelled = isCancelledDocument(document);

  const { paymentMethod } = extractPaymentInfo(document);
  const customerPhone =
    typeof metaRecord.customerPhone === 'string' ? metaRecord.customerPhone : '';
  const discountTotal =
    typeof detailsObj.discountCents === 'number'
      ? fromCents(detailsObj.discountCents)
      : typeof detailsObj.globalDiscountCents === 'number'
        ? fromCents(detailsObj.globalDiscountCents)
        : typeof detailsObj.globalDiscount === 'number'
          ? detailsObj.globalDiscount
          : typeof detailsObj.discount === 'number'
            ? detailsObj.discount
            : typeof metaRecord.discount === 'number'
              ? metaRecord.discount
              : typeof metaRecord.discountTotal === 'number'
                ? metaRecord.discountTotal
                : 0;

  const hasPerLineTotals =
    details.length > 0 &&
    details.every(
      item =>
        (item.effectiveLineTotalCents != null && Number.isFinite(item.effectiveLineTotalCents)) ||
        item.discountAllocCents != null ||
        item.discountCents != null ||
        item.discount != null ||
        item.lineRefundCents != null
    );

  const calculateItemMetrics = (item: InvoiceDetailItem) => {
    const product = products.find(
      (p: Product) => String(p.id) === String(item.productId ?? item.id ?? '')
    );
    const qty = Math.abs(Number(item.returnQty ?? item.qty ?? 0));
    const hasEffectiveOrRefund =
      (isReturn &&
        typeof item.lineRefundCents === 'number' &&
        Number.isFinite(item.lineRefundCents)) ||
      (typeof item.effectiveLineTotalCents === 'number' &&
        Number.isFinite(item.effectiveLineTotalCents));
    const priceCents =
      typeof item.priceCents === 'number' && Number.isFinite(item.priceCents)
        ? item.priceCents
        : toCents(Number(item.price || 0));
    void hasEffectiveOrRefund;
    const hasItemCost =
      (typeof item.costCents === 'number' &&
        Number.isFinite(item.costCents) &&
        item.costCents > 0) ||
      (item.cost !== undefined && Number(item.cost) > 0);
    const hasProductCost =
      product &&
      ((typeof product.buyPriceCents === 'number' && product.buyPriceCents > 0) ||
        (product.buyPrice !== undefined && Number(product.buyPrice) > 0));
    const costCents =
      typeof item.costCents === 'number' && Number.isFinite(item.costCents)
        ? item.costCents
        : item.cost !== undefined
          ? toCents(Number(item.cost))
          : product
            ? typeof product.buyPriceCents === 'number'
              ? product.buyPriceCents
              : toCents(Number(product.buyPrice || 0))
            : 0;
    const hasKnownCost = hasItemCost || Boolean(hasProductCost);

    let lineTotalCents: number;
    if (
      isReturn &&
      typeof item.lineRefundCents === 'number' &&
      Number.isFinite(item.lineRefundCents)
    ) {
      lineTotalCents = item.lineRefundCents;
    } else if (
      typeof item.effectiveLineTotalCents === 'number' &&
      Number.isFinite(item.effectiveLineTotalCents)
    ) {
      lineTotalCents = item.effectiveLineTotalCents;
    } else {
      const grossCents = mulCents(priceCents, qty);
      const lineDiscCents =
        typeof item.discountAllocCents === 'number'
          ? item.discountAllocCents
          : typeof item.discountCents === 'number'
            ? item.discountCents
            : toCents(Number(item.discount || 0));
      lineTotalCents = subCents(grossCents, lineDiscCents);
    }

    const lineCogsCents =
      isReturn && typeof item.lineCogsCents === 'number' && Number.isFinite(item.lineCogsCents)
        ? item.lineCogsCents
        : mulCents(costCents, qty);

    const rawProfitCents = subCents(lineTotalCents, lineCogsCents);
    const profit = fromCents(isReturn ? -rawProfitCents : rawProfitCents);

    return {
      profit,
      profitCents: isReturn ? -rawProfitCents : rawProfitCents,
      lineTotal: fromCents(lineTotalCents),
      hasKnownCost,
      cost: fromCents(costCents),
    };
  };

  // Financial summary
  const totalAmount = Math.abs(getDocumentDinarAmount(document));
  const markupDinar =
    typeof detailsObj.markupAmountCents === 'number' &&
    Number.isFinite(detailsObj.markupAmountCents)
      ? fromCents(detailsObj.markupAmountCents)
      : typeof detailsObj.markupAmount === 'number' && Number.isFinite(detailsObj.markupAmount)
        ? detailsObj.markupAmount
        : 0;
  let totalProfitCents = 0;
  let hasUnknownCostItems = false;

  for (const item of details) {
    const { profitCents, hasKnownCost } = calculateItemMetrics(item);
    totalProfitCents += profitCents;
    if (!hasKnownCost) {
      hasUnknownCostItems = true;
    }
  }
  if (markupDinar > 0 && !isReturn) {
    totalProfitCents += toCents(markupDinar);
  }
  if (!hasPerLineTotals && discountTotal > 0 && !isReturn) {
    totalProfitCents = subCents(totalProfitCents, toCents(discountTotal));
  }
  const totalProfit = fromCents(totalProfitCents);

  const rawApproverId =
    document.approver_id ??
    document.approverId ??
    (typeof metaRecord.approverId === 'number' || typeof metaRecord.approverId === 'string'
      ? Number(metaRecord.approverId)
      : null) ??
    (typeof metaRecord.approvedById === 'number' || typeof metaRecord.approvedById === 'string'
      ? Number(metaRecord.approvedById)
      : null);
  const approverId =
    typeof rawApproverId === 'number' && Number.isInteger(rawApproverId) && rawApproverId > 0
      ? rawApproverId
      : null;
  const approverNameCandidate =
    document.approverName ||
    (typeof metaRecord.approvedByName === 'string' ? metaRecord.approvedByName : '') ||
    (typeof metaRecord.approverName === 'string' ? metaRecord.approverName : '') ||
    (isCancelled && typeof document.cancelledBy === 'string' ? document.cancelledBy : '');
  const approverLabel =
    approverNameCandidate.trim() || (approverId !== null ? `#${approverId}` : '');

  const getPaymentBadge = () => {
    if (paymentMethod === 'split') {
      return {
        label: 'مختلط (نقد + بطاقة)',
        icon: CreditCard,
        bg: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800',
      };
    }
    if (paymentMethod === 'card') {
      return {
        label: 'بطاقة بنكية',
        icon: CreditCard,
        bg: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
      };
    }
    if (paymentMethod === 'credit') {
      return {
        label: 'بيع بالآجل (دين)',
        icon: History,
        bg: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    return {
      label: 'دفع نقدي',
      icon: Banknote,
      bg: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    };
  };

  const paymentBadge = getPaymentBadge();
  const PaymentIcon = paymentBadge.icon;

  const handleCopyId = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(document.id);
        setCopiedId(true);
        toast.success('تم نسخ رقم الفاتورة إلى الحافظة');
        setTimeout(() => setCopiedId(false), 2000);
      } else {
        toast.error('ميزة الحافظة غير متوفرة في هذا المتصفح');
      }
    } catch {
      toast.error('تعذر نسخ رقم الفاتورة');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="max-w-4xl"
      title={
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-2xl ${
              isReturn
                ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                : isCancelled
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                  : 'bg-indigo-100 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400'
            }`}
          >
            <Receipt className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="invoice-modal-title"
                className="text-lg font-black text-slate-900 dark:text-white"
              >
                {isReturn
                  ? 'إيصال استرجاع مبيعات'
                  : isCancelled
                    ? 'فاتورة مبيعات ملغاة'
                    : 'تفاصيل فاتورة البيع'}
              </h2>
              {isOffline && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-400 text-amber-950 shadow-sm">
                  أوفلاين (غير متزامن)
                </span>
              )}
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  isCancelled
                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                    : isReturn
                      ? 'bg-rose-200 dark:bg-rose-900/60 text-rose-900 dark:text-rose-200'
                      : 'bg-emerald-400 text-emerald-950'
                }`}
              >
                {isCancelled ? 'ملغاة' : isReturn ? 'مرتجع' : 'مكتملة'}
              </span>
              {(isCancelled || isReturn) && approverLabel && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    اعتُمدت بواسطة: {approverLabel}
                    {approverId !== null && !approverLabel.includes(`#${approverId}`)
                      ? ` (#${approverId})`
                      : ''}
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-slate-500 dark:text-slate-400 text-xs font-mono select-all">
                {document.id}
              </span>
              <button
                onClick={handleCopyId}
                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                title="نسخ رقم الفاتورة"
                type="button"
              >
                {copiedId ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Screen View Body */}
        <div className="space-y-4 no-print">
          {/* Metadata Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Customer */}
            <div className="bg-slate-50 dark:bg-slate-800/80 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-2xs flex items-center gap-3">
              <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400">
                  العميل / الزبون
                </p>
                <h4 className="text-xs font-black text-slate-800 dark:text-white truncate">
                  {document.customerName || 'زبون عام (كاش)'}
                </h4>
                {customerPhone && (
                  <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    {customerPhone}
                  </p>
                )}
              </div>
            </div>

            {/* Cashier */}
            <div className="bg-slate-50 dark:bg-slate-800/80 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-2xs flex items-center gap-3">
              <div className="p-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400">
                  الكاشير / البائع
                </p>
                <h4 className="text-xs font-black text-slate-800 dark:text-white truncate">
                  {document.cashier || 'الإدارة'}
                </h4>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">نقطة بيع رئيسية</p>
              </div>
            </div>

            {/* Date & Time */}
            <div className="bg-slate-50 dark:bg-slate-800/80 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-2xs flex items-center gap-3">
              <div className="p-2 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-xl">
                <Calendar className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400">
                  تاريخ وساعة البيع
                </p>
                <h4
                  className="text-xs font-black text-slate-800 dark:text-white font-mono"
                  dir="ltr"
                >
                  {new Date(document.date).toLocaleDateString('ar-DZ')}
                </h4>
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400" dir="ltr">
                  {new Date(document.date).toLocaleTimeString('ar-DZ', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
            </div>

            {/* Payment Method */}
            <div className="bg-slate-50 dark:bg-slate-800/80 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-2xs flex items-center gap-3">
              <div className={`p-2 rounded-xl ${paymentBadge.bg}`}>
                <PaymentIcon className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400">
                  طريقة الدفع
                </p>
                <h4 className="text-xs font-black text-slate-800 dark:text-white truncate">
                  {paymentBadge.label}
                </h4>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  {paymentMethod === 'credit'
                    ? 'مسجلة على الحساب (آجل)'
                    : paymentMethod === 'split'
                      ? 'سداد جزئي / مختلط'
                      : 'مسدد بالكامل'}
                </p>
              </div>
            </div>
          </div>

          {/* Warning for unknown cost */}
          {hasUnknownCostItems && !isReturn && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 flex items-center gap-2.5 text-amber-800 dark:text-amber-300 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                تنبيه: تحتوي الفاتورة على منتجات بدون سعر تكلفة محدد في النظام. الربح المعروض هو
                تقديري وقد يكون مضخماً.
              </span>
            </div>
          )}

          {/* Cart Items Table */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-2xs bg-white dark:bg-slate-800">
            <div className="max-h-60 overflow-y-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 font-bold sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="px-3.5 py-2.5">#</th>
                    <th className="px-3.5 py-2.5">المنتج / الصنف</th>
                    <th className="px-3.5 py-2.5 text-center">الكمية</th>
                    <th className="px-3.5 py-2.5">سعر الوحدة</th>
                    <th className="px-3.5 py-2.5">المجموع</th>
                    <th className="px-3.5 py-2.5">الربح المقدر</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {details.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center text-slate-400 dark:text-slate-500"
                      >
                        لا توجد تفاصيل أصناف مخزنة لهذه الفاتورة
                      </td>
                    </tr>
                  ) : (
                    details.map((item, idx) => {
                      const qty = Math.abs(Number(item.returnQty ?? item.qty ?? 1));
                      const price = Number(item.price || 0);
                      const { profit, lineTotal, hasKnownCost } = calculateItemMetrics(item);

                      return (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
                        >
                          <td className="px-3.5 py-2 font-mono text-slate-400 dark:text-slate-500 text-[11px]">
                            {idx + 1}
                          </td>
                          <td className="px-3.5 py-2 font-bold text-slate-800 dark:text-slate-200">
                            {item.name || item.productName}
                          </td>
                          <td className="px-3.5 py-2 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                            {qty}
                          </td>
                          <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400 font-mono">
                            {formatDZD(price)}
                          </td>
                          <td className="px-3.5 py-2 font-mono font-black text-slate-900 dark:text-white">
                            {formatDZD(lineTotal)}
                          </td>
                          <td className="px-3.5 py-2 font-bold font-mono">
                            {hasKnownCost ? (
                              <span
                                className={
                                  profit >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }
                              >
                                {profit >= 0 ? `+${formatDZD(profit)}` : formatDZD(profit)}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500 text-[11px] font-normal">
                                غير محدد
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Financial Totals Summary Bar */}
          <div className="bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 mb-0.5">
                  عدد الأصناف
                </p>
                <p className="font-black text-slate-800 dark:text-white text-sm font-mono">
                  {details.length} صنف
                </p>
              </div>
              {discountTotal > 0 && (
                <div>
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 mb-0.5">
                    إجمالي الخصم
                  </p>
                  <p className="font-black text-rose-600 dark:text-rose-400 text-sm font-mono">
                    -{formatDZD(discountTotal)}
                  </p>
                </div>
              )}
              <div>
                <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 mb-0.5">
                  الربح الصافي المقدر
                </p>
                <p
                  className={`font-black text-sm font-mono ${
                    totalProfit >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {totalProfit >= 0 ? `+${formatDZD(totalProfit)}` : formatDZD(totalProfit)}
                </p>
              </div>
            </div>

            <div className="text-left bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 px-4 py-2 rounded-xl">
              <p className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mb-0.5">
                المبلغ النهائي للفاتورة
              </p>
              <h3 className="text-xl font-black text-indigo-900 dark:text-indigo-100 font-mono">
                {formatDZD(totalAmount)}
              </h3>
            </div>
          </div>
        </div>

        {/* Printable Thermal Receipt Area (80mm width) */}
        <div className="hidden print:block print:w-[80mm] print:mx-auto print:p-2 print:text-black print:bg-white print-area">
          <div className="text-center pb-3 border-b-2 border-dashed border-slate-400 mb-3">
            <h1 className="text-xl font-black mb-1">{storeName}</h1>
            {storeAddress && <p className="text-[11px] text-slate-600">{storeAddress}</p>}
            {storePhone && <p className="text-[11px] text-slate-600">{storePhone}</p>}
            {taxId && <p className="text-[10px] text-slate-500">NIF: {taxId}</p>}
            <p className="text-xs font-bold mt-1">
              {isReturn ? 'إيصال إرجاع بضاعة' : 'فاتورة مبيعات نقدية'}
            </p>
          </div>

          <div className="text-[11px] space-y-1 mb-3 border-b border-dashed border-slate-300 pb-2">
            <div className="flex justify-between">
              <span className="font-bold">رقم الفاتورة:</span>
              <span className="font-mono">{document.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold">التاريخ:</span>
              <span dir="ltr">
                {new Date(document.date).toLocaleString('ar-DZ', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold">الكاشير:</span>
              <span>{document.cashier || 'الإدارة'}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold">الزبون:</span>
              <span>{document.customerName || 'زبون عام'}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-bold">طريقة الدفع:</span>
              <span>{paymentBadge.label}</span>
            </div>
          </div>

          <table className="w-full text-[11px] mb-3">
            <thead>
              <tr className="border-b border-black text-right">
                <th className="py-1">الصنف</th>
                <th className="py-1 text-center">الكمية</th>
                <th className="py-1 text-left">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {details.map((item, idx) => (
                <tr key={idx}>
                  <td className="py-1 font-bold">{item.name || item.productName}</td>
                  <td className="py-1 text-center">
                    {Math.abs(Number(item.returnQty ?? item.qty ?? 1))}
                  </td>
                  <td className="py-1 text-left font-bold font-mono">
                    {formatDZD(calculateItemMetrics(item).lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="border-t-2 border-dashed border-black pt-2 space-y-1 text-xs">
            {discountTotal > 0 && (
              <div className="flex justify-between">
                <span>الخصم:</span>
                <span className="font-mono">-{formatDZD(discountTotal)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-black pt-1 border-t border-slate-200">
              <span>المجموع الكلي:</span>
              <span className="font-mono">{formatDZD(totalAmount)}</span>
            </div>
          </div>

          <div className="text-center pt-4 mt-3 border-t border-dashed border-slate-300 text-[10px] text-slate-600">
            <p className="font-bold">شكراً لزيارتكم!</p>
            <p>{invoiceFooter || 'سعداء بخدمتكم دائماً في متجرنا'}</p>
          </div>
        </div>

        {/* Footer Actions - Screen Only */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              type="button"
              className="px-5 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors flex items-center gap-2 shadow-sm text-xs"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة الفاتورة</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {voidError && (
              <div
                role="alert"
                className="w-full mb-1 px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold"
              >
                {voidError}
              </div>
            )}
            {!isReturn && !isCancelled && onRefund && showVoidPinPrompt && (
              <div className="flex items-center gap-2 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-1.5">
                <input
                  type="password"
                  value={voidPin}
                  onChange={e => {
                    setVoidPin(e.target.value);
                    if (voidError) setVoidError(null);
                  }}
                  placeholder="أدخل رمز المشرف (PIN)"
                  aria-label="رمز المشرف لإلغاء الفاتورة"
                  dir="ltr"
                  disabled={isRefunding}
                  className="w-36 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-700 text-xs font-mono text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={isRefunding || !voidPin.trim()}
                  onClick={async () => {
                    const pin = voidPin.trim();
                    if (!pin) return;
                    await handleConfirmRefund(pin);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isRefunding ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>جارٍ الإلغاء...</span>
                    </>
                  ) : (
                    <span>تأكيد الإلغاء</span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isRefunding}
                  onClick={() => {
                    setShowVoidPinPrompt(false);
                    setVoidPin('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-600 disabled:opacity-50"
                >
                  تراجع
                </button>
              </div>
            )}

            {!isReturn && !isCancelled && onRefund && !showVoidPinPrompt && (
              <button
                type="button"
                disabled={isRefunding}
                onClick={async () => {
                  if (requirePinForVoid) {
                    setShowVoidPinPrompt(true);
                    return;
                  }
                  if (
                    await notify.confirm(
                      'هل أنت متأكد من رغبتك في إرجاع هذه الفاتورة بالكامل؟ سيتم إعادة المنتجات للمخزون.'
                    )
                  ) {
                    await handleConfirmRefund();
                  }
                }}
                className="px-5 py-2.5 rounded-xl font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 transition-colors flex items-center gap-2 shadow-sm text-xs disabled:opacity-50"
              >
                {isRefunding ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جارٍ إلغاء الفاتورة...</span>
                  </>
                ) : (
                  <>
                    <CornerDownLeft className="w-4 h-4" />
                    <span>إرجاع الفاتورة بالكامل</span>
                  </>
                )}
              </button>
            )}

            <button
              onClick={handleClose}
              type="button"
              className="px-6 py-2.5 rounded-xl font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors text-xs"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
