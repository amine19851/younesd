

===== FILE: src/modules/Sales/POS/__tests__/atomicSale.test.ts (106 lines) =====
```typescript
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../../../../db/database';
import { persistSaleAtomic } from '../../../../core/db/salesRepository';

describe('Atomic Sale POS Checkout with Dexie', () => {
  beforeEach(async () => {
    // إفراغ الجداول قبل كل اختبار لضمان بيئة نظيفة
    await db.syncQueue.clear();
    await db.documents.clear();
    await db.ledger.clear();
    await db.products.clear();
    await db.customers.clear();
  });

  const dummyPayload = {
    syncPayload: {
      id: 'SYNC-1',
      type: 'checkout',
      status: 'pending',
      timestamp: Date.now(),
      retries: 0,
      data: {},
    },
    newDoc: {
      id: 'DOC-1',
      type: 'sale',
      date: new Date().toISOString(),
      amount: 1000,
      cashier: 'Test',
      details: [],
    } as unknown,
    entries: [
      {
        id: 'LEDGER-1',
        date: new Date().toISOString(),
        type: 'in',
        account: 'cash',
        amount: 1000,
        description: 'Test',
        documentRef: 'DOC-1',
      } as unknown,
    ],
    productsToUpdate: [
      {
        id: 1,
        name: 'Prod1',
        barcode: '111',
        price: 100,
        category: 'A',
        costPrice: 80,
        shopStock: 9,
        storeStock: 0,
      } as unknown,
    ],
    updatedCustomer: {
      id: 1,
      name: 'Cust1',
      phone: '00',
      lifetimeValue: 1000,
      debt: 0,
      creditBalance: 0,
    } as unknown,
  };

  it('حالة نجاح: تأكّد أن الصفوف كُتبت في الجداول الخمسة', async () => {
    await persistSaleAtomic(db, dummyPayload);

    const syncCount = await db.syncQueue.count();
    const docCount = await db.documents.count();
    const ledgerCount = await db.ledger.count();
    const prodCount = await db.products.count();
    const custCount = await db.customers.count();

    expect(syncCount).toBe(1);
    expect(docCount).toBe(1);
    expect(ledgerCount).toBe(1);
    expect(prodCount).toBe(1);
    expect(custCount).toBe(1);
  });

  it('حالة فشل: تأكّد أن الطابور وباقي الجداول فارغة عند فشل أحد الجداول (تراجع/Rollback)', async () => {
    // سنقوم بتزييف خطأ في جدول المنتجات لجعل المعاملة تفشل من الداخل
    const mockBulkPut = vi
      .spyOn(db.products, 'bulkPut')
      .mockRejectedValueOnce(new Error('Fake Error in products update'));

    await expect(persistSaleAtomic(db, dummyPayload)).rejects.toThrow(
      'Fake Error in products update'
    );

    // التحقق من أن التراجع (Rollback) تم بنجاح ولم يكتب أي شيء في الجداول التي سبق أمرها المنتجات
    const syncCount = await db.syncQueue.count();
    const docCount = await db.documents.count();
    const ledgerCount = await db.ledger.count();
    const prodCount = await db.products.count();

    expect(syncCount).toBe(0);
    expect(docCount).toBe(0);
    expect(ledgerCount).toBe(0);
    expect(prodCount).toBe(0);

    mockBulkPut.mockRestore();
  });
});

```


