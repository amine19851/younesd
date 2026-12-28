/**
 * useCheckoutSubmit — اختبارات شاملة
 *
 * السيناريوهات المُغطاة:
 *  1. بيع نقدي بدون زبون (cash, no customer)
 *  2. بيع نقدي مع زبون وصرف متبقي (changeDue)
 *  3. بيع آجل (credit) يرفض بدون زبون
 *  4. بيع آجل مع زبون → ينشئ ديناً
 *  5. إرجاع (return) — total سالب
 *  6. وضع التدريب (isTrainingMode) لا يحفظ شيئاً
 *  7. تسوية دين (debtSettlement)
 *  8. بيع مع isSubmittingRef=true → يُهمل مباشرة
 *  9. دفع منقسم (split) مع زبون
 * 10. خطأ من enqueue (مثلاً INSUFFICIENT_STOCK)
 * 11. خطأ PRICE_BELOW_COST
 * 12. addChangeToCredit=true → رصيد دائن
 */

import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { useCheckoutSubmit } from '../useCheckoutSubmit';
import type { CartItem, Customer, Product } from '../../../../../shared/types';

/* ─── Mocks ─────────────────────────────────────────────────────────────── */

vi.mock('../../../../../shared/utils/audioUtils', () => ({
  posSounds: { playSuccess: vi.fn(), playError: vi.fn() },
}));

vi.mock('../../../../../shared/utils/logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../../../api/client', () => ({
  PosAPI: { checkout: vi.fn() },
}));

vi.mock('../../../../../lib/uuid', () => ({
  uuid: vi.fn(() => 'mock-uuid-123'),
}));

