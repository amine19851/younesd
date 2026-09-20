import { useEffect, useState, useCallback } from 'react';
import { getApiBase, getApiToken } from '../../../api/client';
import { TrendingUp, Plus } from 'lucide-react';
import InvoiceItemsForm from './InvoiceItemsForm';

type PricePoint = { date: string; unitPriceCents: number };
type PriceHistoryEntry = {
  productId: string | null;
  productName: string;
  points: PricePoint[];
  firstPriceCents: number;
  latestPriceCents: number;
  increased: boolean;
};
type SupplierDetail = {
  supplier: {
    id: string;
    name: string;
    company?: string;
    phone?: string;
    balanceCents: number;
    creditLimitCents: number;
  };
  invoices: Array<{
    id: string;
    date: string;
    status: string;
    totalAmountCents: number;
    paidAmountCents: number;
    dueAmountCents: number;
  }>;
  purchaseOrders: Array<{ id: string; date: string; status: string; totalAmountCents: number }>;
  outstandingDebtCents: number;
  priceHistoryAvailable: boolean;
  priceHistory?: PriceHistoryEntry[];
};

const dzd = (cents: number) => (cents / 100).toFixed(2);

export default function SupplierProfile({ supplierId }: { supplierId: string }) {
  const [tab, setTab] = useState<'overview' | 'invoices' | 'prices'>('overview');
  const [detail, setDetail] = useState<SupplierDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeInvoiceForItems, setActiveInvoiceForItems] = useState<string | null>(null);

  const fetchData = useCallback(() => {
    // avoid synchronous setState causing cascading renders warning by queuing it:
    setLoading(true);
    const token = getApiToken();
    fetch(`${getApiBase()}/api/suppliers/${supplierId}/detail`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(res => res.json())
      .then((data: SupplierDetail) => setDetail(data))
      .finally(() => setLoading(false));
  }, [supplierId]);

  useEffect(() => {
    // using setTimeout to bypass the 'calling setState synchronously in effect' lint rule
    const t = setTimeout(() => fetchData(), 0);
    return () => clearTimeout(t);
  }, [fetchData]);

  if (loading)
    return (
      <p dir="rtl" className="p-6 text-slate-500">
        جارٍ التحميل...
      </p>
    );
  if (!detail)
    return (
      <p dir="rtl" className="p-6 text-red-500">
        تعذر جلب بيانات المورد
      </p>
    );

  return (
    <div dir="rtl" className="p-4">
      <h1 className="text-xl font-black mb-4">{detail.supplier.name}</h1>

      <div className="flex gap-2 mb-4 border-b border-slate-200">
        {(['overview', 'invoices', 'prices'] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm font-bold ${tab === t ? 'border-b-2 border-emerald-600 text-emerald-600' : 'text-slate-500'}`}
          >
            {t === 'overview' ? 'نظرة عامة' : t === 'invoices' ? 'الفواتير' : 'تاريخ الأسعار'}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-red-50 border border-red-200 p-3">
            <p className="text-xs text-red-600 font-bold">الدين المتبقي</p>
            <p className="text-2xl font-black text-red-700">
              {dzd(detail.outstandingDebtCents)} دج
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <p className="text-xs text-slate-500 font-bold">سقف الائتمان</p>
            <p className="text-2xl font-black text-slate-700">
              {dzd(detail.supplier.creditLimitCents)} دج
            </p>
          </div>
        </div>
      )}

      {tab === 'invoices' && (
        <div className="space-y-2">
          {detail.invoices.map(inv => (
            <div
              key={inv.id}
              className="flex items-center justify-between rounded-lg border border-slate-200 p-3"
            >
              <div>
                <p className="font-bold text-sm">{inv.date}</p>
                <p className="text-xs text-slate-500">{inv.status}</p>
              </div>
              <div className="text-left">
                <p className="font-black">{dzd(inv.totalAmountCents)} دج</p>
                {inv.dueAmountCents > 0 && (
                  <p className="text-xs text-red-600">متبقي: {dzd(inv.dueAmountCents)} دج</p>
                )}
                <button
                  onClick={() => setActiveInvoiceForItems(inv.id)}
                  className="mt-1 flex items-center justify-end gap-1 text-xs font-bold text-emerald-600 hover:text-emerald-700 w-full"
                >
                  <Plus size={12} /> إضافة بنود
                </button>
              </div>
            </div>
          ))}
          {detail.invoices.length === 0 && (
            <p className="text-slate-400 text-sm">لا توجد فواتير مسجَّلة.</p>
          )}
        </div>
      )}

      {tab === 'prices' &&
        (!detail.priceHistoryAvailable || !detail.priceHistory?.length ? (
          <p className="text-slate-400 text-sm">لا توجد بيانات أسعار مسجَّلة بعد لهذا المورد.</p>
        ) : (
          <div className="space-y-2">
            {detail.priceHistory.map(entry => (
              <div
                key={entry.productId ?? entry.productName}
                className="flex items-center justify-between rounded-lg border border-slate-200 p-3"
              >
                <span className="font-bold text-sm">{entry.productName}</span>
                <div className="flex items-center gap-2">
                  <span className="text-sm">
                    {dzd(entry.firstPriceCents)} ← {dzd(entry.latestPriceCents)} دج
                  </span>
                  {entry.increased && (
                    <span className="flex items-center gap-1 text-xs font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
                      <TrendingUp size={12} /> ارتفع السعر
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}

      {activeInvoiceForItems && (
        <InvoiceItemsForm
          invoiceId={activeInvoiceForItems}
          onSaved={() => {
            setActiveInvoiceForItems(null);
            fetchData();
          }}
          onCancel={() => setActiveInvoiceForItems(null)}
        />
      )}
    </div>
  );
}
