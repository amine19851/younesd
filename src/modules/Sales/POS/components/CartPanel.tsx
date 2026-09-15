import React, { useState } from 'react';
import { motion, AnimatePresence, Reorder } from 'framer-motion';
import {
  Trash2,
  Plus,
  Minus,
  ShoppingCart,
  UserX,
  Tag,
  Banknote,
  RotateCcw,
  XCircle,
  Maximize2,
  Minimize2,
  Clock,
  Wallet,
} from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZD, formatDZDPlain } from '../../../../shared/utils/format';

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
  isReturnMode,
  activeCartItemId,
  setActiveCartItemId,
  reorderCart,
  onOpenCashflow,
}: CartPanelProps) => {
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
  const [qtyEditItem, setQtyEditItem] = useState<{ id: string; qty: number } | null>(null);
  const [priceEditItem, setPriceEditItem] = useState<{ id: string; price: number } | null>(null);
  const [isCompact, setIsCompact] = useState(false);

  // Allow pay if there are items, OR if there's an active customer (for debt settlement / advance payment)
  const isReadyToPay = cart.length > 0 || !!selectedCustomer;

  return (
    <div
      className="flex flex-col h-full bg-white/40 dark:bg-slate-900/40 backdrop-blur-3xl border-r border-white/60 dark:border-slate-800/60 shadow-[8px_0_30px_rgba(0,0,0,0.03)] dark:shadow-[8px_0_30px_rgba(0,0,0,0.5)] relative overflow-hidden transition-colors duration-300"
      dir="rtl"
    >
      {/* ── Top: Total + Customer ── */}
      <div className="px-3 pt-3 pb-2 space-y-2">
        {/* Total display with Odometer Effect */}
        <div
          className={`relative p-3 rounded-2xl shadow-inner border overflow-hidden transition-colors ${isReturnMode ? 'bg-rose-50/90 border-rose-200' : 'bg-gradient-to-br from-blue-600 to-indigo-700 border-transparent'}`}
        >
          <div className="absolute inset-0 opacity-5 bg-[radial-gradient(ellipse_at_top_right,white,transparent)]" />
          <div
            className={`text-[10px] font-black absolute top-2.5 right-3 ${isReturnMode ? 'text-rose-400' : 'text-blue-200'}`}
          >
            {isReturnMode ? 'إرجاع' : 'المجموع'}
          </div>

          <div className="flex justify-center items-center h-[58px] overflow-hidden">
            <AnimatePresence mode="popLayout">
              <motion.div
                key={total}
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -40, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                className={`text-center leading-none font-black font-digital tracking-tight ${isReturnMode ? 'text-rose-600' : 'text-white'}
                  ${Math.abs(total) > 999999 ? 'text-3xl' : Math.abs(total) > 99999 ? 'text-4xl' : Math.abs(total) > 9999 ? 'text-5xl' : 'text-[58px]'}`}
              >
                {formatDZD(Math.abs(total)).replace(' دج', '')}
              </motion.div>
            </AnimatePresence>
          </div>

          <div
            className={`text-[10px] font-black absolute bottom-2.5 left-3 ${isReturnMode ? 'text-rose-400' : 'text-blue-200'}`}
          >
            دج
          </div>

          {globalDiscount > 0 && (
            <div className="absolute top-2 left-3 bg-emerald-400/90 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow">
              خصم -{formatDZDPlain(globalDiscount)}
            </div>
          )}

          {/* Compact Toggle Icon */}
          <button
            onClick={() => setIsCompact(!isCompact)}
            className="absolute bottom-2.5 right-3 text-white/50 hover:text-white transition-colors"
            title={isCompact ? 'تكبير السلة' : 'تصغير السلة'}
          >
            {isCompact ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
          </button>
        </div>

        {/* Customer + Action Buttons row */}
        <div className="flex gap-1.5 flex-wrap">
          {/* Customer chip */}
          {selectedCustomer ? (
            <div className="flex-[2] flex items-center justify-between px-3 py-1.5 bg-white/70 dark:bg-slate-800/70 rounded-xl border border-white/80 dark:border-slate-700/80 shadow-sm min-w-0 backdrop-blur-md">
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-blue-700 dark:text-blue-400 font-bold text-[11px]">
                  <UserX size={12} className="shrink-0" />
                  <span className="truncate max-w-[80px]">{selectedCustomer.name}</span>
                </div>
                <div className="text-[10px] text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1 mt-0.5 flex-wrap">
                  <span>{formatDZD(selectedCustomer.debt || 0)}</span>
                </div>
              </div>
              <button
                onClick={onClearCustomer}
                className="text-red-400 dark:text-red-500 hover:text-red-600 dark:hover:text-red-400 shrink-0 mr-1 p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
              >
                <XCircle size={14} />
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenCustomerSelect}
              className="flex-[2] flex items-center justify-center gap-1.5 py-1.5 bg-white/60 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 text-[11px] font-bold rounded-xl border border-white/80 dark:border-slate-600/80 shadow-sm transition-all truncate backdrop-blur-md"
            >
              <UserX size={13} /> زبون عادي
            </button>
          )}

          <button
            onClick={onOpenHold}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 bg-amber-50/80 dark:bg-amber-500/10 hover:bg-amber-100/90 dark:hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 text-[11px] font-bold rounded-xl border border-amber-200/60 dark:border-amber-500/30 shadow-sm transition-all backdrop-blur-sm"
          >
            <Clock size={13} /> تعليق
          </button>

          <button
            onClick={() => {
              if (cart.length > 0 && !window.confirm('هل تريد تفريغ السلة بالكامل؟')) return;
              clearCart();
              posSounds.playRemove();
            }}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 bg-white/60 dark:bg-slate-800/60 hover:bg-red-50 dark:hover:bg-red-500/10 text-gray-500 dark:text-slate-400 hover:text-red-500 dark:hover:text-red-400 text-[11px] font-bold rounded-xl border border-white/80 dark:border-slate-700/80 shadow-sm transition-all backdrop-blur-sm"
          >
            <XCircle size={13} /> تفريغ
          </button>

          <button
            onClick={onOpenCashflow}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 bg-indigo-50/80 dark:bg-indigo-500/10 hover:bg-indigo-100/90 dark:hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold rounded-xl border border-indigo-200/60 dark:border-indigo-500/30 shadow-sm transition-all backdrop-blur-sm"
          >
            <Wallet size={13} /> الصندوق
          </button>
        </div>
      </div>

      {/* ── Cart Items (Drag & Drop Reordering) ── */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-1 space-y-1.5 custom-scrollbar">
        {cart.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="h-full flex flex-col items-center justify-center text-gray-400 gap-3 py-12"
          >
            <ShoppingCart size={44} className="opacity-15" />
            <p className="font-bold text-sm">السلة فارغة</p>
          </motion.div>
        ) : (
          <Reorder.Group
            axis="y"
            values={cart}
            onReorder={reorderCart}
            className="space-y-1.5 overflow-x-hidden"
          >
            <AnimatePresence initial={false}>
              {cart.map((item: CartItem) => {
                const isActive = item.cartItemId === activeCartItemId;
                const isLowStock =
                  item.shopStock !== undefined &&
                  item.shopStock <= (item.minStock || 5) &&
                  item.shopStock > 0;
                const isOutStock = item.shopStock !== undefined && item.shopStock <= 0;
                const avatarColor = getAvatarColor(item.name || 'P');

                return (
                  <Reorder.Item
                    key={item.cartItemId}
                    value={item}
                    layout
                    data-testid="cart-line"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    onClick={() => setActiveCartItemId(item.cartItemId)}
                    className={`rounded-xl flex items-center gap-3 relative group cursor-grab active:cursor-grabbing transition-colors border select-none min-h-[72px] px-3 py-2.5 ${
                      isActive
                        ? 'bg-blue-50/95 border-blue-500 ring-2 ring-blue-500/15 shadow-sm'
                        : isOutStock
                          ? 'bg-rose-50/60 border-rose-200'
                          : isLowStock
                            ? 'bg-amber-50/60 border-amber-200'
                            : 'bg-white border-slate-100 hover:bg-slate-50 hover:shadow-sm'
                    }`}
                  >
                    {/* Low/Out stock indicator */}
                    {(isLowStock || isOutStock) && !isActive && (
                      <div
                        className={`absolute top-2 right-2 w-2 h-2 rounded-full ${isOutStock ? 'bg-rose-500' : 'bg-amber-400'}`}
                      />
                    )}

                    {/* Product Avatar (First Letter) */}
                    <div
                      className={`w-11 h-11 rounded-full flex items-center justify-center text-white font-black text-lg shrink-0 shadow-inner ${avatarColor}`}
                    >
                      {item.name ? item.name.charAt(0).toUpperCase() : '?'}
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="font-bold text-slate-800 text-[14px] truncate">
                          {item.name}
                        </span>
                        {item.isScale && <Tag size={12} className="text-slate-400 shrink-0" />}
                        {isOutStock && (
                          <span className="text-[9px] font-black text-rose-600 bg-rose-100 px-1.5 py-0.5 rounded shrink-0">
                            نفد
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={e => {
                            e.stopPropagation();
                            setPriceEditItem({ id: item.cartItemId, price: item.price / 100 });
                          }}
                          className="font-bold text-slate-500 text-[12px] hover:text-indigo-600 hover:bg-indigo-50 px-1 rounded transition-colors"
                          title="تعديل السعر اليدوي"
                        >
                          {formatDZD(item.price)}
                        </button>
                        {item.qty !== 1 && (
                          <span className="font-black text-emerald-600 text-[13px]">
                            = {formatDZD(item.price * item.qty)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Hover actions (Swipe-like) */}
                    <div className="absolute left-0 top-0 bottom-0 bg-white/95 backdrop-blur-sm px-3 flex items-center gap-2 rounded-l-xl border-r border-slate-100 shadow-sm opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-all translate-x-2 group-hover:translate-x-0">
                      <button
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          removeFromCart(item.cartItemId);
                          posSounds.playRemove();
                        }}
                        className="text-rose-500 hover:text-white bg-rose-50 hover:bg-rose-500 transition-colors p-2 rounded-lg shrink-0 border border-rose-100 shadow-sm"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {/* Qty controls */}
                    <div
                      className="flex items-center bg-slate-50 border border-slate-200 rounded-lg shadow-sm overflow-hidden shrink-0 h-9"
                      onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
                    >
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty + 1);
                            posSounds.playAdd();
                          }}
                          className="px-2.5 hover:bg-emerald-100 hover:text-emerald-700 text-slate-600 transition-colors h-full flex items-center justify-center border-l border-slate-200 active:bg-emerald-200"
                        >
                          <Plus size={14} strokeWidth={3} />
                        </button>
                      )}
                      <button
                        onClick={() => setQtyEditItem({ id: item.cartItemId, qty: item.qty })}
                        className="text-center font-black text-slate-900 hover:text-indigo-600 flex items-center justify-center h-full min-w-[2.5rem] text-[13px] hover:bg-slate-100 transition-colors"
                      >
                        {item.isScale ? item.qty.toFixed(3) : item.qty}
                      </button>
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty - 1);
                            posSounds.playRemove();
                          }}
                          className="px-2.5 hover:bg-rose-100 hover:text-rose-700 text-slate-600 transition-colors h-full flex items-center justify-center border-r border-slate-200 active:bg-rose-200"
                        >
                          <Minus size={14} strokeWidth={3} />
                        </button>
                      )}
                    </div>
                  </Reorder.Item>
                );
              })}
            </AnimatePresence>
          </Reorder.Group>
        )}
      </div>

      {/* ── Footer ── */}
      <div className="px-3 py-2.5 bg-white/50 dark:bg-slate-900/50 backdrop-blur-3xl border-t border-white/60 dark:border-slate-800/60 space-y-2 transition-colors duration-300">
        {/* Summary row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold">
            <ShoppingCart size={12} />
            <span>{itemCount} صنف</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setDiscountNumpadOpen(true)}
              className="flex items-center gap-1 text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-100 hover:border-emerald-200 transition-all font-bold text-[10px]"
            >
              <Tag size={11} />
              {globalDiscount > 0 ? `خصم: ${formatDZD(globalDiscount)}` : 'خصم'}
            </button>
          </div>
        </div>

        {/* ── Payment Pill ── */}
        <div className="flex bg-slate-100 p-1 rounded-xl w-full mt-2 border border-slate-200/50">
          <button
            onClick={() => setPaymentMethod('cash')}
            className={`flex-1 py-1.5 text-[11px] font-bold rounded-lg transition-all ${
              paymentMethod === 'cash'
                ? 'bg-white text-emerald-600 shadow-sm border border-emerald-100'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            نقد (كاش)
          </button>
          <button
            onClick={() => setPaymentMethod('split')}
            className={`flex-1 py-1.5 text-[11px] font-bold rounded-lg transition-all ${
              paymentMethod === 'split'
                ? 'bg-white text-purple-600 shadow-sm border border-purple-100'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            مختلط
          </button>
          <button
            onClick={() => {
              setPaymentMethod('credit');
              if (!selectedCustomer) onOpenCustomerSelect();
            }}
            className={`flex-1 py-1.5 text-[11px] font-bold rounded-lg transition-all ${
              paymentMethod === 'credit'
                ? 'bg-white text-rose-600 shadow-sm border border-rose-100'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            آجل (كريدي)
          </button>
        </div>

        {/* ── Master Checkout Button ── */}
        <button
          data-testid="checkout-btn"
          onClick={() => {
            if (paymentMethod === 'cash' && !selectedCustomer && cart.length > 0 && !isReturnMode)
              onConfirmSale();
            else if (paymentMethod === 'credit' && !selectedCustomer) onOpenCustomerSelect();
            else onOpenCheckout();
          }}
          disabled={!isReadyToPay}
          className={`w-full flex items-center justify-center gap-3 py-4 mt-2 rounded-xl text-white font-black text-xl transition-all active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 shadow-lg ${
            isReturnMode
              ? 'bg-rose-500 hover:bg-rose-600 shadow-rose-500/30'
              : 'bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-600 hover:to-emerald-500 shadow-emerald-500/30'
          }`}
        >
          {isReturnMode ? <RotateCcw size={24} /> : <Banknote size={24} />}
          <span>
            {isReturnMode ? 'تأكيد الإرجاع' : paymentMethod === 'credit' ? 'تسجيل دين' : 'دفع كاش'}
          </span>
          <span className="font-digital tracking-tight">
            {formatDZD(Math.abs(total)).replace(' دج', '')}
          </span>
        </button>
      </div>

      {/* Numpads */}
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="تخفيض الفاتورة (دج)"
        initialValue={globalDiscount}
        onConfirm={(val: number) => setGlobalDiscount(val)}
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
              setQtyEditItem(null);
            }
          }}
        />
      )}
      {priceEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setPriceEditItem(null)}
          title="تعديل السعر الخاص (دج)"
          initialValue={priceEditItem.price}
          onConfirm={(val: number) => {
            if (val >= 0) {
              updatePrice(priceEditItem.id, val * 100);
              setPriceEditItem(null);
            }
          }}
        />
      )}
    </div>
  );
};