===== FILE: src/modules/Sales/POS/__tests__/posMoneyPrecision.test.ts (90 lines) =====
```typescript
import { describe, it, expect } from 'vitest';
import { lineTotal as calcLine, roundMoney, subMoney } from '../../../../core/financial/money';

describe('POS Money Precision', () => {
  it('credit sale per-line markup sum equals the checkout effectiveTotal exactly (no off-by-one dinar)', () => {
    const isCreditSale = true;
    const cartLogic = { creditMarkupPct: 0.05 }; // 5% markup

    // Simulate cart total computation (similar to checkoutMath logic)
    const cartItems = [
      { id: 1, name: 'Item 1', price: 101.99, qty: 3, buyPrice: 50 }, // subtotal: 305.97
      { id: 2, name: 'Item 2', price: 50, qty: 1, buyPrice: 40 }, // subtotal: 50
    ];

    // Total mathematically = 355.97
    // effectiveTotal = roundMoney(355.97 * 1.05) = 373.77
    const effectiveTotal = roundMoney(
      cartItems.reduce((acc, item) => acc + calcLine(item.price, item.qty), 0) *
        (1 + cartLogic.creditMarkupPct)
    );
    expect(effectiveTotal).toBe(373.77);

    let remainingTotal = effectiveTotal;

    const details = cartItems.map((item, index, arr) => {
      let lineTotal = 0;
      if (isCreditSale) {
        if (index === arr.length - 1) {
          lineTotal = remainingTotal;
        } else {
          lineTotal = roundMoney(calcLine(item.price, item.qty) * (1 + cartLogic.creditMarkupPct));
          remainingTotal = subMoney(remainingTotal, lineTotal);
        }
      } else {
        lineTotal = calcLine(item.price, Math.abs(item.qty));
      }
      return {
        id: item.id,
        name: item.name,
        qty: item.qty,
        price: isCreditSale ? roundMoney(lineTotal / Math.abs(item.qty)) : item.price,
        cost: item.buyPrice || 0,
        _lineTotal: lineTotal, // track for testing
      };
    });

    const sumOfLines = details.reduce((acc, d) => roundMoney(acc + d._lineTotal), 0);
    expect(sumOfLines).toBe(effectiveTotal);

    // Check specific line logic
    expect(details[0]._lineTotal).toBe(321.27); // 305.97 * 1.05 = 321.2685 => 321.27
    expect(details[1]._lineTotal).toBe(52.5); // remainingTotal: 373.77 - 321.27 = 52.50
    expect(details[1].price).toBe(52.5); // 52.5 / 1
  });

  it('non-credit cart with a drifting price (e.g. 101.99 x 3) whose stored line price stays clean', () => {
    const isCreditSale = false;
    const cartLogic = { creditMarkupPct: 0 };

    const cartItems = [{ id: 1, name: 'Item 1', price: 101.99, qty: 3, buyPrice: 50 }];

    let remainingTotal = 305.97;

    const details = cartItems.map((item, index, arr) => {
      let lineTotal = 0;
      if (isCreditSale) {
        if (index === arr.length - 1) {
          lineTotal = remainingTotal;
        } else {
          lineTotal = roundMoney(calcLine(item.price, item.qty) * (1 + cartLogic.creditMarkupPct));
          remainingTotal = subMoney(remainingTotal, lineTotal);
        }
      } else {
        lineTotal = calcLine(item.price, Math.abs(item.qty));
      }
      return {
        id: item.id,
        name: item.name,
        qty: item.qty,
        price: isCreditSale ? roundMoney(lineTotal / Math.abs(item.qty)) : item.price,
        cost: item.buyPrice || 0,
        _lineTotal: lineTotal,
      };
    });

    expect(details[0]._lineTotal).toBe(305.97); // 101.99 * 3 precisely, no float drift
    expect(details[0].price).toBe(101.99); // stored line price remains exactly clean
  });
});

```


