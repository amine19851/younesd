import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Trash2,
  Plus,
  Minus,
  ShoppingCart,
  UserX,
  Tag,
  Banknote,
  RotateCcw,
  Clock,
  Wallet,
} from 'lucide-react';

import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import Numpad from './Numpad';
import { formatDZDPlain } from '../../../../shared/utils/format';

import { Customer, CartItem } from '../../../../shared/types';

// Color generator for product avatars
const getAvatarColor = (name: string) => {
  const colors = [
    'bg-red-500',
    'bg-blue-500',
    'bg-green-500',
    'bg-yellow-500',
    'bg-purple-500',
    'bg-pink-500',
    'bg-indigo-500',
    'bg-teal-500',
    'bg-orange-500',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
};

interface CartPanelProps {
  cart: CartItem[];
  total: number;
  itemCount: number;
  updateQty: (id: string, qty: number) => void;
  updatePrice: (id: string, price: number) => void;
  removeFromCart: (id: string) => void;
  selectedCustomer: Customer | null;
  onClearCustomer: () => void;
  onOpenCustomerSelect: () => void;
  paymentMethod: 'cash' | 'credit' | 'split';
  setPaymentMethod: (m: 'cash' | 'credit' | 'split') => void;
  onConfirmSale: () => void;
  onOpenCheckout: () => void;
  onOpenHold: () => void;
  clearCart: () => void;
  globalDiscount: number;
  setGlobalDiscount: (val: number) => void;
  activeCartItemId: string | null;
  setActiveCartItemId: (id: string | null) => void;
  onOpenCashflow: () => void;
  reorderCart: (cart: CartItem[]) => void;
  isReturnMode: boolean;
}

// ── Main CartPanel ────────────────────────────────────────────────────────────
export const CartPanel = ({
  cart,
  total,
  itemCount,
  updateQty,
  updatePrice,
  removeFromCart,
  selectedCustomer,
  onClearCustomer,
  onOpenCustomerSelect,
  paymentMethod,
  setPaymentMethod,
  onConfirmSale,
  onOpenCheckout,
  onOpenHold,
  clearCart,
  globalDiscount,
  setGlobalDiscount,

  activeCartItemId,
  setActiveCartItemId,
}: CartPanelProps) => {
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
  const [staticNumpadValue, setStaticNumpadValue] = useState('');
  const [staticNumpadMode, setStaticNumpadMode] = useState<'qty' | 'price'>('qty');
  const [qtyEditItem, setQtyEditItem] = useState<{ id: string; qty: number } | null>(null);
  const [priceEditItem, setPriceEditItem] = useState<{ id: string; price: number } | null>(null);

  return (
    <div className="flex flex-col h-full bg-white relative shadow-lg" dir="rtl">
      {/* Customer Header */}
      <div className="p-3 border-b border-slate-200 bg-slate-50 flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <ShoppingCart size={18} className="text-emerald-600" />
            السلة ({itemCount})
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenHold}
              className="text-xs px-3 py-1.5 rounded-lg bg-orange-100 text-orange-700 font-bold hover:bg-orange-200 transition-colors"
            >
              تعليق
            </button>
            <button
              onClick={clearCart}
              className="text-xs px-3 py-1.5 rounded-lg bg-rose-100 text-rose-700 font-bold hover:bg-rose-200 transition-colors"
            >
              إلغاء
            </button>
          </div>
        </div>

        {selectedCustomer ? (
          <div className="flex items-center justify-between bg-blue-50 px-3 py-2 rounded-lg border border-blue-100">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-blue-500 text-white flex items-center justify-center font-bold text-sm">
                {selectedCustomer.name.charAt(0)}
              </div>
              <div>
                <div className="text-sm font-bold text-blue-900">{selectedCustomer.name}</div>
                {selectedCustomer.phone && (
                  <div className="text-xs text-blue-700">{selectedCustomer.phone}</div>
                )}
              </div>
            </div>
            <button
              onClick={onClearCustomer}
              className="p-1.5 text-blue-400 hover:text-rose-500 rounded-full hover:bg-white transition-colors"
            >
              <UserX size={16} />
            </button>
          </div>
        ) : (
          <button
            onClick={onOpenCustomerSelect}
            className="w-full flex items-center justify-center gap-2 py-2 border-2 border-dashed border-slate-300 rounded-lg text-slate-500 hover:text-emerald-600 hover:border-emerald-300 hover:bg-emerald-50 transition-all text-sm font-bold"
          >
            <Plus size={16} />
            إضافة زبون
          </button>
        )}
      </div>

      {/* Cart Items List */}
      <div className="flex-1 overflow-y-auto bg-slate-50 p-2 space-y-2">
        <AnimatePresence initial={false}>
          {cart.map(item => (
            <motion.div
              data-testid="cart-line"
              key={item.cartItemId}
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95 }}
              onClick={() => setActiveCartItemId(item.cartItemId)}
              className={`flex items-center gap-3 p-3 bg-white border rounded-xl shadow-sm cursor-pointer transition-all ${
                activeCartItemId === item.cartItemId
                  ? 'border-emerald-500 ring-1 ring-emerald-500 shadow-md'
                  : 'border-slate-200 hover:border-emerald-300'
              }`}
              style={{ minHeight: '72px' }}
            >
              {/* Avatar */}
              <div
                className={`flex-shrink-0 w-11 h-11 rounded-full flex items-center justify-center text-white font-bold text-lg shadow-sm ${getAvatarColor(item.name)}`}
              >
                {item.name.charAt(0)}
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="text-base font-bold text-slate-800 truncate">{item.name}</div>
                <div className="flex items-center gap-2 text-sm mt-0.5">
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      setPriceEditItem({ id: item.cartItemId, price: item.price });
                      setStaticNumpadMode('price');
                    }}
                    className="font-semibold text-slate-600 hover:text-emerald-600 px-1 py-0.5 rounded hover:bg-slate-100"
                  >
                    {formatDZDPlain(item.price)}
                  </button>
                  <span className="text-slate-400">×</span>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      setQtyEditItem({ id: item.cartItemId, qty: item.qty });
                      setStaticNumpadMode('qty');
                    }}
                    className="font-bold text-slate-700 hover:text-emerald-600 px-1 py-0.5 rounded hover:bg-slate-100"
                  >
                    {item.qty}
                  </button>
                </div>
              </div>

              {/* Total & Controls */}
              <div className="flex flex-col items-end gap-2">
                <div className="font-extrabold text-slate-900">
                  {formatDZDPlain(item.price * item.qty)}
                </div>
                <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      if (item.qty <= 1) removeFromCart(item.cartItemId);
                      else updateQty(item.cartItemId, item.qty - 1);
                    }}
                    className="w-8 h-8 flex items-center justify-center rounded-md bg-white text-slate-600 shadow-sm hover:text-rose-600 hover:bg-rose-50"
                  >
                    {item.qty <= 1 ? <Trash2 size={16} /> : <Minus size={16} />}
                  </button>
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      updateQty(item.cartItemId, item.qty + 1);
                    }}
                    className="w-8 h-8 flex items-center justify-center rounded-md bg-white text-slate-600 shadow-sm hover:text-emerald-600 hover:bg-emerald-50"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>

        {cart.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3">
            <ShoppingCart size={48} className="opacity-20" />
            <p className="font-medium">السلة فارغة</p>
          </div>
        )}
      </div>

      {/* Totals & Numpad Area */}
      <div className="bg-white border-t border-slate-200 p-3 flex flex-col gap-3 shrink-0 shadow-[0_-10px_20px_rgba(0,0,0,0.03)] z-10">
        {/* Discount & Totals */}
        <div className="flex items-end justify-between">
          <div className="flex flex-col gap-1">
            <button
              onClick={() => setDiscountNumpadOpen(true)}
              className="flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600 transition-colors px-2 py-1 rounded hover:bg-indigo-50 -ml-2"
            >
              <Tag size={14} />
              {globalDiscount > 0 ? `خصم: ${formatDZDPlain(globalDiscount)}` : 'إضافة خصم'}
            </button>
            <div className="text-sm font-semibold text-slate-400">الإجمالي</div>
          </div>
          <div className="text-3xl font-extrabold text-emerald-600 tracking-tight">
            {formatDZDPlain(total)}
          </div>
        </div>

        {/* Big Payment Buttons */}
        <div className="grid grid-cols-4 gap-2 h-16">
          <button
            data-testid="checkout-btn"
            onClick={() => {
              setPaymentMethod('cash');
              onConfirmSale();
            }}
            className={`flex flex-col items-center justify-center rounded-xl font-bold transition-all shadow-sm ${paymentMethod === 'cash' ? 'bg-emerald-500 text-white shadow-emerald-200 ring-2 ring-emerald-500 ring-offset-2' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}
          >
            <Banknote size={20} className="mb-0.5" />
            <span className="text-xs">نقد</span>
          </button>
          <button
            onClick={() => {
              setPaymentMethod('credit');
              onConfirmSale();
            }}
            className={`flex flex-col items-center justify-center rounded-xl font-bold transition-all shadow-sm ${paymentMethod === 'credit' ? 'bg-rose-500 text-white shadow-rose-200 ring-2 ring-rose-500 ring-offset-2' : 'bg-rose-50 text-rose-700 hover:bg-rose-100'}`}
          >
            <Clock size={20} className="mb-0.5" />
            <span className="text-xs">آجل</span>
          </button>
          <button
            onClick={() => {
              setPaymentMethod('split');
              onOpenCheckout();
            }}
            className={`flex flex-col items-center justify-center rounded-xl font-bold transition-all shadow-sm ${paymentMethod === 'split' ? 'bg-indigo-500 text-white shadow-indigo-200 ring-2 ring-indigo-500 ring-offset-2' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
          >
            <Wallet size={20} className="mb-0.5" />
            <span className="text-xs">مختلط</span>
          </button>
          <button
            onClick={() => {
              /* Not implemented natively in POSModule, map to checkout for now */ onOpenCheckout();
            }}
            className="flex flex-col items-center justify-center rounded-xl font-bold transition-all shadow-sm bg-blue-50 text-blue-700 hover:bg-blue-100"
          >
            <RotateCcw size={20} className="mb-0.5" />
            <span className="text-xs">بطاقة</span>
          </button>
        </div>

        {/* Static Numpad */}
        <div className="mt-1">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-bold text-slate-500">
              {activeCartItemId
                ? staticNumpadMode === 'qty'
                  ? 'تعديل الكمية للعنصر المحدد'
                  : 'تعديل السعر للعنصر المحدد'
                : 'حدد عنصراً للتعديل'}
            </span>
            <div className="flex gap-1 bg-slate-100 p-0.5 rounded-md">
              <button
                onClick={() => setStaticNumpadMode('qty')}
                className={`px-2 py-0.5 text-xs font-bold rounded ${staticNumpadMode === 'qty' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
              >
                كمية
              </button>
              <button
                onClick={() => setStaticNumpadMode('price')}
                className={`px-2 py-0.5 text-xs font-bold rounded ${staticNumpadMode === 'price' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
              >
                سعر
              </button>
            </div>
          </div>
          <Numpad
            value={staticNumpadValue}
            onChange={setStaticNumpadValue}
            onConfirm={() => {
              if (activeCartItemId && staticNumpadValue) {
                const val = parseFloat(staticNumpadValue);
                if (!isNaN(val)) {
                  if (staticNumpadMode === 'qty') updateQty(activeCartItemId, val);
                  else updatePrice(activeCartItemId, val * 100); // UI gives DZD, convert to Cents
                }
              }
              setStaticNumpadValue('');
            }}
          />
        </div>
      </div>

      {/* Modals for large specific edits */}
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="تعديل الخصم (دج)"
        initialValue={globalDiscount / 100}
        onConfirm={(val: number) => setGlobalDiscount(val * 100)}
      />

      {qtyEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setQtyEditItem(null)}
          title="تعديل الكمية"
          initialValue={qtyEditItem.qty}
          onConfirm={(val: number) => {
            if (val > 0) {
              updateQty(qtyEditItem.id, val);
            } else {
              removeFromCart(qtyEditItem.id);
            }
          }}
        />
      )}
      {priceEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setPriceEditItem(null)}
          title="تعديل السعر (دج)"
          initialValue={priceEditItem.price / 100}
          onConfirm={(val: number) => {
            updatePrice(priceEditItem.id, val * 100);
          }}
        />
      )}
    </div>
  );
};
