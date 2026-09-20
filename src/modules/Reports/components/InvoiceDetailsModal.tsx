import { notify } from '../../../shared/notify';
import React from 'react';
import { formatDZD } from '../../../shared/utils/format';
import { X, Receipt, CornerDownLeft, CreditCard, Banknote, History } from 'lucide-react';
import type { ErpDocument, Product } from '../../../shared/types';
import { useStore, type AppState } from '../../../store/useStore';

type InvoiceDetailItem = {
  id?: string | number;
  name?: string;
  qty?: number;
  price?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

interface InvoiceDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: ErpDocument | null;
  onRefund?: (doc: ErpDocument) => void;
}

export function InvoiceDetailsModal({
  isOpen,
  onClose,
  document,
  onRefund,
}: InvoiceDetailsModalProps) {
  const products = useStore((state: AppState) => state.products) as Product[];

  if (!isOpen || !document) return null;

  // Parse Metadata for extra info
  let meta: unknown = {};
  try {
    meta =
      typeof document.metadata === 'string'
        ? JSON.parse(document.metadata)
        : document.metadata || {};

    // eslint-disable-next-line no-empty
  } catch {}

  // Parse Details for cart items
  let details: InvoiceDetailItem[] = [];
  try {
    const parsedDetails =
      typeof document.details === 'string' ? JSON.parse(document.details) : document.details || [];
    details = Array.isArray(parsedDetails) ? (parsedDetails as InvoiceDetailItem[]) : [];

    // eslint-disable-next-line no-empty
  } catch {}

  const isReturn = document.type === 'return';
  const isCancelled = document.status === 'ملغاة' || document.status === 'cancelled';

  const metaRecord = isRecord(meta) ? meta : {};
  const paymentMethod =
    typeof metaRecord.paymentMethod === 'string' ? metaRecord.paymentMethod : 'cash';

  const calculateItemProfit = (item: InvoiceDetailItem) => {
    const product = products.find((p: Product) => p.id === item.id);
    const cost = product ? Number(product.buyPrice || 0) : 0;
    const price = Number(item.price || 0);
    const qty = Math.abs(Number(item.qty || 0));
    return (price - cost) * qty;
  };

  const getPaymentIcon = () => {
    if (paymentMethod === 'card') return <CreditCard className="w-5 h-5 text-blue-500" />;
    if (paymentMethod === 'credit') return <History className="w-5 h-5 text-amber-500" />;
    return <Banknote className="w-5 h-5 text-emerald-500" />;
  };

  const getPaymentLabel = () => {
    if (paymentMethod === 'card') return 'بطاقة بنكية';
    if (paymentMethod === 'credit') return 'بيع بالآجل (دين)';
    return 'نقدي';
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div
          className={`p-6 text-white flex items-center justify-between ${isReturn ? 'bg-rose-600' : isCancelled ? 'bg-slate-600' : 'bg-indigo-600'}`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl backdrop-blur-sm">
              <Receipt className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold">
                {isReturn ? 'إيصال استرجاع' : isCancelled ? 'فاتورة ملغاة' : 'تفاصيل فاتورة البيع'}
              </h2>
              <p className="text-indigo-100 text-sm opacity-90 font-mono mt-1">{document.id}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/20 rounded-xl transition-colors">
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-6 bg-slate-50">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-indigo-50 rounded-lg">{getPaymentIcon()}</div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">طريقة الدفع</p>
                <p className="font-medium text-slate-800">{getPaymentLabel()}</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-emerald-50 rounded-lg text-emerald-600">
                <Receipt className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">المبلغ الإجمالي</p>
                <p className="font-black text-slate-800">{formatDZD(Number(document.amount))}</p>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center gap-3">
              <div className="p-3 bg-blue-50 rounded-lg text-blue-600">
                <History className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs text-slate-500 font-bold mb-1">تاريخ ووقت المعاملة</p>
                <p className="font-medium text-slate-800 dir-ltr text-right">
                  {new Date(document.date).toLocaleString('ar-DZ')}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
              <h3 className="font-bold text-slate-800">العناصر المباعة ({details.length})</h3>
            </div>
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">المنتج</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200 text-center">
                    الكمية
                  </th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">سعر الوحدة</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200">الإجمالي</th>
                  <th className="px-5 py-3 font-bold border-b border-slate-200 text-emerald-600">
                    الربح الصافي
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {details.map((item: InvoiceDetailItem, idx: number) => {
                  const qty = Math.abs(Number(item.qty || 0));
                  const price = Number(item.price || 0);
                  const total = qty * price;
                  const profit = calculateItemProfit(item);

                  return (
                    <tr key={idx} className="hover:bg-slate-50 transition-colors">
                      <td className="px-5 py-4 font-bold text-slate-800">{item.name}</td>
                      <td className="px-5 py-4 text-center">
                        <span className="bg-slate-100 text-slate-700 px-2 py-1 rounded-md font-bold">
                          {qty}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-slate-600">{formatDZD(price)}</td>
                      <td className="px-5 py-4 font-black text-slate-800">{formatDZD(total)}</td>
                      <td className="px-5 py-4 font-bold text-emerald-600">{formatDZD(profit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-100 bg-white flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-100 transition-colors"
          >
            إغلاق
          </button>

          {!isReturn && !isCancelled && onRefund && (
            <button
              onClick={async () => {
                if (
                  await notify.confirm(
                    'هل أنت متأكد من رغبتك في إرجاع هذه الفاتورة بالكامل؟ سيتم إعادة المنتجات للمخزون.'
                  )
                ) {
                  onRefund(document);
                }
              }}
              className="px-6 py-2.5 rounded-xl font-bold text-white bg-rose-500 hover:bg-rose-600 transition-colors flex items-center gap-2 shadow-sm shadow-rose-500/20"
            >
              <CornerDownLeft className="w-5 h-5" />
              <span>إرجاع الفاتورة بالكامل</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