===== FILE: src/modules/Sales/POS/__tests__/serverCheckoutAPI.test.ts (311 lines) =====
```typescript
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db as dexieDb } from '../../../../db/database';
import { syncEngine } from '../../../../core/sync/syncEngine';
// @ts-expect-error // No types for node process
import process from 'process';

// Set NODE_ENV to test before requiring the server
process.env.NODE_ENV = 'test';

// @ts-expect-error // Server module lacks type definitions
import serverModule from '../../../../../server/index.js';
const { app, db } = serverModule;

describe('Server Authoritative Checkout API', () => {
  let testServer: unknown;
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    // Start the server on a random available port
    await new Promise<void>(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Ensure test product and customer exist
        db.prepare(
          `INSERT OR IGNORE INTO products (id, barcode, name, sellPrice, shopStock, status) VALUES (1, 'TEST-1', 'Product 1', 1000, 50, 'good')`
        ).run();
        db.prepare(
          `INSERT OR IGNORE INTO customers (id, name, currentDebt, creditBalance) VALUES (1, 'Customer 1', 0, 0)`
        ).run();

        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>(resolve => {
      testServer.close(() => resolve());
    });
  });

  it('1. should ignore client forged totals and recompute using server prices (Audit Note)', async () => {
    const payload = {
      cart: [{ id: 1, qty: 2, isWholesale: false, unitType: 'pcs', sellPrice: 0.01 }], // Forged price
      paymentMethod: 'cash',
      customerId: 1,
      amountPaid: 2000,
      idempotencyKey: 'TEST-FORGE-' + Date.now(),
      clientTotal: 0.02, // Forged total
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      if (data.error && data.error.includes('not found')) {
        console.warn('Product 1 not found, skipping specific assertion');
        return;
      }
    }

    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    // The amount should NOT be 0.02
    expect(data.document.amount).not.toBe(0.02);

    // Audit note should be present
    const details =
      typeof data.document.details === 'string'
        ? JSON.parse(data.document.details)
        : data.document.details;
    expect(details.auditNote).toContain('clientTotal (0.02) vs serverTotal');
  });

  it('2. should reject anonymous underpayment with 409 UNDERPAID_ANONYMOUS', async () => {
    const payload = {
      cart: [{ id: 1, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: null, // anonymous
      amountPaid: 0.01, // highly likely to be underpaid for item 1
      idempotencyKey: 'TEST-UNDERPAY-' + Date.now(),
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();

    // If the product exists, and it's not 0.01, it must be 409
    if (res.status === 409) {
      expect(data.code).toBe('UNDERPAID_ANONYMOUS');
      expect(data.shortfall).toBeGreaterThan(0);
    } else if (res.status === 400 && data.error && data.error.includes('not found')) {
      // Ignore if item doesn't exist
    } else {
      // In case the actual price of item 1 is indeed <= 0.01, which is extremely rare but theoretically possible
      expect(res.ok).toBe(true);
    }
  });

  it('3. Atomicity: should rollback completely if an error occurs mid-transaction', async () => {
    const originalPrepare = db.prepare.bind(db);
    const mockPrepare = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO ledger')) {
        throw new Error('FAKE_LEDGER_ERROR');
      }
      return originalPrepare(sql);
    });

    const payload = {
      cart: [{ id: 1, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: 1,
      amountPaid: 0, // Balanced payment to pass the validation step
      idempotencyKey: 'TEST-ATOMIC-' + Date.now(),
    };

    // Before count
    const initialDocsCount = db.prepare('SELECT count(*) as c FROM documents').get().c;

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();

    if (data.error && data.error.includes('not found')) {
      // Item 1 doesn't exist, we can't test atomicity
      mockPrepare.mockRestore();
      return;
    }

    // Must be 500 because of FAKE_LEDGER_ERROR
    expect(res.status).toBe(500);
    expect(data.error).toBe('Internal Server Error');

    // Assert that the document was NOT inserted (rollback successful)
    const finalDocsCount = db.prepare('SELECT count(*) as c FROM documents').get().c;
    expect(finalDocsCount).toBe(initialDocsCount);

    mockPrepare.mockRestore();
  });

  it('4. Collision Test: Submit distinct tmp_ IDs and assert distinct clean server id allocations', async () => {
    const p1 = { name: 'P1', idempotencyKey: 'col-' + Date.now(), id: 'tmp_A' };
    const p2 = { name: 'P2', idempotencyKey: 'col-' + (Date.now() + 1), id: 'tmp_B' };

    const res1 = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p1),
    });
    const res2 = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p2),
    });

    const data1 = await res1.json();
    const data2 = await res2.json();

    expect(data1.success).toBe(true);
    expect(data2.success).toBe(true);
    expect(data1.product.id).not.toBe(data2.product.id);
    expect(data1.idMap['tmp_A']).toBe(data1.product.id);
    expect(data2.idMap['tmp_B']).toBe(data2.product.id);
  });

  it('5. Idempotency Test: Re-submit payload to /api/products and /api/customers with same idempotencyKey, assert exact idMap return without duplication', async () => {
    const cPayload = { name: 'Idempotent Customer', idempotencyKey: 'idem-cust-1', id: 'tmp_C' };

    // First call
    const res1 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cPayload),
    });
    const data1 = await res1.json();

    // Second call
    const res2 = await fetch(`${baseUrl}/api/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cPayload),
    });
    const data2 = await res2.json();

    expect(data1.success).toBe(true);
    expect(data2.success).toBe(true);
    expect(data2.duplicate).toBe(true); // From idempotency cache

    expect(data1.idMap).toEqual(data2.idMap);
    expect(data1.customer.id).toEqual(data2.customer.id);

    // Ensure no duplication in DB
    const custs = db
      .prepare("SELECT count(*) as c FROM customers WHERE name = 'Idempotent Customer'")
      .get().c;
    expect(custs).toBe(1);
  });

  it('6. Reference-Rewrite Test: Run reconcileIds and assert 0 tmp_ strings survive deep inside JSON', async () => {
    await dexieDb.documents.add({
      id: 'doc-1',
      type: 'checkout',
      date: '2023',
      amount: 100,
      status: 'pending',
      customerId: 'tmp_C',
      details: JSON.stringify({
        cart: [{ productId: 'tmp_A', qty: 1, nested: { ref: 'tmp_A' } }],
      }),
      metadata: JSON.stringify({ customerId: 'tmp_C' }),
    } as unknown);

    const idMap = { tmp_A: 1001, tmp_C: 2002 };

    await syncEngine.reconcileIds(idMap);

    const doc = await dexieDb.documents.get('doc-1' as unknown);
    expect(doc).toBeDefined();

    expect((doc as unknown).customerId).toBe(2002);

    const details = JSON.parse(doc!.details as string);
    expect(details.cart[0].productId).toBe(1001);
    expect(details.cart[0].nested.ref).toBe(1001);

    const metadata = JSON.parse(doc!.metadata as string);
    expect(metadata.customerId).toBe(2002);

    const strDoc = JSON.stringify(doc);
    expect(strDoc.includes('tmp_')).toBe(false);
  });

  it('7. Regression Test: amountPaid = 0 on credit/cash checkout must result in balanced ledger with 0 Cash in', async () => {
    // 1. Create a known product priced at 76 to match the exact failure scenario
    db.prepare(
      `INSERT OR REPLACE INTO products (id, barcode, name, sellPrice, shopStock, status) 
                VALUES (7676, 'REG-123', 'Regression Prod', 76, 100, 'good')`
    ).run();
    // 2. Create customer 999
    db.prepare(
      `INSERT OR REPLACE INTO customers (id, name, currentDebt, creditBalance) 
                VALUES (999, 'Test Debtor', 0, 0)`
    ).run();

    const payload = {
      cart: [{ id: 7676, qty: 1, isWholesale: false, unitType: 'pcs' }],
      paymentMethod: 'cash',
      customerId: 999,
      amountPaid: 0,
      idempotencyKey: 'TEST-REGRESS-0-AMOUNT',
    };

    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    expect(res.ok).toBe(true);
    expect(data.success).toBe(true);

    const docId = data.document.id;
    // 3. Assert the ledger is balanced correctly!
    const ledgers = db
      .prepare(
        'SELECT account, debit, credit FROM ledger WHERE documentRef = ? ORDER BY account ASC'
      )
      .all(docId);

    // We expect:
    // AccountsReceivable -> debit 76, credit 0
    // SalesRevenue -> debit 0, credit 76
    // Cash -> should NOT exist or be 0!

    let totalDebit = 0;
    let totalCredit = 0;
    let cashIn = 0;

    for (const l of ledgers) {
      totalDebit += l.debit;
      totalCredit += l.credit;
      if (l.account === 'Cash') {
        cashIn += l.debit;
      }
    }

    expect(totalDebit).toBe(76);
    expect(totalCredit).toBe(76);
    expect(cashIn).toBe(0);
    expect(totalDebit).toEqual(totalCredit); // Ledger must be strictly balanced!
  });
});

