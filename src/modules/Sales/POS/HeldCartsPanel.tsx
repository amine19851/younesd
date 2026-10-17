import { notify } from '../../../shared/notify';
import { useEffect, useState } from 'react';
import { CartsAPI } from '../../../api/client';
import { useStore } from '../../../store/useStore';
import type { HeldCart } from '../../../shared/types';
import { toCents, fromCents, addCents, mulCents } from '../../../core/financial/money';
type HeldCartsPanelProps = {
  isOpen: boolean;
  onClose: () => void;
  onResume: (cart: HeldCart) => void;
};

export default function HeldCartsPanel({ isOpen, onClose, onResume }: HeldCartsPanelProps) {
  const heldCarts = useStore(state => state.heldCarts);
  const setHeldCarts = useStore(state => state.setHeldCarts);
  const customers = useStore(state => state.customers);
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
          setError('تعذر التحديث من السيرفر — تُعرض آخر نسخة محفوظة محلياً');
          return;
        }
        const mapped: HeldCart[] = (res.carts ?? []).map(c => ({
          id: c.id,
          timestamp: new Date(c.createdAt).getTime(),
          cart: c.cart,
          customer: c.customerId
            ? (customers.find(cust => cust.id === c.customerId) ?? null)
            : null,
          paymentMethod: undefined,
        }));
        setHeldCarts(mapped); // يستبدل الكاش المحلي كاملاً ويُخزَّن في Dexie تلقائياً عبر الشريحة
      })
      .catch(() => setError('لا يوجد اتصال — تُعرض آخر نسخة محفوظة محلياً (Offline)'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, setHeldCarts]);

  const handleResume = async (cart: HeldCart) => {
    const res = await CartsAPI.resume(String(cart.id));
    if (!res?.ok) {
      notify.error(
        res?.code === 'ALREADY_RESOLVED'
          ? 'تم استئناف أو إلغاء هذه السلة مسبقاً من جهاز آخر'
          : 'تعذر استئناف السلة'
      );
      setHeldCarts(prev => prev.filter(c => c.id !== cart.id));
      return;
    }
    onResume(cart);
    setHeldCarts(prev => prev.filter(c => c.id !== cart.id));
    onClose();
  };

  const handleCancel = async (cartId: HeldCart['id']) => {
    if (!(await notify.confirm('هل تريد إلغاء هذه السلة المعلقة نهائياً؟'))) return;
    const res = await CartsAPI.cancel(String(cartId));
    if (res?.ok) setHeldCarts(prev => prev.filter(c => c.id !== cartId));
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
        {loading ? <p className="text-neutral-400">جارٍ التحديث من السيرفر...</p> : null}
        {error ? <p className="text-amber-400">{error}</p> : null}
        {!loading && heldCarts.length === 0 ? (
          <p className="text-neutral-400">لا توجد سلات معلقة حالياً.</p>
        ) : null}
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {heldCarts.map(cart => {
            const totalCents = cart.cart.reduce(
              (sum, item) => addCents(sum, mulCents(item.qty, toCents(item.price))),
              0
            );
            const total = fromCents(totalCents);
            const customerName =
              cart.customer?.name ||
              (cart.customer?.id ? customers.find(c => c.id === cart.customer?.id)?.name : null);
            return (
              <div
                key={cart.id}
                className="flex items-center justify-between rounded-lg bg-neutral-800 p-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">
                      {cart.cart.length} صنف — {total.toFixed(2)} دج
                    </span>
                    {customerName ? (
                      <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-xs font-medium text-indigo-300">
                        {customerName}
                      </span>
                    ) : (
                      <span className="rounded bg-neutral-700 px-2 py-0.5 text-xs text-neutral-400">
                        زبون عام
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-400">
                    {new Date(cart.timestamp).toLocaleTimeString('ar-DZ', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    —{' '}
                    {new Date(cart.timestamp).toLocaleDateString('ar-DZ', {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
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
