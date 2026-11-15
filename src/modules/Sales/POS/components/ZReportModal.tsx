import React, { useRef, useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import { useStore } from '../../../../store/useStore';
import { escapeHtml } from '../../../../shared/utils/escapeHtml';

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
  return `${sign}${intPart}.${decPart} د.ج`;
};

const formatDate = (dateStr: string) => {
  return new Intl.DateTimeFormat('fr-DZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(dateStr));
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
            <title>${escapeHtml(storeName)} - تقرير إغلاق الوردية (Z-Report)</title>
            <style>
              body {
                font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
                font-variant-numeric: tabular-nums;
                padding: 16px;
                max-width: 80mm;
                margin: 0 auto;
                color: #000;
                background: #fff;
                direction: rtl;
                font-size: 12px;
                line-height: 1.5;
              }
              .space-y-6 > * + * { margin-top: 14px; }
              .space-y-4 > * + * { margin-top: 10px; }
              .space-y-1 > * + * { margin-top: 4px; }
              .flex { display: flex; }
              .justify-between { justify-content: space-between; }
              .items-center { align-items: center; }
              .text-center { text-align: center; }
              .font-bold, .font-black { font-weight: 700; }
              .border-b, .border-b-2 { border-bottom: 1px dashed #94a3b8; padding-bottom: 8px; }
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
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh] overflow-hidden pos-modal-container">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100 shrink-0">
          <h2 className="text-2xl font-black text-slate-800">تقرير إغلاق الوردية (Z-Report)</h2>
          <button
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:bg-slate-200 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto">
          {/* Printable Area */}
          <div ref={printRef} className="space-y-6">
            {/* Header Info */}
            <div className="text-center space-y-1 mb-6 border-b-2 border-dashed border-slate-200 pb-6">
              <h1 className="text-xl font-bold">{storeName}</h1>
              {storeAddress && <p className="text-xs text-slate-500">{storeAddress}</p>}
              {storePhone && <p className="text-xs text-slate-500">{storePhone}</p>}
              <p className="text-sm text-slate-500">تقرير المبيعات والوردية</p>
              <div className="mt-4 text-sm text-slate-600 space-y-1">
                <p>
                  الكاشير: <span className="font-bold">{zReport.cashier}</span>
                </p>
                <p>الوردية: {zReport.shiftId.slice(0, 8).toUpperCase()}</p>
                <p>الفتح: {formatDate(zReport.openedAt)}</p>
                <p>الإغلاق: {formatDate(zReport.closedAt)}</p>
              </div>
            </div>

            {/* Financial Details */}
            <div className="space-y-4">
              <h3 className="font-bold text-slate-800 border-b pb-2">التفاصيل المالية</h3>

              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-500">رصيد الافتتاح (درج الصندوق):</span>
                <span className="font-bold">{formatDZD(zReport.openingCashCents)}</span>
              </div>

              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-500">
                  إجمالي المبيعات ({zReport.salesCount} فاتورة):
                </span>
                <span className="font-bold text-emerald-600">
                  +{formatDZD(zReport.totalSalesCents)}
                </span>
              </div>

              <div className="border-t pt-3 flex justify-between items-center text-sm">
                <span className="text-slate-600 font-bold">المبلغ المتوقع في الصندوق:</span>
                <span className="font-bold text-slate-800 text-lg">
                  {formatDZD(zReport.expectedCashCents)}
                </span>
              </div>
            </div>

            {/* Reconciliation */}
            <div className="bg-slate-50 p-4 rounded-2xl space-y-4 mt-6">
              <h3 className="font-bold text-slate-800">الجرد الفعلي</h3>

              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-500">المبلغ الفعلي المدخل (الصندوق):</span>
                <span className="font-bold">{formatDZD(zReport.closingCashCents)}</span>
              </div>

              <div
                className={`flex justify-between items-center p-3 rounded-xl border-2 ${
                  isShortage
                    ? 'bg-rose-50 border-rose-100 text-rose-700'
                    : isOverage
                      ? 'bg-amber-50 border-amber-100 text-amber-700'
                      : 'bg-emerald-50 border-emerald-100 text-emerald-700'
                }`}
              >
                <span className="font-bold">فارق الصندوق:</span>
                <span className="font-black text-lg">
                  {isShortage ? 'عجز ' : isOverage ? 'زيادة ' : 'مطابق '}(
                  {formatDZD(zReport.cashDiffCents)})
                </span>
              </div>
            </div>

            <div className="text-center text-xs text-slate-400 pt-6">
              <p>نهاية التقرير - تم إغلاق الوردية بنجاح</p>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-6 border-t border-slate-100 bg-slate-50 flex gap-3 rounded-b-3xl">
          <button
            onClick={handlePrint}
            className="flex-1 bg-slate-800 text-white font-bold h-14 rounded-xl flex items-center justify-center gap-2 hover:bg-slate-900 transition-colors"
          >
            <Printer size={20} />
            <span>طباعة التقرير (Print Z-Report)</span>
          </button>
          <button
            onClick={onClose}
            className="px-6 bg-white border border-slate-200 text-slate-700 font-bold h-14 rounded-xl hover:bg-slate-100 transition-colors"
          >
            إنهاء
          </button>
        </div>
      </div>
    </div>
  );
};