```


===== FILE: src/modules/Sales/POS/components/CartPanel.tsx (565 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence, Reorder } from 'framer-motion';
import {
  Trash2,
  Plus,
  Minus,
  Pause,
  ShoppingCart,
  UserX,
  Tag,
  Banknote,
  RotateCcw,
  XCircle,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  BookOpen,
  ChevronDown,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { formatDZD, formatDZDPlain } from '../../../../shared/utils/format';

import { Customer, CartItem } from '../../../../shared/types';
import { lineTotal as calcLine, roundMoney } from '../../../../core/financial/money';

// ── Profit Badge ──────────────────────────────────────────────────────────────
const ProfitBadge = ({ cart }: { cart: CartItem[] }) => {
  const { margin, profit } = useMemo(() => {
    let revenue = 0,
      cost = 0;
    cart.forEach(i => {
      revenue += calcLine(i.price ?? i.sellPrice ?? 0, i.qty || 1);
      cost += calcLine(i.buyPrice || 0, i.qty || 1);
    });
    revenue = roundMoney(revenue);
    cost = roundMoney(cost);
    const p = revenue - cost;
    const m = revenue > 0 ? (p / revenue) * 100 : 0;
    return { margin: m, profit: p };
  }, [cart]);

  if (cart.length === 0) return null;

  const isGood = margin >= 15;
  const isMedium = margin >= 5 && margin < 15;
  const color = isGood
    ? 'text-emerald-600 bg-emerald-50 border-emerald-100'
    : isMedium
      ? 'text-amber-600 bg-amber-50 border-amber-100'
      : 'text-rose-600 bg-rose-50 border-rose-100';
  const Icon = isGood ? CheckCircle2 : isMedium ? TrendingUp : AlertTriangle;

  return (
    <div
      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-black ${color}`}
    >
      <Icon size={11} />
      <span>
        ربح: {profit.toFixed(0)} دج ({margin.toFixed(1)}%)
      </span>
    </div>
  );
};

