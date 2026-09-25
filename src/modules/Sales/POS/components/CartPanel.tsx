// ProCartPanel V2 — restructured layout: total fixed on top, one dominant
// pay button, secondary actions minimized. Business logic unchanged.
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  UserPlus,
  RotateCcw,
  X,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Banknote,
  Clock,
  PauseCircle,
  Wallet,
  Tag,
  Flame,
  AlertCircle,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { notify } from '../../../../shared/notify';
import type { Customer, CartItem } from '../../../../shared/types';

const toInt = (n: number | undefined | null): number => Math.round(n ?? 0);

const avatarColor = (name: string): string => {
  const palette = [
    'bg-rose-500',
    'bg-blue-500',
    'bg-emerald-500',
    'bg-amber-500',
    'bg-violet-500',
    'bg-pink-500',
    'bg-indigo-500',
    'bg-teal-500',
    'bg-orange-500',
  ];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return palette[Math.abs(h) % palette.length] ?? 'bg-slate-500';
};

const CartItemRow = React.memo(
  ({
    item,
    isActive,
    isNegative,
    itemQty,
    itemPrice,
    lineTotal,
    setActiveCartItemId,
    setPriceEditItem,
    setQtyEditItem,
    removeFromCart,
    updateQty,
    toggleItemPriceMode,
  }: {
    item: CartItem;
    isActive: boolean;
    isNegative: boolean;
    itemQty: number;
    itemPrice: number;
    lineTotal: number;
    setActiveCartItemId: (id: string | null) => void;
    setPriceEditItem: (item: CartItem) => void;
    setQtyEditItem: (item: CartItem) => void;
    removeFromCart: (id: string) => void;
    updateQty: (id: string, qty: number) => void;
    toggleItemPriceMode?: (id: string) => void;
  }) => {
    return (
      <motion.div
        data-testid="cart-line"
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, scale: 0.92, height: 0 }}
        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
        onClick={() => setActiveCartItemId(item.cartItemId)}
        className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all shadow-sm ${
          isActive
            ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400'
            : isNegative
              ? 'bg-red-50 border-red-200'
              : 'bg-white border-slate-200 hover:border-emerald-300'
        }`}
      >
        <div
          className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center text-white font-black text-base shadow-sm ${avatarColor(item.name ?? '')}`}
        >
          {(item.name ?? '?').charAt(0)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-slate-900 text-[17px] truncate">{item.name}</span>
            {isNegative && (
              <span className="text-xs font-bold text-red-600 bg-red-100 px-1.5 py-0.5 rounded shrink-0">
                إرجاع
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
            <button
              onClick={e => {
                e.stopPropagation();
                setPriceEditItem(item);
              }}
              className="font-semibold hover:text-emerald-600 hover:underline"
            >
              {formatDZDPlain(itemPrice)}
            </button>
            {toggleItemPriceMode && (
              <button
                onClick={e => {
                  e.stopPropagation();
                  toggleItemPriceMode(item.cartItemId);
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${item.isWholesale ? 'bg-amber-100 text-amber-700 hover:bg-amber-200' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
              >
                {item.isWholesale ? 'جملة' : '꭫زية'}
              </button>
            )}
            <span className="text-slate-300">×</span>
            <button
              onClick={e => {
                e.stopPropagation();
                setQtyEditItem(item);
              }}
              className="font-bold text-slate-700 hover:text-emerald-600 hover:underline"
            >
              {Math.abs(itemQty)}
            </button>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2 shrink-0">
          <div className={`font-black text-base ${isNegative ? 'text-red-600' : 'text-slate-800'}`}>
            {formatDZDPlain(Math.abs(lineTotal))}
          </div>
          <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
            <button
              onClick={e => {
                e.stopPropagation();
                if (Math.abs(itemQty) <= 1) removeFromCart(item.cartItemId);
                else updateQty(item.cartItemId, itemQty - (isNegative ? -1 : 1));
              }}
              className="w-8 h-8 flex items-center justify-center rounded-md bg-white shadow-sm text-slate-600 hover:text-rose-600 hover:bg-rose-50"
            >
              {Math.abs(itemQty) <= 1 ? <Trash2 size={15} /> : <Minus size={15} />}
            </button>
            <button
              onClick={e => {
                e.stopPropagation();
                updateQty(item.cartItemId, itemQty + (isNegative ? -1 : 1));
              }}
              className="w-8 h-8 flex items-center justify-center rounded-md bg-white shadow-sm text-slate-600 hover:text-emerald-600 hover:bg-emerald-50"
            >
              <Plus size={15} />
            </button>
          </div>
        </div>
      </motion.div>
    );
  }
);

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
  toggleItemPriceMode?: (id: string) => void;
}

export const CartPanel: React.FC<CartPanelProps> = ({
  cart,
  total,
  itemCount,
  updateQty,
  updatePrice,
  removeFromCart,
  selectedCustomer,
  onClearCustomer,
  onOpenCustomerSelect,
  paymentMethod: _paymentMethod,
  setPaymentMethod,
  onConfirmSale,
  onOpenCheckout,
  onOpenHold,
  clearCart,
  globalDiscount,
  setGlobalDiscount,
  activeCartItemId,
  setActiveCartItemId,
  onOpenCashflow,
  reorderCart: _reorderCart,
  isReturnMode,
}) => {
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
  const [qtyEditItem, setQtyEditItem] = useState<CartItem | null>(null);
  const [priceEditItem, setPriceEditItem] = useState<CartItem | null>(null);
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);

  const isEmpty = cart.length === 0;
  const custDebt = toInt(selectedCustomer?.debt ?? selectedCustomer?.currentDebt ?? 0);
  const custCredit = toInt(selectedCustomer?.creditBalance ?? 0);
  const custName = selectedCustomer?.name ?? '';
  const custPhone = selectedCustomer?.phone ?? '';
  const totalPieces = cart.reduce((s, it) => s + Math.abs(toInt(it.qty)), 0);

  // Determine the single dominant action for the current state.
  const primaryAction = (() => {
    if (isReturnMode) {
      return {
        label: 'إتمام الإرجاع',
        icon: RotateCcw,
        color: 'from-red-600 to-rose-500 shadow-red-500/30',
        onClick: () => {
          setPaymentMethod('cash');
          onConfirmSale();
        },
      };
    }
    if (selectedCustomer && custDebt > 0) {
      return {
        label: 'دفع مع مراجعة الحساب',
        icon: Wallet,
        color: 'from-violet-700 to-indigo-600 shadow-violet-500/30',
        onClick: () => {
          setPaymentMethod('split');
          onOpenCheckout();
        },
      };
    }
    return {
      label: 'دفع نقداً',
      icon: Banknote,
      color: 'from-emerald-600 to-emerald-500 shadow-emerald-500/30',
      onClick: () => {
        setPaymentMethod('cash');
        onConfirmSale();
      },
    };
  })();

  return (
    <div
      id="cart-panel"
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          document.getElementById('pos-product-search')?.focus();
        }
      }}
      className="flex flex-col h-full bg-slate-50 focus:outline-none focus:ring-4 focus:ring-inset focus:ring-indigo-500/20"
      dir="rtl"
    >
      {/* ── Zone 1 (NEW POSITION): Total — fixed at the very top ──────── */}
      <div className="bg-white border-b border-slate-200 px-4 pt-3 pb-2 shrink-0">
        {isReturnMode && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-lg bg-red-600 text-white text-center py-1 text-xs font-black tracking-wide mb-2"
          >
            ⚠️ وضع الإرجاع نشط
          </motion.div>
        )}
        <div className="flex items-center justify-between text-xs text-slate-500 mb-0.5">
          <span>
            {itemCount} صنف — {totalPieces} قطعة
          </span>
          {globalDiscount > 0 ? (
            <button
              onClick={() => setGlobalDiscount(0)}
              className="flex items-center gap-1 text-green-600 font-bold"
            >
              <Tag size={12} /> -{formatDZDPlain(globalDiscount)} دج <X size={11} />
            </button>
          ) : (
            <button
              onClick={() => setDiscountNumpadOpen(true)}
              className="flex items-center gap-1 text-slate-400 hover:text-indigo-600"
            >
              <Tag size={12} /> إضافة خصم
            </button>
          )}
        </div>
        <div className="text-center py-2">
          <div
            className={`text-[3.5rem] leading-none font-black tracking-tight ${isReturnMode ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZDPlain(Math.abs(total))}
            <span className="text-2xl font-bold ml-2 text-slate-400">دج</span>
          </div>
        </div>
      </div>

      {/* ── Zone 2: Customer bar (compact) ─────────────────────────── */}
      <div className="bg-white border-b border-slate-200 px-3 py-2 shrink-0">
        {!selectedCustomer ? (
          <div className="flex gap-2">
            <button
              onClick={onOpenCustomerSelect}
              className="flex-1 flex items-center justify-center gap-1.5 border border-dashed border-slate-300 rounded-lg py-1.5 text-xs font-semibold text-slate-500 hover:border-blue-400 hover:text-blue-600 transition-all"
            >
              <UserPlus size={14} /> إضافة زبون
            </button>
            <button
              onClick={onOpenCheckout}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 px-3 text-xs font-bold border transition-all ${isReturnMode ? 'bg-red-600 text-white border-red-600' : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-red-50 hover:text-red-600'}`}
            >
              <RotateCcw size={14} /> إرجاع
            </button>
          </div>
        ) : (
          <div className="rounded-lg bg-gradient-to-l from-blue-700 to-blue-500 px-3 py-2 text-white">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-white/25 flex items-center justify-center text-sm font-black shrink-0">
                {custName.charAt(0).toUpperCase() || '?'}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm truncate">{custName}</div>
                {custPhone && <div className="text-[10px] text-blue-200">{custPhone}</div>}
              </div>
              {custDebt > 0 && (
                <span className="text-[10px] font-bold bg-red-500 px-2 py-0.5 rounded-full shrink-0">
                  دين: {formatDZDPlain(custDebt)}
                </span>
              )}
              {custCredit > 0 && (
                <span className="text-[10px] font-bold bg-emerald-400 px-2 py-0.5 rounded-full shrink-0">
                  رصيد: {formatDZDPlain(custCredit)}
                </span>
              )}
              <button onClick={onClearCustomer} className="text-white/70 hover:text-white shrink-0">
                <X size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Zone 3: Cart items — takes the remaining space ─────────── */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        <AnimatePresence initial={false}>
          {cart.map(item => {
            const itemQty = toInt(item.qty);
            const itemPrice = toInt(item.price);
            const lineTotal = itemPrice * itemQty;
            const isNegative = itemQty < 0;
            return (
              <CartItemRow
                key={item.cartItemId}
                item={item}
                isActive={activeCartItemId === item.cartItemId}
                isNegative={isNegative}
                itemQty={itemQty}
                itemPrice={itemPrice}
                lineTotal={lineTotal}
                setActiveCartItemId={setActiveCartItemId}
                setPriceEditItem={setPriceEditItem}
                setQtyEditItem={setQtyEditItem}
                removeFromCart={removeFromCart}
                updateQty={updateQty}
              />
            );
          })}
        </AnimatePresence>
        {isEmpty && (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3 py-12">
            <ShoppingCart size={56} className="opacity-20" />
            <p className="font-semibold text-slate-400">السلة فارغة</p>
            <p className="text-xs text-slate-300">أضف منتجات من القائمة</p>
          </div>
        )}
      </div>

      {/* ── Zone 4: Secondary actions — small icon row ─────────────── */}
      <div className="bg-slate-100 border-t border-slate-200 px-3 py-1 flex items-center gap-1.5 shrink-0">
        <button
          onClick={onOpenHold}
          disabled={isEmpty}
          title="تعليق السلة"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-orange-600 hover:bg-orange-50 py-1 rounded-lg disabled:opacity-30"
        >
          <PauseCircle size={13} /> تعليق
        </button>
        {selectedCustomer && !custDebt && (
          <button
            onClick={() => setMoreOptionsOpen(v => !v)}
            disabled={isEmpty}
            title="طرق دفع أخرى"
            className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 py-1 rounded-lg disabled:opacity-30"
          >
            <Wallet size={13} /> طرق أخرى
          </button>
        )}
        <button
          onClick={clearCart}
          disabled={isEmpty}
          title="إفراغ السلة"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-rose-500 hover:bg-rose-50 py-1 rounded-lg disabled:opacity-30"
        >
          <Trash2 size={13} /> إفراغ
        </button>
        <button
          onClick={onOpenCashflow}
          title="تدفق النقد"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-blue-500 hover:bg-blue-50 py-1 rounded-lg"
        >
          <Flame size={13} /> النقد
        </button>
      </div>

      {/* Collapsible secondary payment methods (credit/split) — hidden by default */}
      {moreOptionsOpen && selectedCustomer && !custDebt && (
        <div className="bg-white border-t border-slate-200 px-3 py-2 grid grid-cols-2 gap-2 shrink-0">
          <button
            onClick={() => {
              setPaymentMethod('credit');
              onConfirmSale();
            }}
            disabled={isEmpty}
            className="h-11 flex items-center justify-center gap-1.5 rounded-xl font-bold text-sm text-white bg-rose-500 disabled:opacity-40"
          >
            <Clock size={16} /> آجل
          </button>
          <button
            onClick={() => {
              setPaymentMethod('split');
              onOpenCheckout();
            }}
            disabled={isEmpty}
            className="h-11 flex items-center justify-center gap-1.5 rounded-xl font-bold text-sm text-white bg-violet-500 disabled:opacity-40"
          >
            <Wallet size={16} /> مختلط
          </button>
        </div>
      )}

      {/* ── Zone 5: THE single dominant pay button ──────────────────── */}
      <div className="bg-white px-3 pt-2 pb-3 shrink-0">
        {selectedCustomer && custDebt > 0 && (
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center font-semibold mb-2">
            <AlertCircle size={12} className="inline ml-1" />
            الزبون مديون بـ {formatDZDPlain(custDebt)} دج — سيتم مراجعة الحساب عند الدفع
          </div>
        )}
        <button
          data-testid="checkout-btn"
          disabled={isEmpty}
          onClick={primaryAction.onClick}
          className={`w-full h-11 flex items-center justify-center gap-3 rounded-xl font-black text-lg text-white bg-gradient-to-l shadow-md disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-transform ${primaryAction.color}`}
        >
          <primaryAction.icon size={26} />
          {primaryAction.label}
        </button>
      </div>

      {/* ── Modals (unchanged) ──────────────────────────────────────── */}
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="تعديل الخصم (دج)"
        initialValue={globalDiscount / 100}
        onConfirm={(val: number) => setGlobalDiscount(toInt(val * 100))}
      />
      {qtyEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setQtyEditItem(null)}
          title="تعديل الكمية"
          initialValue={Math.abs(toInt(qtyEditItem.qty))}
          onConfirm={(val: number) => {
            const finalVal = toInt(val);
            if (finalVal > 0) updateQty(qtyEditItem.cartItemId, finalVal);
            else removeFromCart(qtyEditItem.cartItemId);
            setQtyEditItem(null);
          }}
        />
      )}
      {priceEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setPriceEditItem(null)}
          title="تعديل السعر (دج)"
          initialValue={toInt(priceEditItem.price) / 100}
          onConfirm={(val: number) => {
            const enteredCents = toInt(val * 100);
            const buyCents = toInt((priceEditItem.buyPrice ?? 0) * 100);
            // A-3: تنبيه مبكر قبل الإرسال للخادم — يمنع البيع بالخسارة من المصدر
            if (buyCents > 0 && enteredCents < buyCents) {
              notify.warning(
                `السعر المدخل (${val} دج) أقل من سعر الشراء (${priceEditItem.buyPrice ?? 0} دج) — تم الإلغاء`
              );
              setPriceEditItem(null);
              return;
            }
            updatePrice(priceEditItem.cartItemId, enteredCents);
            setPriceEditItem(null);
          }}
        />
      )}
    </div>
  );
};

export default CartPanel;
