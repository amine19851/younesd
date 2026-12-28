import { logger } from '../../../shared/utils/logger';
import { notify } from '../../../shared/notify';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Monitor,
  ArrowDownUp,
  Volume2,
  VolumeX,
  QrCode,
  RotateCcw,
  Printer,
  Wallet,
  PauseCircle,
  Layers,
  Keyboard,
  X,
  ScanBarcode,
} from 'lucide-react';
import { useCartLogic } from './hooks/useCartLogic';
import { usePOSKeyboardShortcuts } from './hooks/usePOSKeyboardShortcuts';
import { useCheckoutSubmit, type LastCompletedSaleSummary } from './hooks/useCheckoutSubmit';
import {
  buildMergedHeldCart,
  evaluateCartStockPolicy,
  resolveNegativeStockPolicy,
  MISC_PRODUCT_BARCODE,
} from './utils/stockAvailability';
import type {
  Product,
  Customer,
  CartItem,
  CartAddOptions,
  HeldCart,
  LedgerEntry,
  ErpDocument,
} from '../../../shared/types';
import { CartPanel } from './components/CartPanel';
import { ProductGrid } from './components/ProductGrid';
import { PosGiantTotalBanner } from './components/PosGiantTotalBanner';
import { CheckoutModal } from './components/CheckoutModal';
import { PriceCheckModal } from './components/PriceCheckModal';
import { CustomerSelectModal } from './components/CustomerSelectModal';
import { QuickPaymentModal } from '../Customers/components/QuickPaymentModal';
import { ReturnsScreen } from '../../Returns';
import { printerService, type PrinterConfig } from '../../../core/hardware/printerService';

import { CashFlowModal } from './components/CashFlowModal';
import { CustomerDisplayPairModal } from './components/CustomerDisplayPairModal';
import { ShiftOpenModal } from './components/ShiftOpenModal';
import { ShiftCloseModal } from './components/ShiftCloseModal';
import { ZReportModal, ZReportData } from './components/ZReportModal';
import { ShiftsAPI } from '../../../api/client';
import {
  LoyaltyAPI,
  PromotionsAPI,
  type LoyaltyPolicy,
  type TaxPolicy,
  type Promotion,
} from '../../../api/loyaltyPromoApi';
import { evaluatePromotionsClient } from '../../../shared/utils/promotions';
import { useStore, type AppState } from '../../../store/useStore';
import { posSounds } from '../../../shared/utils/audioUtils';
import { db } from '../../../db/database';
import * as ApiClient from '../../../api/client';
import { CustomersAPI, CartsAPI } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { useServerConnection } from '../../../hooks/useServerConnection';
import { isTransientNetworkError } from '../../../shared/utils/offlineMutation';
import HeldCartsPanel from './HeldCartsPanel';
import { UnsentSalesBadge } from '../../../components/UnsentSalesBadge';
import { OutboxManagerModal } from '../../../components/OutboxManagerModal';

import { uuid } from '../../../lib/uuid';
import type { Supplier } from '../../../data/procurementTypes';
import { ClockDisplay } from './components/PosHeaderClock';
import { computeCustomerDebtAfterPayment, isCustomer } from './utils/posCustomerMath';
import { usePosShiftHandlers } from './hooks/usePosShiftHandlers';
import { useDisplaySettings } from '../../../shared/utils/displaySettings';

