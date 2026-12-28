import { notify } from '../../../shared/notify';
import { useEffect, useState } from 'react';
import { CartsAPI } from '../../../api/client';
import { useStore } from '../../../store/useStore';
import type { HeldCart, CartItem } from '../../../shared/types';
import { toCents, fromCents, addCents, mulCents, subCents } from '../../../core/financial/money';
import { ChevronDown, ChevronUp, ShoppingBag, User, Clock, Play, Trash2 } from 'lucide-react';

type HeldCartsPanelProps = {
  isOpen: boolean;
  onClose: () => void;
  onBeforeResume?: (cart: HeldCart, mode?: 'replace' | 'merge' | 'hold_and_replace') => boolean;
  onResume: (cart: HeldCart, mode?: 'replace' | 'merge' | 'hold_and_replace') => boolean | void;
  activeCartItemsCount?: number;
};

export default function HeldCartsPanel({
  isOpen,
  onClose,
  onBeforeResume,
  onResume,
  activeCartItemsCount = 0,
}: HeldCartsPanelProps) {
  const heldCarts = useStore(state => state.heldCarts);
  const setHeldCarts = useStore(state => state.setHeldCarts);
  const customers = useStore(state => state.customers);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedCartId, setExpandedCartId] = useState<HeldCart['id'] | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [actioningId, setActioningId] = useState<HeldCart['id'] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNow(Date.now());
      setSelectedIndex(0);
    }
  }, [isOpen]);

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
            ? (customers.find(cust => String(cust.id) === String(c.customerId)) ?? null)
            : null,
          paymentMethod: c.paymentMethod,
          globalDiscount: c.globalDiscount,
          isReturnMode: c.isReturnMode,
          linkedOriginalDocId: c.linkedOriginalDocId ?? null,
          note: c.note,
        }));
        const localOnly = heldCarts.filter(c => String(c.id).startsWith('local_'));
        const seenIds = new Set(mapped.map(m => String(m.id)));
        const preservedLocal = localOnly.filter(c => !seenIds.has(String(c.id)));
        setHeldCarts([...mapped, ...preservedLocal]);
      })
      .catch(() => setError('لا يوجد اتصال — تُعرض آخر نسخة محفوظة محلياً (Offline)'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, setHeldCarts]);

  const executeResume = async (
    cart: HeldCart,
    mode: 'replace' | 'merge' | 'hold_and_replace' = 'replace'
  ) => {
    if (actioningId) return;
    if (onBeforeResume && onBeforeResume(cart, mode) === false) {
      return;
    }
    if (activeCartItemsCount > 0 && mode === 'replace') {
      const confirmed = await notify.confirm(
        'السلة الحالية تحتوي على أصناف. هل تريد استبدالها بالسلة المعلقة؟'
      );
      if (!confirmed) return;
    }

    setActioningId(cart.id);
    try {
      const isLocalCart = String(cart.id).startsWith('local_');
      if (!isLocalCart) {
        try {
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
        } catch {
          // Offline fallback: allow resuming locally cached held cart
        }
      }

      const result =
        mode === 'merge'
          ? onResume(cart, 'merge')
          : mode === 'hold_and_replace'
            ? onResume(cart, 'hold_and_replace')
            : onResume(cart);
      if (result === false) return;
      setHeldCarts(prev => prev.filter(c => c.id !== cart.id));
      onClose();
    } finally {
      setActioningId(null);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (heldCarts.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev + 1) % heldCarts.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => (prev - 1 + heldCarts.length) % heldCarts.length);
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        const target = heldCarts[Math.min(selectedIndex, heldCarts.length - 1)];
        if (target) {
          e.preventDefault();
          void executeResume(target, activeCartItemsCount > 0 ? 'hold_and_replace' : 'replace');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, onClose, heldCarts, selectedIndex, activeCartItemsCount]);

  const handleCancel = async (cartId: HeldCart['id']) => {
    if (actioningId) return;
    if (!(await notify.confirm('هل تريد إلغاء هذه السلة المعلقة نهائياً؟'))) return;
    setActioningId(cartId);
    try {
      const isLocalCart = String(cartId).startsWith('local_');
      if (isLocalCart) {
        setHeldCarts(prev => prev.filter(c => c.id !== cartId));
        return;
      }
      try {
        const res = await CartsAPI.cancel(String(cartId));
        if (res?.ok) setHeldCarts(prev => prev.filter(c => c.id !== cartId));
      } catch {
        setHeldCarts(prev => prev.filter(c => c.id !== cartId));
      }
    } finally {
      setActioningId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      dir="rtl"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-white shadow-2xl">
        <div className="mb-5 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-800 dark:text-white">السلات المعلقة</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                إجمالي السلات المحفوظة: {heldCarts.length}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200 transition-colors"
          >
            ✕
          </button>
        </div>

        {loading ? (
          <p className="text-xs font-bold text-slate-500 mb-3">جارٍ التحديث من السيرفر...</p>
        ) : null}
        {error ? (
          <div className="mb-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-300">
            {error}
          </div>
        ) : null}
        {!loading && heldCarts.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-slate-400 font-bold">لا توجد سلات معلقة حالياً.</p>
          </div>
        ) : null}

        <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
          {heldCarts.map((cart, cartIdx) => {
            const grossTotalCents = cart.cart.reduce(
              (sum, item) => addCents(sum, mulCents(item.qty, toCents(item.price))),
              0
            );
            const discountCents =
              grossTotalCents > 0 &&
              typeof cart.globalDiscount === 'number' &&
              cart.globalDiscount > 0
                ? Math.min(grossTotalCents, toCents(cart.globalDiscount))
                : 0;
            const totalCents =
              discountCents > 0 ? subCents(grossTotalCents, discountCents) : grossTotalCents;
            const total = fromCents(totalCents);
            const customerName =
              cart.customer?.name ||
              (cart.customer?.id ? customers.find(c => c.id === cart.customer?.id)?.name : null);
            const isExpanded = expandedCartId === cart.id;
            const elapsedHours = Math.max(0, (now - cart.timestamp) / (1000 * 60 * 60));
            const isStale = elapsedHours >= 4;

            return (
              <div
                key={cart.id}
                onClick={() => setSelectedIndex(cartIdx)}
                className={`rounded-2xl border p-3.5 transition-all ${
                  cartIdx === selectedIndex
                    ? 'ring-2 ring-[#4f46e5]/40 border-[#4f46e5] bg-indigo-50/40 dark:bg-indigo-950/30'
                    : isStale
                      ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50/40 dark:bg-amber-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 hover:border-indigo-300 dark:hover:border-indigo-700'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="font-black text-sm text-slate-800 dark:text-white">
                        {cart.cart.length} صنف — {total.toFixed(2)} دج
                      </span>
                      {customerName ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800 px-2 py-0.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">
                          <User className="w-3 h-3" />
                          {customerName}
                        </span>
                      ) : (
                        <span className="rounded-lg bg-slate-200/70 dark:bg-slate-700 px-2 py-0.5 text-xs font-bold text-slate-600 dark:text-slate-300">
                          زبون عام
                        </span>
                      )}
                      {String(cart.id).startsWith('local_') && (
                        <span className="rounded-lg bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-bold">
                          محلي (Offline)
                        </span>
                      )}
                      {isStale && (
                        <span
                          data-testid="stale-cart-badge"
                          className="rounded-lg bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 px-2 py-0.5 text-[10px] font-black inline-flex items-center gap-1"
                        >
                          <span>⚠️ معلقة منذ {Math.floor(elapsedHours)} س</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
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
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpandedCartId(isExpanded ? null : cart.id)}
                        className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 font-bold hover:underline"
                      >
                        <span>{isExpanded ? 'إخفاء الأصناف' : 'معاينة الأصناف'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    {activeCartItemsCount > 0 && (
                      <>
                        <button
                          disabled={actioningId === cart.id}
                          onClick={() => executeResume(cart, 'hold_and_replace')}
                          title="تعليق السلة الحالية تلقائياً واستئناف هذه السلة (دون فقدان أي أصناف)"
                          className="inline-flex items-center gap-1 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 px-2.5 py-1.5 text-xs font-black shadow-sm transition-colors"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>تعليق الحالية واستئناف</span>
                        </button>
                        <button
                          disabled={actioningId === cart.id}
                          onClick={() => executeResume(cart, 'merge')}
                          title="دمج أصناف هذه السلة مع السلة الحالية"
                          className="rounded-xl bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-50 disabled:cursor-not-allowed text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 px-2.5 py-1.5 text-xs font-bold transition-colors"
                        >
                          دمج
                        </button>
                      </>
                    )}
                    <button
                      disabled={actioningId === cart.id}
                      onClick={() => executeResume(cart, 'replace')}
                      title={
                        activeCartItemsCount > 0
                          ? 'استبدال السلة الحالية بهذه السلة'
                          : 'استئناف السلة'
                      }
                      className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white px-3 py-1.5 text-xs font-bold shadow-sm transition-colors"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{actioningId === cart.id ? 'جارٍ الاستئناف...' : 'استئناف'}</span>
                    </button>
                    <button
                      disabled={actioningId === cart.id}
                      onClick={() => handleCancel(cart.id)}
                      className="inline-flex items-center gap-1 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-50 disabled:cursor-not-allowed text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 px-2.5 py-1.5 text-xs font-bold transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>إلغاء</span>
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 space-y-1">
                    {cart.cart.map((item: CartItem, idx: number) => (
                      <div
                        key={item.cartItemId || `${item.id}-${idx}`}
                        className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900/60 px-2.5 py-1.5 rounded-lg"
                      >
                        <span className="font-bold truncate max-w-[220px]">{item.name}</span>
                        <span className="font-mono text-slate-500">
                          {item.qty} × {Number(item.price).toFixed(2)} دج
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
