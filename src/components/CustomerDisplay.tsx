import { logger } from '../shared/utils/logger';
import React, { useEffect, useState } from 'react';
import { ShoppingCart, ShoppingBag } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../shared/utils/format';

type DisplayCartItem = {
  cartItemId: string;
  name: string;
  price: number;
  qty: number;
  isScale?: boolean;
};

export default function CustomerDisplay() {
  const [cartState, setCartState] = useState<{
    cart: DisplayCartItem[];
    total: number;
    isReturnMode: boolean;
    discount: number;
  }>({
    cart: [],
    total: 0,
    isReturnMode: false,
    discount: 0,
  });

  useEffect(() => {
    try {
      const bc = new BroadcastChannel('pos_cart_channel');
      bc.onmessage = event => {
        setCartState(event.data);
      };
      return () => bc.close();
    } catch (e) {
      logger.warn('BroadcastChannel not supported', e);
    }
  }, []);

  const { cart, total, isReturnMode, discount } = cartState;

  return (
    <div
      className="h-screen w-screen bg-slate-50 flex overflow-hidden font-sans select-none"
      dir="rtl"
    >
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
            مرحباً بك في سوبر ماركت المستقبل
          </h1>
          <p className="text-2xl font-bold text-indigo-200/80 max-w-2xl mx-auto leading-relaxed">
            نسعد بخدمتكم. نقدم لكم أفضل المنتجات بأفضل الأسعار.
          </p>
        </div>
      </div>

      {/* 🛒 القسم الأيسر: تفاصيل السلة (30%) */}
      <div className="flex-[3] bg-white flex flex-col shadow-[-20px_0_50px_rgba(0,0,0,0.05)] z-20">
        {/* رأس السلة */}
        <div
          className={`p-6 border-b ${isReturnMode ? 'bg-red-50 border-red-100' : 'bg-white border-slate-100'}`}
        >
          <h2
            className={`text-2xl font-black flex items-center gap-3 ${isReturnMode ? 'text-red-700' : 'text-slate-800'}`}
          >
            <ShoppingCart className="w-8 h-8" />
            {isReturnMode ? 'عملية إرجاع' : 'مشترياتك'}
          </h2>
        </div>

        {/* قائمة المشتريات */}
        <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50">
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
                  className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 mb-3 flex justify-between items-center"
                >
                  <div className="flex-1 pr-2">
                    <h3 className="font-bold text-lg text-slate-800 line-clamp-2">{item.name}</h3>
                    <div className="text-slate-500 font-bold mt-1 text-sm">
                      {formatDZD(item.price)} × {item.isScale ? item.qty.toFixed(3) : item.qty}
                    </div>
                  </div>
                  <div className="font-black text-xl text-indigo-700 bg-indigo-50 px-3 py-1.5 rounded-xl border border-indigo-100 shrink-0">
                    {formatDZD(item.price * item.qty)}
                  </div>
                </motion.div>
              ))
            )}
          </AnimatePresence>
        </div>

        {/* الإجمالي */}
        <div
          className={`p-8 border-t border-slate-100 shadow-[0_-10px_30px_rgba(0,0,0,0.03)] ${isReturnMode ? 'bg-red-50/80' : 'bg-gradient-to-t from-slate-50 to-white'}`}
        >
          {discount > 0 && (
            <div className="flex justify-between items-center mb-4 text-emerald-600 font-bold text-lg">
              <span>قيمة الخصم:</span>
              <span>- {formatDZD(discount)}</span>
            </div>
          )}
          <div className="flex justify-between items-end">
            <span
              className={`text-2xl font-black ${isReturnMode ? 'text-red-800' : 'text-slate-500'}`}
            >
              المجموع الكلي:
            </span>
            <div className="text-right">
              <span
                className={`text-6xl font-black font-digital tracking-tighter ${isReturnMode ? 'text-red-600' : 'text-slate-800'}`}
              >
                {formatDZD(total)}
              </span>
              <span
                className={`text-2xl font-bold ml-2 ${isReturnMode ? 'text-red-600/80' : 'text-slate-400'}`}
              >
                د.ج
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
