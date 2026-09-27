// SuperPOS Desktop Supermarket Tabular Receipt Ledger (CartPanel V3)
// Optimized for Desktop screens, non-touch keyboard/scanner operation:
// High-density tabular journal (15+ visible items), Total at the BOTTOM,
// one dominant Pay Button with [Enter] indicator, and zero-mouse keyboard workflow.

import React, { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  UserPlus,
  RotateCcw,
  X,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Banknote,
  PauseCircle,
  Wallet,
  Tag,
  Scale,
  Clock,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { notify } from '../../../../shared/notify';
import type { Customer, CartItem } from '../../../../shared/types';

const toInt = (n: number | undefined | null): number => Math.round(n ?? 0);

interface CartItemRowProps {
  item: CartItem;
  index: number;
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
}

const CartItemRow = React.memo(
  ({
    item,
    index,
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
  }: CartItemRowProps) => {
    return (
      <div
        data-testid="cart-line"
        onClick={() => setActiveCartItemId(item.cartItemId)}
        className={`group flex items-center px-2 py-1.5 text-xs border-b transition-colors cursor-pointer select-none ${
          isActive
            ? 'bg-indigo-50/90 border-indigo-200 text-indigo-950 font-medium ring-1 ring-inset ring-indigo-400/40'
            : isNegative
              ? 'bg-rose-50/70 border-rose-200 text-rose-900'
              : index % 2 === 0
                ? 'bg-white border-slate-100 hover:bg-slate-50'
                : 'bg-slate-50/60 border-slate-100 hover:bg-slate-100/70'
        }`}
      >
        {/* Col 1: Index */}
        <div className="w-6 shrink-0 text-center font-mono font-bold text-slate-400 text-[11px]">
          {index + 1}
        </div>

        {/* Col 2: Name & Unit Details */}
        <div className="flex-1 min-w-0 pr-2">
          <div className="flex items-center gap-1.5">
            <span className="font-extrabold text-slate-900 text-sm truncate">{item.name}</span>
            {item.isScale && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-700 bg-amber-100/80 px-1 py-0.2 rounded shrink-0">
                <Scale size={10} /> ميزان
              </span>
            )}
            {isNegative && (
              <span className="text-[10px] font-bold text-red-600 bg-red-100 px-1 py-0.2 rounded shrink-0">
                إرجاع
              </span>
            )}
          </div>
          {/* Subtext: Price / Unit toggle */}
          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
            <button
              onClick={e => {
                e.stopPropagation();
                setPriceEditItem(item);
              }}
              title="تعديل السعر الفردي"
              className="hover:text-indigo-600 hover:underline font-mono"
            >
              {formatDZDPlain(itemPrice)} دج
            </button>
            {toggleItemPriceMode && (
              <button
                onClick={e => {
                  e.stopPropagation();
                  toggleItemPriceMode(item.cartItemId);
                }}
                className={`px-1 py-0.2 rounded text-[9px] font-bold ${
                  item.isWholesale
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-200/70 text-slate-600 hover:bg-slate-300'
                }`}
              >
                {item.isWholesale ? 'جملة' : 'تجزئة'}
              </button>
            )}
          </div>
        </div>

        {/* Col 3: Quantity Controls */}
        <div className="w-24 shrink-0 flex items-center justify-center gap-1">
          <button
            onClick={e => {
              e.stopPropagation();
              if (Math.abs(itemQty) <= 1) removeFromCart(item.cartItemId);
              else updateQty(item.cartItemId, itemQty - (isNegative ? -1 : 1));
            }}
            title="تقليل الكمية"
            className="w-5 h-5 flex items-center justify-center rounded bg-slate-200/70 hover:bg-rose-100 text-slate-600 hover:text-rose-600 transition-colors"
          >
            {Math.abs(itemQty) <= 1 ? <Trash2 size={11} /> : <Minus size={11} />}
          </button>
          <button
            onClick={e => {
              e.stopPropagation();
              setQtyEditItem(item);
            }}
            title="تعديل الكمية يدوياً"
            className="font-mono font-black text-slate-800 hover:text-indigo-600 hover:underline min-w-[28px] text-center text-xs"
          >
            {item.isScale
              ? Math.abs(item.qty) < 1
                ? item.qty.toFixed(3)
                : item.qty
              : Math.abs(itemQty)}
          </button>
          <button
            onClick={e => {
              e.stopPropagation();
              updateQty(item.cartItemId, itemQty + (isNegative ? -1 : 1));
            }}
            title="زيادة الكمية"
            className="w-5 h-5 flex items-center justify-center rounded bg-slate-200/70 hover:bg-emerald-100 text-slate-600 hover:text-emerald-600 transition-colors"
          >
            <Plus size={11} />
          </button>
        </div>

        {/* Col 4: Line Total */}
        <div className="w-20 shrink-0 text-left pl-1">
          <span
            className={`font-mono font-black text-sm ${
              isNegative ? 'text-red-600' : 'text-slate-900'
            }`}
          >
            {formatDZDPlain(Math.abs(lineTotal))}
          </span>
        </div>

        {/* Col 5: Direct Row Delete */}
        <div className="w-6 shrink-0 text-center">
          <button
            onClick={e => {
              e.stopPropagation();
              removeFromCart(item.cartItemId);
            }}
            title="حذف هذا السطر (Delete)"
            className="text-slate-300 hover:text-rose-600 transition-colors p-1"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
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
  creditMarkupPct?: number;
}

export const CartPanel: React.FC<CartPanelProps> = ({
  cart,
  total,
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
  isReturnMode,
  toggleItemPriceMode,
  creditMarkupPct = 5,
}) => {
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
  const [qtyEditItem, setQtyEditItem] = useState<CartItem | null>(null);
  const [priceEditItem, setPriceEditItem] = useState<CartItem | null>(null);

  const isEmpty = cart.length === 0;
  const custDebt = toInt(selectedCustomer?.debt ?? selectedCustomer?.currentDebt ?? 0);
  const custCredit = toInt(selectedCustomer?.creditBalance ?? 0);
  const custName = selectedCustomer?.name ?? '';
  const custPhone = selectedCustomer?.phone ?? '';
  const totalPieces = cart.reduce((s, it) => s + Math.abs(toInt(it.qty)), 0);

  // احتساب نسبة الزيادة المطبقة للبيع بالآجل
  const isCreditSale = paymentMethod === 'credit' && Boolean(selectedCustomer);
  const effectiveMarkupRate = isCreditSale
    ? selectedCustomer?.creditMargin !== undefined && selectedCustomer?.creditMargin !== null
      ? Number(selectedCustomer.creditMargin)
      : (creditMarkupPct ?? 5)
    : 0;

  const markupAmount =
    effectiveMarkupRate > 0 ? Math.round(Math.abs(total) * (effectiveMarkupRate / 100)) : 0;
  const displayTotal = isCreditSale ? Math.abs(total) + markupAmount : Math.abs(total);

  // Single dominant action label based on mode
  const primaryAction = (() => {
    if (isReturnMode) {
      return {
        label: 'إتمام الإرجاع',
        shortcutHint: '↵ Enter',
        icon: RotateCcw,
        color: 'from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 shadow-red-500/20',
        onClick: () => {
          setPaymentMethod('cash');
          onConfirmSale();
        },
      };
    }
    if (paymentMethod === 'credit') {
      return {
        label: selectedCustomer ? `تسجيل بيع بالكريدي (${custName})` : 'بيع بالكريدي (اختر زبون)',
        shortcutHint: '↵ Enter',
        icon: Clock,
        color:
          'from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 shadow-amber-500/20',
        onClick: () => {
          if (!selectedCustomer) {
            onOpenCustomerSelect();
          } else {
            onConfirmSale();
          }
        },
      };
    }
    if (paymentMethod === 'split') {
      return {
        label: 'دفع مركب / متعدد',
        shortcutHint: '↵ Enter',
        icon: Wallet,
        color:
          'from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 shadow-indigo-500/20',
        onClick: onOpenCheckout,
      };
    }
    if (selectedCustomer && paymentMethod === 'cash') {
      return {
        label: `دفع نقدي (${custName})`,
        shortcutHint: '↵ Enter',
        icon: Banknote,
        color:
          'from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20',
        onClick: onConfirmSale,
      };
    }
    if (selectedCustomer && custDebt > 0) {
      return {
        label: 'دفع مع مراجعة الحساب',
        shortcutHint: '↵ Enter',
        icon: Wallet,
        color:
          'from-violet-700 to-indigo-600 hover:from-violet-800 hover:to-indigo-700 shadow-violet-500/20',
        onClick: () => {
          setPaymentMethod('split');
          onOpenCheckout();
        },
      };
    }
    return {
      label: 'دفع نقدي فوري',
      shortcutHint: '↵ Enter',
      icon: Banknote,
      color:
        'from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20',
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
      className="flex flex-col h-full bg-slate-50 border-l border-slate-200 focus:outline-none"
      dir="rtl"
    >
      {/* ── ZONE 1: Top Compact Customer & Mode Bar (38px) ─────────── */}
      <div className="bg-white border-b border-slate-200 px-3 py-1.5 shrink-0 flex items-center justify-between gap-2 shadow-xs">
        {isReturnMode ? (
          <div className="flex-1 flex items-center justify-center gap-1.5 py-1 bg-red-600 text-white rounded-lg font-black text-xs">
            <RotateCcw size={13} className="animate-spin" />
            <span>⚠️ وضع الإرجاع نشط</span>
          </div>
        ) : !selectedCustomer ? (
          <div className="flex-1 flex items-center gap-2">
            <button
              onClick={onOpenCustomerSelect}
              className="flex-1 flex items-center justify-center gap-1.5 border border-dashed border-slate-300 hover:border-indigo-400 hover:text-indigo-600 rounded-lg py-1 px-2 text-xs font-bold text-slate-600 transition-colors"
            >
              <UserPlus size={13} />
              <span>زبون عادي</span>
              <kbd className="text-[10px] font-mono bg-slate-100 text-slate-400 px-1 rounded">
                F5
              </kbd>
            </button>
            <button
              onClick={onOpenCheckout}
              className="flex items-center justify-center gap-1 rounded-lg py-1 px-2.5 text-xs font-bold bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-600 transition-colors border border-slate-200"
            >
              <RotateCcw size={13} />
              <span>إرجاع</span>
              <kbd className="text-[10px] font-mono bg-white text-slate-400 px-1 rounded">F3</kbd>
            </button>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-between bg-gradient-to-l from-indigo-700 to-blue-600 text-white px-2.5 py-1 rounded-lg">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-extrabold text-xs truncate">{custName}</span>
              {custPhone && (
                <span className="text-[10px] text-indigo-200 font-mono">({custPhone})</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Payment Mode Selector for Active Customer */}
              <div className="flex items-center bg-black/25 p-0.5 rounded-md border border-white/10 text-[10px]">
                <button
                  type="button"
                  data-testid="customer-pay-credit"
                  onClick={() => setPaymentMethod('credit')}
                  className={`px-1.5 py-0.5 rounded font-black transition-all ${
                    paymentMethod === 'credit'
                      ? 'bg-amber-400 text-slate-950 shadow-xs'
                      : 'text-indigo-100 hover:text-white'
                  }`}
                  title="بيع بالآجل (كريدي) مع احتساب نسبة الزيادة"
                >
                  ⏳ كريدي
                </button>
                <button
                  type="button"
                  data-testid="customer-pay-cash"
                  onClick={() => setPaymentMethod('cash')}
                  className={`px-1.5 py-0.5 rounded font-black transition-all ${
                    paymentMethod === 'cash'
                      ? 'bg-emerald-400 text-slate-950 shadow-xs'
                      : 'text-indigo-100 hover:text-white'
                  }`}
                  title="بيع نقدي للزبون بدون زيادة آجل"
                >
                  💵 كاش
                </button>
              </div>

              {custDebt > 0 && (
                <span className="text-[10px] font-black bg-rose-500/90 text-white px-1.5 py-0.2 rounded font-mono">
                  دين: {formatDZDPlain(custDebt)}
                </span>
              )}
              {custCredit > 0 && (
                <span className="text-[10px] font-black bg-emerald-400 text-slate-900 px-1.5 py-0.2 rounded font-mono">
                  رصيد: {formatDZDPlain(custCredit)}
                </span>
              )}
              <button
                onClick={onClearCustomer}
                className="text-white/80 hover:text-white p-0.5 transition-colors"
                title="إلغاء تحديد الزبون والعودة للدفع النقدي"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── ZONE 2: High-Density Table Header (Sticky) ─────────────── */}
      <div className="bg-slate-100/90 border-b border-slate-200 px-2 py-1 flex items-center text-[11px] font-black text-slate-500 shrink-0 select-none">
        <div className="w-6 shrink-0 text-center">#</div>
        <div className="flex-1 min-w-0 pr-2">السلعة</div>
        <div className="w-24 shrink-0 text-center">الكمية</div>
        <div className="w-20 shrink-0 text-left">السعر</div>
        <div className="w-6 shrink-0 text-center"></div>
      </div>

      {/* ── ZONE 3: High-Density Items Ledger (15+ Visible Rows) ───── */}
      <div className="flex-1 overflow-y-auto custom-scrollbar bg-white">
        <AnimatePresence initial={false}>
          {cart.map((item, index) => {
            const itemQty = toInt(item.qty);
            const itemPrice = toInt(item.price);
            const lineTotal = item.isScale
              ? Math.round(itemPrice * Math.abs(item.qty))
              : itemPrice * itemQty;
            const isNegative = itemQty < 0 || item.qty < 0;

            return (
              <CartItemRow
                key={item.cartItemId}
                index={index}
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
                toggleItemPriceMode={toggleItemPriceMode}
              />
            );
          })}
        </AnimatePresence>

        {isEmpty && (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-2 py-16 select-none">
            <ShoppingCart size={48} className="opacity-25 stroke-[1.5]" />
            <p className="font-bold text-slate-500 text-sm">السلة فارغة</p>
            <p className="text-xs text-slate-400">امسح باركود أو اختر من قائمة السلع</p>
          </div>
        )}
      </div>

      {/* ── ZONE 4: Secondary Quick-Actions Toolbar ─────────────────── */}
      <div className="bg-slate-100 border-t border-slate-200 px-2 py-1 flex items-center gap-1.5 shrink-0 select-none">
        <button
          onClick={onOpenHold}
          disabled={isEmpty}
          title="تعليق السلة الحالية (F8)"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 py-1 rounded border border-amber-200/70 disabled:opacity-40 transition-colors"
        >
          <PauseCircle size={12} />
          <span>تعليق</span>
          <kbd className="text-[9px] font-mono bg-white/80 px-1 rounded text-amber-800">F8</kbd>
        </button>

        <button
          onClick={clearCart}
          disabled={isEmpty}
          title="إفراغ السلة (Esc)"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 py-1 rounded border border-rose-200/70 disabled:opacity-40 transition-colors"
        >
          <Trash2 size={12} />
          <span>إفراغ</span>
          <kbd className="text-[9px] font-mono bg-white/80 px-1 rounded text-rose-800">Esc</kbd>
        </button>

        {globalDiscount > 0 ? (
          <button
            onClick={() => setGlobalDiscount(0)}
            title="إلغاء الخصم"
            className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 py-1 rounded border border-emerald-200/70 transition-colors"
          >
            <Tag size={12} />
            <span>-{formatDZDPlain(globalDiscount)}</span>
            <X size={11} />
          </button>
        ) : (
          <button
            onClick={() => setDiscountNumpadOpen(true)}
            disabled={isEmpty}
            title="إضافة خصم على الفاتورة (F6)"
            className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 py-1 rounded border border-indigo-200/70 disabled:opacity-40 transition-colors"
          >
            <Tag size={12} />
            <span>خصم</span>
            <kbd className="text-[9px] font-mono bg-white/80 px-1 rounded text-indigo-800">F6</kbd>
          </button>
        )}
      </div>

      {/* ── ZONE 5: THE DIGITAL TOTAL DISPLAY (المجموع في الأسفل) ───── */}
      <div className="bg-slate-900 text-white p-3 shrink-0 shadow-inner border-t border-slate-800">
        <div className="flex items-center justify-between text-xs text-slate-400 font-semibold mb-1">
          <span>
            {cart.length} أصناف — {totalPieces} قطعة
          </span>
          <div className="flex items-center gap-1.5">
            {globalDiscount > 0 && (
              <span className="text-emerald-400 font-mono font-bold">
                خصم: -{formatDZDPlain(globalDiscount)} دج
              </span>
            )}
            {isCreditSale && effectiveMarkupRate > 0 && (
              <span
                data-testid="credit-markup-badge"
                className="text-amber-300 font-mono font-bold bg-amber-950/70 border border-amber-500/40 px-1.5 py-0.5 rounded text-[11px]"
              >
                +زيادة آجل ({effectiveMarkupRate}%): +{formatDZDPlain(markupAmount)} دج
              </span>
            )}
          </div>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-extrabold text-slate-300">
            {isCreditSale ? 'المجموع الآجل المطلوب:' : 'المجموع الكلي:'}
          </span>
          <div className="text-left font-mono">
            <span
              data-testid="display-total"
              className={`text-4xl font-black tracking-tight ${
                isReturnMode
                  ? 'text-rose-400'
                  : isCreditSale
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            >
              {formatDZDPlain(Math.abs(displayTotal))}
            </span>
            <span className="text-sm font-bold text-slate-400 mr-1.5">د.ج</span>
          </div>
        </div>
      </div>

      {/* ── ZONE 6: SINGLE DOMINANT CHECKOUT BUTTON [ENTER] ────────── */}
      <div className="bg-white p-2.5 shrink-0 border-t border-slate-200">
        <button
          data-testid="checkout-btn"
          disabled={isEmpty}
          onClick={primaryAction.onClick}
          className={`w-full h-12 flex items-center justify-between px-4 rounded-xl font-black text-base text-white bg-gradient-to-l shadow-md disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] transition-all ${primaryAction.color}`}
        >
          <div className="flex items-center gap-2">
            <primaryAction.icon size={22} />
            <span>{primaryAction.label}</span>
          </div>
          <kbd className="font-mono text-xs bg-black/25 px-2 py-1 rounded text-white/90 border border-white/20">
            {primaryAction.shortcutHint}
          </kbd>
        </button>
      </div>

      {/* ── Modals (Safe & Tested) ─────────────────────────────────── */}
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
