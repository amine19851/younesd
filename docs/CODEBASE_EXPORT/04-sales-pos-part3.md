

===== FILE: src/modules/Sales/POS/components/QuickEditProductModal.tsx (232 lines) =====
```typescript
import React, { useState } from 'react';
import { X, Save, Plus, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { Product } from '../../../../shared/types';

interface QuickEditProductModalProps {
  product: Product;
  onClose: () => void;
  onSave: (updatedProduct: Product) => void;
}

export const QuickEditProductModal: React.FC<QuickEditProductModalProps> = ({
  product,
  onClose,
  onSave,
}) => {
  const [formData, setFormData] = useState({
    name: product.name,
    sellPrice: product.sellPrice,
    buyPrice: product.buyPrice,
    barcode: product.barcode,
    additionalBarcodes: product.metadata?.additionalBarcodes || [],
  });

  const [newBarcode, setNewBarcode] = useState('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: name.includes('Price') ? parseFloat(value) || 0 : value,
    }));
  };

  const handleAddBarcode = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && newBarcode.trim() !== '') {
      e.preventDefault();
      if (
        !formData.additionalBarcodes.includes(newBarcode.trim()) &&
        formData.barcode !== newBarcode.trim()
      ) {
        setFormData(prev => ({
          ...prev,
          additionalBarcodes: [...prev.additionalBarcodes, newBarcode.trim()],
        }));
      }
      setNewBarcode('');
    }
  };

  const removeBarcode = (barcodeToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      additionalBarcodes: prev.additionalBarcodes.filter((b: string) => b !== barcodeToRemove),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const updatedMetadata = {
      ...product.metadata,
      additionalBarcodes: formData.additionalBarcodes,
    };

    const updatedProduct = {
      ...product,
      name: formData.name,
      sellPrice: formData.sellPrice,
      buyPrice: formData.buyPrice,
      barcode: formData.barcode,
      metadata: updatedMetadata,
    };

    onSave(updatedProduct);
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-5 py-4 border-b flex justify-between items-center bg-slate-50">
            <h2 className="text-lg font-bold text-slate-800">التعديل السريع: {product.name}</h2>
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-200 rounded-full transition-colors"
            >
              <X className="w-5 h-5 text-slate-500" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 overflow-y-auto max-h-[60vh]">
            <form id="quick-edit-form" onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اسم المنتج</label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    سعر الشراء (دج)
                  </label>
                  <input
                    type="number"
                    name="buyPrice"
                    value={formData.buyPrice}
                    onChange={handleChange}
                    className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                    min="0"
                    step="0.01"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    سعر البيع (دج)
                  </label>
                  <input
                    type="number"
                    name="sellPrice"
                    value={formData.sellPrice}
                    onChange={handleChange}
                    className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                    min="0"
                    step="0.01"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  الباركود الأساسي
                </label>
                <input
                  type="text"
                  name="barcode"
                  value={formData.barcode}
                  onChange={handleChange}
                  className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  باركودات إضافية (اختياري)
                </label>
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={newBarcode}
                    onChange={e => setNewBarcode(e.target.value)}
                    onKeyDown={handleAddBarcode}
                    placeholder="امسح الباركود الإضافي واضغط Enter"
                    className="flex-1 border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleAddBarcode({ key: 'Enter', preventDefault: () => {} } as unknown)
                    }
                    className="bg-indigo-50 text-indigo-600 p-2 rounded-xl hover:bg-indigo-100"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </div>

                {formData.additionalBarcodes.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {formData.additionalBarcodes.map((b: string, index: number) => (
                      <div
                        key={index}
                        className="flex items-center gap-1 bg-slate-100 border px-2 py-1 rounded-lg text-xs font-mono"
                      >
                        <span>{b}</span>
                        <button
                          type="button"
                          onClick={() => removeBarcode(b)}
                          className="text-red-500 hover:text-red-700 ml-1"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </form>
          </div>

          {/* Footer */}
          <div className="px-5 py-4 border-t bg-slate-50 flex gap-3">
            <button
              type="submit"
              form="quick-edit-form"
              className="flex-1 bg-indigo-600 text-white font-bold py-2.5 rounded-xl hover:bg-indigo-700 transition-colors flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" />
              حفظ التعديلات
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-white border font-bold text-slate-700 py-2.5 rounded-xl hover:bg-slate-50 transition-colors"
            >
              إلغاء
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

```


