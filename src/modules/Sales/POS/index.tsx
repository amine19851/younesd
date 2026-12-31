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
  ScanBarcode,
} from 'lucide-react';
import { useCartLogic } from './hooks/useCartLogic';
import { usePOSKeyboardShortcuts } from './hooks/usePOSKeyboardShortcuts';
import { useCheckoutSubmit, type LastCompletedSaleSummary } from './hooks/useCheckoutSubmit';
import { usePosDrawerAndPayments } from './hooks/usePosDrawerAndPayments';
import { usePosHeldAndCustomerActions } from './hooks/usePosHeldAndCustomerActions';
import {
  evaluateCartStockPolicy,
  resolveNegativeStockPolicy,
  MISC_PRODUCT_BARCODE,
} from './utils/stockAvailability';
import type { Product, Customer, CartItem, CartAddOptions, HeldCart } from '../../../shared/types';
import { CartPanel } from './components/CartPanel';
import { ProductGrid } from './components/ProductGrid';
import { PosGiantTotalBanner } from './components/PosGiantTotalBanner';
import { PosShortcutsBar } from './components/PosShortcutsBar';
import { CheckoutModal } from './components/CheckoutModal';
import { PriceCheckModal } from './components/PriceCheckModal';
import { CustomerSelectModal } from './components/CustomerSelectModal';
import { QuickPaymentModal } from '../Customers/components/QuickPaymentModal';
import { ReturnsScreen } from '../../Returns';

import { CashFlowModal } from './components/CashFlowModal';
import { CustomerDisplayPairModal } from './components/CustomerDisplayPairModal';
import { ShiftOpenModal } from './components/ShiftOpenModal';
import { ShiftCloseModal } from './components/ShiftCloseModal';
import { ZReportModal, ZReportData } from './components/ZReportModal';
import { ShiftsAPI, CartsAPI } from '../../../api/client';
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
import { useServerConnection } from '../../../hooks/useServerConnection';
import HeldCartsPanel from './HeldCartsPanel';
import { UnsentSalesBadge } from '../../../components/UnsentSalesBadge';
import { OutboxManagerModal } from '../../../components/OutboxManagerModal';

