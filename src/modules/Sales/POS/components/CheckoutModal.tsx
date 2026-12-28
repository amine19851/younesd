import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Banknote,
  BookOpen,
  User,
  Search,
  Calculator,
  AlertCircle,
  ArrowLeftRight,
  Check,
  CornerDownLeft,
  Wallet,
  ShieldAlert,
  CreditCard,
} from 'lucide-react';
import { Customer, CartItem } from '../../../../shared/types';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';
import { computeCartPayableSummary, type CartTaxPolicy } from '../../../../core/financial/taxMath';
import { fromCents } from '../../../../core/financial/money';
import type { AppliedPromotion, LoyaltyPolicy } from '../../../../api/loyaltyPromoApi';
import type { CartOversoldItem } from '../utils/stockAvailability';
import type { ExchangeSummary } from '../hooks/useCartLogic';

/**
 * حساب مبالغ الفكة الذكية المقربة بناءً على إجمالي الفاتورة الفعلي
 * لتسهيل نقر الكاشير على المبلغ المقابل للورقة النقدية المقدمة من الزبون مباشرة
 */
export function getSmartCashPresets(effectiveTotal: number): number[] {
  if (effectiveTotal <= 0) {
    return [500, 1000, 2000, 5000];
  }

  const presets = new Set<number>();
  const addIfGreater = (val: number) => {
    if (val > effectiveTotal) presets.add(val);
  };

  // 1. التقريب لأقرب 100 دج تالية فقط إذا لم يكن المبلغ مضاعفاً تاماً للـ 100
  if (effectiveTotal % 100 !== 0) {
    addIfGreater(Math.ceil(effectiveTotal / 100) * 100);
  }

  // 2. التقريب لأقرب 500 دج ومضاعفاتها التالية
  addIfGreater(Math.ceil((effectiveTotal + 1) / 500) * 500);
  addIfGreater(Math.ceil((effectiveTotal + 1) / 500) * 500 + 500);

  // 3. التقريب لأقرب 1000 دج ومضاعفاتها التالية
  addIfGreater(Math.ceil((effectiveTotal + 1) / 1000) * 1000);
  addIfGreater(Math.ceil((effectiveTotal + 1) / 1000) * 1000 + 1000);

  // 4. التقريب لأقرب 2000 دج
  addIfGreater(Math.ceil((effectiveTotal + 1) / 2000) * 2000);

  // 5. الفئات النقدية الجزائرية الشائعة
  const banknotes = [500, 1000, 2000, 5000, 10000];
  for (const note of banknotes) {
    addIfGreater(note);
  }

  const sorted = Array.from(presets)
    .filter(val => val > effectiveTotal)
    .sort((a, b) => a - b);

  return sorted.slice(0, 4);
}

const METHODS = [
  {
    id: 'cash',
    label: 'دفع نقدي',
    sub: 'تسليم كاش',
    hotkey: 'F1',
    icon: Banknote,
    colors: {
      from: 'from-emerald-400',
      to: 'to-emerald-600',
      border: 'border-emerald-500',
      bg: 'bg-emerald-50 dark:bg-emerald-950/50',
      text: 'text-emerald-700 dark:text-emerald-300',
      shadow: 'shadow-emerald-500/30',
    },
  },
  {
    id: 'credit',
    label: 'تسجيل آجل',
    sub: 'تسجيل في الدفتر',
    hotkey: 'F2',
    icon: BookOpen,
    colors: {
      from: 'from-amber-400',
      to: 'to-amber-600',
      border: 'border-amber-500',
      bg: 'bg-amber-50 dark:bg-amber-950/50',
      text: 'text-amber-700 dark:text-amber-300',
      shadow: 'shadow-amber-500/30',
    },
  },
  {
    id: 'split',
    label: 'دفع مختلط / بطاقة',
    sub: 'كاش + CIB / ذهبية',
    hotkey: 'F3',
    icon: CreditCard,
    colors: {
      from: 'from-blue-400',
      to: 'to-blue-600',
      border: 'border-blue-500',
      bg: 'bg-blue-50 dark:bg-blue-950/50',
      text: 'text-blue-700 dark:text-blue-300',
      shadow: 'shadow-blue-500/30',
    },
  },
] as const;

export interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  cart: CartItem[];
  total: number;
  globalDiscount?: number;
  cashReceived: number;
  setCashReceived: (val: number) => void;
  cardReceived?: number;
  setCardReceived?: (val: number) => void;
  paymentMethod: 'cash' | 'credit' | 'split';
  setPaymentMethod: (val: 'cash' | 'credit' | 'split') => void;
  onConfirmSale: (opts: {
    sendWhatsApp: boolean;
    addChangeToCredit: boolean;
    redeemPoints?: number;
    supervisorPin?: string;
    allowOverCreditLimit?: boolean;
  }) => Promise<void>;
  hasCustomer: boolean;
  selectedCustomer: Customer | null;
  customers: Customer[];
  setSelectedCustomerId?: (id: string | number | null) => void;
  creditMarkupPct?: number;
  isSubmitting?: boolean;
  loyaltyPolicy?: LoyaltyPolicy;
  taxPolicy?: CartTaxPolicy | null;
  promotionDiscountDzd?: number;
  appliedPromotions?: AppliedPromotion[];
  requirePinForVoid?: boolean;
  quickReturnMaxCashDzd?: number;
  canOverrideCreditLimit?: boolean;
  oversoldItems?: CartOversoldItem[];
  requirePinForNegativeStock?: boolean;
  isOnline?: boolean;
  supervisorPinError?: string | null;
  onClearSupervisorPinError?: () => void;
  isExchangeCart?: boolean;
  exchangeSummary?: ExchangeSummary | null;
}

