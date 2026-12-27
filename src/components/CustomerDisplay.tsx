import React, { useEffect, useState } from 'react';
import { ShoppingCart, ShoppingBag, Wifi, Monitor } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../shared/utils/format';
import {
  subscribeToCustomerDisplay,
  type CustomerDisplayPayload,
  type DisplayCartItem,
  type ConnectionStatus,
} from '../shared/utils/customerDisplaySocket';

export default function CustomerDisplay() {
  const [cartState, setCartState] = useState<CustomerDisplayPayload>({
    cart: [],
    total: 0,
    isReturnMode: false,
    discount: 0,
  });
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');

  useEffect(() => {
    const unsubscribe = subscribeToCustomerDisplay(
      data => setCartState(data),
      status => setConnectionStatus(status)
    );
    return () => unsubscribe();
  }, []);

  const {
    cart,
    total,
    isReturnMode,
    isExchangeCart = false,
    exchangeSummary,
    lastCompletedSale = null,
    discount,
  } = cartState;
  const isPureReturn = cart.length > 0 && cart.every(it => it.qty < 0);
  const effectiveReturn = isPureReturn || (!isExchangeCart && isReturnMode);

  return (
    <div
      className="h-screen w-screen bg-slate-50 dark:bg-slate-950 flex overflow-hidden font-sans select-none relative"
      dir="rtl"
    >
      {/* 🟢 شارة حالة الاتصال (Status Badge) */}
      <div className="absolute top-4 left-4 z-30 flex items-center gap-2 bg-slate-900/70 backdrop-blur-md px-3.5 py-1.5 rounded-full text-xs font-bold text-white shadow-lg border border-white/10 transition-all">
        {connectionStatus === 'connected_lan' ? (
          <>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-emerald-100">متصل بالشبكة (Wi-Fi)</span>
          </>
        ) : connectionStatus === 'connected_local' ? (
          <>
            <span className="w-2.5 h-2.5 rounded-full bg-blue-400" />
            <Monitor className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-blue-100">شاشة محلية</span>
          </>
        ) : connectionStatus === 'disconnected' ? (
          <>
            <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
            <span className="text-rose-100">انقطع الاتصال — جاري إعادة المحاولة...</span>
          </>
        ) : (
          <>
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
            <span className="text-amber-100">جارٍ الاتصال...</span>
          </>
        )}
      </div>
      {/* 🌟 القسم الأيمن: الإعلانات أو العروض (70%) */}
      <div className="flex-[7] bg-indigo-900 relative flex flex-col items-center justify-center overflow-hidden">
        {/* خلفية جمالية */}
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-900 via-indigo-800 to-indigo-900 opacity-80" />
        <div
          className="absolute inset-0 opacity-10"
          style={{
            backgroundImage: 'radial-gradient(circle at 2px 2px, white 1px, transparent 0)',
            backgroundSize: '40px 40px',
          }}
        />

        <div className="relative z-10 text-center text-white p-12">
          <div className="w-48 h-48 bg-white/10 backdrop-blur-md rounded-full flex items-center justify-center mx-auto mb-10 shadow-[0_0_80px_rgba(255,255,255,0.1)]">
            <ShoppingBag className="w-24 h-24 text-indigo-200" />
          </div>
          <h1 className="text-6xl font-black mb-6 text-transparent bg-clip-text bg-gradient-to-r from-white to-indigo-200">
            مرحباً بك في {cartState.storeName || 'سوبر ماركت المستقبل'}
          </h1>
          <p className="text-2xl font-bold text-indigo-200/80 max-w-2xl mx-auto leading-relaxed">
            نسعد بخدمتكم. نقدم لكم أفضل المنتجات بأفضل الأسعار.
          </p>
        </div>
      </div>

      {/* 🛒 القسم الأيسر: تفاصيل السلة (30%) */}
      <div className="flex-[3] bg-white dark:bg-slate-900 flex flex-col shadow-[-20px_0_50px_rgba(0,0,0,0.05)] z-20">
        {/* رأس السلة */}
        <div
          className={`p-6 border-b ${
            isExchangeCart
              ? 'bg-cyan-50 dark:bg-cyan-950/40 border-cyan-100 dark:border-cyan-900'
              : effectiveReturn
                ? 'bg-red-50 dark:bg-red-950/40 border-red-100 dark:border-red-900'
                : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800'
          }`}
        >
          <h2
            className={`text-2xl font-black flex items-center gap-3 ${
              isExchangeCart
                ? 'text-cyan-800 dark:text-cyan-300'
                : effectiveReturn
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-slate-800 dark:text-slate-100'
            }`}
          >
            <ShoppingCart className="w-8 h-8" />
            {isExchangeCart ? 'عملية استبدال' : effectiveReturn ? 'عملية إرجاع' : 'مشترياتك'}
          </h2>
        </div>

        {/* قائمة المشتريات */}
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50 dark:bg-slate-950/50">
          <AnimatePresence>
            {cart.length === 0 ? (
              lastCompletedSale ? (
                <motion.div
                  key={`completed-${lastCompletedSale.timestamp}`}
                  data-testid="customer-display-last-sale"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="h-full flex flex-col items-center justify-center p-4"
                >
                  <div className="w-full rounded-3xl bg-white dark:bg-slate-800 border-2 border-emerald-200 dark:border-emerald-800 shadow-lg p-6 text-center space-y-4">
                    <div className="text-xs font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      {lastCompletedSale.documentType === 'exchange'
                        ? 'تمت عملية الاستبدال بنجاح'
                        : lastCompletedSale.documentType === 'return'
                          ? 'تمت عملية الإرجاع بنجاح'
                          : 'شكراً لزيارتكم — تمت الفاتورة بنجاح'}
                    </div>
                    <div className="space-y-2 border-y border-slate-100 dark:border-slate-700 py-3">
                      <div className="flex items-center justify-between text-sm font-bold text-slate-500 dark:text-slate-400">
                        <span>المجموع:</span>
                        <span
                          className="font-sans tabular-nums text-slate-900 dark:text-white font-black text-lg"
                          dir="ltr"
                        >
                          {formatDZD(lastCompletedSale.totalDzd)}
                        </span>
                      </div>
                      {lastCompletedSale.paidDzd > 0 && (
                        <div className="flex items-center justify-between text-sm font-bold text-slate-500 dark:text-slate-400">
                          <span>المدفوع:</span>
                          <span
                            className="font-sans tabular-nums text-slate-800 dark:text-slate-200 font-black text-base"
                            dir="ltr"
                          >
                            {formatDZD(lastCompletedSale.paidDzd)}
                          </span>
                        </div>
                      )}
                    </div>
                    {lastCompletedSale.changeDueDzd > 0 && (
                      <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-4">
                        <div className="text-xs font-black text-emerald-700 dark:text-emerald-300 mb-1">
                          الصرف المتبقي (Rendu)
                        </div>
                        <div
                          className="text-4xl font-black font-sans tabular-nums text-emerald-600 dark:text-emerald-400"
                          dir="ltr"
                        >
                          {formatDZD(lastCompletedSale.changeDueDzd)}
                        </div>
                      </div>
                    )}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="h-full flex flex-col items-center justify-center text-slate-400"
                >
                  <ShoppingBag className="w-20 h-20 mb-4 opacity-20" />
                  <p className="text-xl font-bold">السلة فارغة حالياً</p>
                </motion.div>
              )
            ) : (
              cart.map((item: DisplayCartItem) => {
                const isNegItem = item.qty < 0;
                const absQty = Math.abs(item.qty);
                return (
                  <motion.div
                    key={item.cartItemId}
                    layout
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    className={`p-4 rounded-2xl shadow-sm border mb-3 flex justify-between items-center ${
                      isNegItem
                        ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                        : 'bg-white dark:bg-slate-800 border-slate-100 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex-1 pr-2 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100 line-clamp-2">
                          {item.name}
                        </h3>
                        {isNegItem && (
                          <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-700 shrink-0">
                            مرتجع
                          </span>
                        )}
                      </div>
                      <div
                        className="text-slate-500 dark:text-slate-400 font-bold mt-1 text-sm font-sans tabular-nums"
                        dir="ltr"
                      >
                        {formatDZD(item.price)} × {item.isScale ? absQty.toFixed(3) : absQty}
                      </div>
                    </div>
                    <div
                      dir="ltr"
                      className={`font-black text-xl font-sans tabular-nums px-3 py-1.5 rounded-xl border shrink-0 ${
                        isNegItem
                          ? 'text-rose-700 dark:text-rose-300 bg-rose-100/80 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800'
                          : 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border-indigo-100 dark:border-indigo-800'
                      }`}
                    >
                      {isNegItem ? '-' : ''}
                      {formatDZD(Math.abs(item.price * item.qty))}
                    </div>
                  </motion.div>
                );
              })
            )}
          </AnimatePresence>
        </div>

        {/* الإجمالي */}
        <div
          className={`p-8 border-t border-slate-100 dark:border-slate-800 shadow-[0_-10px_30px_rgba(0,0,0,0.03)] ${
            isExchangeCart
              ? 'bg-cyan-50/70 dark:bg-cyan-950/30'
              : effectiveReturn
                ? 'bg-red-50/80 dark:bg-red-950/30'
                : 'bg-gradient-to-t from-slate-50 to-white dark:from-slate-900 dark:to-slate-900'
          }`}
        >
          {isExchangeCart && exchangeSummary && (
            <div className="mb-4 space-y-1.5 text-sm font-bold border-b border-cyan-200/70 dark:border-cyan-800/70 pb-3">
              <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                <span>إجمالي البديل:</span>
                <span className="font-sans tabular-nums" dir="ltr">
                  +{formatDZD(exchangeSummary.saleTotal)}
                </span>
              </div>
              <div className="flex justify-between text-rose-700 dark:text-rose-300">
                <span>إجمالي المرتجع:</span>
                <span className="font-sans tabular-nums" dir="ltr">
                  -{formatDZD(exchangeSummary.returnTotal)}
                </span>
              </div>
            </div>
          )}
          {discount > 0 && (
            <div className="flex justify-between items-center mb-4 text-emerald-600 dark:text-emerald-400 font-bold text-lg">
              <span>قيمة الخصم:</span>
              <span className="font-sans tabular-nums" dir="ltr">
                - {formatDZD(discount)}
              </span>
            </div>
          )}
          <div className="flex justify-between items-end">
            <span
              className={`text-2xl font-black ${
                isExchangeCart
                  ? 'text-cyan-800 dark:text-cyan-300'
                  : effectiveReturn
                    ? 'text-red-800 dark:text-red-400'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {isExchangeCart
                ? total < 0
                  ? 'صافي مسترد للزبون:'
                  : total === 0
                    ? 'استبدال متكافئ:'
                    : 'صافي الفرق للدفع:'
                : effectiveReturn
                  ? 'المبلغ المسترجع:'
                  : 'المجموع الكلي:'}
            </span>
            <div className="text-right">
              <span
                className={`text-6xl font-black font-sans tabular-nums tracking-tighter ${
                  effectiveReturn || (isExchangeCart && total < 0)
                    ? 'text-red-600 dark:text-red-400'
                    : isExchangeCart
                      ? 'text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-800 dark:text-slate-100'
                }`}
              >
                {formatDZD(Math.abs(total))}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
