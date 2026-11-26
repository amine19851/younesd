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

  const { cart, total, isReturnMode, discount } = cartState;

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
          className={`p-6 border-b ${isReturnMode ? 'bg-red-50 dark:bg-red-950/40 border-red-100 dark:border-red-900' : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800'}`}
        >
          <h2
            className={`text-2xl font-black flex items-center gap-3 ${isReturnMode ? 'text-red-700 dark:text-red-400' : 'text-slate-800 dark:text-slate-100'}`}
          >
            <ShoppingCart className="w-8 h-8" />
            {isReturnMode ? 'عملية إرجاع' : 'مشترياتك'}
          </h2>
        </div>

        {/* قائمة المشتريات */}
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50 dark:bg-slate-950/50">
          <AnimatePresence>
            {cart.length === 0 ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="h-full flex flex-col items-center justify-center text-slate-400"
              >
                <ShoppingBag className="w-20 h-20 mb-4 opacity-20" />
                <p className="text-xl font-bold">السلة فارغة حالياً</p>
              </motion.div>
            ) : (
              cart.map((item: DisplayCartItem) => (
                <motion.div
                  key={item.cartItemId}
                  layout
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  className="bg-white dark:bg-slate-800 p-4 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 mb-3 flex justify-between items-center"
                >
                  <div className="flex-1 pr-2">
                    <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100 line-clamp-2">
                      {item.name}
                    </h3>
                    <div className="text-slate-500 dark:text-slate-400 font-bold mt-1 text-sm">
                      {formatDZD(item.price)} × {item.isScale ? item.qty.toFixed(3) : item.qty}
                    </div>
                  </div>
                  <div className="font-black text-xl text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 px-3 py-1.5 rounded-xl border border-indigo-100 dark:border-indigo-800 shrink-0">
                    {formatDZD(item.price * item.qty)}
                  </div>
                </motion.div>
              ))
            )}
          </AnimatePresence>
        </div>

        {/* الإجمالي */}
        <div
          className={`p-8 border-t border-slate-100 dark:border-slate-800 shadow-[0_-10px_30px_rgba(0,0,0,0.03)] ${isReturnMode ? 'bg-red-50/80 dark:bg-red-950/30' : 'bg-gradient-to-t from-slate-50 to-white dark:from-slate-900 dark:to-slate-900'}`}
        >
          {discount > 0 && (
            <div className="flex justify-between items-center mb-4 text-emerald-600 dark:text-emerald-400 font-bold text-lg">
              <span>قيمة الخصم:</span>
              <span>- {formatDZD(discount)}</span>
            </div>
          )}
          <div className="flex justify-between items-end">
            <span
              className={`text-2xl font-black ${isReturnMode ? 'text-red-800 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}
            >
              المجموع الكلي:
            </span>
            <div className="text-right">
              <span
                className={`text-6xl font-black font-mono tracking-tighter ${isReturnMode ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-slate-100'}`}
              >
                {formatDZD(total)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