export const CheckoutModal = ({
  isOpen,
  onClose,
  cart = [],
  total,
  globalDiscount,
  cashReceived,
  setCashReceived,
  cardReceived,
  setCardReceived,
  paymentMethod,
  setPaymentMethod,
  onConfirmSale,
  hasCustomer,
  selectedCustomer,
  customers,
  setSelectedCustomerId,
  creditMarkupPct = 0,
  isSubmitting = false,
  loyaltyPolicy,
  taxPolicy = null,
  promotionDiscountDzd = 0,
  appliedPromotions = [],
  requirePinForVoid = false,
  quickReturnMaxCashDzd = 2000,
  canOverrideCreditLimit = false,
  oversoldItems = [],
  requirePinForNegativeStock = false,
  isOnline = true,
  supervisorPinError = null,
  onClearSupervisorPinError,
  isExchangeCart = false,
  exchangeSummary = null,
}: CheckoutModalProps) => {
  const [confirming, setConfirming] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [addChangeToCredit, setAddChangeToCredit] = useState(false);
  const [redeemPointsInput, setRedeemPointsInput] = useState(0);
  const [supervisorPin, setSupervisorPin] = useState('');
  const [allowOverCreditLimit, setAllowOverCreditLimit] = useState(false);
  const cashInputRef = useRef<HTMLInputElement | null>(null);

  const matchedCustomers = useMemo(() => {
    const q = customerSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return (customers || []).filter(
      (c: Customer) => c.name.toLowerCase().includes(q) || (c.phone && c.phone.includes(q))
    );
  }, [customers, customerSearchQuery]);

  const isNetReturn = total < 0;
  const isCredit = paymentMethod === 'credit';
  const isSplit = paymentMethod === 'split';
  const cash = cashReceived || 0;
  const card = cardReceived || 0;
  const effectivePaid = isSplit ? cash + card : cash;

  const subtotalBeforeDiscount = useMemo(() => {
    if (!cart || cart.length === 0) return total;
    return cart.reduce((acc, it) => {
      // Baseline is always the active cart line price (retail, wholesale, or manually overridden)
      const itemPrice = it.price ?? it.sellPrice ?? 0;
      return acc + itemPrice * it.qty;
    }, 0);
  }, [cart, total]);
  const appliedDiscount =
    globalDiscount !== undefined
      ? Math.max(0, Math.round(globalDiscount * 100) / 100)
      : Math.max(0, Math.round((subtotalBeforeDiscount - total) * 100) / 100);

  const wasOpenRef = useRef(false);

  const selectCashInputText = useCallback(() => {
    const focusAndSelect = () => {
      const el = cashInputRef.current;
      if (!el) return;
      try {
        el.focus();
        el.select?.();
      } catch {
        // ignore selection errors on number inputs in non-standard environments
      }
    };
    focusAndSelect();
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusAndSelect);
    }
  }, []);

  useEffect(() => {
    if (isOpen && paymentMethod !== 'split' && (cardReceived || 0) !== 0) {
      setCardReceived?.(0);
    }
  }, [isOpen, paymentMethod, cardReceived, setCardReceived]);

  const promoDiscount =
    !isNetReturn && !isExchangeCart && total > 0 ? Math.max(0, promotionDiscountDzd || 0) : 0;
  const netAfterPromo =
    !isNetReturn && !isExchangeCart && total > 0
      ? Math.max(0, total - promoDiscount)
      : Math.abs(total);
  const loyaltyEnabled = loyaltyPolicy?.loyaltyEnabled !== false;
  const redeemRate = Math.max(1, Number(loyaltyPolicy?.redeemDzdPerPoint) || 1);
  const minRedeemPoints = Math.max(1, Number(loyaltyPolicy?.minRedeemPoints) || 10);
  const availableLoyaltyPoints = Math.max(
    0,
    Math.floor(Number(selectedCustomer?.loyaltyPoints) || 0)
  );
  const maxRedeemablePoints =
    !isNetReturn && !isExchangeCart && selectedCustomer && loyaltyEnabled && netAfterPromo > 0
      ? Math.min(availableLoyaltyPoints, Math.floor(netAfterPromo / redeemRate))
      : 0;
  const effectiveRedeemPoints =
    redeemPointsInput > 0 && maxRedeemablePoints >= minRedeemPoints
      ? Math.min(maxRedeemablePoints, Math.max(minRedeemPoints, redeemPointsInput))
      : 0;
  const loyaltyDiscountDzd = effectiveRedeemPoints * redeemRate;
  const orderSummary = computeCartPayableSummary({
    cart,
    globalDiscount: appliedDiscount,
    promoDiscountDzd: promoDiscount,
    redeemDiscountDzd: loyaltyDiscountDzd,
    taxPolicy,
    isReturnMode: isNetReturn,
  });
  const exclusiveAddedTaxDzd = fromCents(orderSummary.exclusiveAddedTaxCents);
  const netPayableTotal = isExchangeCart
    ? Math.abs(total)
    : !isNetReturn && total > 0
      ? cart.length > 0
        ? fromCents(orderSummary.settledTotalCents)
        : Math.max(0, netAfterPromo - loyaltyDiscountDzd)
      : Math.abs(total);

  const mathResult = calculateCheckout({
    cartTotal: netPayableTotal,
    amountPaid: effectivePaid,
    hasCustomer: !!selectedCustomer,
    paymentMethod,
    creditMarkupPct: creditMarkupPct,
    customerDebt: selectedCustomer?.debt || 0,
    customerCreditBalance: selectedCustomer?.creditBalance || 0,
    isReturn: isNetReturn,
  });

  const effectiveTotal = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      // Reset modal-only state cleanly on open transition while PRESERVING any supervisorPinError
      // pushed right before opening (e.g. from instant Enter / quick return / exchange rejection).
      setAddChangeToCredit(false);
      setRedeemPointsInput(0);
      setSupervisorPin('');
      setAllowOverCreditLimit(false);
      if (total === 0) setPaymentMethod?.('cash');
      if (paymentMethod === 'cash' && cash === 0 && total > 0 && mathResult.effectiveTotal > 0) {
        setCashReceived?.(mathResult.effectiveTotal);
      }
      selectCashInputText();
    } else if (!isOpen && wasOpenRef.current) {
      setCashReceived?.(0);
      setCardReceived?.(0);
      setSupervisorPin('');
      onClearSupervisorPinError?.();
    }
    wasOpenRef.current = isOpen;
  }, [
    isOpen,
    total,
    paymentMethod,
    cash,
    mathResult.effectiveTotal,
    setPaymentMethod,
    setCashReceived,
    setCardReceived,
    onClearSupervisorPinError,
    selectCashInputText,
  ]);

  const smartPresets = getSmartCashPresets(mathResult.effectiveTotal);

  const hasOverpaymentForCredit = Boolean(
    hasCustomer &&
    selectedCustomer &&
    !isNetReturn &&
    total > 0 &&
    (paymentMethod === 'cash' || paymentMethod === 'split') &&
    effectivePaid > mathResult.effectiveTotal
  );

  let changeDue = mathResult.changeDue;
  let addedSurplus = mathResult.surplusToCredit;

  if (hasOverpaymentForCredit) {
    if (addChangeToCredit) {
      addedSurplus = effectivePaid - mathResult.effectiveTotal;
      changeDue = 0;
    } else {
      addedSurplus = 0;
      changeDue = effectivePaid - mathResult.effectiveTotal;
    }
  }

  let finalDebt = mathResult.finalDebt;
  let finalNet = mathResult.finalNet;
  const willAutoOffsetCustomerDebt = Boolean(
    isNetReturn && selectedCustomer && !isCredit && (selectedCustomer.debt || 0) > 0
  );

  if (isNetReturn && selectedCustomer) {
    const curDebt = selectedCustomer.debt || 0;
    const curCred = selectedCustomer.creditBalance || 0;
    if (isCredit || curDebt > 0) {
      const absRet = Math.abs(effectiveTotal);
      const debtDed = Math.min(absRet, curDebt);
      const excessCred = Math.max(0, absRet - debtDed);
      finalDebt = curDebt - debtDed;
      finalNet = curCred + excessCred - finalDebt;
    } else {
      finalDebt = curDebt;
      finalNet = curCred - finalDebt;
    }
  } else if (
    !isNetReturn &&
    (paymentMethod === 'cash' || paymentMethod === 'split') &&
    addedSurplus > 0
  ) {
    const tempCred = (selectedCustomer?.creditBalance || 0) + addedSurplus;
    const tempDebt = selectedCustomer?.debt || 0;
    finalNet = tempCred - tempDebt;
  }

  const isEqualExchange = Boolean(isExchangeCart && total === 0);
  const isCreditDisabled =
    !isEqualExchange &&
    (isCredit || (isSplit && effectivePaid < mathResult.effectiveTotal)) &&
    !hasCustomer;
  const limit = selectedCustomer?.creditLimit || 0;
  const isBlacklistedCreditPurchase = Boolean(
    !isNetReturn && hasCustomer && selectedCustomer?.blacklist && mathResult.newDebtFromSale > 0
  );
  const isOverLimitPurchase =
    !isNetReturn &&
    (isCredit || isSplit) &&
    hasCustomer &&
    mathResult.newDebtFromSale > 0 &&
    limit > 0 &&
    finalDebt > limit;
  const isOverLimitBlocked =
    isOverLimitPurchase && !(canOverrideCreditLimit && allowOverCreditLimit);
  const isCashShort = paymentMethod === 'cash' && total > 0 && cash < mathResult.effectiveTotal;
  const isDebtSettlementEmpty = !isExchangeCart && total === 0 && effectivePaid <= 0;
  const isCardOverpaid = isSplit && total > 0 && card > mathResult.effectiveTotal;
  const hasOversoldItems = (!isNetReturn || isExchangeCart) && oversoldItems.length > 0;
  const requiresNegativeStockPin = Boolean(hasOversoldItems && requirePinForNegativeStock);
  const hasReturnLeg = isNetReturn || isExchangeCart;
  const requiresQuickReturnCapPin = Boolean(
    (isNetReturn || (isExchangeCart && total < 0)) &&
    !canOverrideCreditLimit &&
    paymentMethod !== 'credit' &&
    !willAutoOffsetCustomerDebt &&
    quickReturnMaxCashDzd > 0 &&
    Math.abs(total) > quickReturnMaxCashDzd
  );
  const showReturnSupervisorPin = Boolean(
    (hasReturnLeg && (requirePinForVoid || requiresQuickReturnCapPin)) ||
    Boolean(supervisorPinError)
  );
  const isOfflineBlockedForNegativePin = Boolean(requiresNegativeStockPin && isOnline === false);
  const isPinMissingForReturn = Boolean(showReturnSupervisorPin && !supervisorPin.trim());
  const isPinMissingForNegativeStock = Boolean(requiresNegativeStockPin && !supervisorPin.trim());
  const isConfirmDisabled =
    isCreditDisabled ||
    isCashShort ||
    isCardOverpaid ||
    confirming ||
    isDebtSettlementEmpty ||
    isBlacklistedCreditPurchase ||
    isOverLimitBlocked ||
    isPinMissingForReturn ||
    isPinMissingForNegativeStock ||
    isOfflineBlockedForNegativePin;

  const confirmingRef = useRef(false);
  const submitCheckout = useCallback(
    async (sendWhatsApp: boolean) => {
      if (confirmingRef.current) return;
      confirmingRef.current = true;
      setConfirming(true);
      try {
        await onConfirmSale({
          sendWhatsApp,
          addChangeToCredit: Boolean(hasOverpaymentForCredit && addChangeToCredit),
          ...(effectiveRedeemPoints > 0 ? { redeemPoints: effectiveRedeemPoints } : {}),
          ...(supervisorPin.trim() ? { supervisorPin: supervisorPin.trim() } : {}),
          ...(isOverLimitPurchase && canOverrideCreditLimit && allowOverCreditLimit
            ? { allowOverCreditLimit: true }
            : {}),
        });
      } finally {
        confirmingRef.current = false;
        setConfirming(false);
      }
    },
    [
      onConfirmSale,
      hasOverpaymentForCredit,
      addChangeToCredit,
      effectiveRedeemPoints,
      supervisorPin,
      isOverLimitPurchase,
      canOverrideCreditLimit,
      allowOverCreditLimit,
    ]
  );

  const handleConfirm = useCallback(() => submitCheckout(false), [submitCheckout]);
  const handleConfirmWhatsApp = useCallback(() => submitCheckout(true), [submitCheckout]);

  const keyStateRef = useRef({
    isConfirmDisabled,
    isSubmitting,
    onClose,
    handleConfirm,
    setPaymentMethod,
    setCashReceived,
    effectiveTotalAmount: mathResult.effectiveTotal,
    cash,
    total,
    selectCashInputText,
    matchedCustomers,
    setSelectedCustomerId,
  });
  useEffect(() => {
    keyStateRef.current = {
      isConfirmDisabled,
      isSubmitting,
      onClose,
      handleConfirm,
      setPaymentMethod,
      setCashReceived,
      effectiveTotalAmount: mathResult.effectiveTotal,
      cash,
      total,
      selectCashInputText,
      matchedCustomers,
      setSelectedCustomerId,
    };
  });

  const modalDialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      const noMod = !e.altKey && !e.ctrlKey && !e.metaKey;

      // Focus trap for Tab / Shift+Tab inside modal
      if (e.key === 'Tab' && modalDialogRef.current) {
        const focusable = Array.from(
          modalDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter(el => el.offsetParent !== null);
        if (focusable.length > 0) {
          const first = focusable[0]!;
          const last = focusable[focusable.length - 1]!;
          if (e.shiftKey) {
            if (
              document.activeElement === first ||
              !modalDialogRef.current.contains(document.activeElement)
            ) {
              e.preventDefault();
              last.focus();
            }
          } else if (
            document.activeElement === last ||
            !modalDialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      // Allow Escape always
      if (e.key === 'Escape' && noMod) {
        e.preventDefault();
        e.stopPropagation();
        keyStateRef.current.onClose();
        return;
      }

      // F1, F2, F3 functional payment shortcuts (always active even when cash/search input is focused)
      if (e.key === 'F1' && noMod) {
        e.preventDefault();
        e.stopPropagation();
        keyStateRef.current.setPaymentMethod?.('cash');
        if (
          keyStateRef.current.total > 0 &&
          keyStateRef.current.cash === 0 &&
          keyStateRef.current.effectiveTotalAmount > 0
        ) {
          keyStateRef.current.setCashReceived?.(keyStateRef.current.effectiveTotalAmount);
        }
        keyStateRef.current.selectCashInputText();
        return;
      }
      if (e.key === 'F2' && noMod) {
        e.preventDefault();
        e.stopPropagation();
        keyStateRef.current.setPaymentMethod?.('credit');
        return;
      }
      if (e.key === 'F3' && noMod) {
        e.preventDefault();
        e.stopPropagation();
        keyStateRef.current.setPaymentMethod?.('split');
        return;
      }

      // If user is typing in customer search input, Enter selects first matched customer (F4 still confirms)
      if (
        e.target instanceof HTMLInputElement &&
        e.target.getAttribute('data-field') === 'customer-search'
      ) {
        if (e.key === 'Enter' && noMod) {
          e.preventDefault();
          e.stopPropagation();
          const first = keyStateRef.current.matchedCustomers[0];
          if (first) {
            keyStateRef.current.setSelectedCustomerId?.(first.id);
            setCustomerSearchQuery('');
          }
          return;
        }
        if (e.key !== 'F4') {
          return;
        }
      }

      // Do not hijack Enter when focused on a secondary button (preset, payment method, close, etc.)
      if (e.key === 'Enter' && noMod && e.target instanceof HTMLButtonElement) {
        const isConfirmBtn =
          e.target.getAttribute('data-testid') === 'confirm-checkout-btn' ||
          e.target.getAttribute('data-action') === 'confirm-checkout';
        if (!isConfirmBtn) {
          return;
        }
      }

      if ((e.key === 'Enter' || e.key === 'F4') && noMod) {
        const {
          isConfirmDisabled: disabled,
          isSubmitting: submitting,
          handleConfirm: confirmAction,
        } = keyStateRef.current;
        if (!disabled && !submitting && !confirmingRef.current) {
          e.preventDefault();
          e.stopPropagation();
          confirmAction();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          ref={modalDialogRef}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6"
          dir="rtl"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            animate={{ opacity: 1, backdropFilter: 'blur(12px)' }}
            exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/60 transition-all duration-300"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 15 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: { type: 'spring', damping: 28, stiffness: 350 },
            }}
            exit={{ opacity: 0, scale: 0.95, y: 15 }}
            className="relative w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col md:flex-row max-h-[90vh] border border-slate-200/90 dark:border-slate-800 pos-modal-container"
          >
            {/* RIGHT COLUMN (INPUT & SETTINGS) */}
            <div className="md:w-[54%] p-5 sm:p-6 flex flex-col overflow-y-auto custom-scrollbar bg-white dark:bg-slate-900 border-b md:border-b-0 md:border-l border-slate-100 dark:border-slate-800">
              {/* Header */}
              <div className="flex justify-between items-start mb-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
                    {isExchangeCart
                      ? 'تأكيد الاستبدال الموحّد'
                      : isNetReturn
                        ? 'تأكيد المرتجع السريع'
                        : total === 0
                          ? 'تسديد ديون الزبون'
                          : 'إتمام الدفع'}
                  </h2>
                  <p className="text-slate-500 dark:text-slate-400 font-semibold text-xs mt-1 flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full animate-pulse ${
                        isExchangeCart
                          ? 'bg-cyan-500'
                          : isNetReturn
                            ? 'bg-rose-500'
                            : 'bg-indigo-500'
                      }`}
                    />
                    {isExchangeCart
                      ? total > 0
                        ? 'مطلوب قبض فرق الاستبدال من الزبون لإصدار الفاتورتين ذرياً'
                        : total < 0
                          ? 'مطلوب رد فرق الاستبدال للزبون وإصدار الفاتورتين ذرياً'
                          : 'استبدال متكافئ (0 دج) — سيتم تحديث المخزون بدون حركة صندوق'
                      : isNetReturn
                        ? 'اختر طريقة الاسترداد وأكّد العملية لإرجاع المخزون وتسوية الصندوق'
                        : total === 0
                          ? 'أدخل المبلغ المستلم لتحديث الرصيد فوراً'
                          : 'اختر طريقة الدفع وأدخل المبلغ لإتمام العملية'}
                  </p>
                </div>
                <button
                  onClick={onClose}
                  className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl transition-all"
                  aria-label="إغلاق"
                >
                  <X size={18} strokeWidth={2.5} />
                </button>
              </div>

              {/* Customer Selection */}
              <div className="mb-4">
                {selectedCustomer ? (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-indigo-50/50 dark:bg-indigo-950/40 p-3 rounded-xl border border-indigo-100 dark:border-indigo-900/60 shadow-xs flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-purple-600 text-white rounded-xl flex items-center justify-center shadow-sm">
                        <User size={20} strokeWidth={2.5} />
                      </div>
                      <div>
                        <p className="font-bold text-sm text-slate-800 dark:text-slate-100">
                          {selectedCustomer.name}
                        </p>
                        <p className="text-[11px] font-bold text-slate-400 dark:text-slate-400">
                          {selectedCustomer.phone || 'لا يوجد هاتف مسجل'}
                          {loyaltyEnabled && ` • ${availableLoyaltyPoints} نقطة ولاء`}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setSelectedCustomerId?.(null)}
                      className="text-xs font-bold text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 px-3 py-1.5 rounded-lg transition-colors border border-transparent hover:border-rose-200 dark:hover:border-rose-800"
                    >
                      إلغاء الزبون
                    </button>
                  </motion.div>
                ) : (
                  <div className="relative group">
                    <div className="absolute inset-y-0 right-3.5 flex items-center pointer-events-none">
                      <Search
                        className="text-slate-400 group-focus-within:text-indigo-500 transition-colors"
                        size={18}
                        strokeWidth={2.5}
                      />
                    </div>
                    <input
                      type="text"
                      data-field="customer-search"
                      aria-label="ابحث لتحديد زبون"
                      placeholder="ابحث بالاسم أو الهاتف لتحديد زبون (اضغط Enter للاختيار)..."
                      value={customerSearchQuery}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setCustomerSearchQuery(e.target.value)
                      }
                      className="w-full pr-10 pl-3.5 py-2.5 bg-slate-50/70 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 rounded-xl text-xs sm:text-sm font-bold transition-all outline-none placeholder:text-slate-400"
                    />
                    <AnimatePresence>
                      {customerSearchQuery && (
                        <motion.div
                          initial={{ opacity: 0, y: 5 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 5 }}
                          className="absolute top-full mt-2 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-50 max-h-56 overflow-y-auto p-1.5"
                        >
                          {matchedCustomers.map((c: Customer) => (
                            <button
                              key={c.id}
                              onClick={() => {
                                setSelectedCustomerId?.(c.id);
                                setCustomerSearchQuery('');
                              }}
                              className="w-full text-right px-3 py-2.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition-colors flex justify-between items-center group/item"
                            >
                              <span className="font-bold text-xs sm:text-sm text-slate-700 dark:text-slate-200 group-hover/item:text-indigo-700 dark:group-hover/item:text-indigo-400 transition-colors">
                                {c.name}
                              </span>
                              <span className="text-rose-500 dark:text-rose-400 font-black text-xs bg-rose-50 dark:bg-rose-950/50 px-2 py-1 rounded-md">
                                {(c.debt || 0) > 0
                                  ? `مدين: ${formatDZD(c.debt || 0)}`
                                  : 'بدون ديون'}
                              </span>
                            </button>
                          ))}
                          {matchedCustomers.length === 0 && (
                            <div className="px-4 py-8 text-center text-slate-400 font-bold text-sm">
                              لا يوجد زبون بهذا الاسم أو الهاتف
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>

              {/* Exchange Summary Breakdown */}
              {isExchangeCart && exchangeSummary && (
                <div
                  data-testid="checkout-exchange-summary"
                  className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 p-2.5 text-center"
                >
                  <div>
                    <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      قيمة المرتجع
                    </span>
                    <span className="font-mono font-black text-sm text-rose-600 dark:text-rose-400">
                      -{formatDZD(exchangeSummary.returnTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      قيمة البديل
                    </span>
                    <span className="font-mono font-black text-sm text-emerald-600 dark:text-emerald-400">
                      +{formatDZD(exchangeSummary.saleTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      صافي الفرق
                    </span>
                    <span className="font-mono font-black text-sm text-cyan-700 dark:text-cyan-300">
                      {exchangeSummary.netDiff === 0
                        ? '0 دج'
                        : `${exchangeSummary.netDiff > 0 ? '+' : '-'}${formatDZD(Math.abs(exchangeSummary.netDiff))}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Return Refund Methods */}
              {isNetReturn && (
                <div className="flex flex-col gap-2 mb-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      data-testid="checkout-return-cash"
                      onClick={() => setPaymentMethod('cash')}
                      className={`relative flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all duration-200 ${
                        paymentMethod !== 'credit'
                          ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 shadow-md scale-[1.01]'
                          : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <div
                        className={`p-2 rounded-lg mb-1.5 ${
                          paymentMethod !== 'credit'
                            ? 'bg-gradient-to-br from-rose-500 to-red-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                        }`}
                      >
                        <Banknote size={20} strokeWidth={2.5} />
                      </div>
                      <span className="font-black text-xs sm:text-sm text-slate-800 dark:text-slate-100">
                        رد نقدي من الدرج
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="checkout-return-credit"
                      onClick={() => setPaymentMethod('credit')}
                      className={`relative flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all duration-200 ${
                        paymentMethod === 'credit'
                          ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 shadow-md scale-[1.01]'
                          : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/60'
                      }`}
                    >
                      <div
                        className={`p-2 rounded-lg mb-1.5 ${
                          paymentMethod === 'credit'
                            ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                        }`}
                      >
                        <BookOpen size={20} strokeWidth={2.5} />
                      </div>
                      <span className="font-black text-xs sm:text-sm text-slate-800 dark:text-slate-100">
                        رصيد / خصم دين الزبون
                      </span>
                    </button>
                  </div>
                  {paymentMethod === 'credit' && !hasCustomer && (
                    <div
                      role="alert"
                      className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/70 rounded-xl text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-2"
                    >
                      <AlertCircle size={16} className="shrink-0" />
                      <span>يرجى اختيار الزبون أعلاه لإضافة المرتجع إلى حسابه.</span>
                    </div>
                  )}
                </div>
              )}

              {/* Payment Methods */}
              {total > 0 && (
                <div className="flex flex-col gap-2 mb-4">
                  <div className="grid grid-cols-3 gap-2.5">
                    {METHODS.map(m => {
                      const isSelected = paymentMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => setPaymentMethod(m.id as 'cash' | 'credit' | 'split')}
                          className={`relative flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all duration-200 ${
                            isSelected
                              ? `${m.colors.border} ${m.colors.bg} shadow-md ${m.colors.shadow} scale-[1.01]`
                              : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/70 dark:hover:bg-slate-700/60'
                          }`}
                        >
                          <div
                            className={`p-2 rounded-lg mb-1.5 transition-colors ${isSelected ? `bg-gradient-to-br ${m.colors.from} ${m.colors.to} text-white shadow-inner` : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}`}
                          >
                            <m.icon size={20} strokeWidth={2.5} />
                          </div>
                          <span
                            className={`font-black text-xs sm:text-sm ${isSelected ? m.colors.text : 'text-slate-700 dark:text-slate-200'}`}
                          >
                            {m.label}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 mt-1 rounded bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-mono">
                            {m.hotkey}
                          </span>

                          {isSelected && (
                            <motion.div
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              className={`absolute top-1.5 left-1.5 w-4 h-4 bg-gradient-to-br ${m.colors.from} ${m.colors.to} rounded-full flex items-center justify-center shadow-xs`}
                            >
                              <Check size={10} color="white" strokeWidth={4} />
                            </motion.div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {isBlacklistedCreditPurchase && (
                    <div
                      role="alert"
                      className="p-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/70 rounded-xl text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2"
                    >
                      <ShieldAlert size={16} className="shrink-0" />
                      <span>الزبون مدرج في القائمة السوداء! البيع بالدين أو الآجل مرفوض.</span>
                    </div>
                  )}
                  {isOverLimitPurchase && (
                    <div
                      role="alert"
                      className="p-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl text-rose-600 dark:text-rose-300 text-xs font-bold flex flex-col gap-2"
                    >
                      <div className="flex items-center gap-2">
                        <ShieldAlert size={16} className="shrink-0" />
                        <span>تجاوز الزبون سقف الكريدي المسموح به! الدفع الآجل غير ممكن.</span>
                      </div>
                      {canOverrideCreditLimit && (
                        <label className="flex items-center gap-2 text-[11px] font-extrabold text-amber-800 dark:text-amber-200 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={allowOverCreditLimit}
                            onChange={e => setAllowOverCreditLimit(e.target.checked)}
                            className="rounded border-rose-400 text-rose-600 focus:ring-rose-500"
                          />
                          <span>تجاوز السقف الائتماني بصلاحية المدير/المشرف</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Input Section */}
              {isEqualExchange ? (
                <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="p-3 rounded-xl bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200 dark:border-cyan-800 text-center text-xs font-bold text-cyan-800 dark:text-cyan-200">
                    لا توجد حركة نقدية مطلوبة — صافي فرق الاستبدال يساوي 0 دج. اضغط «تأكيد
                    الاستبدال» لإصدار الفاتورتين ذرياً.
                  </div>
                </div>
              ) : isSplit ? (
                <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-black text-emerald-700 dark:text-emerald-400 uppercase mb-1 flex items-center gap-1">
                        <Banknote size={14} />
                        المبلغ نقداً (كاش)
                      </label>
                      <div className="relative">
                        <input
                          ref={cashInputRef}
                          type="number"
                          value={cash || ''}
                          onFocus={e => e.currentTarget.select?.()}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setCashReceived(Number(e.target.value))
                          }
                          className="w-full text-center py-2 text-xl font-black font-sans tabular-nums bg-white dark:bg-slate-800 border-2 border-indigo-300 dark:border-indigo-700 text-indigo-800 dark:text-indigo-300 focus:border-[#4f46e5] focus:ring-2 focus:ring-[#4f46e5]/20 rounded-xl outline-none"
                          placeholder="0"
                        />
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-500">
                          دج
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="text-xs font-black text-blue-700 dark:text-blue-400 uppercase mb-1 flex items-center gap-1">
                        <ArrowLeftRight size={14} />
                        المبلغ بالبطاقة
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          value={card || ''}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setCardReceived?.(Number(e.target.value))
                          }
                          className="w-full text-center py-2 text-xl font-black font-sans tabular-nums bg-white dark:bg-slate-800 border-2 border-indigo-300 dark:border-indigo-700 text-indigo-800 dark:text-indigo-300 focus:border-[#4f46e5] focus:ring-2 focus:ring-[#4f46e5]/20 rounded-xl outline-none"
                          placeholder="0"
                        />
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-black text-blue-500">
                          دج
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="p-2.5 bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200/80 dark:border-slate-700 flex justify-between items-center text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
                    <span>إجمالي المدفوع: {formatDZD(effectivePaid)}</span>
                    {effectivePaid < mathResult.effectiveTotal ? (
                      <span className="text-amber-600 dark:text-amber-400 font-black">
                        المتبقي دين: {formatDZD(mathResult.effectiveTotal - effectivePaid)}
                      </span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400 font-black">
                        الصرف المرجع: {formatDZD(effectivePaid - mathResult.effectiveTotal)}
                      </span>
                    )}
                  </div>

                  {isCardOverpaid && (
                    <div className="p-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300 text-center flex items-center justify-center gap-1.5">
                      <AlertCircle size={14} className="shrink-0 text-rose-500" />
                      <span>
                        مبلغ البطاقة لا يمكن أن يتجاوز قيمة الفاتورة (
                        {formatDZD(mathResult.effectiveTotal)})
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => {
                        setCashReceived(mathResult.effectiveTotal);
                        setCardReceived?.(0);
                      }}
                      className="py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800/60 transition-colors active:scale-95"
                    >
                      كاش كامل
                    </button>
                    <button
                      onClick={() => {
                        setCashReceived(0);
                        setCardReceived?.(mathResult.effectiveTotal);
                      }}
                      className="py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 text-xs font-bold border border-blue-200 dark:border-blue-800/60 transition-colors active:scale-95"
                    >
                      بطاقة كاملة
                    </button>
                    <button
                      onClick={() => {
                        const half = Math.round(mathResult.effectiveTotal / 2);
                        setCashReceived(half);
                        setCardReceived?.(mathResult.effectiveTotal - half);
                      }}
                      className="py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold border border-indigo-200 dark:border-indigo-800/60 transition-colors active:scale-95"
                    >
                      مناصفة (50/50)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800">
                  <label className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 block text-center flex items-center justify-center gap-1.5">
                    <Wallet size={14} className="text-indigo-500" />
                    المبلغ المستلم نقداً (كاش)
                  </label>
                  <div className="relative group">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl font-black text-indigo-300 pointer-events-none transition-colors group-focus-within:text-indigo-500">
                      دج
                    </span>
                    <input
                      ref={cashInputRef}
                      data-testid="checkout-cash-input"
                      autoFocus
                      type="number"
                      value={cash || ''}
                      onFocus={e => e.currentTarget.select?.()}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setCashReceived(Number(e.target.value))
                      }
                      className="w-full text-center py-2 sm:py-2.5 text-3xl sm:text-4xl font-black font-sans tabular-nums bg-[#fafafa] dark:bg-slate-800 border border-zinc-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:border-[#4f46e5] focus:ring-2 focus:ring-[#4f46e5]/15 rounded-xl outline-none transition-all placeholder:text-slate-300 dark:placeholder:text-slate-600 shadow-inner"
                      placeholder="0"
                    />
                  </div>

                  {/* ── شريط الفئات النقدية السريعة (Quick Cash Tender Presets) ── */}
                  <div className="flex flex-col gap-1.5 mt-2.5">
                    {/* زر مبلغ مطابق */}
                    {total > 0 && (
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => setCashReceived(mathResult.effectiveTotal)}
                        className="w-full py-2 px-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-extrabold text-xs border border-emerald-200 dark:border-emerald-800/60 transition-all active:scale-95 flex items-center justify-center gap-1.5 shadow-xs"
                      >
                        <span>مبلغ مطابق:</span>
                        <span className="font-sans tabular-nums text-[#4f46e5] dark:text-indigo-300 font-black">
                          {formatDZD(mathResult.effectiveTotal)}
                        </span>
                      </button>
                    )}

                    {/* أزرار الفئات النقدية الذكية المقربة في شبكة متناسقة */}
                    {smartPresets.length > 0 && (
                      <div className="grid grid-cols-4 gap-1.5">
                        {smartPresets.map(val => {
                          const change = val - mathResult.effectiveTotal;
                          return (
                            <button
                              key={val}
                              type="button"
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => setCashReceived(val)}
                              className={`py-1.5 px-1 rounded-lg font-sans tabular-nums border transition-all active:scale-95 flex flex-col items-center justify-center ${
                                cash === val
                                  ? 'bg-[#4f46e5] text-white border-[#4f46e5] shadow-xs'
                                  : 'bg-white dark:bg-slate-800 hover:bg-zinc-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-zinc-200 dark:border-slate-700 shadow-xs'
                              }`}
                            >
                              <span className="font-black text-xs">
                                {val.toLocaleString('fr-DZ')} دج
                              </span>
                              {change > 0 && (
                                <span
                                  className={`text-[9px] font-bold ${
                                    cash === val
                                      ? 'text-indigo-200'
                                      : 'text-slate-400 dark:text-slate-400'
                                  }`}
                                >
                                  (+{change.toLocaleString('fr-DZ')})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* زر تسديد الفاتورة + كامل الديون السابقة للزبون إن وجدت */}
                  {(selectedCustomer?.debt || 0) > 0 && (
                    <button
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() =>
                        setCashReceived(
                          total > 0
                            ? mathResult.effectiveTotal + (selectedCustomer?.debt || 0)
                            : selectedCustomer?.debt || 0
                        )
                      }
                      className="w-full mt-2 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 font-bold text-rose-700 dark:text-rose-300 text-xs transition-colors border border-rose-200 dark:border-rose-800/60 active:scale-95 flex items-center justify-center gap-1.5"
                    >
                      <span>تسديد الفاتورة + الديون:</span>
                      <span className="font-mono font-black text-rose-600 dark:text-rose-400">
                        {formatDZD(mathResult.effectiveTotal + (selectedCustomer?.debt || 0))}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* LEFT COLUMN (THE LEDGER & ACTIONS) */}
            <div className="md:w-[46%] bg-slate-900 text-white flex flex-col relative overflow-hidden">
              {/* Subtle Ambient Light */}
              <div className="absolute top-0 right-0 w-72 h-72 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none -translate-y-1/2 translate-x-1/4" />
              <div className="absolute bottom-0 left-0 w-72 h-72 bg-rose-500/5 rounded-full blur-3xl pointer-events-none translate-y-1/3 -translate-x-1/4" />

              {/* Scrollable Ledger Body */}
              <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2.5 text-indigo-300">
                  <div className="p-1.5 bg-indigo-500/20 rounded-lg">
                    <Calculator size={18} strokeWidth={2.5} className="text-indigo-400" />
                  </div>
                  <h3 className="font-black tracking-wide text-xs sm:text-sm uppercase text-transparent bg-clip-text bg-gradient-to-r from-indigo-200 to-indigo-100">
                    كشف الحساب التفاعلي
                  </h3>
                </div>

                {/* Interactive Ledger Card */}
                <div className="bg-white/[0.04] backdrop-blur-md border border-white/10 rounded-xl p-3.5 flex flex-col gap-2.5 shadow-lg">
                  {/* Row 1: Previous Debt */}
                  {hasCustomer && (
                    <div className="flex justify-between items-center py-1.5 border-b border-white/5">
                      <span className="font-bold text-slate-400 text-xs sm:text-sm">
                        رصيد الزبون السابق:
                      </span>
                      {(selectedCustomer?.debt || 0) > 0 ? (
                        <span
                          className="font-black text-rose-400 text-base sm:text-lg tracking-tight"
                          dir="ltr"
                        >
                          -{formatDZD(selectedCustomer?.debt || 0)}
                        </span>
                      ) : (selectedCustomer?.creditBalance || 0) > 0 ? (
                        <span
                          className="font-black text-emerald-400 text-base sm:text-lg tracking-tight"
                          dir="ltr"
                        >
                          +{formatDZD(selectedCustomer?.creditBalance || 0)}
                        </span>
                      ) : (
                        <span className="font-black text-slate-500 text-base sm:text-lg tracking-tight">
                          0 دج
                        </span>
                      )}
                    </div>
                  )}

                  {/* Row 2: New Purchases */}
                  {total > 0 && (
                    <div className="flex flex-col gap-1.5 py-1.5 border-b border-white/5">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-slate-300 text-xs sm:text-sm">
                          مشتريات الفاتورة الحالية:
                        </span>
                        <span
                          className="font-black text-rose-400 text-xl sm:text-2xl tracking-tight"
                          dir="ltr"
                        >
                          -{formatDZD(mathResult.effectiveTotal)}
                        </span>
                      </div>
                      {appliedDiscount > 0 && (
                        <div className="flex justify-between items-center text-[11px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-md border border-emerald-500/20">
                          <span>الخصم المطبق على الفاتورة:</span>
                          <span dir="ltr">-{formatDZD(appliedDiscount)}</span>
                        </div>
                      )}
                      {promoDiscount > 0 && (
                        <div className="flex justify-between items-center text-[11px] font-bold text-sky-300 bg-sky-500/10 px-2.5 py-1 rounded-md border border-sky-500/20">
                          <span>
                            خصم العروض التلقائية
                            {appliedPromotions.length > 0
                              ? ` (${appliedPromotions.map(p => p.name).join('، ')})`
                              : ''}
                            :
                          </span>
                          <span dir="ltr">-{formatDZD(promoDiscount)}</span>
                        </div>
                      )}
                      {exclusiveAddedTaxDzd > 0 && (
                        <div className="flex justify-between items-center text-[11px] font-bold text-indigo-300 bg-indigo-500/10 px-2.5 py-1 rounded-md border border-indigo-500/20">
                          <span>ضريبة القيمة المضافة (TVA):</span>
                          <span dir="ltr">+{formatDZD(exclusiveAddedTaxDzd)}</span>
                        </div>
                      )}
                      {maxRedeemablePoints >= minRedeemPoints && (
                        <div className="flex flex-col gap-1.5 text-[11px] font-bold text-amber-300 bg-amber-500/10 px-2.5 py-1.5 rounded-md border border-amber-500/20">
                          <div className="flex justify-between items-center gap-2">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={effectiveRedeemPoints > 0}
                                onChange={e =>
                                  setRedeemPointsInput(e.target.checked ? maxRedeemablePoints : 0)
                                }
                                className="w-3.5 h-3.5 accent-amber-400 rounded"
                              />
                              <span>استبدال نقاط الولاء ({maxRedeemablePoints} متاح)</span>
                            </label>
                            {loyaltyDiscountDzd > 0 && (
                              <span dir="ltr">-{formatDZD(loyaltyDiscountDzd)}</span>
                            )}
                          </div>
                          {effectiveRedeemPoints > 0 && (
                            <input
                              type="number"
                              min={minRedeemPoints}
                              max={maxRedeemablePoints}
                              value={effectiveRedeemPoints}
                              onChange={e =>
                                setRedeemPointsInput(
                                  Math.max(0, Math.floor(Number(e.target.value) || 0))
                                )
                              }
                              aria-label="عدد نقاط الولاء للاستبدال"
                              className="w-full bg-slate-800 border border-amber-400/30 rounded px-2 py-1 text-xs font-mono text-white"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Row 3: Cash Received */}
                  {cash > 0 && (
                    <div className="flex justify-between items-center py-1.5 border-b border-white/5">
                      <span className="font-bold text-indigo-300 text-xs sm:text-sm">
                        المبلغ المُستلم نقداً:
                      </span>
                      <span
                        className="font-black text-emerald-400 text-xl sm:text-2xl tracking-tight drop-shadow-sm"
                        dir="ltr"
                      >
                        +{formatDZD(cash)}
                      </span>
                    </div>
                  )}

                  {/* Row 4: Card Received */}
                  {card > 0 && (
                    <div className="flex justify-between items-center py-1.5 border-b border-white/5">
                      <span className="font-bold text-blue-300 text-xs sm:text-sm">
                        المبلغ بالبطاقة:
                      </span>
                      <span
                        className="font-black text-blue-400 text-xl sm:text-2xl tracking-tight drop-shadow-sm"
                        dir="ltr"
                      >
                        +{formatDZD(card)}
                      </span>
                    </div>
                  )}

                  {/* FINAL RESULT */}
                  {hasCustomer && (
                    <div className="pt-1">
                      <span className="block text-[11px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                        النتيجة النهائية
                      </span>
                      {finalNet < 0 ? (
                        <div className="flex justify-between items-center bg-gradient-to-r from-rose-500/10 to-rose-600/5 border border-rose-500/20 p-3 rounded-xl">
                          <span className="font-black text-rose-300 text-xs sm:text-sm">
                            الديون المتبقية:
                          </span>
                          <span
                            className="font-black font-sans tabular-nums text-2xl sm:text-3xl text-rose-400 tracking-tight"
                            dir="ltr"
                          >
                            {formatDZD(Math.abs(finalNet))}
                          </span>
                        </div>
                      ) : finalNet > 0 ? (
                        <div className="flex justify-between items-center bg-gradient-to-r from-emerald-500/10 to-emerald-600/5 border border-emerald-500/20 p-3 rounded-xl">
                          <span className="font-black text-emerald-300 text-xs sm:text-sm">
                            تسبيق إضافي للزبون:
                          </span>
                          <span
                            className="font-black font-sans tabular-nums text-2xl sm:text-3xl text-emerald-400 tracking-tight"
                            dir="ltr"
                          >
                            {formatDZD(finalNet)}
                          </span>
                        </div>
                      ) : (
                        <div className="flex justify-between items-center bg-white/5 border border-white/10 p-3 rounded-xl">
                          <span className="font-black text-slate-400 text-xs sm:text-sm">
                            الرصيد مصفر:
                          </span>
                          <span
                            className="font-black font-sans tabular-nums text-2xl sm:text-3xl text-white/80 tracking-tight"
                            dir="ltr"
                          >
                            0 دج
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Warnings and Dynamic Banners */}
                <div className="flex flex-col gap-2 min-h-[44px]">
                  {hasOverpaymentForCredit && (
                    <label
                      key="overpayment-credit-toggle"
                      className="flex items-center justify-between gap-2 bg-indigo-500/15 border border-indigo-400/30 text-indigo-100 px-3 py-2 rounded-lg text-xs font-bold cursor-pointer select-none"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={addChangeToCredit}
                          onChange={e => setAddChangeToCredit(e.target.checked)}
                          className="w-4 h-4 accent-indigo-500 rounded"
                        />
                        <span>تحويل باقي الصرف كرصيد دائن للزبون</span>
                      </span>
                      <span className="font-sans tabular-nums text-emerald-300">
                        {formatDZD(effectivePaid - mathResult.effectiveTotal)}
                      </span>
                    </label>
                  )}

                  {changeDue > 0 && (
                    <div
                      key="change-due-banner"
                      className="flex items-center justify-between bg-white/5 border border-white/10 text-slate-200 px-3 py-2 rounded-lg font-bold text-xs sm:text-sm"
                    >
                      <span className="flex items-center gap-1.5 text-slate-300">
                        <ArrowLeftRight size={14} className="text-amber-400" />
                        باقي الصرف المرجع للزبون:
                      </span>
                      <span className="font-sans tabular-nums font-bold text-emerald-400 text-base sm:text-lg">
                        {formatDZD(changeDue)}
                      </span>
                    </div>
                  )}

                  <AnimatePresence mode="popLayout">
                    {limit > 0 && finalNet < 0 && Math.abs(finalNet) > limit && (
                      <motion.div
                        key="credit-limit-warning"
                        initial={{ opacity: 0, scale: 0.95, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 6 }}
                        className="flex items-center gap-2.5 bg-rose-500/20 border border-rose-500/40 text-rose-300 p-2.5 rounded-xl font-bold text-xs"
                      >
                        <ShieldAlert size={18} className="shrink-0 text-rose-400" />
                        <span>
                          ⚠️ تنبيه: تجاوز سقف الدين المسموح به ({formatDZD(limit)}) بمقدار{' '}
                          {formatDZD(Math.abs(finalNet) - limit)}!
                        </span>
                      </motion.div>
                    )}
                    {willAutoOffsetCustomerDebt && (
                      <motion.div
                        key="forced-credit-override-notice"
                        initial={{ opacity: 0, scale: 0.95, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 6 }}
                        className="flex items-center gap-2.5 bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 p-2.5 rounded-xl font-bold text-xs"
                      >
                        <AlertCircle size={18} className="shrink-0 text-indigo-300" />
                        <span>
                          سيتم خصم قيمة المرتجع تلقائياً من دين الزبون القائم بدلاً من صرف نقدي
                          مباشر.
                        </span>
                      </motion.div>
                    )}
                    {isCashShort && (
                      <motion.div
                        key="cash-short-warning"
                        initial={{ opacity: 0, scale: 0.95, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 6 }}
                        className="flex items-center gap-2.5 bg-rose-500/10 border border-rose-500/20 text-rose-400 p-2.5 rounded-xl font-bold text-xs"
                      >
                        <AlertCircle size={18} className="shrink-0" />
                        <span>المبلغ المستلم غير كافٍ لتسديد الفاتورة نقداً.</span>
                      </motion.div>
                    )}
                    {hasOversoldItems && (
                      <motion.div
                        key="oversold-warning"
                        initial={{ opacity: 0, scale: 0.95, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 6 }}
                        className="flex flex-col gap-1 bg-amber-500/15 border border-amber-400/35 text-amber-200 p-2.5 rounded-xl text-xs"
                      >
                        <div className="flex items-center gap-2 font-bold text-amber-300">
                          <ShieldAlert size={16} className="shrink-0" />
                          <span>تنبيه بيع بالسالب ({oversoldItems.length} صنف):</span>
                        </div>
                        <ul className="space-y-0.5 text-[11px] text-amber-100/90 pr-5 list-disc">
                          {oversoldItems.slice(0, 4).map(item => (
                            <li key={String(item.productId)}>
                              {item.productName}:{' '}
                              <span dir="ltr" className="font-mono font-bold">
                                {item.stockBefore} → {item.stockAfter}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {oversoldItems.some(item => item.hasMissingCost) && (
                          <span className="text-[11px] text-rose-300 font-bold">
                            تحذير: توجد أصناف بسعر شراء 0 دج — سجّل فاتورة الشراء لاحقاً لضبط
                            الهامش.
                          </span>
                        )}
                      </motion.div>
                    )}
                    {isOfflineBlockedForNegativePin && (
                      <motion.div
                        key="negative-pin-offline-warning"
                        initial={{ opacity: 0, scale: 0.95, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: 6 }}
                        className="flex items-center gap-2.5 bg-rose-500/20 border border-rose-500/40 text-rose-300 p-2.5 rounded-xl font-bold text-xs"
                      >
                        <AlertCircle size={18} className="shrink-0" />
                        <span>
                          يتطلب تأكيد البيع بالسالب برمز المشرف اتصالاً مباشراً بالخادم ولا يمكن
                          حفظه أوفلاين.
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Action Buttons (Pinned Sticky Footer) */}
              <div className="relative z-10 p-3.5 sm:p-4 bg-slate-900/98 backdrop-blur-md border-t border-white/10 flex flex-col gap-2 shrink-0 mt-auto shadow-2xl">
                {(showReturnSupervisorPin || requiresNegativeStockPin) && (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="checkout-supervisor-pin-input"
                      className="text-[11px] font-bold text-amber-300"
                    >
                      {isExchangeCart
                        ? 'رمز المشرف السري للاستبدال (PIN)'
                        : isNetReturn
                          ? 'رمز المشرف السري للمرتجع (PIN)'
                          : 'رمز المشرف السري لتأكيد البيع بالسالب (PIN)'}
                    </label>
                    <input
                      id="checkout-supervisor-pin-input"
                      type="password"
                      inputMode="numeric"
                      value={supervisorPin}
                      onChange={e => {
                        setSupervisorPin(e.target.value);
                        onClearSupervisorPinError?.();
                      }}
                      placeholder="أدخل رمز المشرف..."
                      className="w-full px-3 py-2 rounded-lg bg-white/10 border border-amber-400/40 text-white text-sm font-mono focus:outline-none focus:border-amber-400"
                    />
                    {supervisorPinError && (
                      <span className="text-[11px] font-bold text-rose-300">
                        {supervisorPinError}
                      </span>
                    )}
                  </div>
                )}
                {hasCustomer && (
                  <button
                    disabled={isConfirmDisabled || isSubmitting || confirming}
                    onClick={handleConfirmWhatsApp}
                    className={`w-full py-2.5 sm:py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all duration-200 shadow-md
                        ${isConfirmDisabled || isSubmitting || confirming ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-[#25D366] hover:bg-[#128C7E] text-white shadow-[#25D366]/20 border border-[#25D366]/50 active:scale-[0.98]'}`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      stroke="currentColor"
                      strokeWidth="2"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                    </svg>
                    إتمام وإرسال الفاتورة عبر WhatsApp
                  </button>
                )}

                {/* Giant Confirm Button */}
                <button
                  type="button"
                  data-testid="confirm-checkout-btn"
                  data-action="confirm-checkout"
                  disabled={isConfirmDisabled || isSubmitting || confirming}
                  onClick={handleConfirm}
                  className={`w-full py-3.5 sm:py-4 rounded-xl font-black text-base sm:text-lg flex items-center justify-center gap-3 transition-all duration-200 shadow-xl relative overflow-hidden group
                        ${isConfirmDisabled || isSubmitting || confirming ? 'bg-white/5 text-white/20 cursor-not-allowed border border-white/5' : 'bg-[#4f46e5] hover:bg-indigo-700 text-white shadow-indigo-500/25 active:scale-[0.98] border border-indigo-400/30'}`}
                >
                  {confirming || isSubmitting ? (
                    <span className="animate-pulse">جاري التسجيل...</span>
                  ) : (
                    <>
                      <CornerDownLeft
                        size={22}
                        strokeWidth={3}
                        className={
                          isConfirmDisabled
                            ? 'opacity-30'
                            : 'group-hover:-translate-y-0.5 group-hover:translate-x-0.5 transition-transform'
                        }
                      />
                      <span>
                        {isExchangeCart
                          ? 'تأكيد الاستبدال وطباعة وصل الاستبدال'
                          : isNetReturn
                            ? 'تأكيد المرتجع وطباعة وصل الإرجاع'
                            : total === 0
                              ? 'تأكيد عملية التسديد'
                              : 'إتمام العملية وطباعة الفاتورة'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
