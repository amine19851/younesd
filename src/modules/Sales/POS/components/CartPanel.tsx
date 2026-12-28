// SuperPOS Desktop Supermarket Tabular Receipt Ledger (CartPanel V3)
// Optimized for Desktop screens, non-touch keyboard/scanner operation:
// High-density tabular journal (15+ visible items), Total at the BOTTOM,
// one dominant Pay Button with [Enter] indicator, and zero-mouse keyboard workflow.

import React, { useState, useEffect, useRef, useCallback } from 'react';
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
  Rows3,
  Rows2,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ArrowLeftRight,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { useDisplaySettings } from '../../../../shared/utils/displaySettings';
import type { Customer, CartItem } from '../../../../shared/types';
import { computeCartPayableSummary, type CartTaxPolicy } from '../../../../core/financial/taxMath';
import { fromCents } from '../../../../core/financial/money';
import type { CartOversoldItem } from '../utils/stockAvailability';
import type { ExchangeSummary } from '../hooks/useCartLogic';

const toInt = (n: number | undefined | null): number => Math.round(n ?? 0);
const CART_DENSITY_STORAGE_KEY = 'pos_cart_density';
type CartRowDensity = 'compact' | 'comfortable';

interface CartItemRowProps {
  item: CartItem;
  index: number;
  isActive: boolean;
  isNegative: boolean;
  isCompact: boolean;
  itemQty: number;
  itemPrice: number;
  lineTotal: number;
  setActiveCartItemId: (id: string | null) => void;
  setPriceEditItem: (item: CartItem) => void;
  setQtyEditItem: (item: CartItem) => void;
  removeFromCart: (id: string) => void;
  updateQty: (id: string, qty: number) => boolean | void;
  toggleItemPriceMode?: (id: string) => void;
  toggleItemReturnSign?: (id: string) => void;
  oversoldInfo?: CartOversoldItem;
}