vi.mock('../../../../../core/hardware/printerService', () => ({
  printerService: {
    printReceipt: vi.fn().mockResolvedValue(undefined),
    openCashDrawer: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../../../../store/useStore', () => ({
  useStore: {
    getState: vi.fn(() => ({
      settings: { autoPrintInvoice: false, autoOpenDrawer: false },
    })),
  },
}));

/* ─── استيراد الوحدات المُستخدمة بعد الـ mock ─── */
import { enqueue } from '../../../../../db/outbox';
import { PosAPI } from '../../../../../api/client';
import { notify } from '../../../../../shared/notify';
import { posSounds } from '../../../../../shared/utils/audioUtils';

/* ─── بيانات الاختبار ─────────────────────────────────────────────────── */

const makeProduct = (overrides: Partial<Product> = {}): Product =>
  ({
    id: 1,
    name: 'كوفي',
    barcode: '123456',
    sellPrice: 200,
    buyPrice: 100,
    stock: 10,
    minStock: 2,
    category: 'مشروبات',
    unit: 'قطعة',
    ...overrides,
  }) as unknown as Product;

const makeCartItem = (overrides: Partial<CartItem> = {}): CartItem =>
  ({
    id: 1,
    name: 'كوفي',
    qty: 1,
    price: 200,
    sellPrice: 200,
    buyPrice: 100,
    stock: 10,
    barcode: '123456',
    ...overrides,
  }) as unknown as CartItem;

const makeCustomer = (overrides: Partial<Customer> = {}): Customer =>
  ({
    id: 10,
    name: 'أحمد',
    phone: '0555000111',
    debt: 0,
    creditBalance: 0,
    loyaltyPoints: 0,
    lifetimeValue: 0,
    ...overrides,
  }) as unknown as Customer;

/** بناء cartLogic مزيّف */
const makeCartLogic = (
  overrides: Record<string, unknown> = {}
): ReturnType<typeof import('../useCartLogic').useCartLogic> =>
  ({
    cart: [makeCartItem()],
    total: 200,
    cashReceived: 200,
    cardReceived: 0,
    paymentMethod: 'cash' as const,
    creditMarkupPct: 0,
    globalDiscount: 0,
    isReturnMode: false,
    clearCart: vi.fn(),
    setPaymentMethod: vi.fn(),
    ...overrides,
    // dummy methods غير مستخدمة في هذه الاختبارات
  }) as unknown as ReturnType<typeof import('../useCartLogic').useCartLogic>;

/** بناء Props الافتراضية */
function makeProps(
  overrides: Partial<Parameters<typeof useCheckoutSubmit>[0]> = {}
): Parameters<typeof useCheckoutSubmit>[0] {
  return {
    cartLogic: makeCartLogic(),
    selectedCustomer: null,
    products: [makeProduct()],
    isTrainingMode: false,
    cashierName: 'كاشير-1',
    cartSessionId: 'session-abc',
    isSubmittingRef: { current: false },
    setIsSubmitting: vi.fn(),
    setDocuments: vi.fn(),
    setLedger: vi.fn(),
    setCustomers: vi.fn(),
    upsertProduct: vi.fn(),
    setSelectedCustomerId: vi.fn(),
    setIsCheckoutOpen: vi.fn(),
    setResetSignal: vi.fn(),
    setCartSessionId: vi.fn(),
    setShowSuccessToast: vi.fn(),
    ...overrides,
  };
}

/* ─── مساعد تشغيل الـ hook ─────────────────────────────────────────────── */
async function runCheckout(
  props: Parameters<typeof useCheckoutSubmit>[0],
  args: { sendWhatsApp?: boolean; addChangeToCredit?: boolean; supervisorPin?: string } = {}
) {
  const { result } = renderHook(() => useCheckoutSubmit(props));
  await result.current({ sendWhatsApp: false, addChangeToCredit: false, ...args });
}

/* ═══════════════════════════════════════════════════════════════════════════
 * الاختبارات
 * ═══════════════════════════════════════════════════════════════════════════ */
describe('useCheckoutSubmit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // إعادة تعيين الـ notify و posSounds الـ mocks
  });

  /* ─── 1. بيع نقدي بدون زبون (متصل: PosAPI.checkout مباشر + رقم فاتورة الخادم) ─── */
  it('بيع نقدي بدون زبون: يستدعي PosAPI.checkout مباشرة عند الاتصال ويعتمد رقم الخادم ويعيد تعيين السلة', async () => {
    const setIsCheckoutOpen = vi.fn();
    const setShowSuccessToast = vi.fn();
    const setDocuments = vi.fn();
    vi.mocked(PosAPI.checkout).mockResolvedValueOnce({
      success: true,
      document: { id: 'DOC-SAL-AUTH-001' },
    });
    const props = makeProps({ setIsCheckoutOpen, setShowSuccessToast, setDocuments });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    expect(enqueue).not.toHaveBeenCalled();
    const payload = vi.mocked(PosAPI.checkout).mock.calls[0]![0];
    expect(payload.paymentMethod).toBe('cash');

    const docs = (setDocuments as Mock).mock.calls[0]![0]([]);
    expect(docs[0].id).toBe('DOC-SAL-AUTH-001');
    expect(docs[0].pendingSync).toBe(false);

    expect(props.cartLogic.clearCart).toHaveBeenCalledOnce();
    expect(setIsCheckoutOpen).toHaveBeenCalledWith(false);
    expect(setShowSuccessToast).toHaveBeenCalledWith(true);
    expect(posSounds.playSuccess).toHaveBeenCalledOnce();
  });

  /* ─── 1ب. بيع نقدي أوفلاين / انقطاع شبكة: يتراجع تلقائياً إلى Outbox ─── */
  it('بيع نقدي أوفلاين أو عند انقطاع الشبكة العابر: يتراجع إلى enqueue تلقائياً', async () => {
    vi.mocked(PosAPI.checkout).mockRejectedValueOnce(
      Object.assign(new Error('Network error'), { status: 0 })
    );
    const props = makeProps({ isOnline: true });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledOnce();
    const enqCall = (enqueue as Mock).mock.calls[0]![0];
    expect(enqCall.endpoint).toBe('/api/checkout');
    expect(enqCall.payload.paymentMethod).toBe('cash');
  });

  /* ─── 2. بيع نقدي مع زبون وصرف متبقي ─── */
  it('بيع نقدي مع زبون وصرف متبقي: يُطلق notify.success بمبلغ الصرف', async () => {
    const customer = makeCustomer();
    const cartLogic = makeCartLogic({ cashReceived: 300, total: 200 }); // دفع 300 مقابل 200
    const props = makeProps({ selectedCustomer: customer, cartLogic });

    await runCheckout(props);

    const notifySuccessCall = (notify.success as Mock).mock.calls.find(call =>
      String(call[0]).includes('الصرف')
    );
    expect(notifySuccessCall).toBeDefined();
    expect(notifySuccessCall![0]).toMatch(/100/); // الصرف = 300 - 200
  });

  /* ─── 3. بيع آجل بدون زبون → يُرفض ─── */
  it('بيع آجل (credit) بدون زبون: يُطلق تحذيراً ولا يستدعي enqueue', async () => {
    const cartLogic = makeCartLogic({ paymentMethod: 'credit', cashReceived: 0 });
    const props = makeProps({ selectedCustomer: null, cartLogic });

    await runCheckout(props);

    expect(notify.warning).toHaveBeenCalledOnce();
    expect(enqueue).not.toHaveBeenCalled();
    expect(posSounds.playError).toHaveBeenCalledOnce();
  });

  /* ─── 3ب. سلة فارغة بدون تسوية دين → تُرفض ─── */
  it('سلة فارغة بدون تسوية دين: يُطلق تحذيراً ولا يستدعي enqueue', async () => {
    const cartLogic = makeCartLogic({ cart: [], total: 0, cashReceived: 0 });
    const props = makeProps({ selectedCustomer: null, cartLogic });

    await runCheckout(props);

    expect(notify.warning).toHaveBeenCalledOnce();
    expect(enqueue).not.toHaveBeenCalled();
    expect(posSounds.playError).toHaveBeenCalledOnce();
  });

  /* ─── 4. بيع آجل مع زبون → ينشئ ديناً ─── */
  it('بيع آجل مع زبون: يستدعي PosAPI.checkout مع paymentMethod=credit ويُحدّث الزبون', async () => {
    const customer = makeCustomer({ debt: 0, creditBalance: 0 });
    const cartLogic = makeCartLogic({ paymentMethod: 'credit', cashReceived: 0, total: 200 });
    const setCustomers = vi.fn();
    const props = makeProps({ selectedCustomer: customer, cartLogic, setCustomers });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    const payload = vi.mocked(PosAPI.checkout).mock.calls[0]![0];
    expect(payload.paymentMethod).toBe('credit');

    // يجب أن يُحدّث الزبون بالدين الجديد (200 دج)
    expect(setCustomers).toHaveBeenCalledOnce();
    const updateFn = (setCustomers as Mock).mock.calls[0]![0];
    const updated = updateFn([customer]);
    expect(updated[0].debt).toBe(200);
  });

  /* ─── 5. إرجاع (return) — total سالب ─── */
  it('إرجاع: total < 0 → يُنشئ وثيقة من نوع return', async () => {
    const customer = makeCustomer();
    const cartItem = makeCartItem({ qty: -1, price: 200 });
    const cartLogic = makeCartLogic({
      cart: [cartItem],
      total: -200,
      cashReceived: 0,
      isReturnMode: true,
    });
    const setDocuments = vi.fn();
    const props = makeProps({ selectedCustomer: customer, cartLogic, setDocuments });

    await runCheckout(props);

    expect(enqueue).toHaveBeenCalledOnce();
    expect(setDocuments).toHaveBeenCalledOnce();
    const addFn = (setDocuments as Mock).mock.calls[0]![0];
    const docs = addFn([]);
    expect(docs[0].type).toBe('return');
  });

  /* ─── 6. وضع التدريب ─── */
  it('وضع التدريب: لا يستدعي enqueue ويُظهر رسالة نجاح ويُعيد تعيين السلة', async () => {
    const cartLogic = makeCartLogic();
    const props = makeProps({ isTrainingMode: true, cartLogic });

    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(notify.success).toHaveBeenCalledOnce();
    expect(notify.success).toHaveBeenCalledWith(expect.stringContaining('وضع التدريب'));
    expect(cartLogic.clearCart).toHaveBeenCalledOnce();
    expect(posSounds.playSuccess).toHaveBeenCalledOnce();
  });

  /* ─── 7. تسوية دين (debtSettlement: total=0, advancePaid > 0) ─── */
  it('تسوية دين: total=0 مع مبلغ نقدي → يُنشئ وثيقة payment', async () => {
    const customer = makeCustomer({ debt: 500 });
    const cartLogic = makeCartLogic({
      cart: [],
      total: 0,
      cashReceived: 300,
      paymentMethod: 'cash' as const,
    });
    const setDocuments = vi.fn();
    const props = makeProps({ selectedCustomer: customer, cartLogic, setDocuments });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    const addFn = (setDocuments as Mock).mock.calls[0]![0];
    const docs = addFn([]);
    expect(docs[0].type).toBe('payment');
    expect(docs[0].amount).toBe(300);
  });

  /* ─── 8. isSubmittingRef=true → يُهمل ─── */
  it('isSubmittingRef=true: يُهمل الاستدعاء تماماً', async () => {
    const isSubmittingRef = { current: true };
    const props = makeProps({ isSubmittingRef });

    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(props.cartLogic.clearCart).not.toHaveBeenCalled();
  });

  /* ─── 9. دفع منقسم (split) ─── */
  it('دفع منقسم: يمرّر cashReceived + cardReceived للـ payload', async () => {
    const customer = makeCustomer();
    const cartLogic = makeCartLogic({
      paymentMethod: 'split' as const,
      cashReceived: 100,
      cardReceived: 100,
      total: 200,
    });
    const props = makeProps({ selectedCustomer: customer, cartLogic });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    const payload = vi.mocked(PosAPI.checkout).mock.calls[0]![0];
    expect(payload.amountPaid).toBe(100);
    expect(payload.cardPaid).toBe(100);
    expect(payload.paymentMethod).toBe('split');
  });

  /* ─── 10. خطأ INSUFFICIENT_STOCK ─── */
  it('خطأ INSUFFICIENT_STOCK: يُظهر رسالة خطأ مُترجمة دون إدراج في Outbox أو تفريغ السلة', async () => {
    vi.mocked(PosAPI.checkout).mockRejectedValueOnce({
      status: 409,
      payload: {
        code: 'INSUFFICIENT_STOCK',
        productName: 'كوفي',
        available: 0,
      },
    });

    const props = makeProps();
    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(props.cartLogic.clearCart).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledOnce();
    expect((notify.error as Mock).mock.calls[0]![0]).toMatch(/المخزون غير كافٍ/);
    expect(posSounds.playError).toHaveBeenCalledOnce();
    expect(props.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });

  /* ─── 11. خطأ PRICE_BELOW_COST ─── */
  it('خطأ PRICE_BELOW_COST: يُظهر رسالة خطأ مُترجمة بالاسم', async () => {
    vi.mocked(PosAPI.checkout).mockRejectedValueOnce({
      status: 400,
      payload: {
        code: 'PRICE_BELOW_COST',
        productName: 'كوفي',
      },
    });

    const props = makeProps();
    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledOnce();
    expect((notify.error as Mock).mock.calls[0]![0]).toMatch(/أقل من سعر الشراء/);
  });

  /* ─── 12. addChangeToCredit=true → رصيد دائن يُسجَّل في الدفتر ويُرسل للخادم ─── */
  it('addChangeToCredit=true: يستدعي PosAPI.checkout مع addChangeToCredit ويُدرج قيد STC ويحدّث رصيد الزبون', async () => {
    const customer = makeCustomer({ debt: 0, creditBalance: 0 });
    // دفع 300 مقابل 200 → صرف 100 → يجب تسجيله كرصيد دائن
    const cartLogic = makeCartLogic({
      cart: [makeCartItem({ isSemiWholesale: true, isManualPrice: true })],
      cashReceived: 300,
      total: 200,
      paymentMethod: 'cash' as const,
    });
    const setLedger = vi.fn();
    const setCustomers = vi.fn();
    const props = makeProps({ selectedCustomer: customer, cartLogic, setLedger, setCustomers });

    await runCheckout(props, { addChangeToCredit: true });

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    const checkoutPayload = vi.mocked(PosAPI.checkout).mock.calls[0]![0] as {
      addChangeToCredit: boolean;
      cart: Array<{ isSemiWholesale: boolean; isManualPrice: boolean }>;
    };
    expect(checkoutPayload.addChangeToCredit).toBe(true);
    expect(checkoutPayload.cart[0]!.isSemiWholesale).toBe(true);
    expect(checkoutPayload.cart[0]!.isManualPrice).toBe(true);

    expect(setLedger).toHaveBeenCalledOnce();

    // نتحقق من وجود قيد STC (رصيد دائن إضافي) في الدفتر
    const addFn = (setLedger as Mock).mock.calls[0]![0];
    const entries = addFn([]);
    const stcEntry = entries.find(
      (e: { description: string }) => e.description === 'رصيد دائن إضافي'
    );
    expect(stcEntry).toBeDefined();
    expect(stcEntry.credit).toBe(100); // الصرف = 300 - 200

    // نتحقق من تحديث رصيد الزبون الدائن محلياً
    expect(setCustomers).toHaveBeenCalledOnce();
    const updateCustFn = (setCustomers as Mock).mock.calls[0]![0];
    const updatedList = updateCustFn([customer]);
    expect(updatedList[0].creditBalance).toBe(100);
  });

  /* ─── 13. التحقق من الـ idempotencyKey ─── */
  it('يُمرّر cartSessionId كـ idempotencyKey في PosAPI.checkout وفي Outbox عند الأوفلاين', async () => {
    const props = makeProps({ cartSessionId: 'session-xyz-999' });

    await runCheckout(props);

    expect(PosAPI.checkout).toHaveBeenCalledOnce();
    expect(vi.mocked(PosAPI.checkout).mock.calls[0]![0].idempotencyKey).toBe('session-xyz-999');

    vi.clearAllMocks();
    await runCheckout(makeProps({ cartSessionId: 'session-off-888', isOnline: false }));
    expect(enqueue).toHaveBeenCalledOnce();
    expect((enqueue as Mock).mock.calls[0]![0].idempotencyKey).toBe('session-off-888');
  });

  /* ─── 14. isSubmittingRef يُعاد تعيينه بعد النجاح ─── */
  it('isSubmittingRef يُعاد إلى false بعد اكتمال العملية بنجاح', async () => {
    const isSubmittingRef = { current: false };
    const props = makeProps({ isSubmittingRef });

    await runCheckout(props);

    expect(isSubmittingRef.current).toBe(false);
    expect(props.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });

  /* ─── 15. يُنشئ cartSessionId جديداً بعد كل عملية ─── */
  it('يستدعي setCartSessionId بعد اكتمال البيع بنجاح', async () => {
    const setCartSessionId = vi.fn();
    const props = makeProps({ setCartSessionId });

    await runCheckout(props);

    expect(setCartSessionId).toHaveBeenCalledWith('mock-uuid-123');
  });

  /* ─── 16. split بدون زبون والمبلغ أقل من الإجمالي → يُرفض ─── */
  it('split بدون زبون والمبلغ أقل من الإجمالي: يُطلق تحذيراً', async () => {
    const cartLogic = makeCartLogic({
      paymentMethod: 'split' as const,
      cashReceived: 50,
      cardReceived: 50,
      total: 200, // 100 < 200 → فرق يصبح ديناً → يتطلب زبوناً
    });
    const props = makeProps({ selectedCustomer: null, cartLogic });

    await runCheckout(props);

    expect(notify.warning).toHaveBeenCalledOnce();
    expect(enqueue).not.toHaveBeenCalled();
  });

  /* ─── 17. تمرير حقل isScale للأصناف الوزنية في /api/checkout ─── */
  it('يمرّر isScale: true والباركود للسلع الوزنية الكسرية في /api/checkout (أونلاين وأوفلاين)', async () => {
    const scaleItem = makeCartItem({
      id: 77,
      name: 'جبن ميزان',
      barcode: '00123',
      qty: 0.375,
      price: 1200,
      isScale: true,
    });
    const cartLogic = makeCartLogic({
      cart: [scaleItem],
      total: 450,
      cashReceived: 450,
      paymentMethod: 'cash' as const,
    });
    const props = makeProps({ cartLogic, isOnline: false });

    await runCheckout(props);

    expect(enqueue).toHaveBeenCalledOnce();
    const enq = (enqueue as Mock).mock.calls[0]![0];
    expect(enq.endpoint).toBe('/api/checkout');
    expect(enq.payload.cart[0].isScale).toBe(true);
    expect(enq.payload.cart[0].barcode).toBe('00123');
    expect(enq.payload.cart[0].qty).toBe(0.375);
    expect(enq.rollback).toEqual(
      expect.objectContaining({
        type: 'checkout_optimistic',
      })
    );
  });

  /* ─── 18. حارس القائمة السوداء والحد الائتماني قبل الإدراج المحلي ─── */
  it('يرفض البيع بالدين لزبون في القائمة السوداء قبل enqueue دون مس الأرصدة', async () => {
    const customer = makeCustomer({ blacklist: true, debt: 0 });
    const cartLogic = makeCartLogic({
      paymentMethod: 'credit' as const,
      cashReceived: 0,
      total: 200,
    });
    const setDocuments = vi.fn();
    const setCustomers = vi.fn();
    const props = makeProps({
      selectedCustomer: customer,
      cartLogic,
      setDocuments,
      setCustomers,
    });

    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(setDocuments).not.toHaveBeenCalled();
    expect(setCustomers).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('القائمة السوداء'));
    expect(posSounds.playError).toHaveBeenCalledOnce();
  });

  it('يرفض البيع بالدين المتجاوز للحد الائتماني قبل enqueue ما لم يكن بتجاوز مشرف', async () => {
    const customer = makeCustomer({ creditLimit: 500, debt: 400, creditBalance: 0 });
    const cartLogic = makeCartLogic({
      paymentMethod: 'credit' as const,
      cashReceived: 0,
      total: 200,
    });
    const props = makeProps({ selectedCustomer: customer, cartLogic });

    await runCheckout(props);

    expect(enqueue).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('الحد الائتماني'));
  });

  /* ─── 19. تجاوز Outbox واستدعاء PosAPI.checkout عند requirePinForNegativeStock ─── */
  it('[Wave N3] bypasses outbox and calls PosAPI.checkout directly when requirePinForNegativeStock + oversold', async () => {
    const { PosAPI } = await import('../../../../../api/client');
    const { useStore } = await import('../../../../../store/useStore');
    const getStateMock = vi.mocked(useStore.getState);
    getStateMock.mockImplementation(
      () =>
        ({
          settings: {
            autoPrintInvoice: false,
            autoOpenDrawer: false,
            negativeStockMode: 'global',
            requirePinForNegativeStock: true,
            negativeStockBlockFefo: true,
            negativeStockMaxCap: 0,
          },
        }) as never
    );

    try {
      const zeroStockProd = makeProduct({ id: 55, name: 'عسل طبيعي', shopStock: 0 });
      const cartItem = makeCartItem({
        id: 55,
        name: 'عسل طبيعي',
        shopStock: 0,
        qty: 2,
        price: 300,
      });
      const cartLogic = makeCartLogic({
        cart: [cartItem],
        total: 600,
        cashReceived: 600,
      });
      const onSupervisorPinError = vi.fn();

      // 1. Offline block -> neither enqueue nor PosAPI.checkout
      await runCheckout(
        makeProps({
          products: [zeroStockProd],
          cartLogic,
          isOnline: false,
          onSupervisorPinError,
        }),
        { supervisorPin: '1234' }
      );
      expect(enqueue).not.toHaveBeenCalled();
      expect(PosAPI.checkout).not.toHaveBeenCalled();
      expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('اتصالاً مباشراً'));

      // 2. Online + INVALID_SUPERVISOR_PIN -> keeps modal open, sets pin error
      vi.mocked(PosAPI.checkout).mockRejectedValueOnce({
        status: 403,
        payload: {
          code: 'INVALID_SUPERVISOR_PIN',
          error: 'رمز المشرف (PIN) غير صحيح لإتمام البيع بالسالب',
        },
      });
      const setCartSessionId = vi.fn();
      const setIsCheckoutOpen = vi.fn();
      await runCheckout(
        makeProps({
          products: [zeroStockProd],
          cartLogic,
          isOnline: true,
          onSupervisorPinError,
          setCartSessionId,
          setIsCheckoutOpen,
        }),
        { supervisorPin: '0000' }
      );
      expect(enqueue).not.toHaveBeenCalled();
      expect(onSupervisorPinError).toHaveBeenCalledWith(
        expect.stringContaining('رمز المشرف (PIN) غير صحيح')
      );
      expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);
      expect(setCartSessionId).not.toHaveBeenCalled();

      // 3. Online + valid PIN -> direct PosAPI.checkout succeeds with pendingSync=false
      vi.mocked(PosAPI.checkout).mockResolvedValueOnce({
        success: true,
        document: { id: 'DOC-SRV-900', details: { hasNegativeStock: true } },
      });
      const setDocuments = vi.fn();
      await runCheckout(
        makeProps({
          products: [zeroStockProd],
          cartLogic,
          isOnline: true,
          onSupervisorPinError,
          setDocuments,
          setCartSessionId,
        }),
        { supervisorPin: '482715' }
      );
      expect(enqueue).not.toHaveBeenCalled();
      expect(PosAPI.checkout).toHaveBeenLastCalledWith(
        expect.objectContaining({ supervisorPin: '482715' })
      );
      expect(onSupervisorPinError).toHaveBeenLastCalledWith(null);
      expect(setCartSessionId).toHaveBeenCalledWith('mock-uuid-123');
      expect(setDocuments).toHaveBeenCalledOnce();
    } finally {
      getStateMock.mockImplementation(
        () => ({ settings: { autoPrintInvoice: false, autoOpenDrawer: false } }) as never
      );
    }
  });

  it('W2-B: يترجم SELF_APPROVAL_FORBIDDEN و QUICK_RETURN_LIMIT_EXCEEDED و REFUND_EXCEEDS_PAID برسائل عربية واضحة', async () => {
    const makeReturnProps = (overrides: Partial<Parameters<typeof useCheckoutSubmit>[0]> = {}) => {
      const cartItem = makeCartItem({ qty: -1, price: 200 });
      const cartLogic = makeCartLogic({
        cart: [cartItem],
        total: -200,
        cashReceived: 0,
        isReturnMode: true,
      });
      return makeProps({
        cartLogic,
        selectedCustomer: makeCustomer(),
        ...overrides,
      });
    };

    // 1. SELF_APPROVAL_FORBIDDEN
    const setIsCheckoutOpen = vi.fn();
    (enqueue as Mock).mockRejectedValueOnce({
      payload: { code: 'SELF_APPROVAL_FORBIDDEN', error: 'Self approval forbidden' },
    });
    await runCheckout(makeReturnProps({ setIsCheckoutOpen }));
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('أنشأها بنفسه'));
    expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);

    // 2. QUICK_RETURN_LIMIT_EXCEEDED
    vi.clearAllMocks();
    const onSupervisorPinError = vi.fn();
    (enqueue as Mock).mockRejectedValueOnce({
      payload: {
        code: 'QUICK_RETURN_LIMIT_EXCEEDED',
        error: 'تجاوز حد الاسترجاع النقدي السريع (2000 دج)',
      },
    });
    await runCheckout(makeReturnProps({ setIsCheckoutOpen, onSupervisorPinError }));
    expect(onSupervisorPinError).toHaveBeenCalledWith(expect.stringContaining('2000'));
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('2000'));
    expect(setIsCheckoutOpen).toHaveBeenCalledWith(true);

    // 3. REFUND_EXCEEDS_PAID
    vi.clearAllMocks();
    (enqueue as Mock).mockRejectedValueOnce({
      payload: {
        code: 'REFUND_EXCEEDS_PAID',
        error: 'لا يمكن رد نقد يتجاوز المدفوع فعلياً لهذا الصنف',
      },
    });
    await runCheckout(makeReturnProps({ setIsCheckoutOpen }));
    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('يتجاوز المدفوع'));
  });
});
