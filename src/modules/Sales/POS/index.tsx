import { logger } from '../../../shared/utils/logger';
import { notify } from '../../../shared/notify';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useCartLogic } from './hooks/useCartLogic';
import { usePOSKeyboardShortcuts } from './hooks/usePOSKeyboardShortcuts';
import { useCheckoutSubmit } from './hooks/useCheckoutSubmit';
import type {
  Product,
  Customer,
  CartItem,
  HeldCart,
  LedgerEntry,
  ErpDocument,
} from '../../../shared/types';
import { CartPanel } from './components/CartPanel';
import { ProductGrid } from './components/ProductGrid';
import { CheckoutModal } from './components/CheckoutModal';
import { CustomerHubModal } from './components/CustomerHubModal';

import { CashFlowModal } from './components/CashFlowModal';
import { ShiftOpenModal } from './components/ShiftOpenModal';
import { ShiftCloseModal } from './components/ShiftCloseModal';
import { ZReportModal, ZReportData } from './components/ZReportModal';
import { ShiftsAPI } from '../../../api/client';
import { useStore, type AppState } from '../../../store/useStore';
import { posSounds } from '../../../shared/utils/audioUtils';
import { db } from '../../../db/database';
import { CustomersAPI, CartsAPI } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { useServerConnection } from '../../../hooks/useServerConnection';
import HeldCartsPanel from './HeldCartsPanel';

import { uuid } from '../../../lib/uuid';

