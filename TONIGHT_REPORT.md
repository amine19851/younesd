🔴 لا يوجد أسرار مكشوفة في سجل .env (0 نتائج من git log).

## Typecheck Ratchet

COV_* يؤثر بشكل مباشر على exit code إذا كان الانخفاض أكبر من التسامح (Tolerance) أو الارتفاع ملحوظاً، كما يتضح من الكود:

```javascript
if (actual + tol < base - 0.0001) {
  console.log('RATCHET_REGRESSION...');
  exitCode = 1;
}
```

## تنظيف الأعمدة المالية القديمة

- `documents_missing_cents`: 0
- `ledger_missing_cents`: 0

## بيانات جاهزة لمانيفست الصباح

`sql
-- 0004_suppliers_purchases.sql
-- Table definitions for Suppliers, Purchase Orders, and Supplier Invoices
-- This migration brings backend persistence for Phase 3 (ERP features)

CREATE TABLE IF NOT EXISTS suppliers (
id TEXT PRIMARY KEY,
name TEXT NOT NULL,
company TEXT,
phone TEXT,
email TEXT,
address TEXT,
tax_id TEXT,
status TEXT DEFAULT 'active',
balanceCents INTEGER DEFAULT 0,
created_at TEXT DEFAULT (datetime('now')),
updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchase_orders (
id TEXT PRIMARY KEY,
supplierId TEXT NOT NULL,
date TEXT NOT NULL,
status TEXT DEFAULT 'pending',
totalAmountCents INTEGER DEFAULT 0,
expectedDelivery TEXT,
notes TEXT,
created_at TEXT DEFAULT (datetime('now')),
updated_at TEXT DEFAULT (datetime('now')),
FOREIGN KEY(supplierId) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS supplier_invoices (
id TEXT PRIMARY KEY,
supplierId TEXT NOT NULL,
purchaseOrderId TEXT,
date TEXT NOT NULL,
status TEXT DEFAULT 'unpaid',
totalAmountCents INTEGER NOT NULL,
paidAmountCents INTEGER DEFAULT 0,
dueAmountCents INTEGER NOT NULL,
ocr_raw_text TEXT,
notes TEXT,
created_at TEXT DEFAULT (datetime('now')),
updated_at TEXT DEFAULT (datetime('now')),
FOREIGN KEY(supplierId) REFERENCES suppliers(id),
FOREIGN KEY(purchaseOrderId) REFERENCES purchase_orders(id)
);

-- Triggers for auto-updating updated_at
CREATE TRIGGER IF NOT EXISTS trigger_update_suppliers_time
AFTER UPDATE ON suppliers
BEGIN
UPDATE suppliers SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_purchase_orders_time
AFTER UPDATE ON purchase_orders
BEGIN
UPDATE purchase_orders SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trigger_update_supplier_invoices_time
AFTER UPDATE ON supplier_invoices
BEGIN
UPDATE supplier_invoices SET updated_at = datetime('now') WHERE id = NEW.id;
END;

`

`sql
﻿-- 0009_update_suppliers_schema.sql
-- Adds missing columns to the suppliers table for the new Suppliers Page feature

ALTER TABLE suppliers ADD COLUMN category TEXT DEFAULT 'مواد غذائية عامة';
ALTER TABLE suppliers ADD COLUMN creditLimitCents INTEGER DEFAULT 50000000;
ALTER TABLE suppliers ADD COLUMN communicationMethod TEXT DEFAULT 'هاتف';
ALTER TABLE suppliers ADD COLUMN driverName TEXT;
ALTER TABLE suppliers ADD COLUMN paymentTerms TEXT;
ALTER TABLE suppliers ADD COLUMN internalNotes TEXT;
ALTER TABLE suppliers ADD COLUMN isArchived INTEGER DEFAULT 0;

`