import { uuid } from '../../../lib/uuid';
import { ClockDisplay } from './components/PosHeaderClock';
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
  const shiftCheckLoadedRef = useRef(false);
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
      .catch(() => {})
      .finally(() => {
        shiftCheckLoadedRef.current = true;
      });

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
  const configuredSoundProfile =
    (storeSettings as Record<string, unknown> | undefined)?.soundProfile ?? 'zebra-laser';
  const configuredSoundVolume = Number(
    (storeSettings as Record<string, unknown> | undefined)?.soundVolume ?? 85
  );
  useEffect(() => {
    if (typeof posSounds.setBarcodeSoundEnabled === 'function') {
      posSounds.setBarcodeSoundEnabled(barcodeSoundEnabled);
    }
    if (typeof posSounds.setProfile === 'function') {
      posSounds.setProfile(configuredSoundProfile);
    }
    if (typeof posSounds.setVolume === 'function' && Number.isFinite(configuredSoundVolume)) {
      posSounds.setVolume(
        configuredSoundVolume > 1 ? configuredSoundVolume / 100 : configuredSoundVolume
      );
    }
  }, [barcodeSoundEnabled, configuredSoundProfile, configuredSoundVolume]);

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
    onShiftRequired: () => setIsShiftOpenModalOpen(true),
    onSaleCompleted: setLastCompletedSale,
  });

  const handleSelectCustomer = useCallback((customer: Customer) => {
    setSelectedCustomerId(customer.id);
    // إبقاء وضع الدفع الافتراضي (نقدي) حتى يختار الكاشير الآجل أو الدفع المفصل صراحةً
    setIsCustomerModalOpen(false);
  }, []);

  const {
    handleReprintLastReceipt,
    handleOpenCashDrawer,
    handleConfirmDebtPayment,
    handleCashFlowConfirm,
  } = usePosDrawerAndPayments({
    customers,
    setCustomers,
    setLedger,
    setDocuments,
    isTrainingMode,
    isOnline,
    cashierName,
    currentShiftId: currentShift?.id,
    setIsDebtPaymentModalOpen,
    setIsCashflowOpen,
  });

  const {
    handleHoldSale,
    handleQuickSwapHeldCart,
    handleAddCustomer,
    handleBeforeResumeHeldCart,
    handleResumeHeldCart,
  } = usePosHeldAndCustomerActions({
    cartLogic,
    heldCarts,
    setHeldCarts,
    products,
    negativeStockPolicy,
    selectedCustomer,
    setSelectedCustomerId,
    setCustomers,
    setIsHeldCartsOpen,
    handleSelectCustomer,
    isOnline,
  });

  const customersRef = useRef(customers);
  useEffect(() => {
    customersRef.current = customers;
  }, [customers]);

  const syncSuspendedCartsFromServer = useCallback(async () => {
    if (isTrainingMode || !isOnline || typeof CartsAPI?.listSuspended !== 'function') return;
    try {
      const res = await CartsAPI.listSuspended();
      if (!res?.ok || !Array.isArray(res.carts)) return;
      const currentCustomers = customersRef.current;
      const mapped: HeldCart[] = res.carts.map(c => ({
        id: c.id,
        timestamp: new Date(c.createdAt).getTime(),
        cart: c.cart,
        customer: c.customerId
          ? (currentCustomers.find(cust => String(cust.id) === String(c.customerId)) ?? null)
          : null,
        paymentMethod: c.paymentMethod,
        globalDiscount: c.globalDiscount,
        isReturnMode: c.isReturnMode,
        linkedOriginalDocId: c.linkedOriginalDocId ?? null,
        note: c.note,
      }));
      setHeldCarts((prev: HeldCart[]) => {
        const seenIds = new Set(mapped.map(m => String(m.id)));
        const preservedLocal = prev.filter(
          item => String(item.id).startsWith('local_') && !seenIds.has(String(item.id))
        );
        if (mapped.length === 0 && preservedLocal.length === prev.length) {
          return prev;
        }
        return [...mapped, ...preservedLocal];
      });
    } catch {
      // ignore transient network errors during background suspended-cart hydration
    }
  }, [isTrainingMode, isOnline, setHeldCarts]);

  useEffect(() => {
    if (!currentUser) return;
    void syncSuspendedCartsFromServer();
    const onSuspendedUpdated = () => {
      void syncSuspendedCartsFromServer();
    };
    window.addEventListener('suspended-carts-updated', onSuspendedUpdated);
    return () => window.removeEventListener('suspended-carts-updated', onSuspendedUpdated);
  }, [currentUser, syncSuspendedCartsFromServer]);

  const cartLogicRef = useRef<
    | (ReturnType<typeof useCartLogic> & {
        handleUpdateQty: (id: string, qty: number) => boolean | void;
      })
    | null
  >(null);
  const activeCartItemIdRef = useRef(activeCartItemId);
  const handleConfirmSaleRef = useRef(handleConfirmSale);
  const handleHoldSaleRef = useRef(handleHoldSale);

  const liveCartSnapshotRef = useRef<CartItem[]>(cartLogic.cart);
  useEffect(() => {
    liveCartSnapshotRef.current = cartLogic.cart;
  }, [cartLogic.cart]);

  const handleUpdateQty = useCallback(
    (cartItemId: string, newQty: number): boolean => {
      const currentLiveCart = liveCartSnapshotRef.current;
      const item = currentLiveCart.find((i: CartItem) => i.cartItemId === cartItemId);
      if (!item) return false;

      if (newQty > 0 && newQty > item.qty && item.barcode !== MISC_PRODUCT_BARCODE) {
        const candidateCart = currentLiveCart.map((i: CartItem) =>
          i.cartItemId === cartItemId ? { ...i, qty: newQty } : i
        );
        const stockCheck = evaluateCartStockPolicy(candidateCart, products, negativeStockPolicy);
        if (!stockCheck.ok) {
          posSounds.playError();
          notify.warning(stockCheck.message);
          return false;
        }
      }

      liveCartSnapshotRef.current =
        newQty === 0
          ? currentLiveCart.filter((i: CartItem) => i.cartItemId !== cartItemId)
          : currentLiveCart.map((i: CartItem) =>
              i.cartItemId === cartItemId ? { ...i, qty: newQty } : i
            );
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
      const currentLiveCart = liveCartSnapshotRef.current;
      const existingItem = currentLiveCart.find(
        (i: CartItem) =>
          String(i.id) === String(product.id) &&
          !i.isScale &&
          Boolean(i.isWholesale) === Boolean(options?.isWholesale) &&
          (i.packBarcode || '') === (options?.packBarcode || '')
      );
      if (!cartLogic.isReturnMode && product.barcode !== MISC_PRODUCT_BARCODE) {
        const candidateCart = [
          ...currentLiveCart,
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
      const signedQty = cartLogic.isReturnMode ? -Math.abs(qty) : qty;
      liveCartSnapshotRef.current = [
        ...currentLiveCart,
        {
          ...product,
          cartItemId: existingItem?.cartItemId ?? `pending_${product.id}_${Date.now()}`,
          price: customPrice ?? product.sellPrice,
          qty: signedQty,
          isScale,
          isWholesale: options?.isWholesale,
          packLabel: options?.packLabel,
          packBarcode: options?.packBarcode,
          packUnits: options?.packUnits,
        },
      ];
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

  const shiftGuardStateRef = useRef({
    enforceOpenShift: false,
    hasOpenShift: false,
    isTrainingMode: false,
  });
  useEffect(() => {
    shiftGuardStateRef.current = {
      enforceOpenShift: Boolean((storeSettings as Record<string, unknown>)?.enforceOpenShift),
      hasOpenShift: Boolean(currentShift),
      isTrainingMode,
    };
  }, [storeSettings, currentShift, isTrainingMode]);

  const ensureOpenShiftBeforeCheckout = useCallback((): boolean => {
    const { enforceOpenShift, hasOpenShift, isTrainingMode: training } = shiftGuardStateRef.current;
    if (enforceOpenShift && shiftCheckLoadedRef.current && !hasOpenShift && !training) {
      posSounds.playError();
      notify.warning('يجب فتح وردية الصندوق أولاً قبل إتمام عمليات البيع');
      setIsShiftOpenModalOpen(true);
      return false;
    }
    return true;
  }, []);

  const handleDirectCashSale = useCallback(() => {
    if (!ensureOpenShiftBeforeCheckout()) return;
    if (requiresCheckoutModalForPin) {
      setSupervisorPinError(null);
      setIsCheckoutOpen(true);
      return;
    }
    void handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
  }, [ensureOpenShiftBeforeCheckout, requiresCheckoutModalForPin]);

  const handleOpenCheckout = useCallback(() => {
    if (!ensureOpenShiftBeforeCheckout()) return;
    setSupervisorPinError(null);
    setIsCheckoutOpen(true);
  }, [ensureOpenShiftBeforeCheckout]);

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
        <PosShortcutsBar
          heldCartsCount={heldCarts.length}
          hasCurrentShift={Boolean(currentShift)}
          onClose={handleToggleShortcutsBar}
        />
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
        onBeforeResume={handleBeforeResumeHeldCart}
        onResume={handleResumeHeldCart}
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
        onAddToCart={p => {
          const isScale = Boolean(
            p.unitType === 'kilo' || p.unitType === 'kg' || p.unitType === 'weight'
          );
          const qty = !isScale ? consumePendingMultiplier() : 1;
          stableOnProductSelect(p, qty, isScale);
        }}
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
