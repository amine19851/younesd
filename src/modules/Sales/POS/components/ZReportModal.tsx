import React, { useRef, useEffect } from 'react';
import {
  Printer,
  X,
  TrendingUp,
  Wallet,
  Receipt,
  ArrowDownLeft,
  ArrowUpRight,
  Truck,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';
import { useStore } from '../../../../store/useStore';
import { escapeHtml } from '../../../../shared/utils/escapeHtml';
import { notify } from '../../../../shared/notify';
import { exportShiftZReportToCsv } from '../utils/exportShiftZReportCsv';

export interface ZReportBreakdown {
  openingCashCents: number;
  cashSalesCents: number;
  customerPaymentsCents: number;
  cashInEventsCents: number;
  supplierPaymentsCents: number;
  expensesCents: number;
  cashReturnsCents: number;
  expectedCashCents: number;
}

export interface ZReportProfitability {
  revenueCents: number;
  cogsCents: number;
  grossProfitCents: number;
  expensesCents: number;
  netProfitCents: number;
  grossMarginPercent: number;
  netMarginPercent: number;
}

export interface ZReportOversoldItem {
  productId: string | number;
  productName: string;
  totalOversoldQty: number;
  occurrences: number;
  minStockAfter: number;
  hasMissingCost: boolean;
  lastSaleDocId: string;
}

export interface ZReportOversoldSummary {
  oversoldSalesCount: number;
  oversoldItemsCount: number;
  totalOversoldQty: number;
  hasZeroCostOversold: boolean;
  items: ZReportOversoldItem[];
}

export interface ZReportData {
  shiftId: string;
  cashier: string;
  openedAt: string;
  closedAt: string;
  openingCashCents: number;
  closingCashCents: number;
  expectedCashCents: number;
  cashDiffCents: number;
  salesCount: number;
  totalSalesCents: number;
  cashMovementsCents?: number;
  breakdown?: ZReportBreakdown;
  profitability?: ZReportProfitability;
  oversoldSummary?: ZReportOversoldSummary;
}

interface ZReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  zReport: ZReportData | null;
}

// تنسيق آمن للمبالغ المالية بالاعتماد على الأعداد الصحيحة (سنتيمات) حصراً
// لتجنب أخطاء الفاصلة العائمة (IEEE 754) في القيم النقدية.
const formatDZD = (cents: number): string => {
  const abs = Math.abs(cents);
  const sign = cents < 0 ? '-' : '';
  const intPart = Math.floor(abs / 100);
  const decPart = (abs % 100).toString().padStart(2, '0');
  return `${sign}${intPart.toLocaleString('ar-DZ')}.${decPart} دج`;
};