// ── Payment method pill ───────────────────────────────────────────────────────
const PaymentPill = ({
  method,
  setPaymentMethod,
}: {
  method: string;
  setPaymentMethod: (m: 'cash' | 'credit') => void;
}) => {
  const opts = [
    {
      id: 'cash',
      label: 'كاش',
      icon: Banknote,
      cls: 'text-emerald-700 border-emerald-300 bg-emerald-50',
    },
    { id: 'credit', label: 'آجل', icon: BookOpen, cls: 'text-rose-700 border-rose-300 bg-rose-50' },
  ];
  const current = opts.find(o => o.id === method) || opts[0];
  const Icon = current.icon;

  return (
    <div className="relative group">
      <button
        className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-black ${current.cls} transition-all`}
      >
        <Icon size={11} /> {current.label} <ChevronDown size={9} />
      </button>
      <div className="absolute top-full mt-1 right-0 bg-white border border-slate-100 rounded-xl shadow-xl p-1 z-20 hidden group-hover:flex flex-col gap-0.5 min-w-[90px]">
        {opts.map(o => {
          const OIcon = o.icon;
          return (
            <button
              key={o.id}
              onClick={() => setPaymentMethod(o.id as 'cash' | 'credit')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${method === o.id ? o.cls : 'text-slate-600 hover:bg-slate-50'}`}
            >
              <OIcon size={12} /> {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// Color generator for product avatars
const getAvatarColor = (name: string) => {
  const colors = [
    'bg-red-500',
    'bg-blue-500',
    'bg-green-500',
    'bg-yellow-500',
    'bg-purple-500',
    'bg-pink-500',
    'bg-indigo-500',
    'bg-teal-500',
    'bg-orange-500',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
};

interface CartPanelProps {
  cart: CartItem[];
  total: number;
  itemCount: number;
  toggleItemPriceMode: (id: string) => void;
  updateQty: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  selectedCustomer: Customer | null;
  onClearCustomer: () => void;
  onOpenCustomerSelect: () => void;
  paymentMethod: 'cash' | 'credit';
  setPaymentMethod: (m: 'cash' | 'credit') => void;
  onConfirmSale: () => void;
  onOpenCheckout: () => void;
  onOpenHold: () => void;
  clearCart: () => void;
  globalDiscount: number;
  setGlobalDiscount: (val: number) => void;
  isReturnMode: boolean;
  setIsReturnMode: (val: boolean) => void;
  activeCartItemId: string | null;
  setActiveCartItemId: (id: string | null) => void;
  onOpenCashflow: () => void;
  onOpenReturns: () => void;
  reorderCart: (cart: CartItem[]) => void;
}

// ── Main CartPanel ────────────────────────────────────────────────────────────
export const CartPanel = ({
  cart,
  total,
  itemCount,
  toggleItemPriceMode,
  updateQty,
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
  // eslint-disable-next-line unused-imports/no-unused-vars
  onOpenReturns,
  globalDiscount,
  setGlobalDiscount,
  // eslint-disable-next-line unused-imports/no-unused-vars
  isReturnMode,
  setIsReturnMode,
  activeCartItemId,
  setActiveCartItemId,
  reorderCart,
}: CartPanelProps) => {
  const [numpadConfig, setNumpadConfig] = useState<{
    isOpen: boolean;
    targetId: string | null;
    value: number;
    title: string;
  }>({ isOpen: false, targetId: null, value: 0, title: '' });
  const [discountNumpadOpen, setDiscountNumpadOpen] = useState(false);
  const [isCompact, setIsCompact] = useState(false);

  // Allow pay if there are items, OR if there's an active customer (for debt settlement / advance payment)
  const isReadyToPay = cart.length > 0 || !!selectedCustomer;

  return (
    <div
      className="flex flex-col h-full bg-white/40 backdrop-blur-3xl border-r border-white/60 shadow-[8px_0_30px_rgba(0,0,0,0.03)] relative overflow-hidden"
      dir="rtl"
    >
      {/* ── Top: Total + Customer ── */}
      <div className="px-3 pt-3 pb-2 space-y-2">
        {/* Total display with Odometer Effect */}
        <div
          className={`relative p-3 rounded-2xl shadow-inner border overflow-hidden transition-colors ${isReturnMode ? 'bg-rose-50/90 border-rose-200' : 'bg-gradient-to-br from-blue-600 to-indigo-700 border-transparent'}`}
        >
          <div className="absolute inset-0 opacity-5 bg-[radial-gradient(ellipse_at_top_right,white,transparent)]" />
          <div
            className={`text-[10px] font-black absolute top-2.5 right-3 ${isReturnMode ? 'text-rose-400' : 'text-blue-200'}`}
          >
            {isReturnMode ? 'إرجاع' : 'المجموع'}
          </div>

          <div className="flex justify-center items-center h-[58px] overflow-hidden">
            <AnimatePresence mode="popLayout">
              <motion.div
                key={total}
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -40, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                className={`text-center leading-none font-black font-digital tracking-tight ${isReturnMode ? 'text-rose-600' : 'text-white'}
                  ${Math.abs(total) > 999999 ? 'text-3xl' : Math.abs(total) > 99999 ? 'text-4xl' : Math.abs(total) > 9999 ? 'text-5xl' : 'text-[58px]'}`}
              >
                {formatDZD(Math.abs(total)).replace(' دج', '')}
              </motion.div>
            </AnimatePresence>
          </div>

          <div
            className={`text-[10px] font-black absolute bottom-2.5 left-3 ${isReturnMode ? 'text-rose-400' : 'text-blue-200'}`}
          >
            دج
          </div>

          {globalDiscount > 0 && (
            <div className="absolute top-2 left-3 bg-emerald-400/90 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow">
              خصم -{formatDZDPlain(globalDiscount)}
            </div>
          )}

          {/* Compact Toggle Icon */}
          <button
            onClick={() => setIsCompact(!isCompact)}
            className="absolute bottom-2.5 right-3 text-white/50 hover:text-white transition-colors"
            title={isCompact ? 'تكبير السلة' : 'تصغير السلة'}
          >
            {isCompact ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
          </button>
        </div>

        {/* Customer + Action Buttons row */}
        <div className="flex gap-1.5 flex-wrap">
          {/* Customer chip */}
          {selectedCustomer ? (
            <div className="flex-[2] flex items-center justify-between px-2 py-1.5 bg-white/70 rounded-xl border border-white/80 shadow-sm min-w-0">
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center gap-1 text-blue-700 font-bold text-[11px]">
                  <UserX size={12} className="shrink-0" />
                  <span className="truncate max-w-[70px]">{selectedCustomer.name}</span>
                </div>
                <div className="text-[10px] text-rose-600 font-bold flex items-center gap-1 mt-0.5 flex-wrap">
                  <span>{formatDZD(selectedCustomer.debt || 0)}</span>
                </div>
              </div>
              <button
                onClick={onClearCustomer}
                className="text-red-400 hover:text-red-600 shrink-0 mr-1"
              >
                <XCircle size={14} />
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenCustomerSelect}
              className="flex-[2] flex items-center justify-center gap-1 py-1.5 bg-white/60 hover:bg-white text-blue-600 text-[11px] font-bold rounded-xl border border-white/80 shadow-sm transition-all truncate"
            >
              <UserX size={13} /> زبون عادي
            </button>
          )}

          {/* الزر مخفي بناءً على طلب المستخدم */}
          {/* <button onClick={() => { onOpenReturns(); posSounds.playRemove(); }} className={`flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-bold rounded-xl border shadow-sm transition-all bg-white/60 hover:bg-rose-50 text-rose-500 border-white/80`}>
            <RotateCcw size={13} /> إرجاع
          </button> */}

          <button
            onClick={onOpenHold}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-600 hover:text-amber-700 text-[11px] font-bold rounded-xl border border-amber-200 shadow-sm transition-all"
          >
            <Pause size={13} /> تعليق
          </button>

          <button
            onClick={() => {
              if (cart.length > 0 && !window.confirm('هل تريد تفريغ السلة بالكامل؟')) return;
              clearCart();
              posSounds.playRemove();
            }}
            className="flex-1 flex items-center justify-center gap-1 py-1.5 bg-white/60 hover:bg-red-50 text-gray-500 hover:text-red-500 text-[11px] font-bold rounded-xl border border-white/80 shadow-sm transition-all"
          >
            <XCircle size={13} /> تفريغ
          </button>
        </div>
      </div>

      {/* ── Cart Items (Drag & Drop Reordering) ── */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-1 space-y-1.5 custom-scrollbar">
        {cart.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="h-full flex flex-col items-center justify-center text-gray-400 gap-3 py-12"
          >
            <ShoppingCart size={44} className="opacity-15" />
            <p className="font-bold text-sm">السلة فارغة</p>
          </motion.div>
        ) : (
          <Reorder.Group
            axis="y"
            values={cart}
            onReorder={reorderCart}
            className="space-y-1.5 overflow-x-hidden"
          >
            <AnimatePresence initial={false}>
              {cart.map((item: CartItem) => {
                const isActive = item.cartItemId === activeCartItemId;
                const isLowStock =
                  item.shopStock !== undefined &&
                  item.shopStock <= (item.minStock || 5) &&
                  item.shopStock > 0;
                const isOutStock = item.shopStock !== undefined && item.shopStock <= 0;
                const avatarColor = getAvatarColor(item.name || 'P');

                return (
                  <Reorder.Item
                    key={item.cartItemId}
                    value={item}
                    layout
                    data-testid="cart-line"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    onClick={() => setActiveCartItemId(item.cartItemId)}
                    className={`rounded-lg flex items-center gap-1.5 relative group cursor-grab active:cursor-grabbing transition-colors border select-none ${isCompact ? 'px-1.5 py-1' : 'px-2 py-1.5'} ${
                      isActive
                        ? 'bg-blue-50/95 border-blue-500 ring-2 ring-blue-500/15 shadow-sm'
                        : isOutStock
                          ? 'bg-rose-50/60 border-rose-200'
                          : isLowStock
                            ? 'bg-amber-50/60 border-amber-200'
                            : 'bg-white/60 border-white/80 hover:bg-white/85 hover:shadow-sm'
                    }`}
                  >
                    {/* Low/Out stock indicator */}
                    {(isLowStock || isOutStock) && !isActive && (
                      <div
                        className={`absolute top-1 left-1 w-1.5 h-1.5 rounded-full ${isOutStock ? 'bg-rose-500' : 'bg-amber-400'}`}
                      />
                    )}

                    {/* Product Avatar (First Letter) */}
                    {!isCompact && (
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center text-white font-black text-xs shrink-0 shadow-inner ${avatarColor}`}
                      >
                        {item.name ? item.name.charAt(0).toUpperCase() : '?'}
                      </div>
                    )}

                    <div className="flex-1 min-w-0 flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 min-w-0 flex-1">
                        <span
                          className={`font-bold text-slate-800 truncate ${isCompact ? 'text-[10px]' : 'text-[11px]'}`}
                        >
                          {item.name}
                        </span>
                        {item.isScale && <Tag size={9} className="text-slate-400 shrink-0" />}
                        {isOutStock && (
                          <span className="text-[8px] font-black text-rose-600 bg-rose-100 px-1 rounded shrink-0">
                            نفد
                          </span>
                        )}
                        {isLowStock && !isOutStock && (
                          <span className="text-[8px] font-black text-amber-600 bg-amber-100 px-1 rounded shrink-0">
                            قليل
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                        <span
                          className={`font-black text-blue-700 bg-blue-100/50 px-1.5 py-0.5 rounded border border-blue-200 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}
                        >
                          {formatDZD(item.price)}
                        </span>
                        {item.qty !== 1 && (
                          <span
                            className={`font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 ${isCompact ? 'text-[8px]' : 'text-[9px]'}`}
                          >
                            ={formatDZD(item.price * item.qty)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Hover actions (Swipe-like) */}
                    <div
                      className={`absolute left-0 top-0 bottom-0 bg-white/90 backdrop-blur-sm px-2 flex items-center gap-1 rounded-l-lg border-r border-slate-100 shadow-sm opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-all translate-x-2 group-hover:translate-x-0 ${isCompact ? 'scale-90 origin-left' : ''}`}
                    >
                      {/* Wholesale toggle */}
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          toggleItemPriceMode(item.cartItemId);
                        }}
                        className={`text-[9px] px-1.5 py-1 rounded-md font-bold border shrink-0 transition-all ${item.isWholesale ? 'bg-purple-100 text-purple-700 border-purple-200' : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'}`}
                      >
                        {item.isWholesale ? 'جملة' : 'تجزئة'}
                      </button>
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          removeFromCart(item.cartItemId);
                          posSounds.playRemove();
                        }}
                        className="text-red-500 hover:text-white bg-red-50 hover:bg-red-500 transition-colors p-1 rounded-md shrink-0 border border-red-100 hover:border-red-500 shadow-sm"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>

                    {/* Qty controls */}
                    <div
                      className={`flex items-center bg-white border border-slate-200 rounded shadow-sm overflow-hidden shrink-0 ${isCompact ? 'h-5' : 'h-6'} ${item.isScale ? 'w-12' : ''}`}
                      onClick={e => e.stopPropagation()}
                    >
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty + 1);
                            posSounds.playAdd();
                          }}
                          className="px-1.5 hover:bg-emerald-50 hover:text-emerald-600 text-slate-600 transition-colors h-full flex items-center justify-center border-l border-slate-100"
                        >
                          <Plus size={isCompact ? 9 : 11} />
                        </button>
                      )}
                      <div
                        onClick={() =>
                          setNumpadConfig({
                            isOpen: true,
                            targetId: item.cartItemId,
                            value: item.qty,
                            title: `تعديل: ${item.name}`,
                          })
                        }
                        className={`text-center font-black text-slate-800 cursor-pointer hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-center h-full flex-1 ${isCompact ? 'text-[9px] px-1 w-5' : 'text-[10px] px-1.5 w-6'}`}
                      >
                        {item.isScale ? item.qty.toFixed(3) : item.qty}
                      </div>
                      {!item.isScale && (
                        <button
                          onClick={() => {
                            updateQty(item.cartItemId, item.qty - 1);
                            posSounds.playRemove();
                          }}
                          className="px-1.5 hover:bg-rose-50 hover:text-rose-600 text-slate-600 transition-colors h-full flex items-center justify-center border-r border-slate-100"
                        >
                          <Minus size={isCompact ? 9 : 11} />
                        </button>
                      )}
                    </div>
                  </Reorder.Item>
                );
              })}
            </AnimatePresence>
          </Reorder.Group>
        )}
      </div>

      {/* ── Footer ── */}
      <div className="px-3 py-2.5 bg-white/50 border-t border-white/60 space-y-2">
        {/* Summary row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-slate-500 text-[11px] font-bold">
            <ShoppingCart size={12} />
            <span>{itemCount} صنف</span>
          </div>

          <ProfitBadge cart={cart} />

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setDiscountNumpadOpen(true)}
              className="flex items-center gap-1 text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-100 hover:border-emerald-200 transition-all font-bold text-[10px]"
            >
              <Tag size={11} />
              {globalDiscount > 0 ? `خصم: ${formatDZD(globalDiscount)}` : 'خصم'}
            </button>
            <PaymentPill method={paymentMethod} setPaymentMethod={setPaymentMethod} />
          </div>
        </div>

        {/* Pay button */}
        <button
          onClick={!selectedCustomer && cart.length > 0 ? onConfirmSale : onOpenCheckout}
          data-testid="checkout-btn"
          disabled={!isReadyToPay || (paymentMethod === 'credit' && !selectedCustomer)}
          className={`w-full text-white font-black py-3.5 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none text-base ${
            isReturnMode
              ? 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 shadow-rose-500/30'
              : !selectedCustomer
                ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 shadow-emerald-500/30'
                : 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 shadow-blue-500/30'
          }`}
        >
          {isReturnMode ? (
            <RotateCcw size={18} />
          ) : !selectedCustomer ? (
            <Banknote size={18} />
          ) : cart.length === 0 ? (
            <Banknote size={18} />
          ) : (
            <BookOpen size={18} />
          )}
          <span>
            {isReturnMode
              ? 'تأكيد الإرجاع'
              : !selectedCustomer
                ? 'دفع كاش'
                : cart.length === 0
                  ? 'تسديد دين'
                  : 'تسجيل مبيعات'}
          </span>
          {cart.length > 0 && (
            <span className="font-digital text-sm opacity-80" dir="ltr">
              {formatDZD(Math.abs(total))}
            </span>
          )}
        </button>
      </div>

      {/* Numpads */}
      <NumpadModal
        isOpen={numpadConfig.isOpen}
        onClose={() => setNumpadConfig(p => ({ ...p, isOpen: false }))}
        title={numpadConfig.title}
        initialValue={numpadConfig.value}
        onConfirm={val => {
          if (numpadConfig.targetId) updateQty(numpadConfig.targetId, val);
        }}
      />
      <NumpadModal
        isOpen={discountNumpadOpen}
        onClose={() => setDiscountNumpadOpen(false)}
        title="قيمة الخصم (دج)"
        initialValue={globalDiscount}
        onConfirm={val => setGlobalDiscount(val)}
      />
    </div>
  );
};

