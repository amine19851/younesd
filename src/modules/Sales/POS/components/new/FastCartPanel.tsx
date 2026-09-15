import React from 'react';
import type { CartItem } from '../../../../../shared/types';

interface FastCartPanelProps {
  cart: CartItem[];
  cartTotal: number;
  onPayExact: () => void;
  onPayQuickCash: (amountCents: number) => void;
  onClear: () => void;
  onRemoveItem: (id: string) => void;
}

export const FastCartPanel: React.FC<FastCartPanelProps> = ({
  cart,
  cartTotal,
  onPayExact,
  onPayQuickCash,
  onClear,
  onRemoveItem,
}) => {
  const quickAmounts = [50000, 100000, 200000]; // 500 DA, 1000 DA, 2000 DA in cents

  return (
    <div className="w-80 shrink-0 flex flex-col bg-white dark:bg-neutral-900 border-r border-neutral-200 dark:border-neutral-800 shadow-xl z-10">
      {/* Header */}
      <div className="h-14 flex items-center justify-between px-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
        <h3 className="font-black text-lg">السلة</h3>
        <button
          onClick={onClear}
          className="text-red-500 text-sm font-bold hover:bg-red-50 dark:hover:bg-red-900/20 px-2 py-1 rounded"
        >
          إفراغ
        </button>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {cart.length === 0 ? (
          <div className="h-full flex items-center justify-center text-neutral-400 text-sm">
            السلة فارغة
          </div>
        ) : (
          cart.map((item, idx) => (
            <div
              key={idx}
              className="flex justify-between items-center p-3 bg-neutral-50 dark:bg-neutral-800/50 rounded-lg border border-neutral-100 dark:border-neutral-800"
            >
              <div className="flex-1 min-w-0 pr-2">
                <div className="font-bold text-sm truncate">{item.name}</div>
                <div className="text-xs text-neutral-500 flex gap-2 mt-1">
                  <span>
                    {item.qty} × {(item.price / 100).toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <span className="font-black text-indigo-600 dark:text-indigo-400">
                  {((item.qty * item.price) / 100).toFixed(2)}
                </span>
                <button
                  onClick={() => onRemoveItem(item.cartItemId)}
                  className="text-red-400 hover:text-red-600 text-xs"
                >
                  حذف
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Payment Panel */}
      <div className="p-4 bg-neutral-50 dark:bg-neutral-950 border-t border-neutral-200 dark:border-neutral-800">
        <div className="flex justify-between items-center mb-4">
          <span className="text-sm font-bold text-neutral-500">الإجمالي</span>
          <span className="text-3xl font-black text-emerald-600 dark:text-emerald-400">
            {(cartTotal / 100).toFixed(2)} د.ج
          </span>
        </div>

        <button
          onClick={onPayExact}
          disabled={cart.length === 0}
          className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black text-xl rounded-xl shadow-lg shadow-emerald-500/30 transition-all active:scale-95 mb-3"
        >
          دفع بالضبط
        </button>

        <div className="grid grid-cols-3 gap-2">
          {quickAmounts.map(amt => (
            <button
              key={amt}
              onClick={() => onPayQuickCash(amt)}
              disabled={cart.length === 0}
              className="py-3 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded-lg font-bold text-lg text-neutral-700 dark:text-neutral-200 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-50 transition-all active:scale-95"
            >
              {amt / 100}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
