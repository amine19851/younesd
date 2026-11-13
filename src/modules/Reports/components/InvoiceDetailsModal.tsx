import { notify } from '../../../shared/notify';
import React, { useState, useEffect } from 'react';
import { formatDZD } from '../../../shared/utils/format';
import {
  X,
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
} from 'lucide-react';
import type { ErpDocument, Product } from '../../../shared/types';
import { useStore, type AppState } from '../../../store/useStore';
import toast from 'react-hot-toast';

type InvoiceDetailItem = {
  id?: string | number;
  name?: string;
  qty?: number;
  price?: number;
  cost?: number;
  discount?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export interface InvoiceDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ErpDocument | null;
  onRefund?: (doc: ErpDocument) => void;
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
  const [copiedId, setCopiedId] = useState(false);

  const documentId = document?.id;
  useEffect(() => {
    if (!isOpen || !autoPrint || !documentId) return;
    const timer = window.setTimeout(() => {
      window.print();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen, autoPrint, documentId]);

  if (!isOpen || !document) return null;

  // Parse Metadata for extra info
  let meta: unknown = {};
  try {
    meta =
      typeof document.metadata === 'string'
        ? JSON.parse(document.metadata)
        : document.metadata || {};
  } catch {
    meta = {};
  }

  // Parse Details for cart items
  let details: InvoiceDetailItem[] = [];
  try {
    const parsedDetails =
      typeof document.details === 'string' ? JSON.parse(document.details) : document.details || [];
    details = Array.isArray(parsedDetails) ? (parsedDetails as InvoiceDetailItem[]) : [];
  } catch {
    details = [];
  }

  const isReturn = document.type === 'return';
  const isCancelled =
    document.status === 'ملغاة' || document.status === 'cancelled' || document.isVoided === true;

  const metaRecord = isRecord(meta) ? meta : {};
  const paymentMethod =
    typeof metaRecord.paymentMethod === 'string' ? metaRecord.paymentMethod : 'cash';
  const customerPhone =
    typeof metaRecord.customerPhone === 'string' ? metaRecord.customerPhone : '';
  const discountTotal =
    typeof metaRecord.discount === 'number'
      ? metaRecord.discount
      : typeof metaRecord.discountTotal === 'number'
        ? metaRecord.discountTotal
        : 0;

  const calculateItemProfit = (item: InvoiceDetailItem) => {
    const product = products.find((p: Product) => p.id === item.id);
    const itemCost = item.cost !== undefined ? Number(item.cost) : undefined;
    const cost = itemCost ?? (product ? Number(product.buyPrice || 0) : 0);
    const hasKnownCost = itemCost !== undefined || (product && product.buyPrice !== undefined);

    const price = Number(item.price || 0);
    const qty = Math.abs(Number(item.qty || 0));
    const profit = (price - cost) * qty;

    return {
      profit,
      hasKnownCost,
      cost,
    };
  };

  // Financial summary
  const totalAmount = Math.abs(Number(document.amount || 0));
  let totalProfit = 0;
  let hasUnknownCostItems = false;

  for (const item of details) {
    const { profit, hasKnownCost } = calculateItemProfit(item);
    totalProfit += profit;
    if (!hasKnownCost) {
      hasUnknownCostItems = true;
    }
  }

  const getPaymentBadge = () => {
    if (paymentMethod === 'card') {
      return {
        label: 'بطاقة بنكية',
        icon: CreditCard,
        bg: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    }
    if (paymentMethod === 'credit') {
      return {
        label: 'بيع بالآجل (دين)',
        icon: History,
        bg: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    }
    return {
      label: 'دفع نقدي',
      icon: Banknote,
      bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  };

  const paymentBadge = getPaymentBadge();
  const PaymentIcon = paymentBadge.icon;

  const handleCopyId = () => {
    navigator.clipboard.writeText(document.id);
    setCopiedId(true);
    toast.success('تم نسخ رقم الفاتورة إلى الحافظة');
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 print:p-0 print:static print:inset-auto print:z-auto print:flex-none print:items-start print:justify-start"
      dir="rtl"
    >
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden print:overflow-visible flex flex-col max-h-[92vh] print:max-h-none border border-slate-200 print:shadow-none print:w-[80mm] print:max-w-none print:rounded-none print:border-none">
        {/* Header - Screen Only */}
        <div
          className={`p-5 text-white flex items-center justify-between no-print ${
            isReturn ? 'bg-rose-600' : isCancelled ? 'bg-slate-700' : 'bg-indigo-600'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/20 rounded-2xl backdrop-blur-sm shadow-inner">
              <Receipt className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="invoice-modal-title" className="text-xl font-black">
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
                      ? 'bg-slate-200 text-slate-800'
                      : isReturn
                        ? 'bg-rose-200 text-rose-900'
                        : 'bg-emerald-400 text-emerald-950'
                  }`}
                >
                  {isCancelled ? 'ملغاة' : isReturn ? 'مرتجع' : 'مكتملة'}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-white/80 text-xs font-mono select-all">{document.id}</span>
                <button
                  onClick={handleCopyId}
                  className="p-1 hover:bg-white/20 rounded-md transition-colors text-white/80 hover:text-white"
                  title="نسخ رقم الفاتورة"
                  type="button"
                >
                  {copiedId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              type="button"
              className="p-2 bg-white/10 hover:bg-white/20 rounded-xl transition-colors text-white flex items-center gap-1.5 text-xs font-bold"
              title="طباعة الفاتورة"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">طباعة</span>
            </button>
            <button
              onClick={onClose}
              type="button"
              className="p-2 hover:bg-white/20 rounded-xl transition-colors text-white"
              title="إغلاق النافذة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Screen View Body */}
        <div className="flex-1 overflow-auto p-6 bg-slate-50 space-y-6 no-print">
          {/* Metadata Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Customer */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                <User className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-slate-400 mb-0.5">العميل / الزبون</p>
                <p className="font-bold text-sm text-slate-800 truncate">
                  {document.customerName || 'زبون عام (كاش)'}
                </p>
                {customerPhone && (
                  <p className="text-[11px] text-slate-500 font-mono" dir="ltr">
                    {customerPhone}
                  </p>
                )}
              </div>
            </div>

            {/* Cashier */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3">
              <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 mb-0.5">الكاشير / الموظف</p>
                <p className="font-bold text-sm text-slate-800">{document.cashier || 'Admin'}</p>
                <p className="text-[11px] text-slate-500">نقطة البيع الرئيسية</p>
              </div>
            </div>

            {/* Payment Method */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3">
              <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl">
                <PaymentIcon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 mb-0.5">طريقة السداد</p>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold border ${paymentBadge.bg}`}
                >
                  {paymentBadge.label}
                </span>
              </div>
            </div>

            {/* Date & Time */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-3">
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-slate-400 mb-0.5">تاريخ ووقت المعاملة</p>
                <p className="font-bold text-xs text-slate-700 text-right" dir="ltr">
                  {new Date(document.date).toLocaleString('ar-DZ', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </p>
              </div>
            </div>
          </div>

          {/* Sold Items Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between">
              <h3 className="font-black text-sm text-slate-800 flex items-center gap-2">
                <span>الأصناف المسجلة</span>
                <span className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded-full text-xs font-bold">
                  {details.length}
                </span>
              </h3>
              {hasUnknownCostItems && (
                <div className="flex items-center gap-1.5 text-xs text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>توجد بنود بدون سعر تكلفة مسجل (الربح تقديري)</span>
                </div>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50/50 text-slate-500 font-bold border-b border-slate-100 text-xs">
                  <tr>
                    <th className="px-4 py-3 w-12 text-center">#</th>
                    <th className="px-4 py-3">اسم المنتج</th>
                    <th className="px-4 py-3 text-center">الكمية</th>
                    <th className="px-4 py-3">سعر الوحدة</th>
                    <th className="px-4 py-3">الإجمالي</th>
                    <th className="px-4 py-3 text-emerald-600">الربح الصافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {details.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400 font-bold">
                        لا توجد تفاصيل أصناف مخزنة لهذه المعاملة
                      </td>
                    </tr>
                  ) : (
                    details.map((item: InvoiceDetailItem, idx: number) => {
                      const qty = Math.abs(Number(item.qty || 0));
                      const price = Number(item.price || 0);
                      const lineTotal = qty * price;
                      const { profit, hasKnownCost } = calculateItemProfit(item);

                      return (
                        <tr key={idx} className="hover:bg-slate-50/60 transition-colors">
                          <td className="px-4 py-3 text-center font-mono text-xs text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-800">
                            <p>{item.name || 'منتج غير مسمى'}</p>
                            {item.discount ? (
                              <p className="text-[11px] text-rose-500 font-normal">
                                خصم: {formatDZD(item.discount)}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="inline-block px-2.5 py-1 bg-slate-100 text-slate-700 font-black rounded-lg text-xs">
                              {qty}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 font-medium">
                            {formatDZD(price)}
                          </td>
                          <td className="px-4 py-3 font-black text-slate-900">
                            {formatDZD(lineTotal)}
                          </td>
                          <td className="px-4 py-3 font-bold">
                            {hasKnownCost ? (
                              <span className="text-emerald-600">+{formatDZD(profit)}</span>
                            ) : (
                              <span
                                className="text-slate-400 text-xs font-normal"
                                title="سعر التكلفة غير محدد"
                              >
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
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <p className="text-xs font-bold text-slate-400 mb-0.5">عدد الأصناف</p>
                <p className="font-black text-slate-800 text-base">{details.length} صنف</p>
              </div>
              {discountTotal > 0 && (
                <div>
                  <p className="text-xs font-bold text-slate-400 mb-0.5">إجمالي الخصم</p>
                  <p className="font-black text-rose-600 text-base">-{formatDZD(discountTotal)}</p>
                </div>
              )}
              <div>
                <p className="text-xs font-bold text-slate-400 mb-0.5">الربح الصافي المقدر</p>
                <p className="font-black text-emerald-600 text-base">+{formatDZD(totalProfit)}</p>
              </div>
            </div>

            <div className="text-left bg-indigo-50/70 border border-indigo-100 px-5 py-3 rounded-2xl">
              <p className="text-xs font-bold text-indigo-700 mb-0.5">المبلغ النهائي للفاتورة</p>
              <h3 className="text-2xl font-black text-indigo-900">{formatDZD(totalAmount)}</h3>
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
              <span>{document.cashier || 'Admin'}</span>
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
                  <td className="py-1 font-bold">{item.name}</td>
                  <td className="py-1 text-center">{Math.abs(Number(item.qty || 1))}</td>
                  <td className="py-1 text-left font-bold font-mono">
                    {formatDZD(Math.abs(Number(item.qty || 1)) * Number(item.price || 0))}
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
        <div className="p-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              type="button"
              className="px-5 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors flex items-center gap-2 shadow-sm"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة الفاتورة</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {!isReturn && !isCancelled && onRefund && (
              <button
                type="button"
                onClick={async () => {
                  if (
                    await notify.confirm(
                      'هل أنت متأكد من رغبتك في إرجاع هذه الفاتورة بالكامل؟ سيتم إعادة المنتجات للمخزون.'
                    )
                  ) {
                    onRefund(document);
                  }
                }}
                className="px-5 py-2.5 rounded-xl font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors flex items-center gap-2 shadow-sm"
              >
                <CornerDownLeft className="w-4 h-4" />
                <span>إرجاع الفاتورة بالكامل</span>
              </button>
            )}

            <button
              onClick={onClose}
              type="button"
              className="px-6 py-2.5 rounded-xl font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
