import React, { useState, useMemo } from 'react';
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
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  BookOpen,
  ChevronDown,
  Maximize2,
  Minimize2,
  Clock,
  Wallet,
} from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZD, formatDZDPlain } from '../../../../shared/utils/format';

import { Customer, CartItem } from '../../../../shared/types';
import { lineTotal as calcLine, roundMoney } from '../../../../core/financial/money';

// ── Profit Badge ──────────────────────────────────────────────────────────────
const ProfitBadge = ({ cart }: { cart: CartItem[] }) => {
  const { margin, profit } = useMemo(() => {
    let revenue = 0,
      cost = 0;
    cart.forEach(i => {
      revenue += calcLine(i.price ?? i.sellPrice ?? 0, i.qty || 1);
      cost += calcLine(i.buyPrice || 0, i.qty || 1);
    });
    revenue = roundMoney(revenue);
    cost = roundMoney(cost);
    const p = revenue - cost;
    const m = revenue > 0 ? (p / revenue) * 100 : 0;
    return { margin: m, profit: p };
  }, [cart]);

  if (cart.length === 0) return null;

  const isGood = margin >= 15;
  const isMedium = margin >= 5 && margin < 15;
  const color = isGood
    ? 'text-emerald-600 bg-emerald-50 border-emerald-100'
    : isMedium
      ? 'text-amber-600 bg-amber-50 border-amber-100'
      : 'text-rose-600 bg-rose-50 border-rose-100';
  const Icon = isGood ? CheckCircle2 : isMedium ? TrendingUp : AlertTriangle;

  return (
    <div
      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-black ${color}`}
    >
      <Icon size={11} />
      <span>
        ربح: {profit.toFixed(0)} دج ({margin.toFixed(1)}%)
      </span>
    </div>
  );
};

// ── Payment method pill ───────────────────────────────────────────────────────
const PaymentPill = ({
  method,
  setPaymentMethod,
}: {
  method: string;
  setPaymentMethod: (m: 'cash' | 'credit') => void;
}) => {
  const opts = [
    {
      id: 'cash',
      label: 'كاش',
      icon: Banknote,
      cls: 'text-emerald-700 border-emerald-300 bg-emerald-50',
    },
    { id: 'credit', label: 'آجل', icon: BookOpen, cls: 'text-rose-700 border-rose-300 bg-rose-50' },
  ];
  const current = opts.find(o => o.id === method) ?? opts[0]!;
  const Icon = current.icon;

  return (
    <div className="relative group">
      <button
        className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-black ${current.cls} transition-all`}
      >
        <Icon size={11} /> {current.label} <ChevronDown size={9} />
      </button>
      <div className="absolute top-full mt-1 right-0 bg-white border border-slate-100 rounded-xl shadow-xl p-1 z-20 hidden group-hover:flex flex-col gap-0.5 min-w-[90px]">
        {opts.map(o => {
          const OIcon = o.icon;
          return (
            <button
              key={o.id}
              onClick={() => setPaymentMethod(o.id as 'cash' | 'credit')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${method === o.id ? o.cls : 'text-slate-600 hover:bg-slate-50'}`}
            >
              <OIcon size={12} /> {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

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
  toggleItemPriceMode: (id: string) => void;
  updateQty: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  selectedCustomer: Customer | null;
  onClearCustomer: () => void;
  onOpenCustomerSelect: () => void;
  paymentMethod: 'cash' | 'credit';
  setPaymentMethod: (m: 'cash' | 'credit') => void;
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
  toggleItemPriceMode,
  updateQty,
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
  const [numpadConfig, setNumpadConfig] = useState<{
    isOpen: boolean;
    targetId: string | null;
    value: number;
    title: string;
  }>({ isOpen: false, targetId: null, value: 0, title: '' });
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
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

          {/* الزر مخفي بناءً على طلب المستخدم */}
          {/* <button onClick={() => { onOpenReturns(); posSounds.playRemove(); }} className={`flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-bold rounded-xl border shadow-sm transition-all bg-white/60 hover:bg-rose-50 text-rose-500 border-white/80`}>
            <RotateCcw size={13} /> إرجاع
          </button> */}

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
                    className={`rounded-lg flex items-center gap-1.5 relative group cursor-grab active:cursor-grabbing transition-colors border select-none ${isCompact ? 'px-1.5 py-1' : 'px-2 py-1.5'} ${
                      isActive
                        ? 'bg-blue-50/95 border-blue-500 ring-2 ring-blue-500/15 shadow-sm'
                        : isOutStock
                          ? 'bg-rose-50/60 border-rose-200'
                          : isLowStock
                            ? 'bg-amber-50/60 border-amber-200'
                            : 'bg-white/60 border-white/80 hover:bg-white/85 hover:shadow-sm'
                    }`}
                  >
                    {/* Low/Out stock indicator */}
                    {(isLowStock || isOutStock) && !isActive && (
                      <div
                        className={`absolute top-1 left-1 w-1.5 h-1.5 rounded-full ${isOutStock ? 'bg-rose-500' : 'bg-amber-400'}`}
                      />
                    )}

                    {/* Product Avatar (First Letter) */}
                    {!isCompact && (
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center text-white font-black text-xs shrink-0 shadow-inner ${avatarColor}`}
                      >
                        {item.name ? item.name.charAt(0).toUpperCase() : '?'}
                      </div>
                    )}

                    <div className="flex-1 min-w-0 flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 min-w-0 flex-1">
                        <span
                          className={`font-bold text-slate-800 truncate ${isCompact ? 'text-[10px]' : 'text-[11px]'}`}
                        >
                          {item.name}
                        </span>
                        {item.isScale && <Tag size={9} className="text-slate-400 shrink-0" />}
                        {isOutStock && (
                          <span className="text-[8px] font-black text-rose-600 bg-rose-100 px-1 rounded shrink-0">
                            نفد
                          </span>
                        )}
                        {isLowStock && !isOutStock && (
                          <span className="text-[8px] font-black text-amber-600 bg-amber-100 px-1 rounded shrink-0">
                            قليل
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                        <span
                          className={`font-black text-blue-700 bg-blue-100/50 px-1.5 py-0.5 rounded border border-blue-200 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}
                        >
                          {formatDZD(item.price)}
                        </span>
                        {item.qty !== 1 && (
                          <span
                            className={`font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 ${isCompact ? 'text-[8px]' : 'text-[9px]'}`}
                          >
                            ={formatDZD(item.price * item.qty)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Hover actions (Swipe-like) */}
                    <div
                      className={`absolute left-0 top-0 bottom-0 bg-white/90 backdrop-blur-sm px-2 flex items-center gap-1 rounded-l-lg border-r border-slate-100 shadow-sm opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-all translate-x-2 group-hover:translate-x-0 ${isCompact ? 'scale-90 origin-left' : ''}`}
                    >
                      {/* Wholesale toggle */}
                      <button
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          toggleItemPriceMode(item.cartItemId);
                        }}
                        className={`text-[9px] px-1.5 py-1 rounded-md font-bold border shrink-0 transition-all ${item.isWholesale ? 'bg-purple-100 text-purple-700 border-purple-200' : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'}`}
                      >
                        {item.isWholesale ? 'جملة' : 'تجزئة'}
                      </button>
                      <button
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          removeFromCart(item.cartItemId);
                          posSounds.playRemove();
                        }}
                        className="text-red-500 hover:text-white bg-red-50 hover:bg-red-500 transition-colors p-1 rounded-md shrink-0 border border-red-100 hover:border-red-500 shadow-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    {/* Qty controls */}
                    <div
                      className={`flex items-center bg-white border border-slate-200 rounded shadow-sm overflow-hidden shrink-0 ${isCompact ? 'h-5' : 'h-6'} ${item.isScale ? 'w-12' : ''}`}
                      onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
                    >
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty + 1);
                            posSounds.playAdd();
                          }}
                          className="px-1.5 hover:bg-emerald-50 hover:text-emerald-600 text-slate-600 transition-colors h-full flex items-center justify-center border-l border-slate-100"
                        >
                          <Plus size={isCompact ? 9 : 11} />
                        </button>
                      )}
                      <div
                        onClick={() =>
                          setNumpadConfig({
                            isOpen: true,
                            targetId: item.cartItemId,
                            value: item.qty,
                            title: `تعديل: ${item.name}`,
                          })
                        }
                        className={`text-center font-black text-slate-800 cursor-pointer hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-center h-full flex-1 ${isCompact ? 'text-[9px] px-1 w-5' : 'text-[10px] px-1.5 w-6'}`}
                      >
                        {item.isScale ? item.qty.toFixed(3) : item.qty}
                      </div>
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty - 1);
                            posSounds.playRemove();
                          }}
                          className="px-1.5 hover:bg-rose-50 hover:text-rose-600 text-slate-600 transition-colors h-full flex items-center justify-center border-r border-slate-100"
                        >
                          <Minus size={isCompact ? 9 : 11} />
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

          <ProfitBadge cart={cart} />

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setDiscountNumpadOpen(true)}
              className="flex items-center gap-1 text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-100 hover:border-emerald-200 transition-all font-bold text-[10px]"
            >
              <Tag size={11} />
              {globalDiscount > 0 ? `خصم: ${formatDZD(globalDiscount)}` : 'خصم'}
            </button>
            <PaymentPill method={paymentMethod} setPaymentMethod={setPaymentMethod} />
          </div>
        </div>

        {/* Pay button */}
        <button
          onClick={!selectedCustomer && cart.length > 0 ? onConfirmSale : onOpenCheckout}
          data-testid="checkout-btn"
          disabled={!isReadyToPay || (paymentMethod === 'credit' && !selectedCustomer)}
          className={`w-full text-white font-black py-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-3 active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none text-base border-t border-white/20 dark:border-white/10 ${
            isReturnMode
              ? 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 shadow-rose-500/30 dark:shadow-rose-500/20'
              : !selectedCustomer
                ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 shadow-emerald-500/30 dark:shadow-emerald-500/20'
                : 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 shadow-blue-500/30 dark:shadow-blue-500/20'
          }`}
        >
          {isReturnMode ? (
            <RotateCcw size={18} />
          ) : !selectedCustomer ? (
            <Banknote size={18} />
          ) : cart.length === 0 ? (
            <Banknote size={18} />
          ) : (
            <BookOpen size={18} />
          )}
          <span>
            {isReturnMode
              ? 'تأكيد الإرجاع'
              : !selectedCustomer
                ? 'دفع كاش'
                : cart.length === 0
                  ? 'تسديد دين'
                  : 'تسجيل مبيعات'}
          </span>
          {cart.length > 0 && (
            <span className="font-digital text-sm opacity-80" dir="ltr">
              {formatDZD(Math.abs(total))}
            </span>
          )}
        </button>
      </div>

      {/* Numpads */}
      <NumpadModal
        isOpen={numpadConfig.isOpen}
        onClose={() =>
          setNumpadConfig(
            (p: { isOpen: boolean; targetId: string | null; value: number; title: string }) => ({
              ...p,
              isOpen: false,
            })
          )
        }
        title={numpadConfig.title}
        initialValue={numpadConfig.value}
        onConfirm={(val: number) => {
          if (numpadConfig.targetId) updateQty(numpadConfig.targetId, val);
        }}
      />
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="قيمة الخصم (دج)"
        initialValue={globalDiscount}
        onConfirm={(val: number) => setGlobalDiscount(val)}
      />
    </div>
  );
};