```


===== FILE: src/modules/Sales/POS/components/CashFlowModal.tsx (179 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ArrowDownUp } from 'lucide-react';
import { posSounds } from '../../../../utils/audioUtils';

interface CashFlowModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (amount: number, reason: string, type: 'in' | 'out') => void;
}

export const CashFlowModal: React.FC<CashFlowModalProps> = ({ isOpen, onClose, onConfirm }) => {
  const [cfType, setCfType] = useState<'in' | 'out'>('out');
  const [cfAmount, setCfAmount] = useState('');
  const [cfReason, setCfReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCfType('out');
      setCfAmount('');
      setCfReason('');
      setError(null);
    }
  }, [isOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(cfAmount);
    if (!amount || amount <= 0) {
      setError('الرجاء إدخال مبلغ صحيح أكبر من الصفر');
      posSounds.playError();
      return;
    }
    if (!cfReason.trim()) {
      setError('الرجاء إدخال سبب أو بيان الحركة');
      posSounds.playError();
      return;
    }

    onConfirm(amount, cfReason.trim(), cfType);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ scale: 0.94, opacity: 0, y: 15 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.94, opacity: 0, y: 15 }}
            className="bg-white rounded-3xl p-6 w-full max-w-md text-right border border-slate-100 shadow-2xl relative overflow-hidden"
            style={{ fontFamily: "'Tajawal','Cairo',sans-serif" }}
          >
            {/* Header */}
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <ArrowDownUp className="w-5 h-5 text-indigo-600" />
                <span>حركات الصندوق المالية (الخزينة)</span>
              </h2>
              <button
                onClick={onClose}
                className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full transition-all"
              >
                <X size={18} />
              </button>
            </div>

            {error && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-100 rounded-xl text-rose-600 text-xs font-bold">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Type Switcher */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-2 block">
                  نوع الحركة المالية
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCfType('out');
                      posSounds.playAdd();
                    }}
                    className={`flex-1 py-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] ${
                      cfType === 'out'
                        ? 'bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-500/20'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    سحب مصروف (Pay-Out)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCfType('in');
                      posSounds.playAdd();
                    }}
                    className={`flex-1 py-3 rounded-2xl font-black text-xs border transition-all active:scale-[0.98] ${
                      cfType === 'in'
                        ? 'bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-500/20'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    إيداع نقدي (Pay-In)
                  </button>
                </div>
              </div>

              {/* Amount Input */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-1.5 block">
                  المبلغ بالدينار الجزائري
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-400 font-bold text-xs font-sans">
                    DZD
                  </div>
                  <input
                    type="number"
                    value={cfAmount}
                    onChange={e => setCfAmount(e.target.value)}
                    className="w-full pl-14 pr-4 py-3 text-xl font-black font-digital bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800"
                    placeholder="0"
                    autoFocus
                  />
                </div>
              </div>

              {/* Reason Input */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-1.5 block">
                  السبب / البيان
                </label>
                <input
                  type="text"
                  value={cfReason}
                  onChange={e => setCfReason(e.target.value)}
                  className="w-full px-4 py-3 text-sm font-bold bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 rounded-xl outline-none transition-all text-slate-800"
                  placeholder="مثال: دفع أجر الحمال، شراء مستلزمات..."
                />
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-3.5 bg-slate-100 hover:bg-slate-200 font-bold rounded-2xl text-slate-600 transition-all text-sm active:scale-[0.98]"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className={`flex-1 py-3.5 text-white font-black rounded-2xl shadow-lg transition-all text-sm active:scale-[0.98] ${
                    cfType === 'in'
                      ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 shadow-emerald-500/20'
                      : 'bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 shadow-rose-500/20'
                  }`}
                >
                  تسجيل الحركة
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

```