===== FILE: src/modules/Sales/POS/hooks/useCartLogic.ts (176 lines) =====
```typescript
import { logger } from '../../../../shared/utils/logger';
import { useState, useEffect, useMemo, useCallback } from 'react';
export type PriceMode = 'retail' | 'wholesale';
export type PaymentMethod = 'cash' | 'credit';
import type { Product, CartItem } from '../../../../shared/types';
import { calculateCartTotals } from '../../../../core/financial/cartMath';
import { CartLineSchema } from '../../../../schemas/zodSchemas';
import { useStore } from '../../../../store/useStore';
import { uuid } from '../../../../lib/uuid';

/** Coerce all numeric fields on a cart item so toCents() never sees non-finite */
function sanitizeCartItem(raw: CartItem): CartItem {
  const parsed = CartLineSchema.safeParse(raw);
  const safe = parsed.success ? parsed.data : { ...raw, price: 0, buyPrice: 0, qty: 0 };
  return { ...raw, ...safe } as CartItem;
}

const CART_STORAGE_KEY = 'younespos_cart';

export const useCartLogic = () => {
  const settings = useStore(state => state.settings);
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      const parsed: CartItem[] = saved ? JSON.parse(saved) : [];
      return parsed.map(sanitizeCartItem);
    } catch {
      return [];
    }
  });
  const [globalDiscount, setGlobalDiscount] = useState(0);
  const [isReturnMode, setIsReturnMode] = useState(false);
  const [cashReceived, setCashReceived] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const creditMarkupPct = (settings.creditMarkupPct || 0) / 100;

  useEffect(() => {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  }, [cart]);

  const addToCart = useCallback(
    (product: Product, qty: number = 1, isScale: boolean = false, customPrice?: number) => {
      setCart(prev => {
        const actualQty = isReturnMode ? -qty : qty;
        const isDivers = product.barcode === '999999999';
        if (isDivers || isScale)
          return [
            sanitizeCartItem({
              ...product,
              cartItemId: `tmp_${uuid()}`,
              qty: actualQty,
              price: customPrice ?? product.sellPrice,
              isScale,
              isWholesale: false,
            } as CartItem),
            ...prev,
          ];

        const existingItemIndex = prev.findIndex(item => item.id === product.id);

        if (existingItemIndex >= 0) {
          const updated = [...prev];
          const newQty = updated[existingItemIndex].qty + actualQty;
          if (newQty === 0) {
            return updated.filter((_, i) => i !== existingItemIndex);
          }
          updated[existingItemIndex] = {
            ...updated[existingItemIndex],
            qty: newQty,
          };
          return updated;
        }
        return [
          sanitizeCartItem({
            ...product,
            cartItemId: `tmp_${uuid()}`,
            qty: actualQty,
            price: product.sellPrice,
            isWholesale: false,
          } as CartItem),
          ...prev,
        ];
      });
      // Optional: User requested "يجب عند النقر على زر الارجاع واتمام العملية يرجع الى لوضع العادي"
      // The reset of isReturnMode will be handled during checkout, or they meant they want to disable it right after adding?
      // "اتمام العملية" means completing the whole checkout operation. So clearCart will handle it.
    },
    [isReturnMode]
  );

  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const removeFromCart = useCallback((cartItemId: string) => {
    setCart(prev => prev.filter(item => item.cartItemId !== cartItemId));
  }, []);

  const updateQty = useCallback((cartItemId: string, newQty: number) => {
    // eslint-disable-next-line react-hooks/immutability
    if (newQty === 0) {
      removeFromCart(cartItemId);
      return;
    }
    setCart(prev =>
      prev.map(item => (item.cartItemId === cartItemId ? { ...item, qty: newQty } : item))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggleItemPriceMode = useCallback((cartItemId: string) => {
    setCart(prev =>
      prev.map(item => {
        if (item.cartItemId === cartItemId) {
          const newIsWholesale = !item.isWholesale;
          return {
            ...item,
            isWholesale: newIsWholesale,
            price: newIsWholesale ? item.wholesalePrice || item.sellPrice : item.sellPrice,
          };
        }
        return item;
      })
    );
  }, []);
  const clearCart = useCallback(() => {
    setCart([]);
    setGlobalDiscount(0);
    setCashReceived(0);
    setIsReturnMode(false);
    setPaymentMethod('cash');
  }, []);
  const restoreCart = useCallback((restoredCart: CartItem[], method?: PaymentMethod) => {
    setCart(restoredCart);
    if (method) setPaymentMethod(method);
  }, []);
  const reorderCart = useCallback((newCart: CartItem[]) => {
    setCart(newCart);
  }, []);

  const { subtotal, total, itemCount, changeDue, appliedDiscount } = useMemo(() => {
    return calculateCartTotals(cart, globalDiscount, isReturnMode, cashReceived, paymentMethod);
  }, [cart, globalDiscount, isReturnMode, cashReceived, paymentMethod]);

  // Broadcast to Customer Display
  useEffect(() => {
    try {
      const bc = new BroadcastChannel('pos_cart_channel');
      bc.postMessage({ cart, total, isReturnMode, discount: appliedDiscount });
      bc.close();
    } catch (e) {
      logger.warn('BroadcastChannel error', e);
    }
  }, [cart, total, isReturnMode, appliedDiscount]);

  return {
    cart,
    globalDiscount: appliedDiscount,
    itemCount,
    toggleItemPriceMode,
    isReturnMode,
    cashReceived,
    paymentMethod,
    creditMarkupPct,
    setGlobalDiscount,
    setIsReturnMode,
    setCashReceived,
    setPaymentMethod,
    addToCart,
    updateQty,
    removeFromCart,
    clearCart,
    restoreCart,
    reorderCart,
    subtotal,
    total,
    changeDue,
  };
};

```