`	sx
// ProCartPanel V2 — enterprise-grade Cart Panel for SuperPOS
// STRICT RULE: All monetary values are INTEGER CENTS.
// Never perform floating point math on money — every multiplication uses
// the `toInt` helper below to guarantee integer-only arithmetic.
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
UserPlus,
UserCog,
RotateCcw,
X,
ShoppingCart,
Trash2,
Plus,
Minus,
Banknote,
Clock,
PauseCircle,
Wallet,
Tag,
Flame,
DollarSign,
AlertCircle,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZDPlain } from '../../../../shared/utils/format';
import type { Customer, CartItem } from '../../../../shared/types';

// ---------------------------------------------------------------------------
// Money-safety: guarantees integer before any arithmetic on cents values
// ---------------------------------------------------------------------------
const toInt = (n: number | undefined | null): number => Math.round(n ?? 0);

// Color generator for item avatars
const avatarColor = (name: string): string => {
const palette = [
'bg-rose-500',
'bg-blue-500',
'bg-emerald-500',
'bg-amber-500',
'bg-violet-500',
'bg-pink-500',
'bg-indigo-500',
'bg-teal-500',
'bg-orange-500',
];
let h = 0;
for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
return palette[Math.abs(h) % palette.length] ?? 'bg-slate-500';
};

// ---------------------------------------------------------------------------
// Props Interface — DO NOT REMOVE ANY FIELD (backward compatibility)
// ---------------------------------------------------------------------------
interface CartPanelProps {
cart: CartItem[];
total: number; // cents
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
globalDiscount: number; // cents
setGlobalDiscount: (val: number) => void;
activeCartItemId: string | null;
setActiveCartItemId: (id: string | null) => void;
onOpenCashflow: () => void;
reorderCart: (cart: CartItem[]) => void;
isReturnMode: boolean;
}

// ---------------------------------------------------------------------------
// ProCartPanel Component
// ---------------------------------------------------------------------------
export const CartPanel: React.FC<CartPanelProps> = ({
cart,
total,
itemCount,
updateQty,
updatePrice,
removeFromCart,
selectedCustomer,
onClearCustomer,
onOpenCustomerSelect,
paymentMethod: _paymentMethod,
setPaymentMethod,
onConfirmSale,
onOpenCheckout,
onOpenHold,
clearCart,
globalDiscount,
setGlobalDiscount,
activeCartItemId,
setActiveCartItemId,
onOpenCashflow,
reorderCart: _reorderCart,
isReturnMode,
}) => {
// UI-only state for numpad modals
const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
const [qtyEditItem, setQtyEditItem] = useState<CartItem | null>(null);
const [priceEditItem, setPriceEditItem] = useState<CartItem | null>(null);

const isEmpty = cart.length === 0;

// Customer fields — all typed directly from the Customer interface
const custDebt = toInt(selectedCustomer?.debt ?? selectedCustomer?.currentDebt ?? 0);
const custCredit = toInt(selectedCustomer?.creditBalance ?? 0);
const custName = selectedCustomer?.name ?? '';
const custPhone = selectedCustomer?.phone ?? '';
const totalPieces = cart.reduce((s, it) => s + Math.abs(toInt(it.qty)), 0);

// ---------------------------------------------------------------------------
// Smart Pay Button Logic — adapts based on context
// ---------------------------------------------------------------------------
const renderPayZone = () => {
// Case 5: Return mode
if (isReturnMode) {
return (
<button
data-testid="checkout-btn"
disabled={isEmpty}
onClick={() => {
setPaymentMethod('cash');
onConfirmSale();
}}
className="w-full h-16 flex items-center justify-center gap-3 rounded-2xl font-black text-xl text-white bg-gradient-to-l from-red-600 to-rose-500 shadow-lg shadow-red-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-transform" >
<RotateCcw size={24} />
إتمام الإرجاع
</button>
);
}

    // Case 2: Customer has existing debt → direct to checkout modal
    if (selectedCustomer && custDebt > 0) {
      return (
        <div className="flex flex-col gap-2">
          <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center font-semibold">
            <AlertCircle size={12} className="inline ml-1" />
            الزبون مديون بـ {formatDZDPlain(custDebt)} دج — سيتم مراجعة الحساب عند الدفع
          </div>
          <button
            data-testid="checkout-btn"
            disabled={isEmpty}
            onClick={() => {
              setPaymentMethod('split');
              onOpenCheckout();
            }}
            className="w-full h-16 flex items-center justify-center gap-3 rounded-2xl font-black text-xl text-white bg-gradient-to-l from-violet-700 to-indigo-600 shadow-lg shadow-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-transform"
          >
            <Wallet size={24} />
            دفع مع مراجعة الحساب
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={isEmpty}
              onClick={onOpenHold}
              className="h-11 flex items-center justify-center gap-2 rounded-xl font-bold text-sm text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <PauseCircle size={16} />
              تعليق
            </button>
            <button
              disabled={isEmpty}
              onClick={onOpenCheckout}
              className="h-11 flex items-center justify-center gap-2 rounded-xl font-bold text-sm text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Wallet size={16} />
              خيارات الدفع
            </button>
          </div>
        </div>
      );
    }

    // Case 3 & 4: Customer selected (no debt OR has credit)
    if (selectedCustomer) {
      return (
        <div className="flex flex-col gap-2">
          {custCredit > 0 && (
            <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-center font-semibold">
              رصيد الزبون: {formatDZDPlain(custCredit)} دج — سيُطبَّق تلقائياً
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <button
              data-testid="checkout-btn"
              disabled={isEmpty}
              onClick={() => {
                setPaymentMethod('cash');
                onConfirmSale();
              }}
              className="h-16 flex flex-col items-center justify-center gap-1 rounded-2xl font-black text-sm text-white bg-gradient-to-b from-emerald-500 to-emerald-600 shadow-md shadow-emerald-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97] transition-transform"
            >
              <Banknote size={22} />
              نقد
            </button>
            <button
              disabled={isEmpty}
              onClick={() => {
                setPaymentMethod('credit');
                onConfirmSale();
              }}
              className="h-16 flex flex-col items-center justify-center gap-1 rounded-2xl font-black text-sm text-white bg-gradient-to-b from-rose-500 to-rose-600 shadow-md shadow-rose-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97] transition-transform"
            >
              <Clock size={22} />
              آجل
            </button>
            <button
              disabled={isEmpty}
              onClick={() => {
                setPaymentMethod('split');
                onOpenCheckout();
              }}
              className="h-16 flex flex-col items-center justify-center gap-1 rounded-2xl font-black text-sm text-white bg-gradient-to-b from-violet-500 to-violet-600 shadow-md shadow-violet-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97] transition-transform"
            >
              <Wallet size={22} />
              مختلط
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={isEmpty}
              onClick={onOpenHold}
              className="h-10 flex items-center justify-center gap-1.5 rounded-xl font-bold text-sm text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 disabled:opacity-40 transition-colors"
            >
              <PauseCircle size={15} />
              تعليق
            </button>
            <button
              disabled={isEmpty}
              onClick={onOpenCheckout}
              className="h-10 flex items-center justify-center gap-1.5 rounded-xl font-bold text-sm text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-40 transition-colors"
            >
              <Wallet size={15} />
              خيارات أخرى
            </button>
          </div>
        </div>
      );
    }

    // Case 1: No customer — simple cash pay + secondary options
    return (
      <div className="flex flex-col gap-2">
        <button
          data-testid="checkout-btn"
          disabled={isEmpty}
          onClick={() => {
            setPaymentMethod('cash');
            onConfirmSale();
          }}
          className="w-full h-16 flex items-center justify-center gap-3 rounded-2xl font-black text-xl text-white bg-gradient-to-l from-emerald-600 to-emerald-500 shadow-lg shadow-emerald-500/30 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-transform"
        >
          <Banknote size={26} />
          دفع نقداً
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            disabled={isEmpty}
            onClick={onOpenHold}
            className="h-11 flex items-center justify-center gap-2 rounded-xl font-bold text-sm text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <PauseCircle size={16} />
            تعليق
          </button>
          <button
            disabled={isEmpty}
            onClick={() => {
              setPaymentMethod('split');
              onOpenCheckout();
            }}
            className="h-11 flex items-center justify-center gap-2 rounded-xl font-bold text-sm text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Wallet size={16} />
            خيارات الدفع
          </button>
        </div>
      </div>
    );

};

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
return (
<div className="flex flex-col h-full bg-slate-50" dir="rtl">
{/* ── Zone 1: Customer Bar ───────────────────────────────────── _/}
<div className="bg-white border-b border-slate-200 p-3 shrink-0 space-y-2">
{/_ Return mode banner */}
{isReturnMode && (
<motion.div
initial={{ opacity: 0, y: -8 }}
animate={{ opacity: 1, y: 0 }}
className="rounded-lg bg-red-600 text-white text-center py-1.5 text-sm font-black tracking-wide" >
⚠️ وضع الإرجاع نشط
</motion.div>
)}

        {!selectedCustomer ? (
          <div className="flex gap-2">
            <button
              onClick={onOpenCustomerSelect}
              className="flex-1 flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl py-2.5 text-sm font-semibold text-slate-500 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50 transition-all"
            >
              <UserPlus size={17} />
              إضافة زبون
            </button>
            <button
              onClick={onOpenCheckout}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-4 text-sm font-bold transition-all border ${
                isReturnMode
                  ? 'bg-red-600 text-white border-red-600 shadow-md'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-red-50 hover:text-red-600 hover:border-red-200'
              }`}
            >
              <RotateCcw size={16} />
              إرجاع
            </button>
          </div>
        ) : (
          <div className="rounded-xl bg-gradient-to-l from-blue-700 to-blue-500 p-3 text-white shadow-md">
            {/* Customer info row */}
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-white/25 flex items-center justify-center text-xl font-black shrink-0 shadow-inner">
                {custName.charAt(0).toUpperCase() || '?'}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-black text-base leading-tight truncate">{custName}</div>
                {custPhone && <div className="text-xs text-blue-200 mt-0.5">{custPhone}</div>}
              </div>
            </div>

            {/* Debt / credit badges */}
            <div className="flex flex-wrap gap-1.5 mt-2">
              {custDebt > 0 && (
                <span className="inline-flex items-center gap-1 bg-red-500 text-white text-xs font-bold px-2.5 py-1 rounded-full">
                  <AlertCircle size={11} />
                  ديون: {formatDZDPlain(custDebt)} دج
                </span>
              )}
              {custCredit > 0 && (
                <span className="inline-flex items-center gap-1 bg-emerald-400 text-white text-xs font-bold px-2.5 py-1 rounded-full">
                  <DollarSign size={11} />
                  رصيد: {formatDZDPlain(custCredit)} دج
                </span>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex gap-2 mt-2.5">
              <button
                onClick={onOpenCustomerSelect}
                className="flex-1 flex items-center justify-center gap-1.5 bg-white/20 hover:bg-white/30 rounded-lg py-1.5 text-xs font-bold transition-colors"
              >
                <UserCog size={14} />
                تغيير الزبون
              </button>
              <button
                onClick={onClearCustomer}
                className="flex items-center justify-center gap-1.5 bg-white/20 hover:bg-red-500/80 rounded-lg py-1.5 px-3 text-xs font-bold transition-colors"
              >
                <X size={14} />
                إزالة
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Zone 2: Cart Items ─────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        <AnimatePresence initial={false}>
          {cart.map(item => {
            const itemQty = toInt(item.qty);
            const itemPrice = toInt(item.price);
            const lineTotal = itemPrice * itemQty; // both are integers → safe
            const isNegative = itemQty < 0;

            return (
              <motion.div
                data-testid="cart-line"
                key={item.cartItemId}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.92, height: 0 }}
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                onClick={() => setActiveCartItemId(item.cartItemId)}
                className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all shadow-sm ${
                  activeCartItemId === item.cartItemId
                    ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400'
                    : isNegative
                      ? 'bg-red-50 border-red-200'
                      : 'bg-white border-slate-200 hover:border-emerald-300'
                }`}
              >
                {/* Color avatar */}
                <div
                  className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center text-white font-black text-base shadow-sm ${avatarColor(item.name ?? '')}`}
                >
                  {(item.name ?? '?').charAt(0)}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-800 text-sm truncate">{item.name}</span>
                    {isNegative && (
                      <span className="text-xs font-bold text-red-600 bg-red-100 px-1.5 py-0.5 rounded shrink-0">
                        إرجاع
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setPriceEditItem(item);
                      }}
                      className="font-semibold hover:text-emerald-600 hover:underline transition-colors"
                    >
                      {formatDZDPlain(itemPrice)}
                    </button>
                    <span className="text-slate-300">×</span>
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setQtyEditItem(item);
                      }}
                      className="font-bold text-slate-700 hover:text-emerald-600 hover:underline transition-colors"
                    >
                      {Math.abs(itemQty)}
                    </button>
                  </div>
                </div>

                {/* Total + controls */}
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <div
                    className={`font-black text-base ${isNegative ? 'text-red-600' : 'text-slate-800'}`}
                  >
                    {formatDZDPlain(Math.abs(lineTotal))}
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        if (Math.abs(itemQty) <= 1) removeFromCart(item.cartItemId);
                        else updateQty(item.cartItemId, itemQty - (isNegative ? -1 : 1));
                      }}
                      className="w-8 h-8 flex items-center justify-center rounded-md bg-white shadow-sm text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    >
                      {Math.abs(itemQty) <= 1 ? <Trash2 size={15} /> : <Minus size={15} />}
                    </button>
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        updateQty(item.cartItemId, itemQty + (isNegative ? -1 : 1));
                      }}
                      className="w-8 h-8 flex items-center justify-center rounded-md bg-white shadow-sm text-slate-600 hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {isEmpty && (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3 py-12">
            <ShoppingCart size={56} className="opacity-20" />
            <p className="font-semibold text-slate-400">السلة فارغة</p>
            <p className="text-xs text-slate-300">أضف منتجات من القائمة</p>
          </div>
        )}
      </div>

      {/* ── Zone 3: Total Summary ─────────────────────────────────── */}
      <div className="bg-white border-t border-slate-200 px-4 pt-4 pb-3 shrink-0">
        {/* Discount row */}
        {globalDiscount > 0 ? (
          <div className="flex items-center justify-between mb-2 bg-green-50 border border-green-200 rounded-xl px-3 py-1.5">
            <span className="text-sm font-bold text-green-700 flex items-center gap-1">
              <Tag size={14} />
              خصم مطبق
            </span>
            <div className="flex items-center gap-2">
              <span className="text-sm font-black text-green-700">
                -{formatDZDPlain(globalDiscount)} دج
              </span>
              <button
                onClick={() => setGlobalDiscount(0)}
                className="text-green-500 hover:text-rose-500 transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setDiscountNumpadOpen(true)}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-indigo-600 transition-colors mb-2 px-1"
          >
            <Tag size={13} />
            إضافة خصم
          </button>
        )}

        {/* Stats row */}
        <div className="flex justify-between text-xs text-slate-500 mb-1 px-1">
          <span>{itemCount} صنف</span>
          <span>{totalPieces} قطعة</span>
        </div>

        {/* Big total */}
        <div className="text-center py-2">
          <div className="text-xs font-semibold text-slate-500 mb-1 tracking-wide uppercase">
            {isReturnMode ? 'المبلغ المسترد' : 'الإجمالي الواجب الدفع'}
          </div>
          <div
            className={`text-4xl font-black tracking-tight ${isReturnMode ? 'text-red-600' : 'text-emerald-600'}`}
          >
            {formatDZDPlain(Math.abs(total))}
            <span className="text-xl font-bold ml-1 text-slate-400">دج</span>
          </div>
        </div>
      </div>

      {/* ── Zone 4: Smart Pay Button ──────────────────────────────── */}
      <div className="bg-white px-3 pt-1 pb-3 shrink-0">{renderPayZone()}</div>

      {/* ── Zone 5: Quick Actions ─────────────────────────────────── */}
      <div className="bg-slate-100 border-t border-slate-200 px-3 py-2 flex gap-2 shrink-0">
        <button
          onClick={clearCart}
          disabled={isEmpty}
          className="flex-1 flex items-center justify-center gap-1.5 text-xs font-bold text-rose-500 hover:text-rose-700 hover:bg-rose-50 py-2 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Trash2 size={14} />
          إفراغ السلة
        </button>
        <div className="w-px bg-slate-300" />
        <button
          onClick={onOpenCashflow}
          className="flex-1 flex items-center justify-center gap-1.5 text-xs font-bold text-blue-500 hover:text-blue-700 hover:bg-blue-50 py-2 rounded-lg transition-colors"
        >
          <Flame size={14} />
          تدفق النقد
        </button>
      </div>

      {/* ── Modals ────────────────────────────────────────────────── */}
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
            updatePrice(priceEditItem.cartItemId, toInt(val * 100));
            setPriceEditItem(null);
          }}
        />
      )}
    </div>

);
};

export default CartPanel;

`
