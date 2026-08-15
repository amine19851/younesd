import { logger } from '../../../shared/utils/logger';
import { notify } from '../../../shared/notify';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useCartLogic } from './hooks/useCartLogic';
import type {
  Product,
  Customer,
  CartItem,
  HeldCart,
  LedgerEntry,
  ErpDocument,
} from '../../../shared/types';
import { calculateCustomerBalancesAfterSale } from '../../../core/financial/customerMath';
import { calculateCheckout } from '../../../core/financial/checkoutMath';
import { updateInventoryAfterSale } from '../../../core/financial/inventoryMath';
import { formatDZD } from '../../../shared/utils/format';
import { escapeHtml } from '../../../shared/utils/escapeHtml';
import { CartPanel } from './components/CartPanel';
import { ProductGrid } from './components/ProductGrid';
import { CheckoutModal } from './components/CheckoutModal';
import { CustomerSelectModal } from './components/CustomerSelectModal';
import { HoldCartModal } from './components/HoldCartModal';
import { CashFlowModal } from './components/CashFlowModal';
import { useStore, type AppState } from '../../../store/useStore';
import { useAuth } from '../../../store/auth';
import { posSounds } from '../../../utils/audioUtils';
import { buildLedgerEntries } from '../../../core/financial/ledgerBuilder';
import { lineTotal as calcLine, roundMoney, subMoney } from '../../../core/financial/money';
import { db } from '../../../db/database';
import { CustomersAPI, apiFetch } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { useServerConnection } from '../../../hooks/useServerConnection';

import { uuid } from '../../../lib/uuid';