===== FILE: src/modules/Sales/POS/index.tsx (831 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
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
import { CartPanel } from './components/CartPanel';
import { ProductGrid } from './components/ProductGrid';
import { CheckoutModal } from './components/CheckoutModal';
import { CustomerSelectModal } from './components/CustomerSelectModal';
import { HoldCartModal } from './components/HoldCartModal';
import { CashFlowModal } from './components/CashFlowModal';
import { useStore } from '../../../store/useStore';
import { posSounds } from '../../../utils/audioUtils';
import { buildLedgerEntries } from '../../../core/financial/ledgerBuilder';
import { lineTotal as calcLine, roundMoney, subMoney } from '../../../core/financial/money';
import { db } from '../../../db/database';
import { CustomersAPI, getApiBase } from '../../../api/client';
import { enqueue } from '../../../db/outbox';
import { ReturnsScreen } from '../../Returns/components/ReturnsScreen';
import { useServerConnection } from '../../../hooks/useServerConnection';

import { uuid } from '../../../lib/uuid';

// eslint-disable-next-line unused-imports/no-unused-vars
export default function POSModule({
  lang = 'ar',
  allowNegativeStock = false,
}: {
  lang?: 'ar' | 'fr';
  allowNegativeStock?: boolean;
}) {
  const cartLogic = useCartLogic();
  const products = useStore(state => state.products);
  const upsertProduct = useStore(state => state.upsertProduct);
  const customers = useStore(state => state.customers);
  const setCustomers = useStore(state => state.setCustomers);
  const heldCarts = useStore(state => state.heldCarts);
  const setHeldCarts = useStore(state => state.setHeldCarts);
  const setLedger = useStore(state => state.setLedger);
  const setDocuments = useStore(state => state.setDocuments);
  const currentUser = useStore(state => state.currentUser);
  const isTrainingMode = useStore(state => state.isTrainingMode);
  // eslint-disable-next-line unused-imports/no-unused-vars
  const toggleTrainingMode = useStore(state => state.toggleTrainingMode);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find((c: Customer) => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isHoldOpen, setIsHoldOpen] = useState(false);
  const [isCashflowOpen, setIsCashflowOpen] = useState(false);
  const [isReturnsOpen, setIsReturnsOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const { isOnline, pendingOps } = useServerConnection();

  const [activeCartItemId, setActiveCartItemId] = useState<string | null>(null);
  const lastCartItemIdRef = useRef<string | null>(null);

  // Sync activeCartItemId with cart changes
  useEffect(() => {
    if (cartLogic.cart.length > 0) {
      const currentFirstId = cartLogic.cart[0].cartItemId;
      // If a new item was prepended to the cart, make it the active item
      if (lastCartItemIdRef.current !== currentFirstId) {
        setActiveCartItemId(currentFirstId);
        lastCartItemIdRef.current = currentFirstId;
      } else {
        // If the currently active item was deleted/removed from the cart, default to first item
        const exists = cartLogic.cart.some(item => item.cartItemId === activeCartItemId);
        if (!exists) {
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
      setCartWidth(prev => {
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
    setResetSignal(s => s + 1);
    posSounds.playSuccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartLogic.cart, cartLogic.paymentMethod, selectedCustomer, setHeldCarts, cartLogic]);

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
        alert('البيع الآجل يتطلب اختيار زبون.');
        return;
      }

      if (isTrainingMode) {
        alert('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        posSounds.playSuccess();
        cartLogic.clearCart();
        setIsCheckoutOpen(false);
        setSelectedCustomerId(null);
        setResetSignal(s => s + 1);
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
        cashier: currentUser?.name || 'System',
        details: isDebtSettlement
          ? []
          : cartLogic.cart.map((item, index, arr) => {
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
        const idempotencyKey = uuid();
        // Offline-first: ALWAYS queue the sale. The outbox processor sends it to the server.
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: {
            cart: cartLogic.cart.map(i => ({
              id: i.id,
              qty: i.qty,
              isWholesale: i.isWholesale,
              unitType: i.unitType,
            })),
            paymentMethod: cartLogic.paymentMethod,
            customerId: selectedCustomer?.id ?? null,
            amountPaid: advancePayment,
            idempotencyKey,
            clientTotal: Math.abs(cartLogic.total),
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
        cartLogic.cart.forEach(item => {
          const p = nextProducts.find(p => p.id === item.id);
          if (p) upsertProduct(p);
        });

        if (selectedCustomer) {
          // eslint-disable-next-line unused-imports/no-unused-vars
          const isCredit = cartLogic.paymentMethod === 'credit';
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
        logger.debug('✅ Sale Confirmed & Synced!', { newDocId, total: cartLogic.total });

        if (sendWhatsApp) {
          let text = `*فاتورة سوبربوس - YounesPOS*\n\n`;
          cartLogic.cart.forEach(item => {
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
            alert('لا يدعم جهازك ميزة المشاركة، ولا يوجد هاتف للزبون لإرسال واتساب.');
          }
        }

        cartLogic.clearCart();
        setSelectedCustomerId(null);
        cartLogic.setPaymentMethod('cash');
        setIsCheckoutOpen(false);
        setResetSignal(s => s + 1);
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 3000);
      } catch (err) {
        logger.error('❌ Error confirming sale:', err);
        posSounds.playError();
        alert('حدث خطأ أثناء الاتصال بالخادم. لم يتم حفظ العملية!');
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [cartLogic, selectedCustomer, upsertProduct, setCustomers, isTrainingMode]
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
      const item = cartLogic.cart.find(i => i.cartItemId === cartItemId);
      if (!item) return;

      if (!allowNegativeStock && newQty > item.qty && item.barcode !== '999999999') {
        const originalProduct = products.find(p => p.id === Number(item.id));
        if (originalProduct && newQty > originalProduct.shopStock) {
          posSounds.playError();
          return;
        }
      }

      cartLogic.updateQty(cartItemId, newQty);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [allowNegativeStock, cartLogic.cart, products, cartLogic.updateQty]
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
    const handleKeyDown = (e: KeyboardEvent) => {
      const currentCart = cartLogicRef.current?.cart || [];
      const activeId = activeCartItemIdRef.current;

      // 1. اختصارات الوظائف (F-Keys) تعمل دائماً حتى لو كان التركيز داخل مدخلات النص
      if (e.key === 'F1') {
        e.preventDefault();
        if (currentCart.length > 0) {
          const targetItem =
            currentCart.find((item: CartItem) => item.cartItemId === activeId) || currentCart[0];
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty + 1);
          posSounds.playAdd();
        }
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        if (currentCart.length > 0) {
          const targetItem =
            currentCart.find((item: CartItem) => item.cartItemId === activeId) || currentCart[0];
          cartLogicRef.current?.handleUpdateQty(targetItem.cartItemId, targetItem.qty - 1);
          if (targetItem.qty - 1 <= 0) posSounds.playRemove();
          else posSounds.playAdd();
        }
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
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
          fetch(`${getApiBase()}/sales/today`)
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
              const total = d?.total || 0;
              const count = d?.count || 0;
              const returns = d?.returns || 0;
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
                  <p style="color:#64748b;font-size:12px;">${now}</p>
                  <div class="row"><span>عدد الفواتير</span><strong>${count}</strong></div>
                  <div class="row"><span>متوسط الفاتورة</span><strong>${formatDZD(avg)}</strong></div>
                  <div class="row"><span>عمليات الإرجاع</span><strong>${returns}</strong></div>
                  <div class="total">إجمالي المبيعات: ${formatDZD(total)}</div>
                  <div class="footer">تم الإغلاق بتاريخ: ${now}</div>
                  <script>window.onload=()=>{window.print();setTimeout(()=>window.close(),500)}</script>
                </body></html>
              `);
              printWin.document.close();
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
        if (currentCart.length > 0) {
          const targetItem =
            currentCart.find((item: CartItem) => item.cartItemId === activeId) || currentCart[0];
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

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handleSelectCustomer = (customer: Customer) => {
    setSelectedCustomerId(customer.id);
    cartLogic.setPaymentMethod('credit'); // تحويل الدفع لكريدي تلقائياً
    setIsCustomerModalOpen(false);
  };

  const handleCashFlowConfirm = useCallback(
    async (amount: number, reason: string, type: 'in' | 'out') => {
      if (isTrainingMode) {
        alert('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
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
          },
        });

        await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
        await setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);

        posSounds.playSuccess();
        alert('تم تسجيل حركة الصندوق بنجاح!');
      } catch (err) {
        logger.error('❌ Error recording cashflow:', err);
        posSounds.playError();
        alert('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
      }
    },
    [setLedger, setDocuments, isTrainingMode]
  );

  const handleAddCustomer = useCallback(
    async (newCust: Omit<Customer, 'id'>) => {
      try {
        const result = await CustomersAPI.create(newCust);
        if (result.success && result.customer) {
          await setCustomers((prev: Customer[]) => {
            if (prev.some(c => c.id === result.customer.id)) return prev;
            return [...prev, result.customer];
          });
          await db.customers.put(result.customer);
          handleSelectCustomer(result.customer);
          posSounds.playSuccess();
        } else {
          throw new Error('فشل تسجيل الزبون في السيرفر');
        }
      } catch (err) {
        logger.error('❌ Error adding customer:', err);
        posSounds.playError();
        alert('حدث خطأ أثناء حفظ الزبون في قاعدة البيانات بالسيرفر!');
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
      const existingItem = cartLogic.cart.find(i => i.id === product.id);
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
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [allowNegativeStock, cartLogic.addToCart, cartLogic.cart]
  );

  return (
    <div
      data-testid="pos-screen"
      className={`flex flex-col h-full w-full ${isDragging ? 'select-none cursor-col-resize' : ''}`}
      dir="rtl"
      style={{ fontFamily: "'Tajawal','Cairo','Inter',system-ui,sans-serif" }}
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
          className="fixed top-4 left-1/2 transform -translate-x-1/2 z-[9999] bg-green-500 text-white font-bold px-6 py-3 rounded-xl shadow-lg flex items-center gap-2 animate-bounce"
        >
          <span>تمت العملية بنجاح!</span>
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
          onMouseDown={e => {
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
            toggleItemPriceMode={cartLogic.toggleItemPriceMode}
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
            setIsReturnMode={cartLogic.setIsReturnMode}
            onConfirmSale={() =>
              handleConfirmSale({ sendWhatsApp: false, addChangeToCredit: false })
            } // الدفع المباشر
            onOpenCheckout={() => setIsCheckoutOpen(true)}
            onOpenHold={handleHoldCart}
            onOpenCashflow={() => setIsCashflowOpen(true)}
            onOpenReturns={() => setIsReturnsOpen(true)}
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
      <ReturnsScreen isOpen={isReturnsOpen} onClose={() => setIsReturnsOpen(false)} />
    </div>
  );
}

```