const formatDate = (dateStr: string) => {
  try {
    return new Intl.DateTimeFormat('fr-DZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
};

export const ZReportModal = ({ isOpen, onClose, zReport }: ZReportModalProps) => {
  const printRef = useRef<HTMLDivElement>(null);
  const settings = useStore(state => state.settings);
  const storeName = settings?.storeName?.trim() || 'SuperPOS';
  const storeAddress = settings?.storeAddress?.trim() || '';
  const storePhone = settings?.storePhone?.trim() || '';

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

  if (!isOpen || !zReport) return null;

  const isShortage = zReport.cashDiffCents < 0;
  const isOverage = zReport.cashDiffCents > 0;

  // استخراج أو تجهيز بنود الموازنة
  const b: ZReportBreakdown = zReport.breakdown || {
    openingCashCents: zReport.openingCashCents,
    cashSalesCents: zReport.totalSalesCents,
    customerPaymentsCents: 0,
    cashInEventsCents: 0,
    supplierPaymentsCents: 0,
    expensesCents: 0,
    cashReturnsCents: 0,
    expectedCashCents: zReport.expectedCashCents,
  };

  // استخراج بيانات الربحية الحقيقية إن توفرت من الخادم
  const p: ZReportProfitability | null = zReport.profitability || null;

  const handlePrint = () => {
    if (printRef.current) {
      const printContents = printRef.current.innerHTML;
      const printWin = window.open('', '_blank', 'width=380,height=600');
      if (printWin) {
        printWin.document.write(`
          <!DOCTYPE html>
          <html lang="ar" dir="rtl">
          <head>
            <meta charset="utf-8" />
            <title>${escapeHtml(storeName)} - تقرير إغلاق الوردية والموازنة (Z-Report)</title>
            <style>
              body {
                font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
                font-variant-numeric: tabular-nums;
                padding: 14px;
                max-width: 80mm;
                margin: 0 auto;
                color: #000;
                background: #fff;
                direction: rtl;
                font-size: 11px;
                line-height: 1.4;
              }
              .space-y-6 > * + * { margin-top: 12px; }
              .space-y-4 > * + * { margin-top: 8px; }
              .space-y-2 > * + * { margin-top: 5px; }
              .space-y-1 > * + * { margin-top: 3px; }
              .flex { display: flex; }
              .justify-between { justify-content: space-between; }
              .items-center { align-items: center; }
              .text-center { text-align: center; }
              .font-bold, .font-black { font-weight: 700; }
              .border-b, .border-b-2 { border-bottom: 1px dashed #94a3b8; padding-bottom: 6px; }
              .table-row { display: flex; justify-content: space-between; padding: 2px 0; }
              .highlight-box { border: 1px solid #000; padding: 6px; margin: 8px 0; border-radius: 4px; }
              @media print { body { padding: 0; } }
            </style>
          </head>
          <body>
            ${printContents}
          </body>
          </html>
        `);
        printWin.document.close();
        printWin.focus();
        let closed = false;
        const closePrintWin = () => {
          if (closed) return;
          closed = true;
          try {
            printWin.close();
          } catch {
            // ignore
          }
        };
        try {
          printWin.onafterprint = closePrintWin;
        } catch {
          // ignore if mock window disallows property assignment
        }
        printWin.print();
        setTimeout(closePrintWin, 2000);
      } else {
        notify.error('تعذر فتح نافذة الطباعة — يرجى السماح بالنوافذ المنبثقة من إعدادات المتصفح');
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-3 sm:p-4"
      dir="rtl"
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl w-full max-w-xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden pos-modal-container border border-slate-100 dark:border-slate-800">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shadow-sm">
              <Receipt size={20} />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-800 dark:text-white">
                تقرير إغلاق الوردية (Z-Report)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                موازنة الدرج اليومي وحساب الفائدة الصافية
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 custom-scrollbar text-slate-800 dark:text-slate-100">
          {/* Printable Area */}
          <div ref={printRef} className="space-y-5 print:bg-white print:text-black">
            {/* Store Header Info */}
            <div className="text-center space-y-1 border-b-2 border-dashed border-slate-200 dark:border-slate-700 print:border-black pb-4">
              <h1 className="text-xl font-black text-slate-900 dark:text-white print:text-black">
                {storeName}
              </h1>
              {storeAddress && (
                <p className="text-xs text-slate-500 dark:text-slate-400 print:text-black">
                  {storeAddress}
                </p>
              )}
              {storePhone && (
                <p className="text-xs text-slate-500 dark:text-slate-400 print:text-black">
                  {storePhone}
                </p>
              )}
              <div className="inline-block px-3 py-1 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 print:bg-white print:text-black print:border print:border-black rounded-full text-xs font-bold mt-1">
                تقرير الوردية والحساب اليومي (Z-Report)
              </div>
              <div className="mt-3 text-xs text-slate-600 dark:text-slate-300 print:text-black space-y-0.5 bg-slate-50 dark:bg-slate-800/60 print:bg-white p-3 rounded-xl border border-slate-100 dark:border-slate-700 print:border-black">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 print:text-black">
                    الكاشير:
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-100 print:text-black">
                    {zReport.cashier}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 print:text-black">
                    معرف الوردية:
                  </span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-100 print:text-black">
                    {zReport.shiftId.slice(0, 8).toUpperCase()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 print:text-black">
                    وقت الفتح:
                  </span>
                  <span className="font-bold">{formatDate(zReport.openedAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 print:text-black">
                    وقت الإغلاق:
                  </span>
                  <span className="font-bold">{formatDate(zReport.closedAt)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 print:border-black pt-1 mt-1">
                  <span className="text-slate-500 dark:text-slate-400 print:text-black">
                    عدد الفواتير المنفذة:
                  </span>
                  <span className="font-black text-indigo-600 dark:text-indigo-400 print:text-black">
                    {zReport.salesCount} فاتورة
                  </span>
                </div>
              </div>
            </div>

            {/* بطاقة 1: موازنة صندوق الدرج الحسابية (Réconciliation de Caisse) */}
            <div className="bg-slate-50 dark:bg-slate-800/60 print:bg-white p-4 rounded-2xl border border-slate-200 dark:border-slate-700 print:border-black space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-700 print:border-black pb-2">
                <h3 className="font-black text-sm text-slate-800 dark:text-slate-100 print:text-black flex items-center gap-1.5">
                  <Wallet
                    size={16}
                    className="text-indigo-600 dark:text-indigo-400 print:text-black"
                  />
                  <span>موازنة الدرج النقدي (Réconciliation du Tiroir)</span>
                </h3>
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 print:text-black">
                  حركة النقدية الفعلية
                </span>
              </div>

              <div className="space-y-2 text-xs">
                {/* رصيد الافتتاح */}
                <div className="flex justify-between items-center py-1 border-b border-slate-100 dark:border-slate-700/60 print:border-black">
                  <span className="text-slate-600 dark:text-slate-300 print:text-black font-bold">
                    رصيد البداية (Fond de caisse):
                  </span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100 print:text-black">
                    {formatDZD(b.openingCashCents)}
                  </span>
                </div>

                {/* المبيعات النقدية */}
                <div className="flex justify-between items-center py-1">
                  <span className="text-slate-600 dark:text-slate-300 print:text-black flex items-center gap-1">
                    <ArrowDownLeft
                      size={13}
                      className="text-emerald-600 dark:text-emerald-400 print:text-black"
                    />
                    <span>(+) مبيعات نقدية مقبوضة:</span>
                  </span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 print:text-black">
                    +{formatDZD(b.cashSalesCents)}
                  </span>
                </div>

                {/* سداد ديون الزبائن نقداً */}
                {b.customerPaymentsCents > 0 && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black flex items-center gap-1">
                      <ArrowDownLeft
                        size={13}
                        className="text-emerald-600 dark:text-emerald-400 print:text-black"
                      />
                      <span>(+) تحصيل ديون الزبائن (كريدي):</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 print:text-black">
                      +{formatDZD(b.customerPaymentsCents)}
                    </span>
                  </div>
                )}

                {/* إيداعات نقدية إضافية */}
                {b.cashInEventsCents > 0 && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black flex items-center gap-1">
                      <ArrowDownLeft
                        size={13}
                        className="text-emerald-600 dark:text-emerald-400 print:text-black"
                      />
                      <span>(+) إيداعات نقدية بالصندوق:</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 print:text-black">
                      +{formatDZD(b.cashInEventsCents)}
                    </span>
                  </div>
                )}

                {/* مصاريف ونثريات */}
                {b.expensesCents > 0 && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black flex items-center gap-1">
                      <ArrowUpRight
                        size={13}
                        className="text-rose-500 dark:text-rose-400 print:text-black"
                      />
                      <span>(-) مصاريف ونثريات الصندوق:</span>
                    </span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400 print:text-black">
                      -{formatDZD(b.expensesCents)}
                    </span>
                  </div>
                )}

                {/* دفعات الموردين من الصندوق */}
                {b.supplierPaymentsCents > 0 && (
                  <div className="flex justify-between items-center py-1 bg-amber-50/60 dark:bg-amber-950/30 print:bg-white p-1.5 rounded-lg border border-amber-200/60 dark:border-amber-800/60 print:border-black">
                    <span className="text-amber-900 dark:text-amber-200 print:text-black font-bold flex items-center gap-1">
                      <Truck
                        size={13}
                        className="text-amber-600 dark:text-amber-400 print:text-black"
                      />
                      <span>(-) سحب دفعات الموردين (Décaissements):</span>
                    </span>
                    <span className="font-mono font-black text-amber-800 dark:text-amber-300 print:text-black">
                      -{formatDZD(b.supplierPaymentsCents)}
                    </span>
                  </div>
                )}

                {/* مرجوعات نقدية */}
                {b.cashReturnsCents > 0 && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black flex items-center gap-1">
                      <ArrowUpRight
                        size={13}
                        className="text-rose-500 dark:text-rose-400 print:text-black"
                      />
                      <span>(-) مرجوعات مبيعات نقدية للزبائن:</span>
                    </span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400 print:text-black">
                      -{formatDZD(b.cashReturnsCents)}
                    </span>
                  </div>
                )}

                {/* النقد المتوقع */}
                <div className="border-t-2 border-slate-200 dark:border-slate-700 print:border-black pt-2 flex justify-between items-center">
                  <span className="font-black text-slate-800 dark:text-slate-100 print:text-black">
                    المبلغ النظري المتوقع بالدرج:
                  </span>
                  <span className="font-mono font-black text-slate-900 dark:text-white print:text-black text-sm">
                    {formatDZD(zReport.expectedCashCents)}
                  </span>
                </div>

                {/* النقد الفعلي المدخل */}
                <div className="flex justify-between items-center py-1 bg-white dark:bg-slate-800 print:bg-white p-2 rounded-xl border border-slate-200 dark:border-slate-700 print:border-black">
                  <span className="font-bold text-slate-700 dark:text-slate-200 print:text-black">
                    النقد الفعلي المحسوب (الجرد):
                  </span>
                  <span className="font-mono font-black text-slate-900 dark:text-white print:text-black text-sm">
                    {formatDZD(zReport.closingCashCents)}
                  </span>
                </div>

                {/* شارة الفارق */}
                <div
                  className={`flex justify-between items-center p-3 rounded-xl border print:border-black ${
                    isShortage
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 print:bg-white print:text-black'
                      : isOverage
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 print:bg-white print:text-black'
                        : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 print:bg-white print:text-black'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    {isShortage ? (
                      <AlertCircle
                        size={16}
                        className="text-rose-600 dark:text-rose-400 print:text-black"
                      />
                    ) : (
                      <CheckCircle2
                        size={16}
                        className={
                          isOverage
                            ? 'text-amber-600 dark:text-amber-400 print:text-black'
                            : 'text-emerald-600 dark:text-emerald-400 print:text-black'
                        }
                      />
                    )}
                    <span>
                      {isShortage
                        ? 'عجز في الصندوق'
                        : isOverage
                          ? 'فائض في الصندوق'
                          : 'الصندوق مطابق تماماً'}
                    </span>
                  </div>
                  <span className="font-mono font-black text-base" dir="ltr">
                    {formatDZD(zReport.cashDiffCents)}
                  </span>
                </div>
              </div>
            </div>

            {/* بطاقة 2: الفائدة الصافية لليوم (Bénéfice Net du Jour) */}
            {p ? (
              <div className="bg-gradient-to-br from-indigo-50/80 to-slate-50 dark:from-slate-800/80 dark:to-slate-800/40 print:bg-white p-4 rounded-2xl border border-indigo-100 dark:border-slate-700 print:border-black space-y-3">
                <div className="flex items-center justify-between border-b border-indigo-100 dark:border-slate-700 print:border-black pb-2">
                  <h3 className="font-black text-sm text-indigo-950 dark:text-indigo-200 print:text-black flex items-center gap-1.5">
                    <TrendingUp
                      size={16}
                      className="text-indigo-600 dark:text-indigo-400 print:text-black"
                    />
                    <span>بطاقة الفائدة الصافية (Bénéfice Net)</span>
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/80 print:bg-white text-indigo-800 dark:text-indigo-300 print:text-black print:border print:border-black text-[10px] font-black">
                    هامش صافي: {p.netMarginPercent}%
                  </span>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black">
                      إجمالي المبيعات الصافية (رقم الأعمال):
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 print:text-black">
                      {formatDZD(p.revenueCents)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black">
                      تكلفة البضاعة المباعة (سعر الشراء / COGS):
                    </span>
                    <span className="font-mono font-bold text-slate-600 dark:text-slate-400 print:text-black">
                      -{formatDZD(p.cogsCents)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center py-1 border-t border-indigo-100/70 dark:border-slate-700 print:border-black pt-1.5">
                    <span className="text-indigo-900 dark:text-indigo-300 print:text-black font-bold">
                      مجمل الربح الخام (Marge Brute):
                    </span>
                    <span className="font-mono font-black text-indigo-700 dark:text-indigo-400 print:text-black">
                      +{formatDZD(p.grossProfitCents)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center py-1">
                    <span className="text-slate-600 dark:text-slate-300 print:text-black">
                      مصاريف ونثريات الوردية المدفوعة:
                    </span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400 print:text-black">
                      -{formatDZD(p.expensesCents)}
                    </span>
                  </div>

                  {/* صافي الفائدة النهائي */}
                  <div className="mt-2 p-3 bg-emerald-500 print:bg-white text-white print:text-black print:border-2 print:border-black rounded-xl flex justify-between items-center shadow-md shadow-emerald-500/20 print:shadow-none">
                    <div>
                      <div className="text-[11px] font-bold text-emerald-100 print:text-black">
                        صافي الفائدة النهائي للوردية (Bénéfice Net)
                      </div>
                      <div className="text-xs text-emerald-100 print:text-black">
                        بعد خصم تكلفة السلعة وكافة المصاريف
                      </div>
                    </div>
                    <div
                      className="font-mono font-black text-lg text-white print:text-black"
                      dir="ltr"
                    >
                      {formatDZD(p.netProfitCents)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 dark:bg-slate-800/60 print:bg-white p-4 rounded-2xl border border-slate-200 dark:border-slate-700 print:border-black text-xs text-slate-500 dark:text-slate-400 print:text-black flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp size={16} className="text-slate-400" />
                  <span>بيانات الربحية وتكلفة البضاعة غير متوفرة لهذه الوردية</span>
                </div>
                <span className="text-[11px] font-bold text-slate-400">
                  سعر الشراء غير مسجل لبعض السلع
                </span>
              </div>
            )}

            {zReport.oversoldSummary &&
              (zReport.oversoldSummary.oversoldSalesCount > 0 ||
                zReport.oversoldSummary.items.length > 0) && (
                <div
                  data-testid="zreport-oversold-section"
                  className="bg-amber-50/70 dark:bg-amber-950/30 print:bg-white p-4 rounded-2xl border border-amber-200 dark:border-amber-800 print:border-black space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-200/80 dark:border-amber-800/80 print:border-black">
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 print:text-black font-black text-sm">
                      <AlertTriangle
                        size={16}
                        className="text-amber-600 print:text-black shrink-0"
                      />
                      <span>أصناف بيعت بالسالب خلال الوردية</span>
                    </div>
                    <span className="font-mono text-xs font-black text-amber-800 dark:text-amber-300 print:text-black">
                      {zReport.oversoldSummary.oversoldSalesCount} فاتورة /{' '}
                      {zReport.oversoldSummary.totalOversoldQty} وحدة
                    </span>
                  </div>

                  {zReport.oversoldSummary.hasZeroCostOversold && (
                    <div className="p-2 rounded-lg bg-rose-100/80 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-[11px] font-bold text-rose-800 dark:text-rose-200 print:text-black print:border-black highlight-box">
                      تنبيه: توجد أصناف بيعت بالسالب بتكلفة شراء 0 دج — الأرباح المعروضة تقريبية حتى
                      تسجيل فاتورة الشراء.
                    </div>
                  )}

                  <div className="space-y-2 text-xs">
                    {zReport.oversoldSummary.items.map(item => (
                      <div
                        key={String(item.productId)}
                        className="flex justify-between items-center py-1 border-b border-dashed border-amber-200/70 dark:border-amber-800/50 print:border-black last:border-b-0"
                      >
                        <div className="flex flex-col">
                          <span className="font-bold text-slate-800 dark:text-slate-100 print:text-black">
                            {item.productName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 print:text-black">
                            مرات البيع: {item.occurrences} | أدنى رصيد:{' '}
                            <span dir="ltr" className="font-mono font-bold">
                              {item.minStockAfter}
                            </span>
                            {item.hasMissingCost ? ' | تكلفة 0 دج' : ''}
                          </span>
                        </div>
                        <span
                          className="font-mono font-black text-amber-800 dark:text-amber-300 print:text-black"
                          dir="ltr"
                        >
                          -{item.totalOversoldQty}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            <div className="text-center text-[11px] text-slate-400 dark:text-slate-500 print:text-black pt-3 border-t border-slate-100 dark:border-slate-800 print:border-black">
              <p>تم إغلاق الوردية واعتماد التسوية المحاسبية بنجاح - SuperPOS</p>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 sm:p-5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex gap-3 rounded-b-3xl shrink-0">
          <button
            onClick={handlePrint}
            className="flex-1 bg-slate-900 hover:bg-black dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white font-black h-12 sm:h-13 rounded-2xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg shadow-slate-900/20 text-sm"
          >
            <Printer size={18} />
            <span>طباعة التقرير (Print Z-Report)</span>
          </button>
          <button
            type="button"
            onClick={() => exportShiftZReportToCsv(zReport, storeName)}
            className="px-4 sm:px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-12 sm:h-13 rounded-2xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-emerald-600/20 text-sm"
            title="تصدير تقرير الوردية كملف CSV محاسبي مؤمن"
          >
            <FileSpreadsheet size={18} />
            <span>تصدير CSV</span>
          </button>
          <button
            onClick={onClose}
            className="px-6 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold h-12 sm:h-13 rounded-2xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-all active:scale-[0.98] text-sm"
          >
            إنهاء
          </button>
        </div>
      </div>
    </div>
  );
};
