import { describe, it, expect, vi, beforeEach } from 'vitest';
import { migrateTreasuryFromLocalStorage } from '../treasuryMigration';
import { enqueue } from '../../../db/outbox';

vi.mock('../../../db/outbox', () => ({
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../shared/utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('migrateTreasuryFromLocalStorage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('preserves dinar amounts without 100x inflation and attaches idempotencyKey to enqueue', () => {
    localStorage.setItem(
      'younes_fixed_assets',
      JSON.stringify([
        {
          id: 'ast-1',
          name: 'ثلاجة',
          purchaseValue: 50000,
          salvageValue: 5000,
          accumulatedDepreciation: 1000,
        },
      ])
    );
    localStorage.setItem(
      'younes_loans',
      JSON.stringify([{ id: 'loan-1', lenderName: 'بنك', totalAmount: 100000, paidAmount: 25000 }])
    );
    localStorage.setItem(
      'younes_expense_templates',
      JSON.stringify([{ id: 'tpl-1', name: 'كهرباء', amount: 3500 }])
    );

    migrateTreasuryFromLocalStorage();

    expect(enqueue).toHaveBeenCalledTimes(3);
    expect(enqueue).toHaveBeenNthCalledWith(1, {
      endpoint: '/api/assets',
      method: 'POST',
      idempotencyKey: 'mig-ast-ast-1',
      payload: expect.objectContaining({
        id: 'ast-1',
        purchaseValue: 50000,
        salvageValue: 5000,
        accumulatedDepreciation: 1000,
        idempotencyKey: 'mig-ast-ast-1',
      }),
    });
    expect(enqueue).toHaveBeenNthCalledWith(2, {
      endpoint: '/api/loans',
      method: 'POST',
      idempotencyKey: 'mig-loan-loan-1',
      payload: expect.objectContaining({
        id: 'loan-1',
        totalAmount: 100000,
        paidAmount: 25000,
        idempotencyKey: 'mig-loan-loan-1',
      }),
    });
    expect(enqueue).toHaveBeenNthCalledWith(3, {
      endpoint: '/api/expense-templates',
      method: 'POST',
      idempotencyKey: 'mig-tpl-tpl-1',
      payload: expect.objectContaining({
        id: 'tpl-1',
        amount: 3500,
        idempotencyKey: 'mig-tpl-tpl-1',
      }),
    });

    expect(localStorage.getItem('younes_fixed_assets')).toBeNull();
    expect(localStorage.getItem('younes_loans')).toBeNull();
    expect(localStorage.getItem('younes_expense_templates')).toBeNull();
  });
});