export default function POSModule({
  allowNegativeStock = false,
  lang: _lang = 'ar',
}: {
  allowNegativeStock?: boolean;
  lang?: 'ar' | 'fr';
}) {
  const isCustomer = (value: unknown): value is Customer => {
    return !!value && typeof value === 'object' && 'id' in value && 'name' in value;
  };

  const cartLogic = useCartLogic();
  const products = useStore((state: AppState) => state.products);
  const upsertProduct = useStore((state: AppState) => state.upsertProduct);
  const customers = useStore((state: AppState) => state.customers);
  const setCustomers = useStore((state: AppState) => state.setCustomers);
  const heldCarts = useStore((state: AppState) => state.heldCarts);
  const setHeldCarts = useStore((state: AppState) => state.setHeldCarts);
  const setLedger = useStore((state: AppState) => state.setLedger);
  const setDocuments = useStore((state: AppState) => state.setDocuments);
  const currentUser = useAuth(state => state.user);
  const isTrainingMode = useStore((state: AppState) => state.isTrainingMode);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find((c: Customer) => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isHoldOpen, setIsHoldOpen] = useState(false);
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

  useEffect(() => {
    if (!isDragging) return;
    const handleMouseMove = (e: MouseEvent) => {
      // في وضع RTL السلة تكون على اليسار. تحريك الماوس لليمين (movementX موجب) يزيد من عرض السلة.
      setCartWidth((prev: number) => {
        const newWidth = prev + e.movementX;
        if (newWidth < 320) return 320; // الحد الأدنى
        if (newWidth > 700) return 700; // الحد الأقصى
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

  const categories = ['مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات'];

  const handleHoldCart = useCallback(() => {
    if (cartLogic.cart.length === 0) {
      setIsHoldOpen(true);
      return;
    }
    const newHeldCart = {
      timestamp: Date.now(),
      cart: [...cartLogic.cart],
      customer: selectedCustomer,
      paymentMethod: cartLogic.paymentMethod,
    };
    setHeldCarts((prev: HeldCart[]) => [newHeldCart, ...prev]);
    cartLogic.clearCart();
    setSelectedCustomerId(null);
    setResetSignal((s: number) => s + 1);
    posSounds.playSuccess();
  }, [cartLogic, selectedCustomer, setHeldCarts]);

  const handleRestoreCart = (index: number) => {
    const cartToRestore = heldCarts[index];
    if (!cartToRestore) return;

    // If current cart is not empty, hold it first
    if (cartLogic.cart.length > 0) {
      handleHoldCart();
    }

    // Restore the suspended cart directly
    cartLogic.restoreCart(cartToRestore.cart, cartToRestore.paymentMethod);
    setSelectedCustomerId(cartToRestore.customer ? cartToRestore.customer.id : null);

    // Remove from held carts
    handleDeleteHeldCart(index);
    setIsHoldOpen(false);
  };

  const handleDeleteHeldCart = (index: number) => {
    setHeldCarts((prev: HeldCart[]) => prev.filter((_, i) => i !== index));
  };

  const cashierName = currentUser?.display_name || currentUser?.username || 'System';

  const handleConfirmSale = useCallback(
    async ({
      sendWhatsApp,
      addChangeToCredit,
    }: {
      sendWhatsApp: boolean;
      addChangeToCredit: boolean;
    }) => {
      if (cartLogic.paymentMethod === 'credit' && !selectedCustomer) {
        posSounds.playError();
        notify.warning('البيع الآجل يتطلب اختيار زبون.');
        return;
      }
      if (isSubmittingRef.current) return;
      isSubmittingRef.current = true;
      setIsSubmitting(true);

      if (isTrainingMode) {
        notify.success('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        posSounds.playSuccess();
        cartLogic.clearCart();
        setIsCheckoutOpen(false);
        setSelectedCustomerId(null);
        setResetSignal((s: number) => s + 1);
        setCartSessionId(uuid());
        isSubmittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      // إعداد البيانات للإرسال للسيرفر
      const now = Date.now();
      const newDocId = `DOC-${cartLogic.total < 0 ? 'RET' : 'SALE'}-${now}`;

      let advancePayment = cartLogic.cashReceived || 0;
      const isNetReturn = cartLogic.total < 0;
      const isDebtSettlement = cartLogic.total === 0 && advancePayment > 0;

      // Direct cash exact payment fix
      if (
        cartLogic.paymentMethod === 'cash' &&
        advancePayment === 0 &&
        cartLogic.total > 0 &&
        !isDebtSettlement
      ) {
        advancePayment = Math.abs(cartLogic.total);
      }

      // Call checkout math engine
      const mathResult = calculateCheckout({
        cartTotal: Math.abs(cartLogic.total), // Handle returns as positive for math, flip later
        amountPaid: advancePayment,
        hasCustomer: !!selectedCustomer,
        paymentMethod: cartLogic.paymentMethod,
        creditMarkupPct: cartLogic.creditMarkupPct * 100, // Pass as percentage 0-100
        customerDebt: selectedCustomer?.debt || 0,
        customerCreditBalance: selectedCustomer?.creditBalance || 0,
        isReturn: isNetReturn,
      });

      const finalAmount = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

      const usedCreditBalance = isNetReturn ? 0 : mathResult.usedCreditBalance;
      const newDebtFromSale = isNetReturn ? 0 : mathResult.newDebtFromSale;
      const surplusToCredit = isNetReturn ? Math.abs(finalAmount) : mathResult.surplusToCredit; // Return to credit

      const isCreditSale = !isNetReturn && cartLogic.paymentMethod === 'credit';
      let remainingTotal = mathResult.effectiveTotal;

      const newDoc = {
        id: newDocId,
        type: isDebtSettlement ? 'payment' : isNetReturn ? 'return' : 'sale',
        date: new Date(now).toISOString(),
        amount: isDebtSettlement ? advancePayment : finalAmount,
        cashier: cashierName,
        details: isDebtSettlement
          ? []
          : cartLogic.cart.map((item: CartItem, index: number, arr: CartItem[]) => {
              let lineTotal = 0;
              if (isCreditSale) {
                if (index === arr.length - 1) {
                  lineTotal = remainingTotal;
                } else {
                  lineTotal = roundMoney(
                    calcLine(item.price || item.sellPrice || 0, item.qty || 0) *
                      (1 + cartLogic.creditMarkupPct)
                  );
                  remainingTotal = subMoney(remainingTotal, lineTotal);
                }
              } else {
                lineTotal = calcLine(item.price || item.sellPrice || 0, Math.abs(item.qty || 0));
              }
              return {
                id: item.id,
                name: item.name,
                qty: item.qty, // native qty (can be negative)
                price: isCreditSale
                  ? roundMoney(lineTotal / Math.abs(item.qty || 1))
                  : item.price || item.sellPrice || 0,
                cost: item.buyPrice || 0,
              };
            }),
      };

      const entries = buildLedgerEntries({
        now,
        newDocId,
        isDebtSettlement,
        isNetReturn,
        advancePayment,
        paymentMethod: cartLogic.paymentMethod,
        addChangeToCredit,
        effectiveTotal: mathResult.effectiveTotal,
        newDebtFromSale,
        usedCreditBalance,
        surplusToCredit,
      });

      try {
        const idempotencyKey = cartSessionId;
        // Offline-first: ALWAYS queue the sale. The outbox processor sends it to the server.
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: {
            cart: cartLogic.cart.map((i: CartItem) => ({
              id: i.id,
              qty: i.qty,
              isWholesale: i.isWholesale,
              unitType: i.unitType,
              price: i.price,
            })),
            paymentMethod: cartLogic.paymentMethod,
            customerId: selectedCustomer?.id ?? null,
            amountPaid: advancePayment,
            idempotencyKey,
            clientTotal: Math.abs(cartLogic.total),
            globalDiscount: cartLogic.globalDiscount || 0,
            creditMarkupPct: cartLogic.creditMarkupPct * 100,
          },
          idempotencyKey,
        });

        // Optimistic UI update (documents + ledger)
        setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);
        setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);

        // Optimistic LOCAL stock decrement so an OFFLINE cashier sees stock drop immediately.
        // NOTE: authoritative reconciliation with the server (using updatedProducts when the
        // queue syncs) is implemented in Phase 4 — NOT here.
        const nextProducts = updateInventoryAfterSale(
          products,
          cartLogic.cart,
          cartLogic.isReturnMode
        ) as Product[];
        cartLogic.cart.forEach((item: CartItem) => {
          const p = nextProducts.find((p: Product) => p.id === item.id);
          if (p) upsertProduct(p);
        });

        if (selectedCustomer) {
          const updatedCustomer = calculateCustomerBalancesAfterSale(
            selectedCustomer,
            finalAmount,
            cartLogic.isReturnMode,
            newDebtFromSale,
            usedCreditBalance,
            surplusToCredit
          );
          setCustomers((prev: Customer[]) =>
            prev.map(c => (c.id === selectedCustomer.id ? updatedCustomer : c))
          );
        }

        posSounds.playSuccess();
        logger.debug('✅ Sale confirmed and saved locally.', { newDocId, total: cartLogic.total });

        if (sendWhatsApp) {
          let text = `*فاتورة سوبربوس - YounesPOS*\n\n`;
          cartLogic.cart.forEach((item: CartItem) => {
            text += `🔹 ${item.name}: ${item.qty} x ${formatDZD(item.price)}\n`;
          });

          text += `\n*🧾 المجموع:* ${formatDZD(finalAmount)}`;
          if (cartLogic.globalDiscount > 0)
            text += `\n*🎁 الخصم:* ${formatDZD(cartLogic.globalDiscount)}`;

          const isCredit = cartLogic.paymentMethod === 'credit';
          if (isCredit && selectedCustomer) {
            text += `\n*💳 الديون المتبقية:* ${formatDZD((selectedCustomer.debt || 0) + newDebtFromSale)}`;
          }

          text += `\n\nشكراً لتعاملكم معنا! 🤝`;

          if (navigator.share) {
            navigator
              .share({
                title: 'فاتورة مبيعات',
                text: text,
              })
              .catch(console.error);
          } else if (selectedCustomer && selectedCustomer.phone) {
            const formattedPhone = selectedCustomer.phone.replace(/^0/, '213');
            const url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
            window.open(url, '_blank');
          } else {
            notify.warning('لا يدعم جهازك ميزة المشاركة، ولا يوجد هاتف للزبون لإرسال واتساب.');
          }
        }

        cartLogic.clearCart();
        setSelectedCustomerId(null);
        cartLogic.setPaymentMethod('cash');
        setIsCheckoutOpen(false);
        setResetSignal((prev: number) => prev + 1);
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 2000);

        // Print the receipt!
        window.print();

        // Reset the cart session ID for the next checkout
        setCartSessionId(uuid());
      } catch (err: unknown) {
        posSounds.playError();
        logger.error('Failed to confirm sale:', err);
        notify.error('فشل إتمام العملية. حاول مرة أخرى.');
      } finally {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      cartLogic,
      selectedCustomer,
      upsertProduct,
      setCustomers,
      cartSessionId,
      cashierName,
      isTrainingMode,
      products,
      setDocuments,
      setLedger,
    ]
  );

  const cartLogicRef = useRef<
    | (ReturnType<typeof useCartLogic> & { handleUpdateQty: (id: string, qty: number) => void })
    | null
  >(null);
  const activeCartItemIdRef = useRef(activeCartItemId);
  const handleConfirmSaleRef = useRef(handleConfirmSale);
  const handleHoldCartRef = useRef(handleHoldCart);

  const handleUpdateQty = useCallback(
    (cartItemId: string, newQty: number) => {
      const item = cartLogic.cart.find((i: CartItem) => i.cartItemId === cartItemId);
      if (!item) return;

      if (!allowNegativeStock && newQty > item.qty && item.barcode !== '999999999') {
        const originalProduct = products.find((p: Product) => p.id === Number(item.id));
        if (originalProduct && newQty > originalProduct.shopStock) {
          posSounds.playError();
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
    handleHoldCartRef.current = handleHoldCart;
  }, [handleHoldCart]);

  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const currentCart = cartLogicRef.current?.cart || [];
      const activeId = activeCartItemIdRef.current;
      const getTargetItem = (): CartItem | null => {
        if (currentCart.length === 0) return null;
        return (
          currentCart.find((item: CartItem) => item.cartItemId === activeId) ??
          currentCart[0] ??
          null
        );
      };

      // 1. اختصارات الوظائف (F-Keys) تعمل دائماً حتى لو كان التركيز داخل مدخلات النص
      if (e.key === 'F1') {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty + 1);
          posSounds.playAdd();
        }
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty - 1);
          if (targetItem.qty - 1 <= 0) posSounds.playRemove();
          else posSounds.playAdd();
        }
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        if (isSubmittingRef.current) return;
        if (currentCart.length > 0) {
          if (cartLogicRef.current?.paymentMethod === 'cash') {
            handleConfirmSaleRef.current({ sendWhatsApp: false, addChangeToCredit: false });
          } else {
            setIsCheckoutOpen(true);
          }
        }
        return;
      }
      if (e.key === 'F6') {
        e.preventDefault();
        setIsHoldOpen(true);
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        setIsCashflowOpen(true);
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        handleHoldCartRef.current();
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        // F3: تبديل وضع الإرجاع
        cartLogicRef.current?.setIsReturnMode((prev: boolean) => !prev);
        posSounds.playRemove();
        return;
      }
      if (e.key === 'F10') {
        e.preventDefault();
        // F10: تقرير ختام الكاشير - طباعة سريعة
        const cart = cartLogicRef.current?.cart || [];
        if (
          cart.length > 0 &&
          !window.confirm('هناك مبيعات في السلة، هل تريد إغلاق الكاشير مع ترك السلة معلقة؟')
        )
          return;
        if (cart.length > 0) handleHoldCartRef.current();
        const printWin = window.open('', '_blank', 'width=320,height=600');
        if (printWin) {
          Promise.all([
            apiFetch<{ total: number; count: number; returns: number }>('/sales/today').catch(
              err => {
                logger.error('Failed to fetch server sales report:', err);
                return { total: 0, count: 0, returns: 0 };
              }
            ),
            db.outbox
              .toArray()
              .catch(err => {
                logger.error('Failed to fetch offline items:', err);
                return [];
              })
              .then(items =>
                items.filter(i => i.endpoint === '/api/checkout' || i.endpoint === '/checkout')
              ),
          ])
            .then(([serverData, outboxItems]) => {
              let offlineTotal = 0;
              let offlineCount = 0;
              let offlineReturns = 0;

              outboxItems.forEach(item => {
                const payload = item.payload as Record<string, unknown>;
                if (payload && typeof payload.clientTotal === 'number') {
                  if (payload.clientTotal > 0) {
                    offlineTotal += payload.clientTotal;
                    offlineCount += 1;
                  } else if (payload.clientTotal < 0) {
                    offlineReturns += 1;
                    // Usually we don't add negative to total if returns are counted separately,
                    // but depending on backend we might subtract it. Let's assume total is net sales.
                    offlineTotal += payload.clientTotal;
                  }
                }
              });

              const total = (serverData?.total || 0) + offlineTotal;
              const count = (serverData?.count || 0) + offlineCount;
              const returns = (serverData?.returns || 0) + offlineReturns;
              const avg = count > 0 ? Math.round(total / count) : 0;
              const now = new Date().toLocaleString('ar-DZ');
              printWin.document.write(`
                <html><head><title>تقرير ختام الكاشير</title>
                <style>
                  body { font-family: 'Tajawal', sans-serif; padding: 20px; direction: rtl; text-align: center; }
                  h2 { font-size: 18px; border-bottom: 2px dashed #ccc; padding-bottom: 10px; }
                  .row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; border-bottom: 1px dashed #eee; }
                  .total { font-size: 22px; font-weight: 900; color: #10b981; margin: 15px 0; }
                  .footer { margin-top: 20px; font-size: 12px; color: #888; }
                </style></head>
                <body>
                  <h2>📋 تقرير ختام الكاشير</h2>
                  <p style="color:#64748b;font-size:12px;">${escapeHtml(now)}</p>
                  <div class="row"><span>عدد الفواتير</span><strong>${escapeHtml(count)} ${offlineCount > 0 ? `(+${offlineCount} غير متزامن)` : ''}</strong></div>
                  <div class="row"><span>متوسط الفاتورة</span><strong>${escapeHtml(formatDZD(avg))}</strong></div>
                  <div class="row"><span>عمليات الإرجاع</span><strong>${escapeHtml(returns)}</strong></div>
                  <div class="total">إجمالي المبيعات: ${escapeHtml(formatDZD(total))}</div>
                  <div class="footer">تم الإغلاق بتاريخ: ${escapeHtml(now)}</div>
                </body></html>
              `);
              printWin.document.close();
              printWin.focus();
              printWin.print();
              setTimeout(() => printWin.close(), 500);
            })
            .catch(() => {
              printWin.close();
            });
        }
        return;
      }

      // Intercept + and - globally (including Numpad Add/Subtract)
      if (e.key === '+' || e.key === '-' || e.key === 'Add' || e.key === 'Subtract') {
        // If typing in another input (like client modal, custom prices, etc.) where target is not search, let it work normally
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
          if (e.target.id !== 'pos-product-search') {
            return;
          }
        }

        e.preventDefault();
        const targetItem = getTargetItem();
        if (targetItem) {
          const isAdd = e.key === '+' || e.key === 'Add';
          const newQty = isAdd ? targetItem.qty + 1 : targetItem.qty - 1;
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, newQty);
          if (!isAdd && newQty <= 0) posSounds.playRemove();
          else posSounds.playAdd();
        }
        return;
      }

      // 2. الاختصارات العامة الأخرى يتم تجاهلها إذا كان المستخدم يكتب في حقل إدخال نصي
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleOpenCustomerSelect = () => {
    setIsCustomerModalOpen(true);
  };

  const handleSelectCustomer = useCallback(
    (customer: Customer) => {
      setSelectedCustomerId(customer.id);
      cartLogic.setPaymentMethod('credit'); // تحويل الدفع لكريدي تلقائياً
      setIsCustomerModalOpen(false);
    },
    [cartLogic]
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
      <div className="fixed top-4 left-4 z-[9999]">
        <span
          data-testid="sync-indicator"
          style={{
            fontSize: 10,
            fontWeight: 800,
            padding: '4px 8px',
            borderRadius: 8,
            background: isOnline ? '#10b98115' : '#fef2f2',
            color: isOnline ? '#10b981' : '#ef4444',
            border: `1px solid ${isOnline ? '#10b98130' : '#fecaca'}`,
            whiteSpace: 'nowrap',
          }}
        >
          {isOnline
            ? pendingOps > 0
              ? `متصل (${pendingOps} معلّق)`
              : 'متصل (0 متزامن)'
            : `غير متصل (${pendingOps} معلّق)`}
        </span>
      </div>
      {showSuccessToast && (
        <div
          data-testid="sale-success"
          className="fixed top-4 left-1/2 transform -translate-x-1/2 z-[9999] bg-yellow-500 text-white font-bold px-6 py-3 rounded-xl shadow-lg flex items-center gap-2 animate-bounce"
        >
          <span>تم حفظ العملية محلياً — بانتظار المزامنة</span>
        </div>
      )}
      {/* ── الجسم الرئيسي (شبكة + سلة) ── */}
      <div className="flex flex-1 overflow-hidden">
        {/* ── شبكة المنتجات (تأخذ المساحة المتبقية) ── */}
        <div className="flex-1 flex flex-col overflow-hidden">
          <ProductGrid
            products={products}
            categories={categories}
            onProductSelect={handleProductSelect}
            allowNegativeStock={allowNegativeStock}
            resetSignal={resetSignal}
            cart={cartLogic.cart}
          />
        </div>
        {/* ── مقبض السحب والتمدد (Resizer Handle) ── */}
        <div
          onMouseDown={(e: React.MouseEvent<HTMLDivElement>) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          className={`w-1.5 flex-shrink-0 cursor-col-resize z-10 transition-colors hover:bg-blue-400/50 active:bg-blue-500/60 ${isDragging ? 'bg-blue-500/60' : 'bg-transparent'}`}
        />
        {/* ── لوحة السلة (عرض قابل للتعديل) ── */}
        <div
          className="flex-shrink-0 border-r border-slate-200/50 shadow-[-5px_0_30px_rgba(0,0,0,0.02)] flex flex-col"
          style={{ width: `${cartWidth}px` }}
        >
          <CartPanel
            cart={cartLogic.cart}
            total={cartLogic.total}
            itemCount={cartLogic.itemCount}
            updateQty={handleUpdateQty}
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
            onConfirmSale={() =>
              handleConfirmSale({ sendWhatsApp: false, addChangeToCredit: false })
            } // الدفع المباشر
            onOpenCheckout={() => setIsCheckoutOpen(true)}
            onOpenHold={handleHoldCart}
            onOpenCashflow={() => setIsCashflowOpen(true)}
            activeCartItemId={activeCartItemId}
            setActiveCartItemId={setActiveCartItemId}
            reorderCart={cartLogic.reorderCart}
          />
        </div>{' '}
        {/* end CartPanel wrapper */}
      </div>{' '}
      {/* end flex body */}
      {/* Modal - Checkout */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        isSubmitting={isSubmitting}
        onClose={() => setIsCheckoutOpen(false)}
        cart={cartLogic.cart}
        total={cartLogic.total}
        cashReceived={cartLogic.cashReceived}
        setCashReceived={cartLogic.setCashReceived}
        paymentMethod={cartLogic.paymentMethod}
        setPaymentMethod={cartLogic.setPaymentMethod}
        onConfirmSale={handleConfirmSale}
        hasCustomer={!!selectedCustomerId}
        selectedCustomer={selectedCustomer}
        customers={customers}
        setSelectedCustomerId={setSelectedCustomerId}
        creditMarkupPct={cartLogic.creditMarkupPct}
      />
      <CustomerSelectModal
        isOpen={isCustomerModalOpen}
        onClose={() => setIsCustomerModalOpen(false)}
        customers={customers}
        onSelectCustomer={handleSelectCustomer}
        onAddCustomer={handleAddCustomer}
      />
      <HoldCartModal
        isOpen={isHoldOpen}
        onClose={() => setIsHoldOpen(false)}
        heldCarts={heldCarts}
        onRestoreCart={handleRestoreCart}
        onDeleteCart={handleDeleteHeldCart}
      />
      <CashFlowModal
        isOpen={isCashflowOpen}
        onClose={() => setIsCashflowOpen(false)}
        onConfirm={handleCashFlowConfirm}
      />
    </div>
  );
}
