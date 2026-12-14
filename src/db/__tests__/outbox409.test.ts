import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  enqueue,
  flushOutbox,
  resumeBlockedItems,
  getQuarantinedItems,
  __resetForTests,
} from '../outbox';
import { db } from '../database';

// Disclose external mocks: HTTP fetch and syncEngine
const fetchMock = vi.fn();
global.fetch = fetchMock;

vi.mock('../../api/client', () => ({
  getApiBase: () => 'http://test.api',
  getApiToken: () => 'fake-token',
  apiFetch: vi.fn(),
}));

const mockRollbackOutboxItem = vi.fn().mockResolvedValue(true);
vi.mock('../../core/sync/syncEngine', () => ({
  syncEngine: {
    reconcileIds: vi.fn().mockResolvedValue(true),
    rollbackOutboxItem: (...args: unknown[]) => mockRollbackOutboxItem(...args),
    reconcileDocument: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const samplePayload1 = {
  cart: [{ id: 'prod-1', qty: 2, price: 150, priceCents: 15000 }],
  paymentMethod: 'cash',
  customerId: null,
  amountPaid: 300,
  amountPaidCents: 30000,
  idempotencyKey: 'idem-test-409-stock',
};

const samplePayload2 = {
  cart: [{ id: 'prod-2', qty: 1, price: 500, priceCents: 50000 }],
  paymentMethod: 'credit',
  customerId: null, // underpaid anonymous
  amountPaid: 100,
  amountPaidCents: 10000,
  idempotencyKey: 'idem-test-409-underpaid',
};

describe('OUTBOX-409-1: Checkout Business Rejection Preservation & Quarantine', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    __resetForTests();
    fetchMock.mockReset();
    mockRollbackOutboxItem.mockClear();

    // Isolated real Dexie table cleanup before each test
    await db.outbox.clear();
    vi.stubGlobal('navigator', { onLine: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await db.outbox.clear();
  });

  it('[RED->GREEN] retains outbox row as deadletter on 409 INSUFFICIENT_STOCK with exact payload & reason', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: samplePayload1,
      idempotencyKey: 'idem-test-409-stock',
    });

    const countBefore = await db.outbox.count();
    expect(countBefore).toBe(1);

    fetchMock.mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({
        code: 'INSUFFICIENT_STOCK',
        error: 'الكمية المتوفرة غير كافية لإتمام البيع',
        productId: 'prod-1',
      }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://test.api/api/checkout',
      expect.objectContaining({ method: 'POST' })
    );

    // SPECIFICATION:
    // Outbox row must NOT be deleted. It must be quarantined with status 'deadletter',
    // preserving exact payload, idempotencyKey, and a useful rejection reason.
    const countAfter = await db.outbox.count();
    expect(countAfter).toBe(1);

    const rows = await db.outbox.toArray();
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row?.status).toBe('deadletter');
    expect(row?.payload).toEqual(samplePayload1);
    expect(row?.idempotencyKey).toBe('idem-test-409-stock');
    expect(row?.endpoint).toBe('/api/checkout');
    expect(row?.method).toBe('POST');
    expect(row?.lastError).toContain('INSUFFICIENT_STOCK');

    // Diagnostic discovery: row is returned by getQuarantinedItems()
    const quarantined = await getQuarantinedItems();
    expect(quarantined.length).toBe(1);
    expect(quarantined[0]?.id).toBe(row?.id);

    // Repeated automatic flush must NOT resend this deadlettered item
    await flushOutbox();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('[RED->GREEN] retains outbox row as deadletter on 409 UNDERPAID_ANONYMOUS with exact payload & reason', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: samplePayload2,
      idempotencyKey: 'idem-test-409-underpaid',
    });

    const countBefore = await db.outbox.count();
    expect(countBefore).toBe(1);

    fetchMock.mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({
        code: 'UNDERPAID_ANONYMOUS',
        error: 'لا يمكن تسجيل مبيعات دين لزبون مجهول الهوية',
      }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    // SPECIFICATION:
    // Row must be retained as deadletter
    const countAfter = await db.outbox.count();
    expect(countAfter).toBe(1);

    const rows = await db.outbox.toArray();
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row?.status).toBe('deadletter');
    expect(row?.payload).toEqual(samplePayload2);
    expect(row?.idempotencyKey).toBe('idem-test-409-underpaid');
    expect(row?.lastError).toContain('UNDERPAID_ANONYMOUS');

    // Repeated flush must NOT resend
    await flushOutbox();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('deadlettered row does not stall subsequent valid queue items', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    // Enqueue item 1: will fail with business rejection 409
    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: samplePayload1,
      idempotencyKey: 'idem-item-1',
    });

    // Enqueue item 2: valid item that should succeed
    const validPayload = { ...samplePayload1, idempotencyKey: 'idem-item-2' };
    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: validPayload,
      idempotencyKey: 'idem-item-2',
    });

    expect(await db.outbox.count()).toBe(2);

    // Response 1: 409 INSUFFICIENT_STOCK
    fetchMock.mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({
        code: 'INSUFFICIENT_STOCK',
        error: 'الكمية المتوفرة غير كافية لإتمام البيع',
      }),
    });

    // Response 2: 200 OK
    fetchMock.mockResolvedValueOnce({
      status: 200,
      ok: true,
      json: async () => ({ success: true, invoiceId: 'inv-valid-2' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    // Both requests were dispatched in strict FIFO order
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Item 1 is retained as deadletter, Item 2 was processed and deleted upon success
    const remainingRows = await db.outbox.toArray();
    expect(remainingRows.length).toBe(1);
    expect(remainingRows[0]?.idempotencyKey).toBe('idem-item-1');
    expect(remainingRows[0]?.status).toBe('deadletter');
  });

  it('resumeBlockedItems does not reactivate deadlettered rows', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    await enqueue({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: samplePayload1,
      idempotencyKey: 'idem-deadletter-test',
    });

    fetchMock.mockResolvedValueOnce({
      status: 409,
      ok: false,
      json: async () => ({ code: 'INSUFFICIENT_STOCK', error: 'نفاد المخزون' }),
    });

    vi.stubGlobal('navigator', { onLine: true });
    await flushOutbox();

    const rowsBefore = await db.outbox.toArray();
    expect(rowsBefore[0]?.status).toBe('deadletter');

    // Simulate session re-login resume call
    await resumeBlockedItems();

    // Row must still remain deadletter, not reverted to pending
    const rowsAfter = await db.outbox.toArray();
    expect(rowsAfter[0]?.status).toBe('deadletter');
    expect(fetchMock).toHaveBeenCalledTimes(1); // not resent
  });

  describe('Existing Controls Preservation', () => {
    it('[CONTROL] HTTP 200 OK cleanly deletes processed row', async () => {
      vi.stubGlobal('navigator', { onLine: false });

      await enqueue({
        endpoint: '/api/checkout',
        method: 'POST',
        payload: samplePayload1,
        idempotencyKey: 'idem-200-ok',
      });

      fetchMock.mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => ({ success: true, invoiceId: 'inv-ok-1' }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      expect(await db.outbox.count()).toBe(0);
    });

    it('[CONTROL] Transient network error retains row with status failed and retries incremented', async () => {
      vi.stubGlobal('navigator', { onLine: false });

      await enqueue({
        endpoint: '/api/checkout',
        method: 'POST',
        payload: samplePayload1,
        idempotencyKey: 'idem-net-fail',
      });

      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const count = await db.outbox.count();
      expect(count).toBe(1);

      const row = (await db.outbox.toArray())[0];
      expect(row?.status).toBe('failed');
      expect(row?.retries).toBe(1);
    });

    it('[CONTROL] 409 INVOICE_ALREADY_CANCELLED with rollback invokes syncEngine and deadletters', async () => {
      vi.stubGlobal('navigator', { onLine: false });

      await enqueue({
        endpoint: '/api/invoices/inv-1/cancel',
        method: 'POST',
        payload: {},
        idempotencyKey: 'idem-cancel-conflict',
        rollback: {
          type: 'cancel_invoice',
          invoiceId: 'inv-1',
          previousDocument: { status: 'posted' },
        },
      });

      fetchMock.mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({
          code: 'INVOICE_ALREADY_CANCELLED',
          error: 'الفاتورة ملغاة مسبقاً',
        }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const rows = await db.outbox.toArray();
      expect(rows.length).toBe(1);
      expect(rows[0]?.status).toBe('deadletter');
      expect(rows[0]?.lastError).toContain('Invoice already cancelled');
      expect(mockRollbackOutboxItem).toHaveBeenCalledTimes(1);
    });

    it('[CONTROL] Generic 409 on non-checkout or generic conflict drops row as accepted duplicate', async () => {
      vi.stubGlobal('navigator', { onLine: false });

      await enqueue({
        endpoint: '/api/purchase',
        method: 'POST',
        payload: { purchaseId: 'p-1' },
        idempotencyKey: 'idem-purchase-conflict',
      });

      fetchMock.mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({
          code: 'DUPLICATE_PURCHASE',
          error: 'تم تسجيل العملية مسبقاً',
        }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      // Dropped as already processed idempotent duplicate
      expect(await db.outbox.count()).toBe(0);
    });

    it('[F-01] quarantines 409 SHIFT_REQUIRED on /api/checkout instead of dropping offline sale', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      await enqueue({
        endpoint: '/api/checkout',
        method: 'POST',
        payload: samplePayload1,
        idempotencyKey: 'idem-shift-required',
      });

      fetchMock.mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({
          code: 'SHIFT_REQUIRED',
          error: 'يجب فتح وردية قبل إتمام عملية البيع',
        }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const rows = await db.outbox.toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('deadletter');
      expect(rows[0]?.lastError).toContain('SHIFT_REQUIRED');
      expect(rows[0]?.payload).toEqual(samplePayload1);
    });

    it('[F-01] rolls back optimistic cancel_invoice and quarantines on INVOICE_SHIFT_CLOSED / INVOICE_HAS_RETURNS', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      await enqueue({
        endpoint: '/api/invoices/inv-2/cancel',
        method: 'POST',
        payload: {},
        idempotencyKey: 'idem-cancel-shift-closed',
        rollback: {
          type: 'cancel_invoice',
          invoiceId: 'inv-2',
          previousDocument: { status: 'posted' },
        },
      });
      await enqueue({
        endpoint: '/api/invoices/inv-3/cancel',
        method: 'POST',
        payload: {},
        idempotencyKey: 'idem-cancel-has-returns',
        rollback: {
          type: 'cancel_invoice',
          invoiceId: 'inv-3',
          previousDocument: { status: 'posted' },
        },
      });

      fetchMock
        .mockResolvedValueOnce({
          status: 409,
          ok: false,
          json: async () => ({ code: 'INVOICE_SHIFT_CLOSED', error: 'الوردية مغلقة' }),
        })
        .mockResolvedValueOnce({
          status: 409,
          ok: false,
          json: async () => ({ code: 'INVOICE_HAS_RETURNS', error: 'الفاتورة بها مرتجعات' }),
        });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const rows = await db.outbox.toArray();
      expect(rows).toHaveLength(2);
      expect(rows[0]?.status).toBe('deadletter');
      expect(rows[0]?.lastError).toContain('INVOICE_SHIFT_CLOSED');
      expect(rows[1]?.status).toBe('deadletter');
      expect(rows[1]?.lastError).toContain('INVOICE_HAS_RETURNS');
      expect(mockRollbackOutboxItem).toHaveBeenCalledTimes(2);
    });

    it('[F-01] quarantines 409 INSUFFICIENT_STOCK on /api/suppliers/:id/return instead of dropping', async () => {
      vi.stubGlobal('navigator', { onLine: false });
      await enqueue({
        endpoint: '/api/suppliers/5/return',
        method: 'POST',
        payload: { items: [{ productId: 1, qty: 3 }] },
        idempotencyKey: 'idem-supplier-ret-409',
      });

      fetchMock.mockResolvedValueOnce({
        status: 409,
        ok: false,
        json: async () => ({
          code: 'INSUFFICIENT_STOCK',
          error: 'المخزون المتوفر لا يكفي لإرجاع الكمية المطلوبة',
        }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const rows = await db.outbox.toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('deadletter');
      expect(rows[0]?.lastError).toContain('INSUFFICIENT_STOCK');
    });

    it('immediately quarantines 400 CUSTOMER_BLACKLISTED, invokes rollback, and alerts cashier toast', async () => {
      const toastMod = await import('react-hot-toast');
      vi.stubGlobal('navigator', { onLine: false });
      await enqueue({
        endpoint: '/api/checkout',
        method: 'POST',
        payload: { paymentMethod: 'credit', customerId: 9 },
        idempotencyKey: 'idem-blacklist-400',
        rollback: { type: 'checkout_optimistic', clientDocId: 'DOC-TMP-9' },
      });

      fetchMock.mockResolvedValueOnce({
        status: 400,
        ok: false,
        json: async () => ({
          code: 'CUSTOMER_BLACKLISTED',
          error: 'لا يمكن البيع بالدين لزبون مدرج في القائمة السوداء',
        }),
      });

      vi.stubGlobal('navigator', { onLine: true });
      await flushOutbox();

      const rows = await db.outbox.toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('deadletter');
      expect(rows[0]?.lastError).toContain('immediately (business rejection)');
      expect(mockRollbackOutboxItem).toHaveBeenCalledTimes(1);
      expect(toastMod.default.error).toHaveBeenCalledWith(
        expect.stringContaining('تعذر إتمام المزامنة مع الخادم'),
        expect.any(Object)
      );
    });

    it('[Wave N3] quarantines 409 NEGATIVE_STOCK_CAP_EXCEEDED / NEGATIVE_STOCK_FEFO_BLOCKED and preserves 403 PIN error details without force-logout', async () => {
      const logoutSpy = vi.fn();
      window.addEventListener('force-logout', logoutSpy);
      try {
        vi.stubGlobal('navigator', { onLine: false });
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: { total: 100 },
          idempotencyKey: 'idem-neg-cap-409',
          rollback: { type: 'checkout_optimistic', clientDocId: 'DOC-TMP-CAP' },
        });
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: { total: 200 },
          idempotencyKey: 'idem-neg-fefo-409',
          rollback: { type: 'checkout_optimistic', clientDocId: 'DOC-TMP-FEFO' },
        });
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: { total: 300 },
          idempotencyKey: 'idem-neg-pin-403',
          rollback: { type: 'checkout_optimistic', clientDocId: 'DOC-TMP-PIN' },
        });

        fetchMock
          .mockResolvedValueOnce({
            status: 409,
            ok: false,
            json: async () => ({
              code: 'NEGATIVE_STOCK_CAP_EXCEEDED',
              error: 'تجاوز الحد الأقصى المسموح للبيع بالسالب',
            }),
          })
          .mockResolvedValueOnce({
            status: 409,
            ok: false,
            json: async () => ({
              code: 'NEGATIVE_STOCK_FEFO_BLOCKED',
              error: 'لا يمكن البيع بالسالب لمنتج يخضع لـ FEFO',
            }),
          })
          .mockResolvedValueOnce({
            status: 403,
            ok: false,
            json: async () => ({
              code: 'NEGATIVE_STOCK_PIN_REQUIRED',
              error: 'يتطلب البيع بالسالب إدخال رمز المشرف (PIN)',
            }),
          });

        vi.stubGlobal('navigator', { onLine: true });
        await flushOutbox();

        const rows = await db.outbox.toArray();
        expect(rows).toHaveLength(3);
        expect(rows.every(r => r.status === 'deadletter')).toBe(true);
        expect(rows[0]?.lastError).toContain('NEGATIVE_STOCK_CAP_EXCEEDED');
        expect(rows[1]?.lastError).toContain('NEGATIVE_STOCK_FEFO_BLOCKED');
        expect(rows[2]?.lastError).toContain('NEGATIVE_STOCK_PIN_REQUIRED');
        expect(rows[2]?.lastError).toContain('يتطلب البيع بالسالب إدخال رمز المشرف');
        expect(mockRollbackOutboxItem).toHaveBeenCalledTimes(3);
        expect(logoutSpy).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('force-logout', logoutSpy);
      }
    });
  });
});