export default function POSModule({
  allowNegativeStock,
  lang: _lang = 'ar',
}: {
  allowNegativeStock?: boolean;
  lang?: 'ar' | 'fr';
}) {
  const customers = useStore((state: AppState) => state.customers);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const [showOutboxModal, setShowOutboxModal] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find((c: Customer) => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  const [activePromotions, setActivePromotions] = useState<Promotion[]>([]);
  const [loyaltyPolicy, setLoyaltyPolicy] = useState<LoyaltyPolicy>({
    loyaltyEnabled: true,
    earnDzdPerPoint: 100,
    redeemDzdPerPoint: 1,
    minRedeemPoints: 10,
  });
  const [taxPolicy, setTaxPolicy] = useState<TaxPolicy>({
    tvaEnabled: false,
    taxPercent: 0,
    tvaMode: 'inclusive',
  });
  const [lastCompletedSale, setLastCompletedSale] = useState<LastCompletedSaleSummary | null>(null);
  const [pendingMultiplier, setPendingMultiplier] = useState<number>(1);
  const [isPriceCheckOpen, setIsPriceCheckOpen] = useState(false);
  const [qtyEditTriggerSignal, setQtyEditTriggerSignal] = useState(0);
  const [autoPriceEditItemId, setAutoPriceEditItemId] = useState<string | null>(null);

  const pendingMultiplierRef = useRef<number>(1);
  const lastCompletedSaleRef = useRef<boolean>(false);
  const pendingAutoPriceMiscRef = useRef<boolean>(false);

  const setPendingMultiplierSafe = useCallback((qty: number) => {
    const clamped = Math.min(999, Math.max(1, Math.floor(Number(qty) || 1)));
    pendingMultiplierRef.current = clamped;
    setPendingMultiplier(clamped);
  }, []);

  const consumePendingMultiplier = useCallback(() => {
    const current = pendingMultiplierRef.current;
    if (current > 1) {
      pendingMultiplierRef.current = 1;
      setPendingMultiplier(1);
    }
    return current;
  }, []);

  useEffect(() => {
    lastCompletedSaleRef.current = Boolean(lastCompletedSale);
  }, [lastCompletedSale]);

  const cartLogic = useCartLogic(selectedCustomer?.category, {
    activePromotions,
    taxPolicy,
    lastCompletedSale,
  });
  const products = useStore((state: AppState) => state.products);
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const heldCarts = useStore((state: AppState) => state.heldCarts);
  const setHeldCarts = useStore((state: AppState) => state.setHeldCarts);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const currentUser = useStore(state => state.currentUser);
  const storeSettings = useStore((state: AppState) => state.settings);
  const { config: displayConfig } = useDisplaySettings();
  const showGiantTotalBanner = displayConfig.showGiantTotalBanner !== false;
  const isTrainingMode = useStore((state: AppState) => state.isTrainingMode);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isReturnsModalOpen, setIsReturnsModalOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [supervisorPinError, setSupervisorPinError] = useState<string | null>(null);
  const [isDiscountOpen, setIsDiscountOpen] = useState(false);
  const [isDebtPaymentModalOpen, setIsDebtPaymentModalOpen] = useState(false);

  const [isHeldCartsOpen, setIsHeldCartsOpen] = useState(false);

  const handleHoldSale = useCallback(async () => {
    if (cartLogic.cart.length === 0) {
      setIsHeldCartsOpen(true);
      return;
    }
    try {
      const res = await CartsAPI.suspend(
        cartLogic.cart,
        selectedCustomer?.id as number | undefined,
        undefined,
        {
          isReturnMode: cartLogic.isReturnMode,
          paymentMethod: cartLogic.paymentMethod,
          globalDiscount: cartLogic.globalDiscount,
        }
      );
      if (res?.ok && res.suspendedCartId) {
        setHeldCarts((prev: HeldCart[]) => [
          ...prev,
          {
            id: res.suspendedCartId!,
            timestamp: Date.now(),
            cart: cartLogic.cart,
            customer: selectedCustomer ?? null,
            isReturnMode: cartLogic.isReturnMode,
            paymentMethod: cartLogic.paymentMethod,
            globalDiscount: cartLogic.globalDiscount,
          },
        ]);
        cartLogic.clearCart();
        setSelectedCustomerId(null);
        posSounds.playAdd();
      } else {
        notify.error('تعذر تعليق السلة');
      }
    } catch {
      // Offline fallback: suspend cart locally in Zustand + Dexie
      setHeldCarts((prev: HeldCart[]) => [
        ...prev,
        {
          id: `local_${uuid()}`,
          timestamp: Date.now(),
          cart: cartLogic.cart,
          customer: selectedCustomer ?? null,
          isReturnMode: cartLogic.isReturnMode,
          paymentMethod: cartLogic.paymentMethod,
          globalDiscount: cartLogic.globalDiscount,
        },
      ]);
      cartLogic.clearCart();
      setSelectedCustomerId(null);
      posSounds.playAdd();
      notify.info('تم تعليق السلة محلياً (وضع عدم الاتصال)');
    }
  }, [cartLogic, selectedCustomer, setHeldCarts]);

  const [isCashflowOpen, setIsCashflowOpen] = useState(false);
  const [isDisplayPairModalOpen, setIsDisplayPairModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cartSessionId, setCartSessionId] = useState<string>(uuid());
  const [resetSignal, setResetSignal] = useState(0);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const { isOnline, pendingOps } = useServerConnection();

  const [activeCartItemId, setActiveCartItemId] = useState<string | null>(null);
  const [lastTouchedCartItemId, setLastTouchedCartItemId] = useState<string | null>(null);
  const [lastTouchedPulseKey, setLastTouchedPulseKey] = useState(0);
  const lastCartItemIdRef = useRef<string | null>(null);
  const isSubmittingRef = useRef(false);
  const cartPanelRef = useRef<HTMLDivElement | null>(null);
  const lastBarcodeScanAtRef = useRef<number>(0);

  // Sync activeCartItemId & lastTouchedCartItemId with cart changes
  useEffect(() => {
    if (cartLogic.cart.length > 0) {
      const currentFirstItem = cartLogic.cart[0];
      if (!currentFirstItem) {
        return;
      }
      const currentFirstId = currentFirstItem.cartItemId;
      // If a new item was prepended to the cart, make it the active & last-touched item
      if (lastCartItemIdRef.current !== currentFirstId) {
        setActiveCartItemId(currentFirstId);
        setLastTouchedCartItemId(currentFirstId);
        setLastTouchedPulseKey(prev => prev + 1);
        lastCartItemIdRef.current = currentFirstId;
        if (pendingAutoPriceMiscRef.current && currentFirstItem.barcode === MISC_PRODUCT_BARCODE) {
          pendingAutoPriceMiscRef.current = false;
          setAutoPriceEditItemId(currentFirstId);
        }
      } else {
        // If the currently active item was deleted/removed from the cart, default to first item
        const exists = cartLogic.cart.some(
          (item: CartItem) => item.cartItemId === activeCartItemId
        );
        if (!exists) {
          // Intentional: sync active item when cart changes
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setActiveCartItemId(currentFirstId);
        }
      }
    } else {
      setActiveCartItemId(null);
      setLastTouchedCartItemId(null);
      lastCartItemIdRef.current = null;
    }
  }, [cartLogic.cart, activeCartItemId]);

  const lastTouchedItem = useMemo<CartItem | null>(() => {
    if (cartLogic.cart.length === 0) return null;
    if (lastTouchedCartItemId) {
      const found = cartLogic.cart.find((i: CartItem) => i.cartItemId === lastTouchedCartItemId);
      if (found) return found;
    }
    return cartLogic.cart[0] ?? null;
  }, [cartLogic.cart, lastTouchedCartItemId]);

  // منطق السحب والتمدد (Resizer Logic)
  const [cartWidth, setCartWidth] = useState(() => {
    const isCompactViewport =
      typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 1150;
    try {
      const saved = localStorage.getItem('pos_cart_width');
      const widthSchema = localStorage.getItem('pos_cart_width_schema');
      if (widthSchema !== '2') {
        localStorage.setItem('pos_cart_width_schema', '2');
        if (saved === '420' && !isCompactViewport) {
          localStorage.setItem('pos_cart_width', '460');
          return 460;
        }
      }
      if (saved) {
        const parsed = Number(saved);
        if (!isNaN(parsed) && parsed >= 340 && parsed <= 900) {
          const maxWidth =
            typeof window !== 'undefined' && window.innerWidth > 0
              ? Math.min(900, Math.floor(window.innerWidth * 0.62))
              : 900;
          return Math.min(parsed, maxWidth);
        }
      }
    } catch {
      // ignore
    }
    if (isCompactViewport) {
      return 380;
    }
    return 460; // العرض الافتراضي المعتمد في استوديو المحل (POS-UI-1)
  });
  const [isDragging, setIsDragging] = useState(false);
  const [isCartExpanded, setIsCartExpanded] = useState(false);
  const savedWidthBeforeExpandRef = useRef<number | null>(null);
  const [isShortcutsBarVisible, setIsShortcutsBarVisible] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('pos_shortcuts_bar_visible');
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return false;
  });

  const handleToggleShortcutsBar = useCallback(() => {
    setIsShortcutsBarVisible(prev => {
      const next = !prev;
      try {
        localStorage.setItem('pos_shortcuts_bar_visible', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleToggleExpandCart = useCallback(() => {
    setIsCartExpanded(prev => {
      if (!prev) {
        savedWidthBeforeExpandRef.current = cartWidth;
        const viewportW =
          typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1366;
        const expandedW = Math.min(760, Math.max(520, Math.floor(viewportW * 0.56)));
        setCartWidth(expandedW);
        return true;
      }
      const restoreW = savedWidthBeforeExpandRef.current ?? 460;
      savedWidthBeforeExpandRef.current = null;
      setCartWidth(restoreW);
      return false;
    });
  }, [cartWidth]);

  useEffect(() => {
    try {
      localStorage.setItem('pos_cart_width', String(cartWidth));
    } catch {
      // ignore
    }
  }, [cartWidth]);

  useEffect(() => {
    const handleResize = () => {
      setCartWidth(prev => {
        const maxWidth = Math.min(900, Math.floor(window.innerWidth * 0.62));
        if (prev > maxWidth) {
          return Math.max(340, maxWidth);
        }
        return prev;
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [currentShift, setCurrentShift] = useState<{
    id: string;
    openedAt: string;
    /** المبلغ الافتتاحي بالسنتيمات (Opening float in cents) */
    openingCash: number;
    openingCashCents?: number;
    cashier: string;
    [key: string]: unknown;
  } | null>(null);
  const [isShiftOpenModalOpen, setIsShiftOpenModalOpen] = useState(false);
  const [isShiftOpening, setIsShiftOpening] = useState(false);
  const [isShiftCloseModalOpen, setIsShiftCloseModalOpen] = useState(false);
  const [isShiftClosing, setIsShiftClosing] = useState(false);
  const [shiftCloseError, setShiftCloseError] = useState<string | null>(null);
  const [zReport, setZReport] = useState<ZReportData | null>(null);
  const [isAudioMuted, setIsAudioMuted] = useState(() => posSounds.isMuted);

  const { handleOpenShift, handleCloseShift } = usePosShiftHandlers({
    cashierFullName: currentUser?.fullName || 'admin',
    currentShift,
    setCurrentShift,
    isShiftOpening,
    setIsShiftOpening,
    setIsShiftOpenModalOpen,
    isShiftClosing,
    setIsShiftClosing,
    setIsShiftCloseModalOpen,
    setShiftCloseError,
    setZReport,
  });

  const handleToggleAudio = useCallback(() => {
    const nextMuted = posSounds.toggleMute();
    setIsAudioMuted(nextMuted);
    if (!nextMuted) {
      posSounds.playAdd();
      notify.info('تم تفعيل المؤثرات الصوتية');
    } else {
      notify.info('تم كتم المؤثرات الصوتية');
    }
  }, []);

  useEffect(() => {
    ShiftsAPI.getCurrent()
      .then(res => {
        if (res?.shift) {
          const s = res.shift as Record<string, unknown>;
          const cents = Number(s.openingCash ?? s.openingFloatCents ?? 0);
          setCurrentShift({
            ...s,
            id: String(s.id),
            openedAt: String(s.openedAt),
            openingCash: cents,
            openingCashCents: cents,
            cashier: String(s.cashier || 'System'),
          });
        }
      })
      .catch(() => {});

    let active = true;
    if (currentUser) {
      PromotionsAPI.getActive()
        .then(res => {
          if (active && Array.isArray(res?.promotions)) {
            setActivePromotions(res.promotions);
          }
        })
        .catch(() => {});
      LoyaltyAPI.getPolicy()
        .then(res => {
          if (active && res?.policy) {
            setLoyaltyPolicy(res.policy);
          }
          if (active && res?.tax) {
            setTaxPolicy(res.tax);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [currentUser]);

  useEffect(() => {
    if (!isDragging) return;
    const handleMove = (e: MouseEvent | PointerEvent) => {
      // في وضع RTL السلة الآن على اليمين. تحريك المؤشر لليسار (movementX سالب) يزيد من عرض السلة.
      setCartWidth((prev: number) => {
        const newWidth = prev - e.movementX;
        const maxWidth =
          typeof window !== 'undefined' && window.innerWidth > 0
            ? Math.min(900, Math.floor(window.innerWidth * 0.62))
            : 900;
        if (newWidth < 340) return 340; // الحد الأدنى
        if (newWidth > maxWidth) return maxWidth; // الحد الأقصى المتكيف
        return newWidth;
      });
    };
    const handleEnd = () => setIsDragging(false);

    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleEnd);
    document.addEventListener('pointercancel', handleEnd);
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleEnd);
    return () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleEnd);
      document.removeEventListener('pointercancel', handleEnd);
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleEnd);
    };
  }, [isDragging]);

  const categories = useMemo(() => {
    const cats = new Set(products.map((p: Product) => p.category).filter(Boolean));
    return Array.from(cats);
  }, [products]);

  const cashierName = currentUser?.fullName || 'System';

  const negativeStockPolicy = useMemo(
    () => resolveNegativeStockPolicy(storeSettings, allowNegativeStock),
    [storeSettings, allowNegativeStock]
  );

  const cartStockPolicy = useMemo(
    () => evaluateCartStockPolicy(cartLogic.cart, products, negativeStockPolicy),
    [cartLogic.cart, products, negativeStockPolicy]
  );

  const hasPositiveSaleLines = useMemo(
    () => cartLogic.cart.some((i: CartItem) => i.qty > 0),
    [cartLogic.cart]
  );

  const oversoldItems = useMemo(
    () => (hasPositiveSaleLines && cartStockPolicy.ok ? cartStockPolicy.oversoldItems : []),
    [hasPositiveSaleLines, cartStockPolicy]
  );

  const requiresCheckoutModalForPin =
    hasPositiveSaleLines && negativeStockPolicy.requirePin && oversoldItems.length > 0;
  const requiresCheckoutModalRef = useRef(requiresCheckoutModalForPin);
  useEffect(() => {
    requiresCheckoutModalRef.current = requiresCheckoutModalForPin;
  }, [requiresCheckoutModalForPin]);

  const posEnterCheckoutMode: 'two_step' | 'instant' =
    (storeSettings as Record<string, unknown> | undefined)?.posEnterCheckoutMode === 'instant'
      ? 'instant'
      : 'two_step';
  const enterCheckoutModeRef = useRef<'two_step' | 'instant'>(posEnterCheckoutMode);
  useEffect(() => {
    enterCheckoutModeRef.current = posEnterCheckoutMode;
  }, [posEnterCheckoutMode]);

  const barcodeSoundEnabled =
    (storeSettings as Record<string, unknown> | undefined)?.barcodeSound !== false;
  useEffect(() => {
    if (typeof posSounds.setBarcodeSoundEnabled === 'function') {
      posSounds.setBarcodeSoundEnabled(barcodeSoundEnabled);
    }
  }, [barcodeSoundEnabled]);

  const promoEvaluation = useMemo(() => {
    if (cartLogic.isEffectiveReturn || cartLogic.isExchangeCart) {
      return { promotionDiscountCents: 0, promotionDiscountDzd: 0, appliedPromotions: [] };
    }
    return evaluatePromotionsClient(activePromotions, cartLogic.cart);
  }, [activePromotions, cartLogic.cart, cartLogic.isEffectiveReturn, cartLogic.isExchangeCart]);

  const handleConfirmSale = useCheckoutSubmit({
    cartLogic,
    selectedCustomer,
    products,
    isTrainingMode,
    cashierName,
    cartSessionId,
    isSubmittingRef,
    setIsSubmitting,
    setDocuments,
    setLedger,
    setCustomers,
    upsertProduct,
    setSelectedCustomerId,
    setIsCheckoutOpen,
    setResetSignal,
    setCartSessionId,
    setShowSuccessToast,
    promoDiscountDzd: promoEvaluation.promotionDiscountDzd,
    loyaltyPolicy,
    taxPolicy,
    isOnline,
    onSupervisorPinError: setSupervisorPinError,
    onSaleCompleted: setLastCompletedSale,
  });

  const cartLogicRef = useRef<
    | (ReturnType<typeof useCartLogic> & {
        handleUpdateQty: (id: string, qty: number) => boolean | void;
      })
    | null
  >(null);
  const activeCartItemIdRef = useRef(activeCartItemId);
  const handleConfirmSaleRef = useRef(handleConfirmSale);
  const handleHoldSaleRef = useRef(handleHoldSale);

  const handleUpdateQty = useCallback(
    (cartItemId: string, newQty: number): boolean => {
      const item = cartLogic.cart.find((i: CartItem) => i.cartItemId === cartItemId);
      if (!item) return false;

      if (newQty > 0 && newQty > item.qty && item.barcode !== MISC_PRODUCT_BARCODE) {
        const candidateCart = cartLogic.cart.map((i: CartItem) =>
          i.cartItemId === cartItemId ? { ...i, qty: newQty } : i
        );
        const stockCheck = evaluateCartStockPolicy(candidateCart, products, negativeStockPolicy);
        if (!stockCheck.ok) {
          posSounds.playError();
          notify.warning(stockCheck.message);
          return false;
        }
      }

      cartLogic.updateQty(cartItemId, newQty);
      setLastTouchedCartItemId(cartItemId);
      setLastTouchedPulseKey(prev => prev + 1);
      return true;
    },
    [negativeStockPolicy, cartLogic, products]
  );

  const handleUpdateQtyImplRef = useRef(handleUpdateQty);
  useEffect(() => {
    handleUpdateQtyImplRef.current = handleUpdateQty;
  }, [handleUpdateQty]);

  const stableUpdateQty = useCallback((cartItemId: string, newQty: number): boolean => {
    return handleUpdateQtyImplRef.current(cartItemId, newQty);
  }, []);

  useEffect(() => {
    cartLogicRef.current = { ...cartLogic, handleUpdateQty: stableUpdateQty };
  }, [cartLogic, stableUpdateQty]);
  useEffect(() => {
    activeCartItemIdRef.current = activeCartItemId;
  }, [activeCartItemId]);
  const handleReprintLastReceipt = useCallback(async () => {
    const raw = localStorage.getItem('superpos_last_receipt');
    if (!raw) {
      posSounds.playError();
      notify.warning('لا توجد فاتورة سابقة لإعادة طباعتها');
      return;
    }
    try {
      const lastReceipt = JSON.parse(raw);
      lastReceipt.date = new Date(lastReceipt.date);
      notify.info('جاري إعادة طباعة آخر وصل...');
      const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
      const res = await printerService.printReceipt(
        lastReceipt,
        storeSettings as unknown as PrinterConfig
      );
      if (res && !res.success) {
        notify.error(res.error || 'تعذرت طباعة الفاتورة — تحقق من الطابعة');
      } else {
        posSounds.playSuccess();
        notify.success('تمت إعادة طباعة الوصل بنجاح');
      }
    } catch {
      notify.error('تعذرت قراءة بيانات الفاتورة السابقة');
    }
  }, []);

  const handleOpenCashDrawer = useCallback(async () => {
    try {
      const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
      const res = await printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
      if (!res.success) {
        logger.error('Failed to open cash drawer:', res.error);
        posSounds.playError();
        notify.error(
          res.error
            ? `تعذر فتح درج النقود: ${res.error}`
            : 'تعذر فتح درج النقود — تحقق من توصيل الطابعة/الدرج'
        );
        return;
      }
      posSounds.playSuccess();
      notify.success('تم فتح درج النقود');
    } catch (err) {
      logger.error('Failed to open cash drawer:', err);
      posSounds.playError();
      notify.error('تعذر فتح درج النقود — تحقق من توصيل الطابعة/الدرج');
    }
  }, []);

  const handleConfirmDebtPayment = useCallback(
    async (customerId: string | number, amount: number, customIdempotencyKey?: string) => {
      const customer = customers.find(c => c.id === customerId);
      if (!customer) throw new Error('الزبون غير موجود');
      const idempotencyKey = customIdempotencyKey || uuid();
      const amountCents = Math.round(amount * 100);
      const updatedCustomer = computeCustomerDebtAfterPayment(customer, amountCents);

      const applyLocalPaymentUpdate = async (documentId?: string, queuedOffline = false) => {
        await setCustomers((prev: Customer[]) =>
          prev.map((c: Customer) => (c.id === customerId ? updatedCustomer : c))
        );
        await db.customers.put(updatedCustomer);

        posSounds.playSuccess();
        if (queuedOffline) {
          notify.info(
            `تم تسجيل سداد ${amount.toLocaleString('en-US')} دج محلياً للزبون ${customer.name} — ستتم المزامنة عند توفر السيرفر.`
          );
        } else {
          notify.success(
            `تم بنجاح سداد مبلغ ${amount.toLocaleString('en-US')} دج من دين الزبون ${customer.name}`
          );
        }
        setIsDebtPaymentModalOpen(false);

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        if (
          storeSettings.autoPrintInvoice !== false &&
          typeof printerService.printCashVoucher === 'function'
        ) {
          const prevDebtCents = Math.round(
            Number(customer.currentDebtCents ?? (customer.debt ?? customer.currentDebt ?? 0) * 100)
          );
          const nextDebtCents = Math.round(
            Number(
              updatedCustomer.currentDebtCents ??
                (updatedCustomer.debt ?? updatedCustomer.currentDebt ?? 0) * 100
            )
          );
          void printerService
            .printCashVoucher(
              {
                voucherType: 'debt_payment',
                reference: documentId || `PAY-${idempotencyKey.slice(0, 8)}`,
                amountCents,
                reason: `تسديد دفعة دين زبون - ${customer.name}`,
                cashierName,
                partyName: customer.name,
                partyPhone: customer.phone,
                previousDebtCents: prevDebtCents,
                remainingDebtCents: nextDebtCents,
              },
              storeSettings as unknown as PrinterConfig
            )
            .catch(() => {});
        } else if (storeSettings.autoOpenDrawer !== false) {
          void printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
        }
        return { documentId };
      };

      const queueOfflineDebtPayment = async () => {
        const clientDocId = `tmp_pay_${idempotencyKey}`;
        await enqueue({
          endpoint: `/api/customers/${customerId}/payment`,
          method: 'POST',
          payload: {
            amount,
            amountCents,
            paymentMethod: 'cash',
            idempotencyKey,
            clientDocId,
          },
          idempotencyKey,
          rollback: {
            type: 'checkout_optimistic',
            clientDocId,
            previousCustomer: customer,
          },
        });
        return applyLocalPaymentUpdate(clientDocId, true);
      };

      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return queueOfflineDebtPayment();
      }

      try {
        const payRes = await CustomersAPI.pay(customerId, { amount, amountCents, idempotencyKey });
        const docId =
          payRes && payRes.document && 'id' in payRes.document
            ? String((payRes.document as { id: string | number }).id)
            : undefined;
        return applyLocalPaymentUpdate(docId, false);
      } catch (err) {
        if (isTransientNetworkError(err)) {
          return queueOfflineDebtPayment();
        }
        logger.error('Error confirming debt payment from POS:', err);
        posSounds.playError();
        notify.error('فشل تسجيل الدفعة في الخادم. حاول مرة أخرى.');
        throw err;
      }
    },
    [customers, setCustomers, isOnline, cashierName]
  );

  const handleReprintLastReceiptRef = useRef(handleReprintLastReceipt);
  const handleOpenCashDrawerRef = useRef(handleOpenCashDrawer);

  useEffect(() => {
    handleConfirmSaleRef.current = handleConfirmSale;
  }, [handleConfirmSale]);
  useEffect(() => {
    handleHoldSaleRef.current = handleHoldSale;
  }, [handleHoldSale]);
  useEffect(() => {
    handleReprintLastReceiptRef.current = handleReprintLastReceipt;
  }, [handleReprintLastReceipt]);
  useEffect(() => {
    handleOpenCashDrawerRef.current = handleOpenCashDrawer;
  }, [handleOpenCashDrawer]);

  // Wire CommandPalette's custom 'open-cash-drawer' event to the active POS drawer handler
  useEffect(() => {
    const onDrawerEvent = () => {
      void handleOpenCashDrawerRef.current();
    };
    window.addEventListener('open-cash-drawer', onDrawerEvent);
    return () => window.removeEventListener('open-cash-drawer', onDrawerEvent);
  }, []);

  const isAnyModalOpen =
    isCheckoutOpen ||
    isCustomerModalOpen ||
    isReturnsModalOpen ||
    isDiscountOpen ||
    isHeldCartsOpen ||
    isCashflowOpen ||
    isShiftOpenModalOpen ||
    isShiftCloseModalOpen ||
    isDisplayPairModalOpen ||
    isDebtPaymentModalOpen ||
    isPriceCheckOpen ||
    !!zReport ||
    showOutboxModal;

  const isAnyModalOpenRef = useRef(isAnyModalOpen);
  useEffect(() => {
    isAnyModalOpenRef.current = isAnyModalOpen;
  }, [isAnyModalOpen]);

  const focusCartPanel = useCallback(() => {
    if (isAnyModalOpenRef.current) return;
    if (
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
    ) {
      return;
    }
    cartPanelRef.current?.focus({ preventScroll: true });
  }, []);

  const focusSearchInput = useCallback(() => {
    if (typeof document === 'undefined') return;
    const searchEl = document.getElementById('pos-product-search') as HTMLInputElement | null;
    searchEl?.focus();
    searchEl?.select?.();
  }, []);

  const handleBarcodeScanned = useCallback(() => {
    lastBarcodeScanAtRef.current = Date.now();
  }, []);

  // Cart-First Focus lifecycle: focus cart panel on mount, after sale reset, and when modals close
  useEffect(() => {
    focusCartPanel();
  }, [focusCartPanel]);

  useEffect(() => {
    if (resetSignal > 0) {
      focusCartPanel();
    }
  }, [resetSignal, focusCartPanel]);

  const prevOuterModalOpenRef = useRef(isAnyModalOpen);
  useEffect(() => {
    const wasOpen = prevOuterModalOpenRef.current;
    prevOuterModalOpenRef.current = isAnyModalOpen;
    if (wasOpen && !isAnyModalOpen) {
      focusCartPanel();
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => focusCartPanel());
      }
    }
  }, [isAnyModalOpen, focusCartPanel]);

  const handleQuickSwapHeldCart = useCallback(async () => {
    if (heldCarts.length === 0) {
      if (cartLogic.cart.length > 0) {
        await handleHoldSale();
      } else {
        notify.info('لا توجد سلات معلّقة للتبديل');
      }
      return;
    }
    const targetCart = heldCarts[heldCarts.length - 1];
    if (!targetCart) return;

    if (!targetCart.isReturnMode) {
      const stockCheck = evaluateCartStockPolicy(targetCart.cart, products, negativeStockPolicy);
      if (!stockCheck.ok) {
        posSounds.playError();
        notify.warning(stockCheck.message);
        return;
      }
    }

    const isLocalTarget = String(targetCart.id).startsWith('local_');
    if (!isLocalTarget) {
      try {
        await CartsAPI.resume(String(targetCart.id));
      } catch {
        // Offline fallback: swap locally
      }
    }

    const currentCartSnapshot = [...cartLogic.cart];
    const currentCustomerSnapshot = selectedCustomer;
    const currentMethod = cartLogic.paymentMethod;
    const currentReturnMode = cartLogic.isReturnMode;
    const currentDiscount = cartLogic.globalDiscount;

    setHeldCarts((prev: HeldCart[]) => {
      const remaining = prev.filter(c => c.id !== targetCart.id);
      if (currentCartSnapshot.length > 0) {
        return [
          ...remaining,
          {
            id: `local_${uuid()}`,
            timestamp: Date.now(),
            cart: currentCartSnapshot,
            customer: currentCustomerSnapshot,
            paymentMethod: currentMethod,
            isReturnMode: currentReturnMode,
            globalDiscount: currentDiscount,
          },
        ];
      }
      return remaining;
    });

    if (currentCartSnapshot.length > 0) {
      CartsAPI.suspend(
        currentCartSnapshot,
        currentCustomerSnapshot?.id as number | undefined,
        undefined,
        {
          isReturnMode: currentReturnMode,
          paymentMethod: currentMethod,
          globalDiscount: currentDiscount,
        }
      ).catch(() => {});
    }

    cartLogic.restoreCart(
      targetCart.cart,
      targetCart.paymentMethod,
      Boolean(targetCart.isReturnMode)
    );
    if (typeof targetCart.globalDiscount === 'number') {
      cartLogic.setGlobalDiscount(targetCart.globalDiscount);
    }
    setSelectedCustomerId(targetCart.customer ? targetCart.customer.id : null);
    posSounds.playSuccess();
    notify.success(
      currentCartSnapshot.length > 0
        ? 'تم التبديل الفوري مع السلة المعلقة وحفظ السلة الحالية'
        : 'تم استئناف آخر سلة معلقة بنجاح'
    );
  }, [
    heldCarts,
    cartLogic,
    handleHoldSale,
    products,
    negativeStockPolicy,
    selectedCustomer,
    setHeldCarts,
  ]);

  const handleQuickSwapHeldCartRef = useRef(handleQuickSwapHeldCart);
  useEffect(() => {
    handleQuickSwapHeldCartRef.current = handleQuickSwapHeldCart;
  }, [handleQuickSwapHeldCart]);

  const handleTriggerActiveQtyEdit = useCallback(() => {
    setQtyEditTriggerSignal(prev => prev + 1);
  }, []);

  const handleDismissLastCompletedSale = useCallback(() => {
    setLastCompletedSale(null);
  }, []);

  usePOSKeyboardShortcuts({
    cartLogicRef,
    activeCartItemIdRef,
    isSubmittingRef,
    setIsCheckoutOpen,
    setIsHoldOpen: setIsHeldCartsOpen,
    setIsCashflowOpen,
    handleConfirmSaleRef,
    handleHoldSaleRef,
    setActiveCartItemId,
    setIsCustomerModalOpen,
    setIsDiscountOpen,
    setIsShiftCloseModalOpen,
    setIsShiftOpenModalOpen,
    currentShiftId: currentShift?.id,
    isAnyModalOpen,
    onReprintLastReceiptRef: handleReprintLastReceiptRef,
    onOpenCashDrawerRef: handleOpenCashDrawerRef,
    requiresCheckoutModalRef,
    lastBarcodeScanAtRef,
    onFocusSearch: focusSearchInput,
    enterCheckoutModeRef,
    setIsPriceCheckOpen,
    onTriggerActiveQtyEdit: handleTriggerActiveQtyEdit,
    onQuickSwapHeldCartRef: handleQuickSwapHeldCartRef,
    pendingMultiplierRef,
    onSetPendingMultiplier: setPendingMultiplierSafe,
    lastCompletedSaleRef,
    onDismissLastCompletedSale: handleDismissLastCompletedSale,
  });

  const handleOpenCustomerSelect = useCallback(() => {
    setIsCustomerModalOpen(true);
  }, []);

  const handleSelectCustomer = useCallback((customer: Customer) => {
    setSelectedCustomerId(customer.id);
    // إبقاء وضع الدفع الافتراضي (نقدي) حتى يختار الكاشير الآجل أو الدفع المفصل صراحةً
    setIsCustomerModalOpen(false);
  }, []);

  const handleCashFlowConfirm = useCallback(
    async (
      amount: number,
      reason: string,
      type: 'in' | 'out',
      supplierId?: string | number,
      supplierName?: string
    ) => {
      if (isTrainingMode) {
        notify.success('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        setIsCashflowOpen(false);
        return;
      }

      const date = new Date().toISOString();
      const amountCents = Math.round(amount * 100);

      // سداد دفعة مورد من نقدية الدرج (Décaissement Fournisseur)
      if (type === 'out' && supplierId) {
        const paymentDocId = `PAY-${uuid().substring(0, 8)}`;
        const idempotencyKey = uuid();

        const entries: LedgerEntry[] = [
          {
            id: `LED-${uuid()}-1`,
            date,
            account: 'cash',
            debit: 0,
            credit: amount,
            debitCents: 0,
            creditCents: amountCents,
            description: reason || `تسديد دفعة للمورد - ${supplierName || supplierId}`,
            documentRef: paymentDocId,
          },
          {
            id: `LED-${uuid()}-2`,
            date,
            account: 'AccountsPayable',
            debit: amount,
            credit: 0,
            debitCents: amountCents,
            creditCents: 0,
            description: reason || `تسديد دفعة للمورد - ${supplierName || supplierId}`,
            documentRef: paymentDocId,
          },
        ];

        const newDoc: ErpDocument = {
          id: paymentDocId,
          type: 'payment',
          date,
          amount,
          amountCents,
          status: 'مكتمل',
          details: reason || `تسديد دفعة مورد - ${supplierName || supplierId}`,
          metadata: {
            supplierId: String(supplierId),
            ...(currentShift?.id ? { shiftId: currentShift.id } : {}),
          },
        };

        const supplierPayload = {
          amount,
          amountCents,
          reference: `POS-${paymentDocId}`,
          notes: reason,
          paymentMethod: 'cash',
          idempotencyKey,
        };

        try {
          const runtimeSuppliersApi = (
            ApiClient as {
              SuppliersAPI?: {
                pay?: (
                  id: string | number,
                  body: Record<string, unknown>
                ) => Promise<{ success?: boolean; docId?: string; supplier?: unknown }>;
              };
            }
          ).SuppliersAPI;
          const canCallDirectSupplierPay =
            isOnline !== false &&
            (typeof navigator === 'undefined' || navigator.onLine !== false) &&
            typeof runtimeSuppliersApi?.pay === 'function';

          let finalDocId = paymentDocId;
          if (canCallDirectSupplierPay && runtimeSuppliersApi?.pay) {
            try {
              const payRes = await runtimeSuppliersApi.pay(supplierId, supplierPayload);
              if (payRes?.docId) finalDocId = String(payRes.docId);
            } catch (payErr) {
              if (isTransientNetworkError(payErr)) {
                await enqueue({
                  endpoint: `/api/suppliers/${supplierId}/payment`,
                  method: 'POST',
                  payload: supplierPayload,
                  idempotencyKey,
                });
              } else {
                const rawErr = payErr as
                  { payload?: Record<string, unknown> } | Record<string, unknown>;
                const apiErr = (
                  rawErr && typeof rawErr === 'object' && 'payload' in rawErr && rawErr.payload
                    ? rawErr.payload
                    : rawErr
                ) as Record<string, unknown>;
                const errMsg =
                  typeof apiErr?.error === 'string' && apiErr.error.trim()
                    ? apiErr.error
                    : 'حدث خطأ أثناء صرف دفعة المورد!';
                posSounds.playError();
                notify.error(errMsg);
                throw new Error(errMsg);
              }
            }
          } else {
            await enqueue({
              endpoint: `/api/suppliers/${supplierId}/payment`,
              method: 'POST',
              payload: supplierPayload,
              idempotencyKey,
            });
          }

          await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
          await setDocuments((prev: ErpDocument[]) => [{ ...newDoc, id: finalDocId }, ...prev]);

          const setSuppliers = useStore.getState().setSuppliers;
          if (typeof setSuppliers === 'function') {
            await setSuppliers((prev: Supplier[]) =>
              prev.map(s =>
                String(s.id) === String(supplierId)
                  ? {
                      ...s,
                      debt: Math.max(0, (s.debt ?? s.outstandingBalance ?? 0) - amount),
                      outstandingBalance: Math.max(
                        0,
                        (s.outstandingBalance ?? s.debt ?? 0) - amount
                      ),
                    }
                  : s
              )
            );
          }

          const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
          if (
            storeSettings.autoPrintInvoice !== false &&
            typeof printerService.printCashVoucher === 'function'
          ) {
            void printerService
              .printCashVoucher(
                {
                  voucherType: 'voucher_out',
                  reference: finalDocId,
                  amountCents,
                  reason: reason || `تسديد دفعة مورد - ${supplierName || supplierId}`,
                  cashierName,
                  partyName: supplierName,
                },
                storeSettings as unknown as PrinterConfig
              )
              .catch(() => {});
          }

          posSounds.playSuccess();
          notify.success(
            `تم صرف دفعة للمورد "${supplierName || ''}" بمبلغ ${amount.toLocaleString('ar-DZ')} دج بنجاح!`
          );
        } catch (err) {
          logger.error('❌ Error recording supplier payout from cash drawer:', err);
          posSounds.playError();
          if (err instanceof Error && err.message) {
            throw err;
          }
          notify.error('حدث خطأ أثناء صرف دفعة المورد!');
          throw new Error('حدث خطأ أثناء صرف دفعة المورد!');
        }
        return;
      }

      const docId = `CF-tmp_${uuid().substring(0, 6)}`;

      const entries: LedgerEntry[] = [
        {
          id: `LED-tmp_${uuid()}-1`,
          date,
          account: 'cash',
          debit: type === 'in' ? amount : 0,
          credit: type === 'out' ? amount : 0,
          debitCents: type === 'in' ? amountCents : 0,
          creditCents: type === 'out' ? amountCents : 0,
          description: reason,
          documentRef: docId,
        },
        {
          id: `LED-tmp_${uuid()}-2`,
          date,
          account: type === 'in' ? 'equity' : 'expense',
          debit: type === 'out' ? amount : 0,
          credit: type === 'in' ? amount : 0,
          debitCents: type === 'out' ? amountCents : 0,
          creditCents: type === 'in' ? amountCents : 0,
          description: reason,
          documentRef: docId,
        },
      ];

      const newDoc: ErpDocument = {
        id: docId,
        type: 'cashflow',
        date,
        amount,
        amountCents,
        status: 'مكتمل',
        details: `${type === 'in' ? 'إيداع نقدي' : 'سحب مصروف'}: ${reason}`,
        metadata: currentShift?.id ? { shiftId: currentShift.id } : {},
      };

      try {
        const idempotencyKey = uuid();
        const cashflowPayload = {
          cart: [],
          total: amount,
          totalCents: amountCents,
          paymentMethod: 'cash',
          newDoc,
          entries,
          idempotencyKey,
          metadata: currentShift?.id ? { shiftId: currentShift.id } : {},
        };

        const runtimePosApi = (
          ApiClient as {
            PosAPI?: {
              checkout?: (body: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).PosAPI;
        const canCallDirectCashflow =
          isOnline !== false &&
          (typeof navigator === 'undefined' || navigator.onLine !== false) &&
          typeof runtimePosApi?.checkout === 'function';

        if (canCallDirectCashflow && runtimePosApi?.checkout) {
          try {
            await runtimePosApi.checkout(cashflowPayload);
          } catch (cfErr) {
            if (isTransientNetworkError(cfErr)) {
              await enqueue({
                endpoint: '/api/checkout',
                method: 'POST',
                payload: cashflowPayload,
                idempotencyKey,
              });
            } else {
              const rawErr = cfErr as
                { payload?: Record<string, unknown> } | Record<string, unknown>;
              const apiErr = (
                rawErr && typeof rawErr === 'object' && 'payload' in rawErr && rawErr.payload
                  ? rawErr.payload
                  : rawErr
              ) as Record<string, unknown>;
              const errMsg =
                typeof apiErr?.error === 'string' && apiErr.error.trim()
                  ? apiErr.error
                  : 'تعذر تسجيل حركة الصندوق. تحقق من رصيد درج الوردية.';
              posSounds.playError();
              notify.error(errMsg);
              throw new Error(errMsg);
            }
          }
        } else {
          await enqueue({
            endpoint: '/api/checkout', // cashflow is processed by checkout backend
            method: 'POST',
            payload: cashflowPayload,
            idempotencyKey,
          });
        }

        await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
        await setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        if (
          storeSettings.autoPrintInvoice !== false &&
          typeof printerService.printCashVoucher === 'function'
        ) {
          void printerService
            .printCashVoucher(
              {
                voucherType: type === 'in' ? 'voucher_in' : 'voucher_out',
                reference: docId,
                amountCents,
                reason,
                cashierName,
              },
              storeSettings as unknown as PrinterConfig
            )
            .catch(() => {});
        }

        posSounds.playSuccess();
        notify.success('تم تسجيل حركة الصندوق بنجاح!');
      } catch (err) {
        logger.error('❌ Error recording cashflow:', err);
        posSounds.playError();
        if (err instanceof Error && err.message) {
          throw err;
        }
        notify.error('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
        throw new Error('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
      }
    },
    [setLedger, setDocuments, isTrainingMode, currentShift, isOnline, cashierName]
  );

  const handleAddCustomer = useCallback(
    async (newCust: Omit<Customer, 'id'>): Promise<boolean> => {
      const queueOfflineCustomerCreate = async () => {
        const idempotencyKey = uuid();
        const tmpId = `tmp_${uuid()}`;
        const optimisticCustomer: Customer = {
          ...newCust,
          id: tmpId,
          debt: newCust.debt ?? 0,
          currentDebt: newCust.currentDebt ?? newCust.debt ?? 0,
          currentDebtCents:
            newCust.currentDebtCents ??
            Math.round((newCust.currentDebt ?? newCust.debt ?? 0) * 100),
        };
        await enqueue({
          endpoint: '/api/customers',
          method: 'POST',
          payload: { ...newCust, id: tmpId, idempotencyKey },
          idempotencyKey,
          rollback: {
            type: 'customer_create_optimistic',
            clientCustomerId: tmpId,
          },
        });
        await setCustomers((prev: Customer[]) => {
          if (prev.some(c => c.id === optimisticCustomer.id)) return prev;
          return [...prev, optimisticCustomer];
        });
        await db.customers.put(optimisticCustomer);
        handleSelectCustomer(optimisticCustomer);
        posSounds.playSuccess();
        notify.info('تم تسجيل الزبون محلياً — ستتم المزامنة عند توفر السيرفر.');
        return true;
      };

      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return queueOfflineCustomerCreate();
      }

      try {
        const result = await CustomersAPI.create(newCust);
        if (result.success && isCustomer(result.customer)) {
          const createdCustomer = result.customer;
          await setCustomers((prev: Customer[]) => {
            if (prev.some(c => c.id === createdCustomer.id)) return prev;
            return [...prev, createdCustomer];
          });
          await db.customers.put(createdCustomer);
          handleSelectCustomer(createdCustomer);
          posSounds.playSuccess();
          return true;
        } else {
          throw new Error('فشل تسجيل الزبون في السيرفر');
        }
      } catch (err) {
        if (isTransientNetworkError(err)) {
          return queueOfflineCustomerCreate();
        }
        logger.error('❌ Error adding customer:', err);
        posSounds.playError();
        notify.error('حدث خطأ أثناء حفظ الزبون في قاعدة البيانات بالسيرفر!');
        return false;
      }
    },
    [setCustomers, handleSelectCustomer, isOnline]
  );

  const { setPaymentMethod: setCartPaymentMethod, setIsReturnMode: setCartIsReturnMode } =
    cartLogic;

  const handleClearCustomer = useCallback(() => {
    setSelectedCustomerId(null);
    setCartPaymentMethod('cash');
  }, [setCartPaymentMethod]);

  const handleProductSelect = useCallback(
    (
      product: Product,
      qty: number,
      isScale: boolean,
      customPrice?: number,
      options?: CartAddOptions
    ) => {
      const existingItem = cartLogic.cart.find(
        (i: CartItem) =>
          String(i.id) === String(product.id) &&
          !i.isScale &&
          Boolean(i.isWholesale) === Boolean(options?.isWholesale) &&
          (i.packBarcode || '') === (options?.packBarcode || '')
      );
      if (!cartLogic.isReturnMode && product.barcode !== MISC_PRODUCT_BARCODE) {
        const candidateCart = [
          ...cartLogic.cart,
          {
            ...product,
            qty,
          },
        ];
        const stockCheck = evaluateCartStockPolicy(candidateCart, products, negativeStockPolicy);
        if (!stockCheck.ok) {
          posSounds.playError();
          notify.warning(stockCheck.message);
          logger.warn(
            `[Stock Guard] المنتج "${product.name}" غير متوفر في المخزون بالكمية المطلوبة.`
          );
          return;
        }
      }
      if (lastCompletedSaleRef.current) {
        setLastCompletedSale(null);
      }
      if (
        product.barcode === MISC_PRODUCT_BARCODE &&
        (customPrice ?? product.sellPrice ?? 0) <= 0
      ) {
        pendingAutoPriceMiscRef.current = true;
      }
      posSounds.playAdd();
      cartLogic.addToCart(product, qty, isScale, customPrice, options);

      if (existingItem && !isScale) {
        setActiveCartItemId(existingItem.cartItemId);
        setLastTouchedCartItemId(existingItem.cartItemId);
        setLastTouchedPulseKey(prev => prev + 1);
      }
    },
    [negativeStockPolicy, cartLogic, products]
  );

  const handleProductSelectImplRef = useRef(handleProductSelect);
  useEffect(() => {
    handleProductSelectImplRef.current = handleProductSelect;
  }, [handleProductSelect]);

  const stableOnProductSelect = useCallback(
    (
      product: Product,
      qty: number,
      isScale: boolean,
      customPrice?: number,
      options?: CartAddOptions
    ) => {
      handleProductSelectImplRef.current(product, qty, isScale, customPrice, options);
    },
    []
  );

  const handleOpenDebtPayment = useCallback(() => {
    setIsDebtPaymentModalOpen(true);
  }, []);

  const handleToggleReturnMode = useCallback(() => {
    setCartIsReturnMode((prev: boolean) => !prev);
  }, [setCartIsReturnMode]);

  const handleDirectCashSale = useCallback(() => {
    if (requiresCheckoutModalForPin) {
      setSupervisorPinError(null);
      setIsCheckoutOpen(true);
      return;
    }
    void handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
  }, [requiresCheckoutModalForPin]);

  const handleOpenCheckout = useCallback(() => {
    setSupervisorPinError(null);
    setIsCheckoutOpen(true);
  }, []);

  const handleOpenCashflow = useCallback(() => {
    setIsCashflowOpen(true);
  }, []);

  return (
    <div
      data-testid="pos-screen"
      className={`flex flex-col h-full w-full overflow-hidden ${isDragging ? 'select-none cursor-col-resize' : ''}`}
      dir="rtl"
    >
      {/* ── الجسم الرئيسي: عمود السلة بكامل الارتفاع (100vh) على اليمين + عمود المنتجات والأدوات على اليسار ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden bg-[#fafafa] dark:bg-slate-950">
        {/* ── لوحة السلة (عرض قابل للتعديل وكاملة الطول 100%) - على اليمين ── */}
        <div
          data-testid="pos-cart-pane"
          className="flex-shrink-0 min-w-[340px] max-w-[62vw] h-full bg-white dark:bg-slate-900 border-l border-zinc-200 dark:border-slate-800 shadow-[5px_0_30px_rgba(0,0,0,0.04)] flex flex-col z-20 overflow-hidden"
          style={{ width: `${cartWidth}px` }}
        >
          <CartPanel
            cart={cartLogic.cart}
            activePriceTier={cartLogic.activePriceTier}
            onApplyPriceTier={cartLogic.applyCartPriceTier}
            onOpenDebtPayment={handleOpenDebtPayment}
            total={cartLogic.total}
            itemCount={cartLogic.itemCount}
            updateQty={stableUpdateQty}
            updatePrice={cartLogic.updatePrice}
            removeFromCart={cartLogic.removeFromCart}
            selectedCustomer={selectedCustomer}
            onClearCustomer={handleClearCustomer}
            onOpenCustomerSelect={handleOpenCustomerSelect}
            paymentMethod={cartLogic.paymentMethod}
            setPaymentMethod={cartLogic.setPaymentMethod}
            clearCart={cartLogic.clearCart}
            globalDiscount={cartLogic.globalDiscount}
            setGlobalDiscount={cartLogic.setGlobalDiscount}
            isReturnMode={cartLogic.isReturnMode}
            onToggleReturnMode={handleToggleReturnMode}
            toggleItemPriceMode={cartLogic.toggleItemPriceMode}
            toggleItemReturnSign={cartLogic.toggleItemReturnSign}
            isExchangeCart={cartLogic.isExchangeCart}
            exchangeSummary={cartLogic.exchangeSummary}
            linkedOriginalDocId={cartLogic.linkedOriginalDocId}
            onClearLinkedOriginalDoc={() => cartLogic.setLinkedOriginalDocId(null)}
            onConfirmSale={handleDirectCashSale} // الدفع المباشر
            onOpenCheckout={handleOpenCheckout}
            onOpenHold={handleHoldSale}
            onOpenCashflow={handleOpenCashflow}
            activeCartItemId={activeCartItemId}
            setActiveCartItemId={setActiveCartItemId}
            reorderCart={cartLogic.reorderCart}
            isDiscountOpen={isDiscountOpen}
            setIsDiscountOpen={setIsDiscountOpen}
            isSubmitting={isSubmitting}
            promoDiscountDzd={promoEvaluation.promotionDiscountDzd}
            taxPolicy={taxPolicy}
            isCartExpanded={isCartExpanded}
            onToggleExpandCart={handleToggleExpandCart}
            oversoldItems={oversoldItems}
            requirePinForNegativeStock={negativeStockPolicy.requirePin}
            cartPanelRef={cartPanelRef}
            hideTotalStrip={showGiantTotalBanner}
            enterCheckoutMode={posEnterCheckoutMode}
            qtyEditTriggerSignal={qtyEditTriggerSignal}
            autoPriceEditItemId={autoPriceEditItemId}
            onClearAutoPriceEdit={() => setAutoPriceEditItemId(null)}
          />
        </div>

        {/* ── مقبض السحب والتمدد (Resizer Handle) ── */}
        <div
          data-testid="pos-resizer"
          onPointerDown={(e: React.PointerEvent<HTMLDivElement>) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
            setIsDragging(true);
          }}
          onMouseDown={(e: React.MouseEvent<HTMLDivElement>) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          className={`w-2 flex-shrink-0 cursor-col-resize z-20 touch-none transition-colors hover:bg-blue-400/50 active:bg-blue-500/60 ${isDragging ? 'bg-blue-500/60' : 'bg-transparent'}`}
        />

        {/* ── الجانب الأيسر: شريط أدوات الكاشير بالأعلى + شبكة المنتجات (تأخذ المساحة المتبقية) ── */}
        <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-[#fafafa] dark:bg-slate-950">
          {/* ── UNIFIED CASHIER MICRO-BAR (38px) يعلو المنتجات فقط ── */}
          <div
            data-testid="pos-top-bar"
            className="w-full min-h-[38px] h-[38px] shrink-0 bg-white dark:bg-slate-900 border-b border-zinc-200 dark:border-slate-800 flex items-center justify-between gap-1.5 px-2 shadow-xs z-10 overflow-x-auto overflow-y-hidden whitespace-nowrap custom-scrollbar"
          >
            {/* Right: Menu + Shift + Core Cashier Tools */}
            <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
              <button
                onClick={() => window.dispatchEvent(new Event('open-pos-drawer'))}
                aria-label="فتح القائمة الجانبية"
                className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
              >
                <span className="text-lg leading-none font-bold">☰</span>
              </button>
              <button
                onClick={() =>
                  currentShift ? setIsShiftCloseModalOpen(true) : setIsShiftOpenModalOpen(true)
                }
                aria-label={
                  currentShift ? `إدارة الوردية: ${currentShift.cashier}` : 'افتح الوردية'
                }
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2 py-1 rounded-lg font-bold text-[11px] border transition-colors ${currentShift ? 'bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border-emerald-100 dark:border-emerald-800/60' : 'bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border-rose-100 dark:border-rose-800/60'}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${currentShift ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`}
                />
                {currentShift ? `الوردية: ${currentShift.cashier}` : 'افتح الوردية'}
              </button>
              <UnsentSalesBadge
                lang={_lang}
                className="shrink-0 whitespace-nowrap"
                onClick={() => setShowOutboxModal(true)}
              />
              <button
                onClick={handleHoldSale}
                disabled={cartLogic.cart.length === 0 && heldCarts.length === 0}
                title="تعليق السلة الحالية أو فتح المعلقة (F8) — Shift+F8 للتبديل السريع"
                aria-label="تعليق السلة الحالية (F8)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40 transition-colors"
              >
                <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">تعليق (F8)</span>
              </button>
              <button
                onClick={() => setIsHeldCartsOpen(true)}
                title="قائمة السلات المعلقة (F9)"
                aria-label="قائمة السلات المعلقة (F9)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-neutral-700 px-2 py-1 text-[11px] font-bold text-white hover:bg-neutral-600 transition-colors"
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">المعلقة (F9)</span>
                {heldCarts.length > 0 && (
                  <span
                    data-testid="held-carts-badge"
                    className="inline-flex items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-black text-slate-950"
                  >
                    {heldCarts.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setIsCashflowOpen(true)}
                title="حركات الصندوق النقدية - إيداع أو سحب (F7)"
                aria-label="حركة الصندوق (F7)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-bold transition-colors"
              >
                <ArrowDownUp className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="hidden 2xl:inline">الصندوق (F7)</span>
              </button>
              <button
                onClick={() => setIsReturnsModalOpen(true)}
                title="إرجاع مبيعات (Return Sale)"
                aria-label="إرجاع مبيعات"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 px-2 py-1 text-[11px] font-bold transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="hidden 2xl:inline">إرجاع مبيعات</span>
              </button>
              <button
                onClick={handleReprintLastReceipt}
                title="إعادة طباعة آخر وصل للزبون فوراً (F12)"
                aria-label="إعادة طباعة آخر وصل (F12)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 px-2 py-1 text-[11px] font-bold transition-colors"
              >
                <Printer className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="hidden 2xl:inline">آخر وصل (F12)</span>
              </button>
              <button
                onClick={handleOpenCashDrawer}
                title="فتح درج النقود اليدوي (F11)"
                aria-label="فتح درج النقود (F11)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 px-2 py-1 text-[11px] font-bold transition-colors"
              >
                <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="hidden 2xl:inline">الدرج (F11)</span>
              </button>
              <button
                type="button"
                data-testid="pos-price-check-btn"
                onClick={() => setIsPriceCheckOpen(true)}
                title="فحص السعر والمخزون دون تعديل السلة (Alt+P)"
                aria-label="فحص السعر (Alt+P)"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-[#4f46e5] dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 px-2 py-1 text-[11px] font-bold transition-colors"
              >
                <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">فحص سعر</span>
              </button>
            </div>

            {/* Center: Sync Indicator */}
            <div className="flex items-center justify-center shrink-0 xl:flex-1 px-1">
              <span
                data-testid="sync-indicator"
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                  isOnline
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                }`}
              >
                {isOnline
                  ? pendingOps > 0
                    ? `متصل (${pendingOps} معلّق)`
                    : 'متصل (0 متزامن)'
                  : `غير متصل (${pendingOps} معلّق)`}
              </span>
            </div>

            {/* Left: Display, Audio, Shortcuts toggle, Clock + Close Shift */}
            <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
              <button
                onClick={() =>
                  window.open(
                    '/customer-display',
                    'CustomerDisplay',
                    'width=1024,height=768,menubar=no,toolbar=no'
                  )
                }
                title="فتح شاشة العميل المستقلة"
                aria-label="فتح شاشة العميل المستقلة"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 px-2 py-1 rounded-lg font-bold text-[11px] transition-colors border border-indigo-200/80 dark:border-indigo-800/60"
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">شاشة العميل</span>
              </button>
              <button
                onClick={() => setIsDisplayPairModalOpen(true)}
                title="ربط شاشة ثانية أو تابلت لاسلكي للزبائن عبر الواي فاي"
                aria-label="ربط شاشة ثانية أو تابلت لاسلكي"
                className="shrink-0 whitespace-nowrap flex items-center gap-1 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 px-2 py-1 rounded-lg font-bold text-[11px] transition-colors border border-indigo-200/80 dark:border-indigo-800/60"
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">ربط تابلت</span>
              </button>
              <button
                onClick={handleToggleAudio}
                title={isAudioMuted ? 'تفعيل المؤثرات الصوتية' : 'كتم المؤثرات الصوتية'}
                aria-label={isAudioMuted ? 'تفعيل الصوت' : 'كتم الصوت'}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1 px-2 py-1 rounded-lg font-bold text-[11px] transition-colors border ${
                  isAudioMuted
                    ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                    : 'bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                }`}
              >
                {isAudioMuted ? (
                  <VolumeX className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden 2xl:inline">{isAudioMuted ? 'صامت' : 'صوت'}</span>
              </button>
              <button
                type="button"
                data-testid="toggle-shortcuts-bar"
                onClick={handleToggleShortcutsBar}
                title={
                  isShortcutsBarVisible
                    ? 'إخفاء شريط اختصارات لوحة المفاتيح لتوسيع مساحة السلة'
                    : 'إظهار شريط اختصارات لوحة المفاتيح'
                }
                aria-label={
                  isShortcutsBarVisible ? 'إخفاء شريط الاختصارات' : 'إظهار شريط الاختصارات'
                }
                aria-pressed={isShortcutsBarVisible}
                className={`shrink-0 whitespace-nowrap flex items-center justify-center px-2 py-1 rounded-lg font-bold text-[11px] transition-colors border ${
                  isShortcutsBarVisible
                    ? 'bg-slate-800 text-white border-slate-700 hover:bg-slate-700'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Keyboard className="w-3.5 h-3.5 shrink-0" />
              </button>
              <ClockDisplay />
              {currentShift && (
                <button
                  onClick={() => setIsShiftCloseModalOpen(true)}
                  aria-label="إغلاق الوردية"
                  className="shrink-0 whitespace-nowrap bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-2 py-1 rounded-lg font-bold text-[11px] transition-colors border border-slate-200 dark:border-slate-700"
                >
                  إغلاق الوردية
                </button>
              )}
            </div>
          </div>

          {showSuccessToast && (
            <div
              data-testid="sale-success"
              className={`fixed top-20 left-1/2 transform -translate-x-1/2 z-[9999] ${
                isOnline ? 'bg-emerald-600' : 'bg-yellow-500'
              } text-white font-bold px-6 py-3 rounded-xl shadow-lg flex items-center gap-2 animate-bounce`}
            >
              <span>
                {isOnline ? 'تم تأكيد العملية بنجاح ✓' : 'تم حفظ العملية محلياً — بانتظار المزامنة'}
              </span>
            </div>
          )}

          {/* ── شاشة المجموع الكلي العملاقة (Studio Left-Pane Obsidian-Emerald 68px) ── */}
          {showGiantTotalBanner && (
            <PosGiantTotalBanner
              cart={cartLogic.cart}
              total={cartLogic.total}
              globalDiscount={cartLogic.globalDiscount}
              promoDiscountDzd={promoEvaluation.promotionDiscountDzd}
              taxPolicy={taxPolicy}
              isReturnMode={cartLogic.isReturnMode}
              isExchangeCart={cartLogic.isExchangeCart}
              exchangeSummary={cartLogic.exchangeSummary}
              lastTouchedItem={lastTouchedItem}
              lastTouchedPulseKey={lastTouchedPulseKey}
              pendingMultiplier={pendingMultiplier}
              onClearPendingMultiplier={() => setPendingMultiplierSafe(1)}
              lastCompletedSale={lastCompletedSale}
              onDismissLastCompletedSale={handleDismissLastCompletedSale}
            />
          )}

          {/* ── شبكة المنتجات (تأخذ المساحة المتبقية) - الآن على اليسار ── */}
          <div
            data-testid="pos-grid-pane"
            className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#fafafa] dark:bg-slate-950"
          >
            <ProductGrid
              products={products}
              categories={categories}
              onProductSelect={stableOnProductSelect}
              allowNegativeStock={allowNegativeStock}
              isReturnMode={cartLogic.isReturnMode}
              resetSignal={resetSignal}
              cart={cartLogic.cart}
              isAnyModalOpen={isAnyModalOpen}
              onReturnFocusToCart={focusCartPanel}
              onBarcodeScanned={handleBarcodeScanned}
              pendingMultiplier={pendingMultiplier}
              onSetPendingMultiplier={setPendingMultiplierSafe}
              onConsumePendingMultiplier={consumePendingMultiplier}
            />
          </div>
        </div>
      </div>
      {/* end flex body */}

      {/* ── KEYBOARD SHORTCUTS HINT STRIP (قابل للطي - 24px) ── */}
      {isShortcutsBarVisible && (
        <div
          data-testid="pos-shortcuts-bar"
          className="w-full h-6 shrink-0 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-3 px-2.5 text-[10px] text-slate-300 font-bold select-none overflow-x-auto whitespace-nowrap z-20"
        >
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-emerald-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                Enter
              </kbd>
              <span>إتمام البيع</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-violet-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F4
              </kbd>
              <span>دفع مفصّل</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-cyan-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                /
              </kbd>
              <span>بحث سريع</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-sky-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F1/F2
              </kbd>
              <span>الكمية (+/-)</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-rose-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F3
              </kbd>
              <span>وضع الإرجاع</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-indigo-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F5
              </kbd>
              <span>تحديد زبون</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-purple-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F6
              </kbd>
              <span>خصم السلة</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-teal-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F7
              </kbd>
              <span>حركة الصندوق</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-amber-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F8
              </kbd>
              <span>تعليق السلة</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-neutral-300 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F9
              </kbd>
              <span>السلات المعلقة</span>
              {heldCarts.length > 0 && (
                <span
                  data-testid="bottom-held-carts-badge"
                  className="inline-flex items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.2 text-[9px] font-black text-slate-950"
                >
                  {heldCarts.length}
                </span>
              )}
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-yellow-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                F10
              </kbd>
              <span>{currentShift ? 'إغلاق الوردية' : 'فتح وردية'}</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-red-400 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                Del
              </kbd>
              <span>حذف سلعة</span>
            </span>
            <span className="text-slate-700">|</span>
            <span className="flex items-center gap-1">
              <kbd className="bg-slate-800 text-slate-300 px-1 py-0.2 rounded border border-slate-700 font-mono text-[9px]">
                Esc
              </kbd>
              <span>إفراغ السلة</span>
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleShortcutsBar}
            title="إخفاء شريط الاختصارات لتوفير مساحة إضافية"
            aria-label="إغلاق شريط الاختصارات"
            className="text-slate-400 hover:text-white p-0.5 rounded transition-colors shrink-0"
          >
            <X size={12} />
          </button>
        </div>
      )}
      {/* Modal - Checkout */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        isSubmitting={isSubmitting}
        onClose={() => {
          setSupervisorPinError(null);
          setIsCheckoutOpen(false);
        }}
        cart={cartLogic.cart}
        total={cartLogic.total}
        globalDiscount={cartLogic.globalDiscount}
        cashReceived={cartLogic.cashReceived}
        setCashReceived={cartLogic.setCashReceived}
        cardReceived={cartLogic.cardReceived}
        setCardReceived={cartLogic.setCardReceived}
        paymentMethod={cartLogic.paymentMethod}
        setPaymentMethod={cartLogic.setPaymentMethod}
        onConfirmSale={handleConfirmSale}
        hasCustomer={!!selectedCustomerId}
        selectedCustomer={selectedCustomer}
        customers={customers}
        setSelectedCustomerId={setSelectedCustomerId}
        creditMarkupPct={cartLogic.creditMarkupPct}
        loyaltyPolicy={loyaltyPolicy}
        taxPolicy={taxPolicy}
        promotionDiscountDzd={promoEvaluation.promotionDiscountDzd}
        appliedPromotions={promoEvaluation.appliedPromotions}
        requirePinForVoid={Boolean(
          (storeSettings as Record<string, unknown> | undefined)?.requirePinForVoid
        )}
        quickReturnMaxCashDzd={(() => {
          const raw = Number(
            (storeSettings as Record<string, unknown> | undefined)?.quickReturnMaxCashDzd ?? 2000
          );
          if (raw === -1) return 50000;
          return Number.isFinite(raw) && raw > 0 ? raw : 2000;
        })()}
        canOverrideCreditLimit={
          currentUser?.role?.name === 'admin' || currentUser?.role?.name === 'manager'
        }
        oversoldItems={oversoldItems}
        requirePinForNegativeStock={negativeStockPolicy.requirePin}
        isOnline={isOnline}
        supervisorPinError={supervisorPinError}
        onClearSupervisorPinError={() => setSupervisorPinError(null)}
        isExchangeCart={cartLogic.isExchangeCart}
        exchangeSummary={cartLogic.exchangeSummary}
      />
      <CustomerSelectModal
        isOpen={isCustomerModalOpen}
        onClose={() => setIsCustomerModalOpen(false)}
        customers={customers}
        onSelectCustomer={handleSelectCustomer}
        onAddCustomer={handleAddCustomer}
      />

      <QuickPaymentModal
        isOpen={isDebtPaymentModalOpen}
        onClose={() => setIsDebtPaymentModalOpen(false)}
        customer={selectedCustomer}
        onConfirmPayment={handleConfirmDebtPayment}
      />

      <HeldCartsPanel
        isOpen={isHeldCartsOpen}
        onClose={() => setIsHeldCartsOpen(false)}
        activeCartItemsCount={cartLogic.cart.length}
        onBeforeResume={(resumedCart, mode = 'replace') => {
          if (mode === 'merge' && cartLogic.cart.length > 0) {
            if (cartLogic.isReturnMode) return true;
            const merged = buildMergedHeldCart(cartLogic.cart, resumedCart.cart, false);
            const stockCheck = evaluateCartStockPolicy(merged, products, negativeStockPolicy);
            if (!stockCheck.ok) {
              posSounds.playError();
              notify.warning(stockCheck.message);
              return false;
            }
            return true;
          }
          if (resumedCart.isReturnMode) return true;
          const stockCheck = evaluateCartStockPolicy(
            resumedCart.cart,
            products,
            negativeStockPolicy
          );
          if (!stockCheck.ok) {
            posSounds.playError();
            notify.warning(stockCheck.message);
            return false;
          }
          return true;
        }}
        onResume={(resumedCart, mode = 'replace') => {
          if (mode === 'merge' && cartLogic.cart.length > 0) {
            const targetReturnMode = cartLogic.isReturnMode;
            const merged = buildMergedHeldCart(cartLogic.cart, resumedCart.cart, targetReturnMode);
            if (!targetReturnMode) {
              const stockCheck = evaluateCartStockPolicy(merged, products, negativeStockPolicy);
              if (!stockCheck.ok) {
                posSounds.playError();
                notify.warning(stockCheck.message);
                return false;
              }
            }
            cartLogic.restoreCart(
              merged,
              resumedCart.paymentMethod || cartLogic.paymentMethod,
              targetReturnMode
            );
            if (typeof resumedCart.globalDiscount === 'number' && resumedCart.globalDiscount > 0) {
              cartLogic.setGlobalDiscount(
                (cartLogic.globalDiscount || 0) + resumedCart.globalDiscount
              );
            }
          } else {
            if (!resumedCart.isReturnMode) {
              const stockCheck = evaluateCartStockPolicy(
                resumedCart.cart,
                products,
                negativeStockPolicy
              );
              if (!stockCheck.ok) {
                posSounds.playError();
                notify.warning(stockCheck.message);
                return false;
              }
            }
            if (mode === 'hold_and_replace' && cartLogic.cart.length > 0) {
              // Auto-suspend the current active cart to prevent item loss
              const currentCartSnapshot = [...cartLogic.cart];
              const currentCustomerSnapshot = selectedCustomer;
              const currentMethod = cartLogic.paymentMethod;
              const currentReturnMode = cartLogic.isReturnMode;
              const currentDiscount = cartLogic.globalDiscount;
              const localId = `local_${uuid()}`;

              setHeldCarts((prev: HeldCart[]) => [
                ...prev,
                {
                  id: localId,
                  timestamp: Date.now(),
                  cart: currentCartSnapshot,
                  customer: currentCustomerSnapshot,
                  paymentMethod: currentMethod,
                  isReturnMode: currentReturnMode,
                  globalDiscount: currentDiscount,
                },
              ]);

              // Background sync with server if available
              CartsAPI.suspend(
                currentCartSnapshot,
                currentCustomerSnapshot?.id as number | undefined,
                undefined,
                {
                  isReturnMode: currentReturnMode,
                  paymentMethod: currentMethod,
                  globalDiscount: currentDiscount,
                }
              ).catch(() => {});
              notify.info('تم حفظ السلة الحالية في السلات المعلقة');
            }
            cartLogic.restoreCart(
              resumedCart.cart,
              resumedCart.paymentMethod,
              Boolean(resumedCart.isReturnMode)
            );
            if (typeof resumedCart.globalDiscount === 'number') {
              cartLogic.setGlobalDiscount(resumedCart.globalDiscount);
            }
          }

          if (resumedCart.customer) {
            setSelectedCustomerId(resumedCart.customer.id);
          } else if (mode !== 'merge') {
            setSelectedCustomerId(null);
          }

          posSounds.playSuccess();
          notify.success('تم استئناف السلة بنجاح!');
        }}
      />
      <CashFlowModal
        isOpen={isCashflowOpen}
        onClose={() => setIsCashflowOpen(false)}
        onConfirm={handleCashFlowConfirm}
      />
      <ShiftOpenModal
        isOpen={isShiftOpenModalOpen}
        isSubmitting={isShiftOpening}
        onClose={() => {
          if (isShiftOpening) return;
          setIsShiftOpenModalOpen(false);
        }}
        onOpenShift={handleOpenShift}
      />
      <ShiftCloseModal
        isOpen={isShiftCloseModalOpen}
        onClose={() => {
          if (isShiftClosing) return;
          setIsShiftCloseModalOpen(false);
          setShiftCloseError(null);
        }}
        shiftData={currentShift}
        serverError={shiftCloseError}
        isSubmitting={isShiftClosing}
        onCloseShift={handleCloseShift}
      />
      <ZReportModal isOpen={!!zReport} onClose={() => setZReport(null)} zReport={zReport} />
      <OutboxManagerModal
        isOpen={showOutboxModal}
        onClose={() => setShowOutboxModal(false)}
        lang={_lang}
      />
      <CustomerDisplayPairModal
        isOpen={isDisplayPairModalOpen}
        onClose={() => setIsDisplayPairModalOpen(false)}
      />
      <PriceCheckModal
        isOpen={isPriceCheckOpen}
        onClose={() => setIsPriceCheckOpen(false)}
        products={products}
        onAddToCart={p =>
          stableOnProductSelect(
            p,
            1,
            Boolean(p.unitType === 'kilo' || p.unitType === 'kg' || p.unitType === 'weight')
          )
        }
      />
      <ReturnsScreen
        isOpen={isReturnsModalOpen}
        onClose={() => setIsReturnsModalOpen(false)}
        onStartExchange={payload => {
          const resolvedItems = payload.items.map(it => {
            const existing = products.find(p => String(p.id) === String(it.productId));
            const fallbackProduct: Product = existing ?? {
              id: it.productId,
              name: it.name,
              barcode: '',
              buyPrice: 0,
              sellPrice: it.unitPrice,
              shopStock: 0,
              warehouseStock: 0,
              category: '',
              minStock: 0,
            };
            return {
              product: fallbackProduct,
              returnQty: it.returnQty,
              unitPrice: it.unitPrice,
            };
          });
          cartLogic.loadExchangeReturnLines({
            originalDocId: payload.originalDocId,
            items: resolvedItems,
          });
          if (payload.customerId) {
            setSelectedCustomerId(payload.customerId);
          }
          setIsReturnsModalOpen(false);
          posSounds.playSuccess();
          notify.info('تم نقل الأصناف المرجعة إلى السلة — امسح الأصناف البديلة الآن');
          window.setTimeout(() => {
            document.getElementById('pos-product-search')?.focus();
          }, 50);
        }}
      />
    </div>
  );
}
