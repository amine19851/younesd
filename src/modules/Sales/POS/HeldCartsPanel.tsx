import React, { useEffect, useState } from 'react';
import { CartsAPI, type SuspendedCartSummary } from '../../../api/client';

type HeldCartsPanelProps = {
  isOpen: boolean;
  onClose: () => void;
  onResume: (cart: SuspendedCartSummary) => void;
};

export default function HeldCartsPanel({ isOpen, onClose, onResume }: HeldCartsPanelProps) {
  const [carts, setCarts] = useState<SuspendedCartSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    CartsAPI.listSuspended()
      .then(res => {
        if (!res?.ok) {
          setError('تعذر جلب السلات المعلقة');
          return;
        }
        setCarts(res.carts ?? []);
      })
      .catch(() => setError('تعذر الاتصال بالسيرفر'))
      .finally(() => setLoading(false));
  }, [isOpen]);

  const handleResume = async (cart: SuspendedCartSummary) => {
    const res = await CartsAPI.resume(cart.id);
    if (!res?.ok) {
      alert(
        res?.code === 'ALREADY_RESOLVED'
          ? 'تم استئناف أو إلغاء هذه السلة مسبقاً من جهاز آخر'
          : 'تعذر استئناف السلة'
      );
      setCarts(prev => prev.filter(c => c.id !== cart.id));
      return;
    }
    onResume(res.cart ?? cart);
    onClose();
  };

  const handleCancel = async (cartId: string) => {
    if (!window.confirm('هل تريد إلغاء هذه السلة المعلقة نهائياً؟')) return;
    const res = await CartsAPI.cancel(cartId);
    if (res?.ok) setCarts(prev => prev.filter(c => c.id !== cartId));
  };

  if (!isOpen) return null;

  return (
    <div dir="rtl" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-neutral-900 p-5 text-white shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">السلات المعلقة</h2>
          <button onClick={onClose} className="text-neutral-400 hover:text-white">
            ✕
          </button>
        </div>

        {loading ? <p className="text-neutral-400">جارٍ التحميل...</p> : null}
        {error ? <p className="text-red-400">{error}</p> : null}
        {!loading && carts.length === 0 ? (
          <p className="text-neutral-400">لا توجد سلات معلقة حالياً.</p>
        ) : null}

        <div className="max-h-96 space-y-2 overflow-y-auto">
          {carts.map(cart => {
            const totalCents = cart.cart.reduce(
              (sum, item) => sum + item.qty * item.unitPriceCents,
              0
            );
            return (
              <div
                key={cart.id}
                className="flex items-center justify-between rounded-lg bg-neutral-800 p-3"
              >
                <div>
                  <p className="font-semibold">
                    {cart.cart.length} صنف — {(totalCents / 100).toFixed(2)} دج
                  </p>
                  <p className="text-xs text-neutral-400">
                    {new Date(cart.createdAt).toLocaleTimeString('ar-DZ')}
                    {cart.note ? ` — ${cart.note}` : ''}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleResume(cart)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold"
                  >
                    استئناف
                  </button>
                  <button
                    onClick={() => handleCancel(cart.id)}
                    className="rounded-lg bg-red-600/80 px-3 py-1.5 text-sm font-bold"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
