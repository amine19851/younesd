/* eslint-disable @typescript-eslint/no-explicit-any */
import { enqueue } from '../../db/outbox';
import { logger } from '../../shared/utils/logger';

const toFiniteDinar = (value: unknown): number => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

function migrateCollection(
  storageKey: string,
  label: string,
  endpoint: string,
  idPrefix: string,
  mapRecord: (record: Record<string, any>) => Record<string, any>
): number {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return 0;

  let count = 0;
  const items = JSON.parse(raw);
  if (Array.isArray(items) && items.length > 0) {
    logger.info(`Migrating ${items.length} ${label} to server`);
    items.forEach((record: Record<string, any>) => {
      const idempotencyKey = `${idPrefix}-${record.id}`;
      enqueue({
        endpoint,
        method: 'POST',
        payload: {
          ...mapRecord(record),
          idempotencyKey,
        },
        idempotencyKey,
      });
    });
    count = items.length;
  }
  localStorage.removeItem(storageKey);
  return count;
}

export const migrateTreasuryFromLocalStorage = () => {
  try {
    let migratedCount = 0;

    // 1. Fixed Assets (API expects dinar values and converts to cents server-side)
    migratedCount += migrateCollection(
      'younes_fixed_assets',
      'fixed assets',
      '/api/assets',
      'mig-ast',
      asset => ({
        ...asset,
        purchaseValue: toFiniteDinar(asset.purchaseValue),
        salvageValue: toFiniteDinar(asset.salvageValue),
        accumulatedDepreciation: toFiniteDinar(asset.accumulatedDepreciation),
      })
    );

    // 2. Loans (API expects dinar values and converts to cents server-side)
    migratedCount += migrateCollection('younes_loans', 'loans', '/api/loans', 'mig-loan', loan => ({
      ...loan,
      totalAmount: toFiniteDinar(loan.totalAmount),
      paidAmount: toFiniteDinar(loan.paidAmount),
    }));

    // 3. Expense Templates (API expects dinar values and converts to cents server-side)
    migratedCount += migrateCollection(
      'younes_expense_templates',
      'expense templates',
      '/api/expense-templates',
      'mig-tpl',
      tpl => ({
        ...tpl,
        amount: toFiniteDinar(tpl.amount),
      })
    );

    if (migratedCount > 0) {
      logger.info(`✅ Successfully queued ${migratedCount} treasury records for sync.`);
    }
  } catch (error) {
    logger.error('Failed to migrate treasury from localStorage', error);
  }
};
