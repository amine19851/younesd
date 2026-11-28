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
  Loader2,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import type { Customer, CartItem } from '../../../../shared/types';
import { computeCartPayableSummary, type CartTaxPolicy } from '../../../../core/financial/taxMath';
import { fromCents } from '../../../../core/financial/money';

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
        className={`group flex items-center px-3 py-2 sm:py-2.5 text-xs border-b transition-all cursor-pointer select-none ${
          isActive
            ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100 font-medium ring-2 ring-emerald-500/30 shadow-xs'
            : isNegative
              ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
              : index % 2 === 0
                ? 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                : 'bg-slate-50/60 dark:bg-slate-900/60 border-slate-100 dark:border-slate-800/80 hover:bg-slate-100/70 dark:hover:bg-slate-800/80'
        }`}
      >
        {/* Col 1: Index */}
        <div className="w-6 shrink-0 text-center font-mono tabular-nums font-bold text-slate-400 text-xs">
          {index + 1}
        </div>

        {/* Col 2: Name & Unit Details */}
        <div className="flex-1 min-w-0 pr-2">
          <div className="flex items-center gap-1.5">
            <span
              className="font-black text-slate-900 dark:text-slate-100 text-[14px] sm:text-[15px] truncate leading-tight tracking-tight"
              title={item.name}
            >
              {item.name}
            </span>
            {item.isScale && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-amber-800 bg-amber-100 border border-amber-200/80 px-1.5 py-0.5 rounded shrink-0">
                <Scale size={10} /> ميزان
              </span>
            )}
            {item.packLabel && !item.isScale && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-black text-indigo-800 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800 px-1.5 py-0.5 rounded shrink-0">
                📦 {item.packLabel}
              </span>
            )}
            {isNegative && (
              <span className="text-[10px] font-black text-red-600 bg-red-100 border border-red-200 px-1.5 py-0.5 rounded shrink-0">
                إرجاع
              </span>
            )}
          </div>
          {/* Subtext: Price / Unit toggle */}
          <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
            <button
              onClick={e => {
                e.stopPropagation();
                setPriceEditItem(item);
              }}
              title="تعديل السعر الفردي"
              aria-label={`تعديل السعر لـ ${item.name}`}
              className="hover:text-indigo-600 hover:underline font-mono tabular-nums inline-flex items-center gap-1 font-bold"
            >
              {item.sellPrice && itemPrice !== toInt(item.sellPrice) && (
                <span className="line-through text-slate-400 dark:text-slate-500 text-[11px]">
                  {formatDZDPlain(toInt(item.sellPrice))}
                </span>
              )}
              <span className="text-slate-700 dark:text-slate-300">
                {formatDZDPlain(itemPrice)} دج
              </span>
            </button>
            {toggleItemPriceMode && (
              <button
                onClick={e => {
                  e.stopPropagation();
                  toggleItemPriceMode(item.cartItemId);
                }}
                title={
                  item.isWholesale
                    ? 'التحويل لسعر التجزئة'
                    : item.isSemiWholesale
                      ? 'التحويل لسعر الجملة'
                      : 'التحويل لسعر شبه الجملة أو الجملة'
                }
                aria-label={`تبديل وضع السعر لـ ${item.name}`}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                  item.isWholesale
                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-700'
                    : item.isSemiWholesale
                      ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-700'
                      : item.isManualPrice
                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-700'
                        : 'bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600'
                }`}
              >
                {item.isWholesale
                  ? 'جملة'
                  : item.isSemiWholesale
                    ? 'نصف جملة'
                    : item.isManualPrice
                      ? 'سعر خاص'
                      : 'تجزئة'}
              </button>
            )}
            {Boolean(item.unitsPerPack && item.unitsPerPack > 1 && !item.isScale) && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  posSounds.playAdd();
                  const pack = item.unitsPerPack!;
                  const cur = Math.abs(itemQty);
                  const next = cur < pack ? pack : cur + pack;
                  updateQty(item.cartItemId, isNegative ? -next : next);
                  notify.info(`تم تطبيق كرتونة (${next} حبة)`);
                }}
                title={`تحويل إلى كرتونة (${item.unitsPerPack} حبة)`}
                aria-label={`إضافة كرتونة من ${item.name}`}
                className="px-1.5 py-0.5 rounded text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition-colors"
              >
                📦 ×{item.unitsPerPack}
              </button>
            )}
          </div>
        </div>

        {/* Col 3: Quantity Controls */}
        <div className="w-28 sm:w-32 shrink-0 flex items-center justify-center gap-1.5">
          {(() => {
            const packStep =
              !item.isScale && item.packBarcode && item.packUnits && item.packUnits > 1
                ? item.packUnits
                : 1;
            const atMinStep = item.isScale
              ? Math.abs(item.qty) <= 0.1
              : Math.abs(itemQty) <= packStep;
            return (
              <>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    posSounds.playRemove();
                    if (item.isScale) {
                      const cur = Math.abs(item.qty);
                      const next = Math.round((cur - 0.1) * 1000) / 1000;
                      if (next <= 0) removeFromCart(item.cartItemId);
                      else updateQty(item.cartItemId, isNegative ? -next : next);
                    } else {
                      if (Math.abs(itemQty) <= packStep) removeFromCart(item.cartItemId);
                      else
                        updateQty(item.cartItemId, itemQty - (isNegative ? -packStep : packStep));
                    }
                  }}
                  title={
                    item.isScale
                      ? 'تقليل الوزن (0.1 كغ)'
                      : packStep > 1
                        ? `تقليل (${packStep} وحدة)`
                        : 'تقليل الكمية'
                  }
                  aria-label={`تقليل كمية ${item.name}`}
                  className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 active:scale-95 transition-all"
                >
                  {atMinStep ? <Trash2 size={14} /> : <Minus size={14} />}
                </button>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    setQtyEditItem(item);
                  }}
                  title={item.isScale ? 'تعديل الوزن يدوياً' : 'تعديل الكمية يدوياً'}
                  aria-label={`تعديل كمية ${item.name} يدوياً`}
                  className="font-mono tabular-nums font-black text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline min-w-[28px] sm:min-w-[32px] text-center text-xs sm:text-sm px-1 py-1"
                >
                  {item.isScale
                    ? Math.abs(item.qty) < 1
                      ? Number(Math.abs(item.qty).toFixed(3)).toString()
                      : Math.abs(item.qty)
                    : Math.abs(itemQty)}
                </button>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    posSounds.playAdd();
                    if (item.isScale) {
                      const cur = Math.abs(item.qty);
                      const next = Math.round((cur + 0.1) * 1000) / 1000;
                      updateQty(item.cartItemId, isNegative ? -next : next);
                    } else {
                      updateQty(item.cartItemId, itemQty + (isNegative ? -packStep : packStep));
                    }
                  }}
                  title={
                    item.isScale
                      ? 'زيادة الوزن (0.1 كغ)'
                      : packStep > 1
                        ? `زيادة (${packStep} وحدة)`
                        : 'زيادة الكمية'
                  }
                  aria-label={`زيادة كمية ${item.name}`}
                  className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 active:scale-95 transition-all"
                >
                  <Plus size={14} />
                </button>
              </>
            );
          })()}
        </div>

        {/* Col 4: Line Total */}
        <div className="w-20 sm:w-24 shrink-0 text-left pl-1">
          <span
            className={`font-mono tabular-nums font-black text-sm sm:text-base ${
              isNegative ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatDZDPlain(Math.abs(lineTotal))}
          </span>
        </div>

        {/* Col 5: Direct Row Delete */}
        <div className="w-7 sm:w-8 shrink-0 flex items-center justify-center">
          <button
            onClick={e => {
              e.stopPropagation();
              posSounds.playRemove();
              removeFromCart(item.cartItemId);
            }}
            title="حذف هذا السطر (Delete)"
            aria-label={`حذف ${item.name} من السلة`}
            className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition-all"
          >
            <Trash2 size={14} />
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
  onToggleReturnMode?: () => void;
  toggleItemPriceMode?: (id: string) => void;
  isDiscountOpen?: boolean;
  setIsDiscountOpen?: (val: boolean) => void;
  activePriceTier?: 'retail' | 'semi_wholesale' | 'wholesale';
  onApplyPriceTier?: (tier: 'retail' | 'semi_wholesale' | 'wholesale') => void;
  onOpenDebtPayment?: () => void;
  isSubmitting?: boolean;
  promoDiscountDzd?: number;
  taxPolicy?: CartTaxPolicy | null;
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
  paymentMethod = 'cash',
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
  onToggleReturnMode,
  toggleItemPriceMode,
  isDiscountOpen,
  setIsDiscountOpen,
  activePriceTier,
  onApplyPriceTier,
  onOpenDebtPayment,
  isSubmitting = false,
  promoDiscountDzd = 0,
  taxPolicy = null,
}) => {
  const [localDiscountOpen, setLocalDiscountOpen] = useState(false);
  const discountNumpadOpen = isDiscountOpen !== undefined ? isDiscountOpen : localDiscountOpen;
  const setDiscountNumpadOpen = setIsDiscountOpen || setLocalDiscountOpen;
  const [qtyEditItem, setQtyEditItem] = useState<CartItem | null>(null);
  const [priceEditItem, setPriceEditItem] = useState<CartItem | null>(null);

  const isEmpty = cart.length === 0;
  const custDebt = toInt(selectedCustomer?.debt ?? selectedCustomer?.currentDebt ?? 0);
  const custCredit = toInt(selectedCustomer?.creditBalance ?? 0);
  const custName = selectedCustomer?.name ?? '';
  const custPhone = selectedCustomer?.phone ?? '';
  const totalPieces = cart.reduce((s, it) => s + (it.isScale ? 1 : Math.abs(toInt(it.qty))), 0);

  const handleClearWithConfirm = async () => {
    if (isEmpty) return;
    if (cart.length > 1) {
      const confirmed = await notify.confirm('هل أنت متأكد من رغبتك في إفراغ السلة بالكامل؟');
      if (!confirmed) return;
    }
    posSounds.playRemove();
    clearCart();
    notify.info('تم إفراغ السلة');
  };

  // Single dominant action label aligned identically with Enter shortcut behavior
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
        label: 'تسجيل بيع آجل',
        shortcutHint: '↵ Enter',
        icon: Wallet,
        color:
          'from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 shadow-amber-500/20',
        onClick: onOpenCheckout,
      };
    }
    if (paymentMethod === 'split') {
      return {
        label: 'دفع مفصّل / مختلط',
        shortcutHint: '↵ Enter',
        icon: Wallet,
        color:
          'from-violet-700 to-indigo-600 hover:from-violet-800 hover:to-indigo-700 shadow-violet-500/20',
        onClick: onOpenCheckout,
      };
    }
    return {
      label: 'دفع نقدي فوري',
      shortcutHint: '↵ Enter',
      icon: Banknote,
      color:
        'from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-500/20',
      onClick: onConfirmSale,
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
      className="flex flex-col h-full bg-slate-50 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 focus:outline-none"
      dir="rtl"
    >
      {/* ── ZONE 1: Top Compact Customer & Mode Bar (38px) ─────────── */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 py-1.5 shrink-0 flex items-center justify-between gap-2 shadow-xs">
        {isReturnMode ? (
          <div className="flex-1 flex items-center justify-between px-2.5 py-1 bg-red-600 text-white rounded-lg font-black text-xs shadow-xs">
            <div className="flex items-center gap-1.5">
              <RotateCcw size={13} className="animate-spin" />
              <span>⚠️ وضع الإرجاع نشط</span>
            </div>
            {onToggleReturnMode && (
              <button
                onClick={onToggleReturnMode}
                className="bg-white/20 hover:bg-white/30 text-white text-[10px] px-2 py-0.5 rounded transition-colors"
                title="إلغاء وضع الإرجاع"
                aria-label="إلغاء وضع الإرجاع"
              >
                إلغاء الإرجاع
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1 min-w-0 flex items-center gap-2">
            {!selectedCustomer ? (
              <button
                onClick={onOpenCustomerSelect}
                aria-label="اختيار زبون عادي (F5)"
                className="flex-1 min-w-0 whitespace-nowrap flex items-center justify-center gap-1.5 border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-lg py-1 px-2 text-xs font-bold text-slate-600 dark:text-slate-300 transition-colors"
              >
                <UserPlus size={13} className="shrink-0" />
                <span>زبون عادي</span>
                <kbd className="text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-400 px-1 rounded shrink-0">
                  F5
                </kbd>
              </button>
            ) : (
              <div className="flex-1 flex items-center justify-between gap-2 bg-gradient-to-l from-indigo-700 to-blue-600 text-white px-2.5 py-1 rounded-lg min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-extrabold text-xs truncate">{custName}</span>
                  {custPhone && (
                    <span
                      className="text-[10px] text-indigo-200 font-mono truncate max-w-[96px] shrink-0 hidden sm:inline"
                      dir="ltr"
                    >
                      ({custPhone})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {custDebt > 0 && (
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-black bg-rose-500/90 text-white px-1.5 py-0.5 rounded font-mono whitespace-nowrap">
                        دين: {formatDZDPlain(custDebt)}
                      </span>
                      {onOpenDebtPayment && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onOpenDebtPayment();
                          }}
                          title="سداد دفعة من الدين الآن"
                          aria-label="سداد دفعة من الدين"
                          className="text-[10px] font-black bg-emerald-500 hover:bg-emerald-400 text-white px-1.5 py-0.5 rounded shadow-xs transition-colors"
                        >
                          سداد
                        </button>
                      )}
                    </div>
                  )}
                  {custCredit > 0 && (
                    <span className="text-[10px] font-black bg-emerald-400 text-slate-900 px-1.5 py-0.5 rounded font-mono whitespace-nowrap">
                      رصيد: {formatDZDPlain(custCredit)}
                    </span>
                  )}
                  <button
                    onClick={onClearCustomer}
                    className="text-white/80 hover:text-white p-0.5 shrink-0"
                    title="إلغاء تحديد الزبون"
                    aria-label="إلغاء تحديد الزبون"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}
            <button
              onClick={onToggleReturnMode || onOpenCheckout}
              aria-label="تفعيل وضع الإرجاع (F3)"
              className="flex items-center justify-center gap-1 rounded-lg py-1 px-2.5 text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 transition-colors border border-slate-200 dark:border-slate-700 shrink-0 whitespace-nowrap"
            >
              <RotateCcw size={13} />
              <span>إرجاع</span>
              <kbd className="text-[10px] font-mono bg-white dark:bg-slate-900 text-slate-400 px-1 rounded">
                F3
              </kbd>
            </button>
          </div>
        )}
      </div>

      {/* ── ZONE 1.5: Price Tier Quick Switcher ─────────────────────── */}
      {onApplyPriceTier && (
        <div className="bg-slate-100/90 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-800 px-3 py-1 flex items-center justify-between text-xs select-none">
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            مستوى التسعير:
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onApplyPriceTier('retail')}
              className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                activePriceTier === 'retail' || !activePriceTier
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              تجزئة
            </button>
            <button
              type="button"
              onClick={() => onApplyPriceTier('semi_wholesale')}
              className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                activePriceTier === 'semi_wholesale'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              نصف جملة
            </button>
            <button
              type="button"
              onClick={() => onApplyPriceTier('wholesale')}
              className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                activePriceTier === 'wholesale'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              جملة
            </button>
          </div>
        </div>
      )}

      {/* ── ZONE 2: High-Density Table Header (Sticky) ─────────────── */}
      <div className="bg-slate-100/95 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-800 px-3 py-1.5 flex items-center text-xs font-black text-slate-500 dark:text-slate-400 shrink-0 select-none">
        <div className="w-6 shrink-0 text-center">#</div>
        <div className="flex-1 min-w-0 pr-2">السلعة</div>
        <div className="w-28 sm:w-32 shrink-0 text-center">الكمية</div>
        <div className="w-20 sm:w-24 shrink-0 text-left pl-1">المجموع</div>
        <div className="w-7 sm:w-8 shrink-0 text-center"></div>
      </div>

      {/* ── ZONE 3: High-Density Items Ledger (15+ Visible Rows) ───── */}
      <div className="flex-1 overflow-y-auto custom-scrollbar bg-white dark:bg-slate-900">
        <AnimatePresence initial={false}>
          {cart.map((item, index) => {
            const itemQty = toInt(item.qty);
            const itemPrice = Math.round((item.price ?? 0) * 100) / 100;
            const lineTotal = item.isScale
              ? Math.round(itemPrice * Math.abs(item.qty) * 100) / 100
              : Math.round(itemPrice * itemQty * 100) / 100;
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
      <div className="bg-slate-100 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 px-2 py-1 flex items-center gap-1.5 shrink-0 select-none">
        <button
          onClick={onOpenHold}
          disabled={isEmpty}
          title="تعليق السلة الحالية (F8)"
          aria-label="تعليق السلة الحالية (F8)"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 py-1 rounded border border-amber-200/70 dark:border-amber-800/60 disabled:opacity-40 transition-colors"
        >
          <PauseCircle size={12} />
          <span>تعليق</span>
          <kbd className="text-[9px] font-mono bg-white/80 dark:bg-slate-800 px-1 rounded text-amber-800 dark:text-amber-300">
            F8
          </kbd>
        </button>

        <button
          onClick={handleClearWithConfirm}
          disabled={isEmpty || isSubmitting}
          title="إفراغ السلة (Esc)"
          aria-label="إفراغ السلة (Esc)"
          className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900/50 py-1 rounded border border-rose-200/70 disabled:opacity-40 transition-colors"
        >
          <Trash2 size={12} />
          <span>إفراغ</span>
          <kbd className="text-[9px] font-mono bg-white/80 dark:bg-slate-800 px-1 rounded text-rose-800 dark:text-rose-300">
            Esc
          </kbd>
        </button>

        {globalDiscount > 0 ? (
          <button
            onClick={() => setGlobalDiscount(0)}
            title="إلغاء الخصم"
            aria-label="إلغاء الخصم"
            className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 py-1 rounded border border-emerald-200/70 dark:border-emerald-800/60 transition-colors"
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
            aria-label="إضافة خصم على الفاتورة (F6)"
            className="flex-1 flex items-center justify-center gap-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 py-1 rounded border border-indigo-200/70 dark:border-indigo-800/60 disabled:opacity-40 transition-colors"
          >
            <Tag size={12} />
            <span>خصم</span>
            <kbd className="text-[9px] font-mono bg-white/80 dark:bg-slate-800 px-1 rounded text-indigo-800 dark:text-indigo-300">
              F6
            </kbd>
          </button>
        )}
      </div>

      {/* ── ZONE 5: THE DIGITAL TOTAL DISPLAY (المجموع الرقمي الفاخر) ───── */}
      {(() => {
        const netSummary = computeCartPayableSummary({
          cart,
          globalDiscount,
          promoDiscountDzd,
          taxPolicy,
          isReturnMode,
        });
        const activePromoDzd =
          !isReturnMode && total > 0 ? fromCents(netSummary.promoDiscountCents) : 0;
        const exclusiveTaxDzd =
          !isReturnMode && total > 0 ? fromCents(netSummary.exclusiveAddedTaxCents) : 0;
        const hasAdjustments = activePromoDzd > 0 || exclusiveTaxDzd > 0;
        const displayTotalAmount =
          cart.length > 0 && hasAdjustments
            ? (isReturnMode || total < 0 ? -1 : 1) * fromCents(netSummary.settledTotalCents)
            : total;
        return (
          <div className="bg-slate-950 text-white p-3.5 sm:p-4 shrink-0 shadow-2xl border-t-2 border-emerald-500/30">
            <div className="flex items-center justify-between flex-wrap gap-1.5 text-xs text-slate-400 font-bold mb-1.5 pb-1 border-b border-slate-800/80">
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-slate-300">
                  {cart.length} أصناف — {totalPieces} قطعة
                </span>
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {globalDiscount > 0 && (
                  <span className="text-amber-400 font-mono font-black bg-amber-400/10 px-2 py-0.5 rounded border border-amber-400/20">
                    خصم: -{formatDZDPlain(globalDiscount)} دج
                  </span>
                )}
                {activePromoDzd > 0 && (
                  <span className="text-sky-300 font-mono font-black bg-sky-400/10 px-2 py-0.5 rounded border border-sky-400/20">
                    عروض: -{formatDZDPlain(activePromoDzd)} دج
                  </span>
                )}
                {exclusiveTaxDzd > 0 && (
                  <span className="text-indigo-300 font-mono font-black bg-indigo-400/10 px-2 py-0.5 rounded border border-indigo-400/20">
                    +TVA: {formatDZDPlain(exclusiveTaxDzd)} دج
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs sm:text-sm font-extrabold text-slate-300">
                {isReturnMode ? 'المبلغ المسترجع:' : 'المجموع الكلي:'}
              </span>
              <div className="text-left font-mono tabular-nums">
                <span
                  className={`text-4xl sm:text-5xl font-black tracking-tight drop-shadow-[0_2px_10px_rgba(52,211,153,0.3)] ${
                    isReturnMode
                      ? 'text-rose-400 drop-shadow-[0_2px_10px_rgba(244,63,94,0.3)]'
                      : 'text-emerald-400'
                  }`}
                >
                  {formatDZDPlain(Math.abs(displayTotalAmount))}
                </span>
                <span className="text-base sm:text-lg font-bold text-slate-400 mr-1.5">د.ج</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── ZONE 6: QUICK PAYMENT TOGGLE + DOMINANT CHECKOUT BUTTON ── */}
      <div className="bg-white dark:bg-slate-900 p-2.5 sm:p-3 shrink-0 border-t border-slate-200 dark:border-slate-800 space-y-2">
        {!isReturnMode && (
          <div
            role="group"
            aria-label="اختيار طريقة الدفع السريع"
            className="grid grid-cols-3 gap-1.5"
          >
            <button
              type="button"
              data-testid="payment-method-cash"
              aria-pressed={paymentMethod === 'cash'}
              onClick={() => setPaymentMethod('cash')}
              className={`h-9 rounded-xl text-xs font-black border transition-colors flex items-center justify-center gap-1.5 ${
                paymentMethod === 'cash'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-400'
              }`}
            >
              <Banknote size={14} />
              <span>نقدي</span>
            </button>
            <button
              type="button"
              data-testid="payment-method-credit"
              aria-pressed={paymentMethod === 'credit'}
              onClick={() => setPaymentMethod('credit')}
              className={`h-9 rounded-xl text-xs font-black border transition-colors flex items-center justify-center gap-1.5 ${
                paymentMethod === 'credit'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-400'
              }`}
            >
              <Wallet size={14} />
              <span>آجل</span>
            </button>
            <button
              type="button"
              data-testid="payment-method-detailed"
              disabled={isEmpty}
              onClick={onOpenCheckout}
              aria-label="دفع مفصّل (F4)"
              className={`h-9 rounded-xl text-xs font-black border transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed ${
                paymentMethod === 'split'
                  ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-violet-50 dark:hover:bg-violet-950/40 hover:text-violet-700 dark:hover:text-violet-400'
              }`}
            >
              <span>دفع مفصّل</span>
              <kbd className="text-[10px] font-mono bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-400 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-bold">
                F4
              </kbd>
            </button>
          </div>
        )}
        <button
          data-testid="checkout-btn"
          disabled={isEmpty || isSubmitting}
          onClick={primaryAction.onClick}
          aria-label={
            isSubmitting
              ? 'جاري معالجة البيع...'
              : `${primaryAction.label} (${primaryAction.shortcutHint})`
          }
          className={`w-full h-12 sm:h-14 flex items-center justify-between px-5 rounded-xl font-black text-base sm:text-lg text-white bg-gradient-to-l shadow-md disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] transition-all ${primaryAction.color}`}
        >
          <div className="flex items-center gap-2.5">
            {isSubmitting ? (
              <>
                <Loader2 size={24} className="shrink-0 animate-spin" />
                <span className="tracking-wide">جاري معالجة البيع...</span>
              </>
            ) : (
              <>
                <primaryAction.icon size={24} className="shrink-0" />
                <span className="tracking-wide">{primaryAction.label}</span>
              </>
            )}
          </div>
          {!isSubmitting && (
            <kbd className="font-mono text-xs sm:text-sm bg-black/30 px-2.5 py-1 rounded-lg text-white font-bold border border-white/20 shadow-inner">
              {primaryAction.shortcutHint}
            </kbd>
          )}
        </button>
      </div>

      {/* ── Modals (Safe & Tested) ─────────────────────────────────── */}
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="تعديل الخصم (دج)"
        isPrice={true}
        initialValue={globalDiscount}
        presets={[50, 100, 200, 500, 1000]}
        presetUnit="دج"
        onConfirm={(val: number) => setGlobalDiscount(Math.round(val * 100) / 100)}
      />
      {qtyEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setQtyEditItem(null)}
          title={qtyEditItem.isScale ? 'تعديل الوزن (كغ)' : 'تعديل الكمية'}
          isPrice={Boolean(qtyEditItem.isScale)}
          initialValue={
            qtyEditItem.isScale ? Math.abs(qtyEditItem.qty) : Math.abs(toInt(qtyEditItem.qty))
          }
          onConfirm={(val: number) => {
            const finalVal = qtyEditItem.isScale ? Math.round(val * 1000) / 1000 : toInt(val);
            if (finalVal > 0) {
              const sign = qtyEditItem.qty < 0 || isReturnMode ? -1 : 1;
              updateQty(qtyEditItem.cartItemId, sign * finalVal);
            } else {
              removeFromCart(qtyEditItem.cartItemId);
            }
            setQtyEditItem(null);
          }}
        />
      )}
      {priceEditItem && (
        <NumpadModal
          isOpen={true}
          onClose={() => setPriceEditItem(null)}
          title="تعديل السعر (دج)"
          isPrice={true}
          initialValue={priceEditItem.price}
          onConfirm={(val: number) => {
            const enteredCents = Math.round(val * 100);
            const buyCents = Math.round((priceEditItem.buyPrice ?? 0) * 100);
            if (buyCents > 0 && enteredCents < buyCents) {
              notify.warning(
                `السعر المدخل (${val} دج) أقل من سعر الشراء (${priceEditItem.buyPrice ?? 0} دج) — تم الإلغاء`
              );
              setPriceEditItem(null);
              return;
            }
            const priceDinar = Math.round(val * 100) / 100;
            updatePrice(priceEditItem.cartItemId, priceDinar);
            setPriceEditItem(null);
          }}
        />
      )}
    </div>
  );
};

export default CartPanel;
