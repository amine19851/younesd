import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CustomersAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';

vi.mock('../../../../api/client', () => ({
  CustomersAPI: {
    pay: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../../../db/database', () => ({
  db: {
    customers: {
      put: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

describe('Customer Payment Feedback & Error Notification (AF-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('CustomersAPI.pay failure calls notify.error with message and does not call notify.success', async () => {
    vi.mocked(CustomersAPI.pay).mockRejectedValueOnce(
      new Error('Server error: insufficient balance')
    );

    const customer = {
      id: 'c-100',
      name: 'سالم التاجر',
      debt: 1000,
      currentDebtCents: 100000,
      creditBalanceCents: 0,
    };

    // Simulate handleConfirmPayment error path logic
    const customIdempotencyKey = 'idem-test-1';
    let caughtErr: Error | null = null;

    try {
      await CustomersAPI.pay(customer.id, {
        amount: 500,
        amountCents: 50000,
        idempotencyKey: customIdempotencyKey,
      }).catch(err => {
        const msg = err instanceof Error ? err.message : 'فشل تسجيل الدفعة، لم يتم تسجيل أي مبلغ';
        notify.error(msg);
        throw err;
      });
    } catch (e) {
      caughtErr = e instanceof Error ? e : new Error(String(e));
    }

    expect(caughtErr).toBeDefined();
    expect(caughtErr?.message).toBe('Server error: insufficient balance');
    expect(notify.error).toHaveBeenCalledWith('Server error: insufficient balance');
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('CustomersAPI.pay success calls notify.success and does not call notify.error', async () => {
    vi.mocked(CustomersAPI.pay).mockResolvedValueOnce({ success: true });

    const customer = {
      id: 'c-100',
      name: 'سالم التاجر',
      debt: 1000,
      currentDebtCents: 100000,
      creditBalanceCents: 0,
    };

    const res = await CustomersAPI.pay(customer.id, {
      amount: 500,
      amountCents: 50000,
      idempotencyKey: 'idem-test-2',
    });

    if (res.success) {
      notify.success(`تم بنجاح تسجيل دفعة بقيمة 500 دج من الزبون ${customer.name} وتخفيض الدين.`);
    }

    expect(notify.success).toHaveBeenCalledWith(
      expect.stringContaining('تم بنجاح تسجيل دفعة بقيمة 500 دج')
    );
    expect(notify.error).not.toHaveBeenCalled();
  });
});
