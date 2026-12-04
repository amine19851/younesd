import React from 'react';
import { Package, Printer, CheckCircle2, Clock, FileText } from 'lucide-react';
import { Modal } from '../../../../shared/components/Modal';
import { formatDZD } from '../../../../shared/utils/format';
import { EntityAttachmentsSection } from '../../../../shared/components/ocr/EntityAttachmentsSection';
import type {
  PurchaseOrder,
  PurchaseOrderItem,
  SupplierInvoice,
} from '../../../../data/procurementTypes';

interface PurchaseOrderDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: PurchaseOrder | null;
  supplierName: string;
  invoice?: SupplierInvoice | null;
  onConfirmReceipt?: (order: PurchaseOrder) => void;
  onPrint?: (order: PurchaseOrder) => void;
}

export const PurchaseOrderDetailModal: React.FC<PurchaseOrderDetailModalProps> = ({
  isOpen,
  onClose,
  order,
  supplierName,
  invoice,
  onConfirmReceipt,
  onPrint,
}) => {
  if (!order) return null;

  const isReceived = order.status === 'مستلم';
  const attachmentTargets = [
    ...(invoice?.id ? [{ entityType: 'supplier_invoice', entityId: invoice.id }] : []),
    { entityType: 'purchase_order', entityId: order.id },
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-3xl"
      title={
        <div className="flex items-center gap-3 text-slate-800 dark:text-slate-100">
          <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400">
            <Package size={22} />
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-base sm:text-lg">تفاصيل أمر الشراء #{order.id}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              المورد: {supplierName} | التاريخ: {order.date}
            </span>
          </div>
        </div>
      }
    >
      <div className="flex flex-col flex-1 min-h-0">
        <div className="p-5 sm:p-6 space-y-5 flex-1 overflow-y-auto custom-scrollbar">
          {/* بطاقات البيانات الأساسية */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-400 dark:text-slate-400 block mb-1">
                المورد
              </span>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 line-clamp-1">
                {supplierName}
              </span>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-400 dark:text-slate-400 block mb-1">
                تاريخ الإنشاء
              </span>
              <span
                className="text-sm font-bold text-slate-800 dark:text-slate-100 font-mono"
                dir="ltr"
              >
                {order.date}
              </span>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-400 dark:text-slate-400 block mb-1">
                المبلغ الإجمالي
              </span>
              <span className="text-sm font-black text-indigo-600 dark:text-indigo-400 font-mono">
                {formatDZD(order.totalAmount)}
              </span>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3.5 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-slate-400 dark:text-slate-400 block mb-1">
                حالة الاستلام
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold w-fit ${
                  isReceived
                    ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                }`}
              >
                {isReceived ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                {order.status}
              </span>
            </div>
          </div>

          {/* شريط الفاتورة المحاسبية المرتبطة بدفتر الأستاذ */}
          {isReceived && (
            <div className="bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/80 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
                  <FileText size={18} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-indigo-950 dark:text-indigo-200">
                      فاتورة المورد المرتبطة في دفتر الأستاذ:
                    </span>
                    <span className="text-xs font-mono font-black text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-800 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-700">
                      {invoice?.invoiceNumber || `FAC-${order.id}`}
                    </span>
                  </div>
                  <span className="text-[11px] text-indigo-700 dark:text-indigo-300 block mt-0.5 font-medium">
                    المبلغ الإجمالي: {formatDZD(order.totalAmount)} | حالة الفاتورة:{' '}
                    <span className="font-bold">
                      {invoice?.status || 'غير مدفوعة (مستحقة على المتجر)'}
                    </span>
                  </span>
                </div>
              </div>
              <span className="text-[11px] px-2.5 py-1 rounded-lg bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300 font-bold border border-indigo-200/60 dark:border-indigo-700/60">
                مدرجة في ديون المورد
              </span>
            </div>
          )}

          {/* جدول بنود أمر الشراء */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-sm">
            <div className="bg-slate-100/80 dark:bg-slate-800 px-4 py-2.5 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                قائمة الأصناف المطلوبة ({order.items?.length || 0})
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 text-xs border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3 font-bold">#</th>
                    <th className="p-3 font-bold">المنتج / الصنف</th>
                    <th className="p-3 font-bold text-center">الكمية</th>
                    <th className="p-3 font-bold text-left">سعر الوحدة</th>
                    <th className="p-3 font-bold text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-200 font-medium">
                  {!order.items || order.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="p-6 text-center text-slate-400 dark:text-slate-500 text-xs font-bold"
                      >
                        لا توجد أصناف في هذا الأمر
                      </td>
                    </tr>
                  ) : (
                    order.items.map((item: PurchaseOrderItem, idx: number) => (
                      <tr
                        key={item.id || idx}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="p-3 text-xs text-slate-400 dark:text-slate-500 font-mono">
                          {idx + 1}
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-slate-800 dark:text-slate-100 block">
                            {item.productName}
                          </span>
                          {item.barcode && (
                            <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                              [{item.barcode}]
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center font-bold text-slate-800 dark:text-slate-100 font-mono">
                          {item.qty} {item.unit || 'حبة'}
                        </td>
                        <td
                          className="p-3 text-left font-mono text-slate-600 dark:text-slate-300"
                          dir="ltr"
                        >
                          {formatDZD(item.unitPrice)}
                        </td>
                        <td
                          className="p-3 text-left font-bold font-mono text-indigo-700 dark:text-indigo-400"
                          dir="ltr"
                        >
                          {formatDZD(item.total ?? item.unitPrice * item.qty)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* إجمالي الجدول */}
            <div className="bg-slate-50/90 dark:bg-slate-800/90 p-4 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center">
              <span className="font-bold text-slate-700 dark:text-slate-200 text-sm">
                المجموع الكلي لأمر الشراء:
              </span>
              <span className="font-black text-xl text-indigo-700 dark:text-indigo-400 font-mono">
                {formatDZD(order.totalAmount)}
              </span>
            </div>
          </div>

          <EntityAttachmentsSection targets={attachmentTargets} isActive={isOpen} />
        </div>

        {/* أزرار الإجراءات في التذييل */}
        <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2">
            {onPrint && (
              <button
                type="button"
                onClick={() => onPrint(order)}
                className="px-4 py-2 text-xs sm:text-sm font-bold bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 border border-slate-200 dark:border-slate-600 rounded-xl transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
              >
                <Printer size={15} />
                طباعة أمر الشراء
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isReceived && onConfirmReceipt && (
              <button
                type="button"
                onClick={() => onConfirmReceipt(order)}
                className="px-5 py-2.5 text-xs sm:text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all flex items-center gap-1.5 shadow-md shadow-emerald-200 dark:shadow-none active:scale-95"
              >
                <CheckCircle2 size={16} />
                تأكيد الاستلام وتغذية المخزون
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-xs sm:text-sm font-bold bg-slate-200/80 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl transition-all active:scale-95"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