const CartItemRow = React.memo(
  ({
    item,
    index,
    isActive,
    isNegative,
    isCompact,
    itemQty,
    itemPrice,
    lineTotal,
    setActiveCartItemId,
    setPriceEditItem,
    setQtyEditItem,
    removeFromCart,
    updateQty,
    toggleItemPriceMode,
    toggleItemReturnSign,
    oversoldInfo,
  }: CartItemRowProps) => {
    return (
      <div
        data-testid="cart-line"
        data-cart-item-id={item.cartItemId}
        onClick={() => setActiveCartItemId(item.cartItemId)}
        className={`group flex items-center border-b transition-all cursor-pointer select-none ${
          isCompact ? 'px-2.5 py-1 text-xs' : 'px-3 py-2 text-xs'
        } ${
          isActive
            ? 'bg-indigo-50/85 dark:bg-indigo-950/45 border-indigo-300 dark:border-indigo-800 text-indigo-950 dark:text-indigo-100 font-medium ring-2 ring-[#4f46e5]/30 shadow-xs'
            : isNegative
              ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100'
              : index % 2 === 0
                ? 'bg-white dark:bg-slate-900 border-zinc-100 dark:border-slate-800/80 hover:bg-zinc-50 dark:hover:bg-slate-800/60'
                : 'bg-[#fafafa] dark:bg-slate-800/45 border-zinc-100 dark:border-slate-800/80 hover:bg-zinc-100/75 dark:hover:bg-slate-800/75'
        }`}
      >
        {/* Col 1: Index */}
        <div className="w-5 shrink-0 text-center font-sans tabular-nums font-bold text-slate-400 text-[11px]">
          {index + 1}
        </div>

        {/* Col 2: Name & Unit Details */}
        <div className="flex-1 min-w-0 pr-1.5">
          <div className="flex items-center gap-1">
            <span
              className={`font-black text-slate-900 dark:text-slate-100 truncate leading-tight tracking-tight ${
                isCompact ? 'text-[15px]' : 'text-[15px] sm:text-[16px]'
              }`}
              title={item.name}
            >
              {item.name}
            </span>
            {item.isScale && (
              <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800 px-1 py-0.2 rounded shrink-0">
                <Scale size={9} /> ميزان
              </span>
            )}
            {item.packLabel && !item.isScale && (
              <span className="inline-flex items-center gap-0.5 text-[9px] font-black text-indigo-800 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800 px-1 py-0.2 rounded shrink-0">
                📦 {item.packLabel}
              </span>
            )}
            {isNegative && (
              <span className="text-[9px] font-black text-red-600 dark:text-rose-300 bg-red-100 dark:bg-rose-950/60 border border-red-200 dark:border-rose-800 px-1 py-0.2 rounded shrink-0">
                إرجاع
              </span>
            )}
            {!isNegative && oversoldInfo && (
              <span
                title={`الرصيد سينخفض إلى ${oversoldInfo.stockAfter}`}
                className="text-[9px] font-black text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 px-1 py-0.2 rounded shrink-0"
              >
                سالب ({oversoldInfo.stockAfter})
              </span>
            )}
            {!isNegative && oversoldInfo?.hasMissingCost && (
              <span
                title="سعر الشراء 0 دج — يرجى تغطيته بفاتورة شراء"
                className="text-[9px] font-black text-rose-700 dark:text-rose-300 bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 px-1 py-0.2 rounded shrink-0"
              >
                بلا تكلفة
              </span>
            )}
          </div>
          {/* Subtext: Price / Unit toggle */}
          <div
            className={`text-slate-500 flex items-center gap-1.5 ${
              isCompact ? 'text-[12px] leading-tight mt-0.5' : 'text-[12px] mt-0.5'
            }`}
          >
            <button
              onClick={e => {
                e.stopPropagation();
                setPriceEditItem(item);
              }}
              title="تعديل السعر الفردي"
              aria-label={`تعديل السعر لـ ${item.name}`}
              className="hover:text-[#4f46e5] hover:underline font-sans tabular-nums inline-flex items-center gap-1 font-bold"
            >
              {item.sellPrice && itemPrice !== toInt(item.sellPrice) && (
                <span className="line-through text-slate-400 dark:text-slate-500 text-[10px]">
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
                className={`px-1.5 rounded text-[9px] font-bold transition-colors ${
                  isCompact ? 'py-0' : 'py-0.5'
                } ${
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
            {toggleItemReturnSign && (
              <button
                type="button"
                data-testid="toggle-line-return"
                onClick={e => {
                  e.stopPropagation();
                  posSounds.playRemove();
                  toggleItemReturnSign(item.cartItemId);
                }}
                title={
                  isNegative
                    ? 'تحويل هذا السطر إلى بيع (+)'
                    : 'تحويل هذا السطر إلى إرجاع (-) [Shift+F3]'
                }
                aria-label={`تبديل بيع/إرجاع لـ ${item.name}`}
                className={`px-1 rounded text-[9px] font-black transition-colors inline-flex items-center gap-0.5 ${
                  isCompact ? 'py-0' : 'py-0.5'
                } ${
                  isNegative
                    ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-indigo-50 hover:text-indigo-600'
                }`}
              >
                <ArrowLeftRight size={9} />
              </button>
            )}
            {Boolean(item.unitsPerPack && item.unitsPerPack > 1 && !item.isScale) && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  const pack = item.unitsPerPack!;
                  const cur = Math.abs(itemQty);
                  const next = cur < pack ? pack : cur + pack;
                  const updated = updateQty(item.cartItemId, isNegative ? -next : next);
                  if (updated !== false) {
                    posSounds.playAdd();
                    notify.info(`تم تطبيق كرتونة (${next} حبة)`);
                  }
                }}
                title={`تحويل إلى كرتونة (${item.unitsPerPack} حبة)`}
                aria-label={`إضافة كرتونة من ${item.name}`}
                className="px-1.5 py-0 rounded text-[9px] font-black bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
              >
                📦 ×{item.unitsPerPack}
              </button>
            )}
          </div>
        </div>

        {/* Col 3: Quantity Controls */}
        <div className="w-24 sm:w-28 shrink-0 flex items-center justify-center gap-1">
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
                    if (item.isScale) {
                      const cur = Math.abs(item.qty);
                      const next = Math.round((cur - 0.1) * 1000) / 1000;
                      if (next <= 0) {
                        posSounds.playRemove();
                        removeFromCart(item.cartItemId);
                      } else {
                        const updated = updateQty(item.cartItemId, isNegative ? -next : next);
                        if (updated !== false) posSounds.playRemove();
                      }
                    } else {
                      if (Math.abs(itemQty) <= packStep) {
                        posSounds.playRemove();
                        removeFromCart(item.cartItemId);
                      } else {
                        const updated = updateQty(
                          item.cartItemId,
                          itemQty - (isNegative ? -packStep : packStep)
                        );
                        if (updated !== false) posSounds.playRemove();
                      }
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
                  className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 active:scale-95 transition-all"
                >
                  {atMinStep ? <Trash2 size={13} /> : <Minus size={13} />}
                </button>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    setQtyEditItem(item);
                  }}
                  title={item.isScale ? 'تعديل الوزن يدوياً' : 'تعديل الكمية يدوياً'}
                  aria-label={`تعديل كمية ${item.name} يدوياً`}
                  className="font-sans tabular-nums font-black text-slate-900 dark:text-slate-100 hover:text-[#4f46e5] dark:hover:text-indigo-400 hover:underline min-w-[26px] text-center text-xs sm:text-sm px-0.5 py-0.5"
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
                    let updated: boolean | void;
                    if (item.isScale) {
                      const cur = Math.abs(item.qty);
                      const next = Math.round((cur + 0.1) * 1000) / 1000;
                      updated = updateQty(item.cartItemId, isNegative ? -next : next);
                    } else {
                      updated = updateQty(
                        item.cartItemId,
                        itemQty + (isNegative ? -packStep : packStep)
                      );
                    }
                    if (updated !== false) {
                      posSounds.playAdd();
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
                  className="w-7 h-7 flex items-center justify-center rounded-lg bg-zinc-100 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-950/50 text-slate-600 dark:text-slate-300 hover:text-[#4f46e5] dark:hover:text-indigo-400 active:scale-95 transition-all"
                >
                  <Plus size={13} />
                </button>
              </>
            );
          })()}
        </div>

        {/* Col 4: Line Total */}
        <div className="w-[74px] sm:w-20 shrink-0 text-left pl-1">
          <span
            className={`font-sans tabular-nums font-black ${
              isCompact ? 'text-[14px]' : 'text-[15px]'
            } ${
              isNegative ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatDZDPlain(Math.abs(lineTotal))}
          </span>
        </div>

        {/* Col 5: Direct Row Delete */}
        <div className="w-7 shrink-0 flex items-center justify-center">
          <button
            onClick={e => {
              e.stopPropagation();
              posSounds.playRemove();
              removeFromCart(item.cartItemId);
            }}
            title="حذف هذا السطر (Delete)"
            aria-label={`حذف ${item.name} من السلة`}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 opacity-70 group-hover:opacity-100 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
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
  updateQty: (id: string, qty: number) => boolean | void;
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
  toggleItemReturnSign?: (id: string) => void;
  isExchangeCart?: boolean;
  exchangeSummary?: ExchangeSummary | null;
  linkedOriginalDocId?: string | null;
  onClearLinkedOriginalDoc?: () => void;
  isDiscountOpen?: boolean;
  setIsDiscountOpen?: (val: boolean) => void;
  activePriceTier?: 'retail' | 'semi_wholesale' | 'wholesale';
  onApplyPriceTier?: (tier: 'retail' | 'semi_wholesale' | 'wholesale') => void;
  onOpenDebtPayment?: () => void;
  isSubmitting?: boolean;
  promoDiscountDzd?: number;
  taxPolicy?: CartTaxPolicy | null;
  isCartExpanded?: boolean;
  onToggleExpandCart?: () => void;
  oversoldItems?: CartOversoldItem[];
  requirePinForNegativeStock?: boolean;
  cartPanelRef?: React.RefObject<HTMLDivElement | null>;
  hideTotalStrip?: boolean;
  enterCheckoutMode?: 'two_step' | 'instant';
  qtyEditTriggerSignal?: number;
  autoPriceEditItemId?: string | null;
  onClearAutoPriceEdit?: () => void;
}

export const CartPanel: React.FC<CartPanelProps> = React.memo(
  ({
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
    toggleItemReturnSign,
    isExchangeCart = false,
    exchangeSummary = null,
    linkedOriginalDocId = null,
    onClearLinkedOriginalDoc,
    isDiscountOpen,
    setIsDiscountOpen,
    activePriceTier,
    onApplyPriceTier,
    onOpenDebtPayment,
    isSubmitting = false,
    promoDiscountDzd = 0,
    taxPolicy = null,
    isCartExpanded = false,
    onToggleExpandCart,
    oversoldItems = [],
    requirePinForNegativeStock = false,
    cartPanelRef,
    hideTotalStrip = false,
    enterCheckoutMode = 'instant',
    qtyEditTriggerSignal = 0,
    autoPriceEditItemId = null,
    onClearAutoPriceEdit,
  }) => {
    const oversoldByProductId = React.useMemo(() => {
      const map = new Map<string, CartOversoldItem>();
      for (const entry of oversoldItems) {
        map.set(String(entry.productId), entry);
      }
      return map;
    }, [oversoldItems]);
    const { config: displayConfig } = useDisplaySettings();
    const [localDiscountOpen, setLocalDiscountOpen] = useState(false);
    const discountNumpadOpen = isDiscountOpen !== undefined ? isDiscountOpen : localDiscountOpen;
    const setDiscountNumpadOpen = setIsDiscountOpen || setLocalDiscountOpen;
    const [qtyEditItem, setQtyEditItem] = useState<CartItem | null>(null);
    const [priceEditItem, setPriceEditItem] = useState<CartItem | null>(null);
    const [isCartFocused, setIsCartFocused] = useState(false);

    // Open quantity numpad for active cart item when triggered via '*' key or scale tile add
    useEffect(() => {
      if (!qtyEditTriggerSignal || cart.length === 0) return;
      const target = cart.find(i => i.cartItemId === activeCartItemId) ?? cart[0] ?? null;
      if (target) {
        setQtyEditItem(target);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [qtyEditTriggerSignal]);

    // Auto-open price numpad for 999999999 Divers items added with 0 price
    useEffect(() => {
      if (!autoPriceEditItemId) return;
      const target = cart.find(i => i.cartItemId === autoPriceEditItemId) ?? null;
      if (target) {
        setPriceEditItem(target);
        onClearAutoPriceEdit?.();
      }
    }, [autoPriceEditItemId, cart, onClearAutoPriceEdit]);
    const anyCartSubModalOpen = Boolean(discountNumpadOpen || qtyEditItem || priceEditItem);
    const prevCartSubModalOpenRef = useRef(anyCartSubModalOpen);

    useEffect(() => {
      const wasOpen = prevCartSubModalOpenRef.current;
      prevCartSubModalOpenRef.current = anyCartSubModalOpen;
      if (wasOpen && !anyCartSubModalOpen) {
        const restoreFocus = () => {
          if (
            typeof document === 'undefined' ||
            !document.querySelector('[role="dialog"], [aria-modal="true"]')
          ) {
            cartPanelRef?.current?.focus({ preventScroll: true });
          }
        };
        restoreFocus();
      }
    }, [anyCartSubModalOpen, cartPanelRef]);
    const [cartDensity, setCartDensity] = useState<CartRowDensity>(() => {
      try {
        const saved = localStorage.getItem(CART_DENSITY_STORAGE_KEY);
        if (saved === 'compact' || saved === 'comfortable') return saved;
      } catch {
        // ignore storage failures
      }
      return displayConfig.gridDensity === 'comfortable' ? 'comfortable' : 'compact';
    });
    const [canScrollUp, setCanScrollUp] = useState(false);
    const [canScrollDown, setCanScrollDown] = useState(false);

    const ledgerScrollRef = useRef<HTMLDivElement | null>(null);
    const prevCartHeadKeyRef = useRef<string>('');

    const isCompact = cartDensity === 'compact';

    const handleToggleCartDensity = useCallback(() => {
      setCartDensity(prev => {
        const next: CartRowDensity = prev === 'compact' ? 'comfortable' : 'compact';
        try {
          localStorage.setItem(CART_DENSITY_STORAGE_KEY, next);
        } catch {
          // ignore storage failures
        }
        return next;
      });
    }, []);

    const updateScrollIndicators = useCallback(() => {
      const el = ledgerScrollRef.current;
      if (!el) return;
      const threshold = 6;
      setCanScrollUp(el.scrollTop > threshold);
      setCanScrollDown(el.scrollHeight - el.clientHeight - el.scrollTop > threshold);
    }, []);

    // Auto-scroll to top whenever a new item is scanned/added to the front of the cart
    useEffect(() => {
      const headKey = `${cart.length}:${cart[0]?.cartItemId ?? ''}:${cart[0]?.qty ?? ''}`;
      const el = ledgerScrollRef.current;
      if (el && prevCartHeadKeyRef.current && prevCartHeadKeyRef.current !== headKey) {
        if (el.scrollTop > 16) {
          if (typeof el.scrollTo === 'function') {
            el.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            el.scrollTop = 0;
          }
        }
      }
      prevCartHeadKeyRef.current = headKey;
      updateScrollIndicators();
    }, [cart, updateScrollIndicators]);

    // Keep active keyboard-selected item visible inside viewport
    useEffect(() => {
      if (!activeCartItemId || !ledgerScrollRef.current) return;
      const escapedId =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(activeCartItemId)
          : activeCartItemId.replace(/"/g, '\\"');
      const rowEl = ledgerScrollRef.current.querySelector<HTMLElement>(
        `[data-cart-item-id="${escapedId}"]`
      );
      if (rowEl && typeof rowEl.scrollIntoView === 'function') {
        rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      updateScrollIndicators();
    }, [activeCartItemId, updateScrollIndicators]);

    // Re-evaluate scroll cues when window resizes or density changes
    useEffect(() => {
      updateScrollIndicators();
      const handleResize = () => updateScrollIndicators();
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [cartDensity, updateScrollIndicators]);

    const isEmpty = cart.length === 0;
    const isPureReturnCart = cart.length > 0 && cart.every(it => it.qty < 0);
    const effectiveReturn = !isExchangeCart && (isPureReturnCart || isReturnMode);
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
      if (isExchangeCart) {
        const netDiff = exchangeSummary?.netDiff ?? total;
        const needsModal =
          (netDiff > 0 && (paymentMethod === 'credit' || paymentMethod === 'split')) ||
          (netDiff < 0 && paymentMethod === 'credit' && !selectedCustomer);
        return {
          label: 'إتمام الاستبدال الموحّد',
          shortcutHint: enterCheckoutMode === 'two_step' && !needsModal ? 'فوري' : '↵ Enter',
          icon: ArrowLeftRight,
          color:
            'from-indigo-600 to-cyan-600 hover:from-indigo-700 hover:to-cyan-700 shadow-indigo-500/20',
          onClick: needsModal ? onOpenCheckout : onConfirmSale,
        };
      }
      if (effectiveReturn) {
        const isCreditReturn = paymentMethod === 'credit';
        return {
          label: isCreditReturn ? 'إتمام الإرجاع (حساب الزبون)' : 'إتمام الإرجاع',
          shortcutHint: enterCheckoutMode === 'two_step' ? 'فوري' : '↵ Enter',
          icon: RotateCcw,
          color: 'from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 shadow-red-500/20',
          onClick: () => {
            if (paymentMethod === 'split') {
              setPaymentMethod('cash');
            }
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
        shortcutHint: enterCheckoutMode === 'two_step' ? 'فوري' : '↵ Enter',
        icon: Banknote,
        color:
          'from-[#4f46e5] to-indigo-600 hover:from-indigo-700 hover:to-indigo-700 shadow-indigo-500/20',
        onClick: onConfirmSale,
      };
    })();

    return (
      <div
        id="cart-panel"
        ref={cartPanelRef}
        tabIndex={-1}
        data-cart-focused={isCartFocused ? 'true' : 'false'}
        onFocus={() => setIsCartFocused(true)}
        onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsCartFocused(false);
          }
        }}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            document.getElementById('pos-product-search')?.focus();
          }
        }}
        className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-900 border-l border-zinc-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#4f46e5]/35 transition-shadow"
        dir="rtl"
      >
        {/* ── ZONE 1: Top Compact Customer, Mode & Layout Controls (36px) ── */}
        <div className="bg-white dark:bg-slate-900 border-b border-zinc-200 dark:border-slate-800 px-2.5 py-1 shrink-0 flex items-center justify-between gap-1.5 shadow-xs">
          {isReturnMode ? (
            <div className="flex-1 flex items-center justify-between px-2.5 py-1 bg-red-600 text-white rounded-lg font-black text-xs shadow-xs min-w-0 gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <RotateCcw size={13} className="animate-spin shrink-0" />
                <span className="truncate">⚠️ وضع الإرجاع نشط</span>
                <span className="hidden sm:inline text-[10px] font-bold opacity-90 whitespace-nowrap">
                  (F3 للعودة للبيع)
                </span>
              </div>
              {onToggleReturnMode && (
                <button
                  onClick={onToggleReturnMode}
                  className="bg-white/20 hover:bg-white/30 text-white text-[10px] px-2 py-0.5 rounded transition-colors shrink-0 whitespace-nowrap"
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
                        <span className="text-[10px] font-black bg-rose-500/90 text-white px-1.5 py-0.5 rounded font-sans tabular-nums whitespace-nowrap">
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
                      <span className="text-[10px] font-black bg-emerald-400 text-slate-900 px-1.5 py-0.5 rounded font-sans tabular-nums whitespace-nowrap">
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
                className="flex items-center justify-center gap-1 rounded-lg py-1 px-2 text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 transition-colors border border-slate-200 dark:border-slate-700 shrink-0 whitespace-nowrap"
              >
                <RotateCcw size={12} />
                <span>إرجاع</span>
                <kbd className="text-[9px] font-mono bg-white dark:bg-slate-900 text-slate-400 px-1 rounded">
                  F3
                </kbd>
              </button>
            </div>
          )}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="cart-density-toggle"
              onClick={handleToggleCartDensity}
              title={
                isCompact
                  ? 'التبديل للعرض المريح (أسطر أكبر)'
                  : 'التبديل للعرض المضغوط (إظهار منتجات أكثر)'
              }
              aria-label={isCompact ? 'تبديل كثافة السلة إلى مريح' : 'تبديل كثافة السلة إلى مضغوط'}
              className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 border border-slate-200 dark:border-slate-700 transition-colors shrink-0"
            >
              {isCompact ? <Rows3 size={13} /> : <Rows2 size={13} />}
            </button>
            {onToggleExpandCart && (
              <button
                type="button"
                data-testid="cart-expand-toggle"
                onClick={onToggleExpandCart}
                title={
                  isCartExpanded ? 'إعادة عرض السلة للافتراضي' : 'توسيع عرض السلة للفواتير الطويلة'
                }
                aria-label={isCartExpanded ? 'تقليص عرض السلة' : 'توسيع عرض السلة'}
                className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                  isCartExpanded
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 border-slate-200 dark:border-slate-700'
                }`}
              >
                {isCartExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            )}
          </div>
        </div>

        {/* ── ZONE 1.5: Ultra-Slim Price Tier Quick Switcher (24px) ───── */}
        {onApplyPriceTier && (
          <div className="bg-[#fafafa] dark:bg-slate-800/90 border-b border-zinc-200 dark:border-slate-800 px-2.5 py-0.5 shrink-0 flex items-center justify-between text-[11px] select-none">
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
              مستوى التسعير:
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onApplyPriceTier('retail')}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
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
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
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
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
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

        {/* ── Linked Original Invoice Indicator (for formal Exchange) ── */}
        {linkedOriginalDocId && (
          <div
            data-testid="cart-linked-doc-banner"
            className="bg-cyan-50 dark:bg-cyan-950/50 border-b border-cyan-200 dark:border-cyan-800 px-2.5 py-1 shrink-0 flex items-center justify-between gap-2 text-[11px] font-bold text-cyan-800 dark:text-cyan-200"
          >
            <span className="truncate">
              مرتبط بالفاتورة:{' '}
              <span className="font-mono font-black" dir="ltr">
                {linkedOriginalDocId}
              </span>
            </span>
            {onClearLinkedOriginalDoc && (
              <button
                type="button"
                onClick={onClearLinkedOriginalDoc}
                title="فك ارتباط الفاتورة الأصلية"
                aria-label="فك ارتباط الفاتورة الأصلية"
                className="text-cyan-700 dark:text-cyan-300 hover:text-rose-600 p-0.5 rounded shrink-0"
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}

        {/* ── ZONE 2: Ultra-Slim Table Header (22px) ─────────────────── */}
        <div className="bg-[#fafafa] dark:bg-slate-800/90 border-b border-zinc-200 dark:border-slate-800 px-2.5 py-1 flex items-center text-[11px] font-black text-slate-500 dark:text-slate-400 shrink-0 select-none">
          <div className="w-5 shrink-0 text-center">#</div>
          <div className="flex-1 min-w-0 pr-1.5 flex items-center gap-1.5">
            <span>السلعة</span>
            {isCartFocused && (
              <span
                data-testid="cart-focus-indicator"
                className="inline-flex items-center gap-1 text-[9px] font-extrabold text-[#4f46e5] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/70 px-1.5 py-0.2 rounded-full whitespace-nowrap"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#4f46e5] shrink-0" />
                <span>جاهز للمسح والدفع</span>
              </span>
            )}
          </div>
          <div className="w-24 sm:w-28 shrink-0 text-center">الكمية</div>
          <div className="w-[74px] sm:w-20 shrink-0 text-left pl-1">المجموع</div>
          <div className="w-7 shrink-0 text-center"></div>
        </div>

        {/* ── ZONE 3: High-Density Items Ledger (Auto-scroll + Scroll Cues) ─ */}
        <div className="relative flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 overflow-hidden">
          {canScrollUp && (
            <button
              type="button"
              data-testid="cart-scroll-top-cue"
              onClick={() => ledgerScrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })}
              className="absolute top-1.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-900/85 dark:bg-slate-700/90 text-white text-[10px] font-bold shadow-md hover:bg-indigo-600 transition-colors"
            >
              <ChevronUp size={12} />
              <span>أصناف بالأعلى</span>
            </button>
          )}

          <div
            ref={ledgerScrollRef}
            data-testid="cart-items-ledger"
            onScroll={updateScrollIndicators}
            className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-white dark:bg-slate-900"
          >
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
                    isCompact={isCompact}
                    itemQty={itemQty}
                    itemPrice={itemPrice}
                    lineTotal={lineTotal}
                    setActiveCartItemId={setActiveCartItemId}
                    setPriceEditItem={setPriceEditItem}
                    setQtyEditItem={setQtyEditItem}
                    removeFromCart={removeFromCart}
                    updateQty={updateQty}
                    toggleItemPriceMode={toggleItemPriceMode}
                    toggleItemReturnSign={toggleItemReturnSign}
                    oversoldInfo={oversoldByProductId.get(String(item.id))}
                  />
                );
              })}
            </AnimatePresence>

            {isEmpty && (
              <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-2 py-12 select-none">
                <ShoppingCart size={44} className="opacity-25 stroke-[1.5]" />
                <p className="font-bold text-slate-500 text-sm">السلة فارغة</p>
                <p className="text-xs text-slate-400">امسح باركود أو اختر من قائمة السلع</p>
              </div>
            )}
          </div>

          {canScrollDown && (
            <button
              type="button"
              data-testid="cart-scroll-bottom-cue"
              onClick={() => {
                const el = ledgerScrollRef.current;
                if (el) {
                  el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' });
                }
              }}
              className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-900/85 dark:bg-slate-700/90 text-white text-[10px] font-bold shadow-md hover:bg-indigo-600 transition-colors"
            >
              <ChevronDown size={12} />
              <span>المزيد من السلع بالأسفل</span>
            </button>
          )}
        </div>

        {isExchangeCart && exchangeSummary && (
          <div
            data-testid="cart-exchange-banner"
            className="px-2.5 py-1.5 bg-cyan-50 dark:bg-cyan-950/60 border-t border-cyan-200 dark:border-cyan-800 text-[11px] font-bold flex items-center justify-between gap-2 shrink-0 flex-wrap"
          >
            <div className="flex items-center gap-2 font-sans tabular-nums">
              <span className="text-rose-700 dark:text-rose-300 font-black">
                المرتجع: -{formatDZDPlain(exchangeSummary.returnTotal)} دج
              </span>
              <span className="text-slate-400">|</span>
              <span className="text-emerald-700 dark:text-emerald-300 font-black">
                البديل: +{formatDZDPlain(exchangeSummary.saleTotal)} دج
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black font-sans tabular-nums ${
                exchangeSummary.netDiff > 0
                  ? 'bg-[#4f46e5] text-white'
                  : exchangeSummary.netDiff < 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-cyan-700 text-white'
              }`}
            >
              {exchangeSummary.netDiff > 0
                ? `مطلوب قبض +${formatDZDPlain(exchangeSummary.netDiff)} دج`
                : exchangeSummary.netDiff < 0
                  ? `مطلوب رد -${formatDZDPlain(Math.abs(exchangeSummary.netDiff))} دج`
                  : 'استبدال متكافئ 0 دج'}
            </span>
          </div>
        )}

        {!effectiveReturn && oversoldItems.length > 0 && (
          <div
            data-testid="cart-oversold-banner"
            className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-t border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[11px] font-bold flex items-center justify-between gap-2 shrink-0"
          >
            <span className="flex items-center gap-1.5">
              <AlertTriangle size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                بيع بالسالب ({oversoldItems.length} صنف)
                {requirePinForNegativeStock ? ' — يتطلب رمز المشرف' : ''}
              </span>
            </span>
            {oversoldItems.some(i => i.hasMissingCost) && (
              <span className="text-[10px] text-rose-700 dark:text-rose-300 font-black">
                تنبيه: تكلفة شراء 0 دج
              </span>
            )}
          </div>
        )}

        {/* ── ZONE 4: COMPACT DIGITAL TOTAL STRIP (~50px, hidden when POS shows PosGiantTotalBanner) ── */}
        {!hideTotalStrip &&
          (() => {
            const netSummary = computeCartPayableSummary({
              cart,
              globalDiscount,
              promoDiscountDzd,
              taxPolicy,
              isReturnMode: effectiveReturn,
            });
            const activePromoDzd =
              !effectiveReturn && !isExchangeCart && total > 0
                ? fromCents(netSummary.promoDiscountCents)
                : 0;
            const exclusiveTaxDzd =
              !effectiveReturn && !isExchangeCart && total > 0
                ? fromCents(netSummary.exclusiveAddedTaxCents)
                : 0;
            const hasAdjustments = activePromoDzd > 0 || exclusiveTaxDzd > 0;
            const displayTotalAmount =
              isExchangeCart && exchangeSummary
                ? exchangeSummary.netDiff
                : cart.length > 0 && hasAdjustments
                  ? (effectiveReturn || total < 0 ? -1 : 1) *
                    fromCents(netSummary.settledTotalCents)
                  : total;
            return (
              <div
                data-testid="cart-total-strip"
                className="bg-slate-950 text-white px-3 py-1.5 shrink-0 shadow-lg border-t-2 border-emerald-500/40"
              >
                <div className="flex items-center justify-between gap-1.5 text-[10px] text-slate-400 font-bold mb-0.5">
                  <span className="flex items-center gap-1 whitespace-nowrap">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <span className="text-slate-300">
                      {cart.length} أصناف · {totalPieces} قطعة
                    </span>
                  </span>
                  {(globalDiscount > 0 || activePromoDzd > 0 || exclusiveTaxDzd > 0) && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {globalDiscount > 0 && (
                        <span className="text-amber-400 font-mono font-black bg-amber-400/10 px-1.5 py-0.2 rounded border border-amber-400/20">
                          خصم: -{formatDZDPlain(globalDiscount)}
                        </span>
                      )}
                      {activePromoDzd > 0 && (
                        <span className="text-sky-300 font-mono font-black bg-sky-400/10 px-1.5 py-0.2 rounded border border-sky-400/20">
                          عروض: -{formatDZDPlain(activePromoDzd)}
                        </span>
                      )}
                      {exclusiveTaxDzd > 0 && (
                        <span className="text-indigo-300 font-mono font-black bg-indigo-400/10 px-1.5 py-0.2 rounded border border-indigo-400/20">
                          +TVA: {formatDZDPlain(exclusiveTaxDzd)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-200 whitespace-nowrap">
                    {effectiveReturn ? 'المبلغ المسترجع:' : 'المجموع الكلي:'}
                  </span>
                  <div className="text-left font-sans tabular-nums shrink-0 leading-none">
                    <span
                      className={`text-2xl sm:text-3xl font-black tracking-tight ${
                        effectiveReturn
                          ? 'text-rose-400 drop-shadow-[0_2px_8px_rgba(244,63,94,0.28)]'
                          : 'text-indigo-400 drop-shadow-[0_2px_8px_rgba(79,70,229,0.28)]'
                      }`}
                    >
                      {formatDZDPlain(Math.abs(displayTotalAmount))}
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-400 mr-1">د.ج</span>
                  </div>
                </div>
              </div>
            );
          })()}

        {/* ── ZONE 5: UNIFIED PAYMENT METHODS + QUICK CART ACTIONS (~36px) */}
        <div className="bg-[#fafafa] dark:bg-slate-800/90 border-t border-zinc-200 dark:border-slate-800 px-2 py-1 shrink-0 flex items-center justify-between gap-1.5 select-none">
          {isExchangeCart && exchangeSummary && exchangeSummary.netDiff === 0 ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <span className="flex-1 h-7 px-2 rounded-lg text-[11px] font-black bg-cyan-50 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-200 border border-cyan-200 dark:border-cyan-800 flex items-center justify-center gap-1 truncate">
                <ArrowLeftRight size={12} className="shrink-0" />
                <span>استبدال متكافئ — بدون حركة صندوق</span>
              </span>
              <button
                type="button"
                data-testid="payment-method-detailed"
                disabled={isEmpty}
                onClick={onOpenCheckout}
                aria-label="معاينة الاستبدال (F4)"
                className="h-7 px-2 rounded-lg text-[11px] font-black border bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-violet-50 hover:text-violet-700 flex items-center gap-1 shrink-0"
              >
                <span>معاينة</span>
                <kbd className="text-[9px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 px-1 rounded">
                  F4
                </kbd>
              </button>
            </div>
          ) : effectiveReturn ||
            (isExchangeCart && exchangeSummary && exchangeSummary.netDiff < 0) ? (
            <div
              role="group"
              aria-label="اختيار طريقة الاسترداد"
              className="flex items-center gap-1 flex-1 min-w-0"
            >
              <button
                type="button"
                data-testid="return-refund-cash"
                aria-pressed={paymentMethod !== 'credit'}
                onClick={() => setPaymentMethod('cash')}
                className={`flex-1 h-7 px-1.5 rounded-lg text-[11px] font-black border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  paymentMethod !== 'credit'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-400'
                }`}
              >
                <Banknote size={12} className="shrink-0" />
                <span>رد نقدي</span>
              </button>
              <button
                type="button"
                data-testid="return-refund-credit"
                aria-pressed={paymentMethod === 'credit'}
                onClick={() => {
                  setPaymentMethod('credit');
                  if (!selectedCustomer) {
                    notify.info('اختر الزبون لإضافة قيمة المرتجع لرصيده أو خصمها من دينه');
                    onOpenCustomerSelect();
                  }
                }}
                className={`flex-1 h-7 px-1.5 rounded-lg text-[11px] font-black border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  paymentMethod === 'credit'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-400'
                }`}
              >
                <Wallet size={12} className="shrink-0" />
                <span>رصيد/دين الزبون</span>
              </button>
            </div>
          ) : (
            <div
              role="group"
              aria-label="اختيار طريقة الدفع السريع"
              className="flex items-center gap-1 flex-1 min-w-0"
            >
              <button
                type="button"
                data-testid="payment-method-cash"
                aria-pressed={paymentMethod === 'cash'}
                onClick={() => setPaymentMethod('cash')}
                className={`flex-1 h-7 px-1.5 rounded-lg text-[11px] font-black border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  paymentMethod === 'cash'
                    ? 'bg-[#4f46e5] text-white border-[#4f46e5] shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-zinc-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-[#4f46e5] dark:hover:text-indigo-400'
                }`}
              >
                <Banknote size={12} className="shrink-0" />
                <span>نقدي</span>
              </button>
              <button
                type="button"
                data-testid="payment-method-credit"
                aria-pressed={paymentMethod === 'credit'}
                onClick={() => setPaymentMethod('credit')}
                className={`flex-1 h-7 px-1.5 rounded-lg text-[11px] font-black border transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
                  paymentMethod === 'credit'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-400'
                }`}
              >
                <Wallet size={12} className="shrink-0" />
                <span>آجل</span>
              </button>
              <button
                type="button"
                data-testid="payment-method-detailed"
                disabled={isEmpty}
                onClick={onOpenCheckout}
                aria-label="دفع مفصّل (F4)"
                className={`flex-1 h-7 px-1.5 rounded-lg text-[11px] font-black border transition-colors flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                  paymentMethod === 'split'
                    ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-violet-50 dark:hover:bg-violet-950/40 hover:text-violet-700 dark:hover:text-violet-400'
                }`}
              >
                <span>دفع مفصّل</span>
                <kbd className="hidden sm:inline text-[9px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 px-1 rounded border border-slate-200 dark:border-slate-700 font-bold">
                  {enterCheckoutMode === 'two_step' ? '↵ / F4' : 'F4'}
                </kbd>
              </button>
            </div>
          )}

          <div className="w-px h-5 bg-slate-300 dark:bg-slate-700 shrink-0" />

          <div className="flex items-center gap-1 shrink-0">
            {globalDiscount > 0 ? (
              <button
                onClick={() => setGlobalDiscount(0)}
                title="إلغاء الخصم"
                aria-label="إلغاء الخصم"
                className="h-7 px-2 flex items-center justify-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg border border-emerald-200/70 dark:border-emerald-800/60 transition-colors whitespace-nowrap"
              >
                <Tag size={12} />
                <span>-{formatDZDPlain(globalDiscount)}</span>
                <X size={10} />
              </button>
            ) : (
              <button
                onClick={() => setDiscountNumpadOpen(true)}
                disabled={isEmpty}
                title="إضافة خصم على الفاتورة (F6)"
                aria-label="إضافة خصم على الفاتورة (F6)"
                className={`h-7 px-2 flex items-center justify-center gap-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-lg border border-indigo-200/70 dark:border-indigo-800/60 disabled:opacity-40 transition-colors whitespace-nowrap ${
                  isReturnMode ? 'flex-1' : ''
                }`}
              >
                <Tag size={12} />
                <span className="hidden xl:inline">خصم</span>
              </button>
            )}

            <button
              onClick={onOpenHold}
              disabled={isEmpty}
              title="تعليق السلة الحالية (F8)"
              aria-label="تعليق السلة الحالية (F8)"
              className={`h-7 px-2 flex items-center justify-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-lg border border-amber-200/70 dark:border-amber-800/60 disabled:opacity-40 transition-colors whitespace-nowrap ${
                isReturnMode ? 'flex-1' : ''
              }`}
            >
              <PauseCircle size={12} />
              <span className="hidden xl:inline">تعليق</span>
            </button>

            <button
              onClick={handleClearWithConfirm}
              disabled={isEmpty || isSubmitting}
              title="إفراغ السلة (Esc)"
              aria-label="إفراغ السلة (Esc)"
              className={`h-7 px-2 flex items-center justify-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900/50 rounded-lg border border-rose-200/70 disabled:opacity-40 transition-colors whitespace-nowrap ${
                isReturnMode ? 'flex-1' : ''
              }`}
            >
              <Trash2 size={12} />
              <span className="hidden xl:inline">إفراغ</span>
            </button>
          </div>
        </div>

        {/* ── ZONE 6: SLEEK DOMINANT CHECKOUT BUTTON (38px / 13px) ───── */}
        <div className="bg-white dark:bg-slate-900 px-2.5 py-1.5 shrink-0 border-t border-zinc-200 dark:border-slate-800">
          <button
            data-testid="checkout-btn"
            disabled={isEmpty || isSubmitting}
            onClick={primaryAction.onClick}
            aria-label={
              isSubmitting
                ? 'جاري معالجة البيع...'
                : `${primaryAction.label} (${primaryAction.shortcutHint})`
            }
            className={`w-full h-[38px] flex items-center justify-between px-3.5 rounded-xl font-black text-[13px] text-white bg-gradient-to-l shadow-md disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] transition-all ${primaryAction.color}`}
          >
            <div className="flex items-center gap-2">
              {isSubmitting ? (
                <>
                  <Loader2 size={16} className="shrink-0 animate-spin" />
                  <span className="tracking-wide">جاري معالجة البيع...</span>
                </>
              ) : (
                <>
                  <primaryAction.icon size={16} className="shrink-0" />
                  <span className="tracking-wide">{primaryAction.label}</span>
                </>
              )}
            </div>
            {!isSubmitting && (
              <kbd className="font-mono text-[11px] bg-black/30 px-2 py-0.5 rounded-lg text-white font-bold border border-white/20 shadow-inner">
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
            presets={qtyEditItem.isScale ? [0.25, 0.5, 1, 1.5, 2] : [2, 3, 5, 6, 10, 12]}
            presetUnit={qtyEditItem.isScale ? 'كغ' : ''}
            secondaryMode={
              qtyEditItem.isScale && (qtyEditItem.price || qtyEditItem.sellPrice || 0) > 0
                ? {
                    label: 'بالمبلغ (دج)',
                    primaryLabel: 'الوزن (كغ)',
                    unitLabel: 'دج',
                    unitPrice: qtyEditItem.price || qtyEditItem.sellPrice,
                    presets: [100, 200, 300, 500, 1000],
                  }
                : undefined
            }
            onConfirm={(val: number) => {
              const finalVal = qtyEditItem.isScale ? Math.round(val * 1000) / 1000 : toInt(val);
              if (finalVal > 0) {
                const sign = qtyEditItem.qty < 0 ? -1 : 1;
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
                posSounds.playError();
                notify.warning(
                  `السعر المدخل (${val} دج) أقل من سعر الشراء (${priceEditItem.buyPrice ?? 0} دج) — تم الإلغاء`
                );
                setPriceEditItem(null);
                return false;
              }
              const priceDinar = Math.round(val * 100) / 100;
              updatePrice(priceEditItem.cartItemId, priceDinar);
              setPriceEditItem(null);
            }}
          />
        )}
      </div>
    );
  }
);

CartPanel.displayName = 'CartPanel';

export default CartPanel;