export default function POSModule({
  allowNegativeStock: propAllowNegativeStock,
  lang: _lang = 'ar',
}: {
  allowNegativeStock?: boolean;
  lang?: 'ar' | 'fr';
}) {
  const storeAllowNegativeStock = useStore((state: AppState) => state.settings.allowNegativeStock);
  const allowNegativeStock =
    propAllowNegativeStock !== undefined ? propAllowNegativeStock : storeAllowNegativeStock;

  const isCustomer = (value: unknown): value is Customer => {
    return !!value && typeof value === 'object' && 'id' in value && 'name' in value;
  };

  const customers = useStore((state: AppState) => state.customers);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const settings = useStore((state: AppState) => state.settings);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find((c: Customer) => String(c.id) === String(selectedCustomerId)) || null;
  }, [customers, selectedCustomerId]);

  const effectiveCreditMarkupPct = useMemo(() => {
    if (selectedCustomer?.creditMargin !== undefined && selectedCustomer?.creditMargin !== null) {
      return Number(selectedCustomer.creditMargin);
    }
    return Number(settings.creditMarkupPct ?? 5);
  }, [selectedCustomer, settings.creditMarkupPct]);

  const cartLogic = useCartLogic(selectedCustomer?.category);
  const products = useStore((state: AppState) => state.products);
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);

  const setHeldCarts = useStore((state: AppState) => state.setHeldCarts);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const currentUser = useStore(state => state.currentUser);
  const isTrainingMode = useStore((state: AppState) => state.isTrainingMode);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);

  const [isHeldCartsOpen, setIsHeldCartsOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const handleHoldSale = useCallback(async () => {
    if (cartLogic.cart.length === 0) {
      setIsHeldCartsOpen(true);
      return;
    }
    const res = await CartsAPI.suspend(
      cartLogic.cart,
      selectedCustomer?.id as number | undefined,
      undefined
    );
    if (res?.ok && res.suspendedCartId) {
      setHeldCarts((prev: HeldCart[]) => [
        ...prev,
        {
          id: res.suspendedCartId!,
          timestamp: Date.now(),
          cart: cartLogic.cart,
          customer: selectedCustomer ?? null,
        },
      ]);
      cartLogic.clearCart();
      setSelectedCustomerId(null);
    } else {
      notify.error('تعذر تعليق السلة');
    }
  }, [cartLogic, selectedCustomer, setHeldCarts]);

  const [isCashflowOpen, setIsCashflowOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cartSessionId, setCartSessionId] = useState<string>(uuid());
  const [resetSignal, setResetSignal] = useState(0);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const { isOnline, pendingOps } = useServerConnection();

  const [activeCartItemId, setActiveCartItemId] = useState<string | null>(null);
  const lastCartItemIdRef = useRef<string | null>(null);
  const isSubmittingRef = useRef(false);

  // Sync activeCartItemId with cart changes
  useEffect(() => {
    if (cartLogic.cart.length > 0) {
      const currentFirstItem = cartLogic.cart[0];
      if (!currentFirstItem) {
        return;
      }
      const currentFirstId = currentFirstItem.cartItemId;
      // If a new item was prepended to the cart, make it the active item
      if (lastCartItemIdRef.current !== currentFirstId) {
        setActiveCartItemId(currentFirstId);
        lastCartItemIdRef.current = currentFirstId;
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
      lastCartItemIdRef.current = null;
    }
  }, [cartLogic.cart, activeCartItemId]);

  // منطق السحب والتمدد (Resizer Logic)
  const [cartWidth, setCartWidth] = useState(380); // العرض الافتراضي
  const [isDragging, setIsDragging] = useState(false);
  const [currentShift, setCurrentShift] = useState<{
    id: string;
    openedAt: string;
    openingCash: number;
    cashier: string;
    [key: string]: unknown;
  } | null>(null);
  const [isShiftOpenModalOpen, setIsShiftOpenModalOpen] = useState(false);
  const [isShiftCloseModalOpen, setIsShiftCloseModalOpen] = useState(false);
  const [zReport, setZReport] = useState<ZReportData | null>(null);

  useEffect(() => {
    ShiftsAPI.getCurrent()
      .then(res => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (res?.shift) setCurrentShift(res.shift as any);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const handleMouseMove = (e: MouseEvent) => {
      // في وضع RTL السلة الآن على اليمين. تحريك الماوس لليسار (movementX سالب) يزيد من عرض السلة.
      setCartWidth((prev: number) => {
        const newWidth = prev - e.movementX;
        if (newWidth < 350) return 350; // الحد الأدنى
        if (newWidth > 800) return 800; // الحد الأقصى
        return newWidth;
      });
    };
    const handleMouseUp = () => setIsDragging(false);

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  const categories = useMemo(() => {
    const cats = new Set(products.map((p: Product) => p.category).filter(Boolean));
    return Array.from(cats);
  }, [products]);

  const cashierName = currentUser?.fullName || 'System';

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
  });

  const cartLogicRef = useRef<
    | (ReturnType<typeof useCartLogic> & { handleUpdateQty: (id: string, qty: number) => void })
    | null
  >(null);
  const activeCartItemIdRef = useRef(activeCartItemId);
  const handleConfirmSaleRef = useRef(handleConfirmSale);
  const handleHoldSaleRef = useRef(handleHoldSale);

  const handleUpdateQty = useCallback(
    (cartItemId: string, newQty: number) => {
      const item = cartLogic.cart.find((i: CartItem) => i.cartItemId === cartItemId);
      if (!item) return;

      if (!allowNegativeStock && newQty > item.qty && item.barcode !== '999999999') {
        const originalProduct = products.find((p: Product) => String(p.id) === String(item.id));
        if (originalProduct && newQty > originalProduct.shopStock) {
          posSounds.playError();
          notify.warning(
            `المتوفر في المخزن: ${originalProduct.shopStock} فقط — لا يمكن إضافة المزيد`
          );
          return;
        }
      }

      cartLogic.updateQty(cartItemId, newQty);
    },
    [allowNegativeStock, cartLogic, products]
  );

  useEffect(() => {
    cartLogicRef.current = { ...cartLogic, handleUpdateQty };
  }, [cartLogic, handleUpdateQty]);
  useEffect(() => {
    activeCartItemIdRef.current = activeCartItemId;
  }, [activeCartItemId]);
  useEffect(() => {
    handleConfirmSaleRef.current = handleConfirmSale;
  }, [handleConfirmSale]);
  useEffect(() => {
    handleHoldSaleRef.current = handleHoldSale;
  }, [handleHoldSale]);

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
  });

  const handleOpenCustomerSelect = () => {
    setIsCustomerModalOpen(true);
  };

  const handleSelectCustomer = useCallback(
    (customer: Customer, mode: 'credit' | 'cash' = 'credit') => {
      setSelectedCustomerId(customer.id);
      cartLogic.setPaymentMethod(mode);
      setIsCustomerModalOpen(false);
    },
    [cartLogic]
  );

  const handleConfirmCustomerPayment = useCallback(
    async (customerId: string | number, amount: number) => {
      const customer = customers.find(c => String(c.id) === String(customerId));
      if (!customer) return;
      const idempotencyKey = uuid();
      const amountCents = Math.round(amount * 100);

      try {
        await CustomersAPI.pay(customerId, { amount, amountCents, idempotencyKey });

        const currentDebtCents =
          customer.currentDebtCents ?? (customer.debt ? Math.round(customer.debt * 100) : 0);
        let creditBalanceCents =
          customer.creditBalanceCents ??
          (customer.creditBalance ? Math.round(customer.creditBalance * 100) : 0);

        let newDebtCents = currentDebtCents;
        if (amountCents > currentDebtCents) {
          creditBalanceCents += amountCents - currentDebtCents;
          newDebtCents = 0;
        } else {
          newDebtCents -= amountCents;
        }

        const updatedCustomer: Customer = {
          ...customer,
          debt: newDebtCents / 100,
          currentDebt: newDebtCents / 100,
          currentDebtCents: newDebtCents,
          creditBalance: creditBalanceCents / 100,
          creditBalanceCents: creditBalanceCents,
        };

        await setCustomers((prev: Customer[]) =>
          prev.map((c: Customer) => (String(c.id) === String(customerId) ? updatedCustomer : c))
        );

        await db.customers.put(updatedCustomer);

        notify.success(
          `تم بنجاح تسجيل دفعة بقيمة ${amount.toLocaleString()} دج من الزبون ${customer.name} وتخفيض الدين.`
        );
      } catch (err) {
        logger.error('Error confirming payment in POS:', err);
        notify.error('تعذر تسجيل عملية التسديد، يرجى التحقق من اتصال الشبكة.');
        throw err;
      }
    },
    [customers, setCustomers]
  );

  const handleCashFlowConfirm = useCallback(
    async (amount: number, reason: string, type: 'in' | 'out') => {
      if (isTrainingMode) {
        notify.success('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        setIsCashflowOpen(false);
        return;
      }

      const docId = `CF-tmp_${uuid().substring(0, 6)}`;
      const date = new Date().toISOString();

      const entries = [
        {
          id: `LED-tmp_${uuid()}-1`,
          date,
          account: 'cash',
          debit: type === 'in' ? amount : 0,
          credit: type === 'out' ? amount : 0,
          description: reason,
          documentRef: docId,
        },
        {
          id: `LED-tmp_${uuid()}-2`,
          date,
          account: type === 'in' ? 'equity' : 'scrap_expense',
          debit: type === 'out' ? amount : 0,
          credit: type === 'in' ? amount : 0,
          description: reason,
          documentRef: docId,
        },
      ];

      const newDoc = {
        id: docId,
        type: 'cashflow',
        date,
        amount,
        status: 'مكتمل',
        details: `${type === 'in' ? 'إيداع نقدي' : 'سحب مصروف'}: ${reason}`,
      };

      try {
        const idempotencyKey = uuid();
        // Offline-first: queue cashflow
        await enqueue({
          endpoint: '/api/checkout', // cashflow is processed by checkout backend
          method: 'POST',
          payload: {
            cart: [],
            total: amount,
            paymentMethod: 'cash',
            newDoc,
            entries,
            idempotencyKey,
          },
          idempotencyKey,
        });

        await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
        await setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);

        posSounds.playSuccess();
        notify.success('تم تسجيل حركة الصندوق بنجاح!');
      } catch (err) {
        logger.error('❌ Error recording cashflow:', err);
        posSounds.playError();
        notify.error('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
      }
    },
    [setLedger, setDocuments, isTrainingMode]
  );

  const handleAddCustomer = useCallback(
    async (newCust: Omit<Customer, 'id'>) => {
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
        } else {
          throw new Error('فشل تسجيل الزبون في السيرفر');
        }
      } catch (err) {
        logger.error('❌ Error adding customer:', err);
        posSounds.playError();
        notify.error('حدث خطأ أثناء حفظ الزبون في قاعدة البيانات بالسيرفر!');
      }
    },
    [setCustomers, handleSelectCustomer]
  );

  const handleClearCustomer = () => {
    setSelectedCustomerId(null);
    cartLogic.setPaymentMethod('cash');
  };

  const handleProductSelect = useCallback(
    (product: Product, qty: number, isScale: boolean, customPrice?: number) => {
      const existingItem = cartLogic.cart.find((i: CartItem) => i.id === product.id);
      const expectedQty = (existingItem ? existingItem.qty : 0) + qty;

      if (
        !allowNegativeStock &&
        expectedQty > product.shopStock &&
        product.barcode !== '999999999'
      ) {
        posSounds.playError();
        logger.warn(
          `[Stock Guard] المنتج "${product.name}" غير متوفر في المخزون بالكمية المطلوبة.`
        );
        return;
      }
      posSounds.playAdd();
      cartLogic.addToCart(product, qty, isScale, customPrice);

      if (existingItem) {
        setActiveCartItemId(existingItem.cartItemId);
      }
    },
    [allowNegativeStock, cartLogic]
  );

  return (
    <div
      data-testid="pos-screen"
      className={`flex flex-col h-full w-full ${isDragging ? 'select-none cursor-col-resize' : ''}`}
      dir="rtl"
    >
      {/* ── UNIFIED CASHIER MICRO-BAR (40px) ── */}
      <div className="w-full h-[42px] shrink-0 bg-white border-b border-slate-200 flex items-center justify-between px-3 shadow-sm z-20">
        {/* Right: Menu + Shift + Held Carts */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => window.dispatchEvent(new Event('open-pos-drawer'))}
            className="w-8 h-8 flex items-center justify-center rounded hover:bg-slate-100 text-slate-700 transition-colors"
          >
            <span className="text-xl leading-none font-bold">☰</span>
          </button>
          <button
            onClick={() =>
              currentShift ? setIsShiftCloseModalOpen(true) : setIsShiftOpenModalOpen(true)
            }
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg font-bold text-[11px] border transition-colors ${currentShift ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-100' : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-100'}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${currentShift ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`}
            />
            {currentShift ? `الوردية: ${currentShift.cashier}` : 'افتح الوردية'}
          </button>
          <button
            onClick={handleHoldSale}
            disabled={cartLogic.cart.length === 0}
            className="rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-40 transition-colors"
          >
            تعليق السلة
          </button>
          <button
            onClick={() => setIsHeldCartsOpen(true)}
            className="rounded-lg bg-neutral-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-neutral-600 transition-colors"
          >
            السلات المعلقة
          </button>
        </div>

        {/* Center: Sync Indicator */}
        <div className="flex items-center justify-center flex-1">
          <span
            data-testid="sync-indicator"
            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
              isOnline
                ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                : 'bg-rose-50 text-rose-600 border-rose-200'
            }`}
          >
            {isOnline
              ? pendingOps > 0
                ? `متصل (${pendingOps} معلّق)`
                : 'متصل (0 متزامن)'
              : `غير متصل (${pendingOps} معلّق)`}
          </span>
        </div>

        {/* Left: Clock + Close Shift */}
        <div className="flex items-center gap-3">
          <span className="text-slate-600 font-bold font-mono text-[13px] tracking-tight">
            {currentTime.toLocaleTimeString('fr-DZ', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            onClick={() => setIsShiftCloseModalOpen(true)}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1 rounded font-bold text-[11px] transition-colors border border-slate-200"
          >
            إغلاق الوردية
          </button>
        </div>
      </div>

      {showSuccessToast && (
        <div
          data-testid="sale-success"
          className="fixed top-20 left-1/2 transform -translate-x-1/2 z-[9999] bg-yellow-500 text-white font-bold px-6 py-3 rounded-xl shadow-lg flex items-center gap-2 animate-bounce"
        >
          <span>تم حفظ العملية محلياً — بانتظار المزامنة</span>
        </div>
      )}

      {/* ── الجسم الرئيسي (سلة + شبكة) ── */}
      <div className="flex flex-1 overflow-hidden bg-slate-50">
        {/* ── لوحة السلة (عرض قابل للتعديل) - الآن على اليمين ── */}
        <div
          className="flex-shrink-0 bg-white border-l border-slate-200 shadow-[5px_0_30px_rgba(0,0,0,0.03)] flex flex-col z-10"
          style={{ width: `${cartWidth}px` }}
        >
          <CartPanel
            cart={cartLogic.cart}
            total={cartLogic.total}
            itemCount={cartLogic.itemCount}
            updateQty={handleUpdateQty}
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
            creditMarkupPct={effectiveCreditMarkupPct}
            onConfirmSale={() =>
              handleConfirmSale({ sendWhatsApp: false, addChangeToCredit: false })
            } // الدفع المباشر
            onOpenCheckout={() => setIsCheckoutOpen(true)}
            onOpenHold={handleHoldSale}
            onOpenCashflow={() => setIsCashflowOpen(true)}
            activeCartItemId={activeCartItemId}
            setActiveCartItemId={setActiveCartItemId}
            reorderCart={cartLogic.reorderCart}
          />
        </div>

        {/* ── مقبض السحب والتمدد (Resizer Handle) ── */}
        <div
          onMouseDown={(e: React.MouseEvent<HTMLDivElement>) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          className={`w-1.5 flex-shrink-0 cursor-col-resize z-20 transition-colors hover:bg-blue-400/50 active:bg-blue-500/60 ${isDragging ? 'bg-blue-500/60' : 'bg-transparent'}`}
        />

        {/* ── شبكة المنتجات (تأخذ المساحة المتبقية) - الآن على اليسار ── */}
        <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
          <ProductGrid
            products={products}
            categories={categories}
            onProductSelect={handleProductSelect}
            allowNegativeStock={allowNegativeStock}
            resetSignal={resetSignal}
            cart={cartLogic.cart}
          />
        </div>
      </div>
      {/* end flex body */}

      {/* ── KEYBOARD SHORTCUTS HINT STRIP (سوبرماركت - شريط اختصارات الكاشير السفلي 28px) ── */}
      <div className="w-full h-7 shrink-0 bg-slate-900 border-t border-slate-800 flex items-center justify-between px-3 text-[11px] text-slate-300 font-bold select-none overflow-x-auto whitespace-nowrap z-20">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-emerald-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              Enter
            </kbd>
            <span>دفع نقدي فوري</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-sky-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              F1/F2
            </kbd>
            <span>الكمية (+/-)</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-rose-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              F3
            </kbd>
            <span>وضع الإرجاع</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-indigo-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              F5
            </kbd>
            <span>تحديد زبون</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-amber-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              F8
            </kbd>
            <span>تعليق السلة</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-red-400 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              Del
            </kbd>
            <span>حذف سلعة</span>
          </span>
          <span className="text-slate-700">|</span>
          <span className="flex items-center gap-1">
            <kbd className="bg-slate-800 text-slate-300 px-1.5 py-0.2 rounded border border-slate-700 font-mono text-[10px]">
              Esc
            </kbd>
            <span>إفراغ السلة</span>
          </span>
        </div>
        <div className="flex items-center gap-2 text-slate-400 font-mono text-[10px]">
          <span>شاشة كمبيوتر | وضع الكاشير السريع</span>
        </div>
      </div>
      {/* Modal - Checkout */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        isSubmitting={isSubmitting}
        onClose={() => setIsCheckoutOpen(false)}
        cart={cartLogic.cart}
        total={cartLogic.total}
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
        creditMarkupPct={effectiveCreditMarkupPct / 100}
      />
      <CustomerHubModal
        isOpen={isCustomerModalOpen}
        onClose={() => setIsCustomerModalOpen(false)}
        customers={customers}
        selectedCustomerId={selectedCustomerId}
        onSelectCustomer={handleSelectCustomer}
        onAddCustomer={handleAddCustomer}
        onCollectPayment={handleConfirmCustomerPayment}
      />

      <HeldCartsPanel
        isOpen={isHeldCartsOpen}
        onClose={() => setIsHeldCartsOpen(false)}
        onResume={resumedCart => {
          cartLogic.restoreCart(resumedCart.cart);
          if (resumedCart.customer) setSelectedCustomerId(resumedCart.customer.id);
        }}
      />
      <CashFlowModal
        isOpen={isCashflowOpen}
        onClose={() => setIsCashflowOpen(false)}
        onConfirm={handleCashFlowConfirm}
      />
      <ShiftOpenModal
        isOpen={isShiftOpenModalOpen}
        onClose={() => setIsShiftOpenModalOpen(false)}
        onOpenShift={cash => {
          ShiftsAPI.openShift(currentUser?.fullName || 'admin', cash).then(res => {
            if (res?.ok) {
              setCurrentShift({
                id: res.shiftId as string,
                cashier: currentUser?.fullName || 'admin',
                openedAt: new Date().toISOString(),
                openingCash: Math.round(cash * 100),
              });
              setIsShiftOpenModalOpen(false);
            } else {
              notify.error('Failed to open shift: ' + (res?.error || res?.code));
            }
          });
        }}
      />
      <ShiftCloseModal
        isOpen={isShiftCloseModalOpen}
        onClose={() => setIsShiftCloseModalOpen(false)}
        shiftData={currentShift}
        onCloseShift={cash => {
          if (!currentShift?.id) return;
          ShiftsAPI.closeShift(currentShift.id, currentShift.openingCash, cash).then(res => {
            if (res?.success && res.zReport) {
              setZReport(res.zReport as ZReportData);
              setCurrentShift(null);
              setIsShiftCloseModalOpen(false);
            } else {
              notify.error('Failed to close shift: ' + (res?.error || res?.code));
            }
          });
        }}
      />
      <ZReportModal isOpen={!!zReport} onClose={() => setZReport(null)} zReport={zReport} />
    </div>
  );
}
