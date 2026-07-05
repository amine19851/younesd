/* eslint-disable @typescript-eslint/no-explicit-any */
import { enqueue } from '../../db/outbox';
import { logger } from '../../shared/utils/logger';

export const migrateTreasuryFromLocalStorage = () => {
  try {
    let migratedCount = 0;

    // 1. Fixed Assets
    const rawAssets = localStorage.getItem('younes_fixed_assets');
    if (rawAssets) {
      const assets = JSON.parse(rawAssets);
      if (Array.isArray(assets) && assets.length > 0) {
        logger.info(`Migrating ${assets.length} fixed assets to server`);
        assets.forEach((asset: Record<string, any>) => {
          const assetPayload = {
            ...asset,
            purchaseValue: Math.round((Number(asset.purchaseValue) || 0) * 100),
            salvageValue: Math.round((Number(asset.salvageValue) || 0) * 100),
            accumulatedDepreciation: Math.round((Number(asset.accumulatedDepreciation) || 0) * 100),
            idempotencyKey: `mig-ast-${asset.id}`,
          };
          enqueue({
            endpoint: '/api/assets',
            method: 'POST',
            payload: assetPayload,
          });
        });
        migratedCount += assets.length;
      }
      localStorage.removeItem('younes_fixed_assets');
    }

    // 2. Loans
    const rawLoans = localStorage.getItem('younes_loans');
    if (rawLoans) {
      const loans = JSON.parse(rawLoans);
      if (Array.isArray(loans) && loans.length > 0) {
        logger.info(`Migrating ${loans.length} loans to server`);
        loans.forEach((loan: Record<string, any>) => {
          const loanPayload = {
            ...loan,
            totalAmount: Math.round((Number(loan.totalAmount) || 0) * 100),
            paidAmount: Math.round((Number(loan.paidAmount) || 0) * 100),
            idempotencyKey: `mig-loan-${loan.id}`,
          };
          enqueue({
            endpoint: '/api/loans',
            method: 'POST',
            payload: loanPayload,
          });
        });
        migratedCount += loans.length;
      }
      localStorage.removeItem('younes_loans');
    }

    // 3. Expense Templates
    const rawTemplates = localStorage.getItem('younes_expense_templates');
    if (rawTemplates) {
      const templates = JSON.parse(rawTemplates);
      if (Array.isArray(templates) && templates.length > 0) {
        logger.info(`Migrating ${templates.length} expense templates to server`);
        templates.forEach((tpl: Record<string, any>) => {
          const tplPayload = {
            ...tpl,
            amount: Math.round((Number(tpl.amount) || 0) * 100),
            idempotencyKey: `mig-tpl-${tpl.id}`,
          };
          enqueue({
            endpoint: '/api/expense-templates',
            method: 'POST',
            payload: tplPayload,
          });
        });
        migratedCount += templates.length;
      }
      localStorage.removeItem('younes_expense_templates');
    }

    if (migratedCount > 0) {
      logger.info(`✅ Successfully queued ${migratedCount} treasury records for sync.`);
    }
  } catch (error) {
    logger.error('Failed to migrate treasury from localStorage', error);
  }
};
