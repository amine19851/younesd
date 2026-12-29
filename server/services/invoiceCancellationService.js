const crypto = require('crypto');
const { fromCents, readMoneyCents } = require('../money');
const { restoreBatchFEFO } = require('./fefoService');
const { hasColumn, resolveExistingUserId } = require('./inventoryAdjustmentLedger');
const { reverseLoyaltyOnCancel } = require('./loyaltyAndPromoService');
const { assertDistinctApprover } = require('./approvalPolicy.service');
const dbModule = require('../db');

function safeJsonParse(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeCancelReason(reason) {
  if (reason === undefined || reason === null) return '';
  const s = String(reason).trim();
  return s.length > 500 ? s.slice(0, 500) : s;
}

/**
 * Cancel a sale invoice with full atomic reversal.
 * Must be executed inside a db.transaction.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {Object} params
 * @param {string} params.invoiceId
 * @param {string} params.idempotencyKey
 * @param {string} [params.reason]
 * @param {string} [params.actor]
 * @param {Object} [params.reqUser]
 * @param {string} [params.reqIp]
 * @returns {Object}
 */
function cancelSaleInvoice(
  db,
  { invoiceId, idempotencyKey, reason, actor = 'unknown', reqUser, reqIp }
) {
  const normalizedKey = idempotencyKey.trim();
  const normalizedReason = normalizeCancelReason(reason);

  // 1. Fetch document
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
  if (!doc) {
    const err = new Error('Invoice not found');
    err.status = 404;
    err.code = 'INVOICE_NOT_FOUND';
    throw err;
  }

  // 2. Check if already cancelled
  if (doc.status === 'cancelled' || doc.cancelledAt) {
    const existingForInvoice = db
      .prepare(
        'SELECT * FROM invoice_cancellations WHERE invoiceId = ? ORDER BY cancelledAt ASC LIMIT 1'
      )
      .get(invoiceId);

    if (existingForInvoice && existingForInvoice.idempotencyKey === normalizedKey) {
      const parsedMeta = existingForInvoice.metadata
        ? safeJsonParse(existingForInvoice.metadata, {})
        : {};
      return {
        duplicate: true,
        invoice: doc,
        cancellation: existingForInvoice,
        reversal: parsedMeta.reversal || null,
        manualRefundRequired: Boolean(parsedMeta.reversal?.bankCents > 0),
        restockedProducts: [],
      };
    }

    const err = new Error('Invoice already cancelled');
    err.status = 409;
    err.code = 'INVOICE_ALREADY_CANCELLED';
    throw err;
  }

  // P1-6: no self-approval on money reversals. The guard runs before the first write of
  // the cancellation transaction, so a rejected actor leaves the invoice posted and no
  // ledger, stock or sealed-ledger row behind. manager/admin are exempt by design.
  const approval = assertDistinctApprover({
    actor: reqUser,
    creatorId: doc.cashier_user_id ?? safeJsonParse(doc.metadata, {})?.userId ?? null,
    action: 'invoice cancellation',
  });

  // R1: Cancelable only if type='sale', status 'posted' and details.cart has >=1 line; otherwise 400 INVOICE_NOT_CANCELABLE
  const details =
    typeof doc.details === 'string' ? safeJsonParse(doc.details, {}) : doc.details || {};
  const cart = Array.isArray(details) ? details : details.cart || [];

  if (doc.type !== 'sale' || doc.status !== 'posted' || !Array.isArray(cart) || cart.length === 0) {
    const err = new Error('Only posted sale invoices with cart items can be cancelled');
    err.status = 400;
    err.code = 'INVOICE_NOT_CANCELABLE';
    throw err;
  }

  // R2: Shift: documents.metadata.shiftId must exist and that shifts row must have status 'open'
  const metadata =
    typeof doc.metadata === 'string' ? safeJsonParse(doc.metadata, {}) : doc.metadata || {};
  const shiftId = metadata.shiftId;
  if (!shiftId) {
    const err = new Error('Invoice not associated with an open shift');
    err.status = 409;
    err.code = 'INVOICE_NOT_IN_OPEN_SHIFT';
    throw err;
  }

  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId);
  if (!shift || shift.status !== 'open') {
    const err = new Error('Invoice shift is closed or not found');
    err.status = 409;
    err.code = 'INVOICE_SHIFT_CLOSED';
    throw err;
  }

  // R3: If any active document type='return' has details.originalDocId === invoiceId -> 409 INVOICE_HAS_RETURNS
  const returnDocs = db
    .prepare(
      "SELECT details FROM documents WHERE type = 'return' AND (status IS NULL OR status NOT IN ('cancelled', 'ملغاة')) AND json_valid(details) = 1 AND json_extract(details, '$.originalDocId') = ?"
    )
    .all(invoiceId);
  for (const r of returnDocs) {
    const d = safeJsonParse(r.details, {});
    if (d.originalDocId === invoiceId) {
      const err = new Error('Invoice has returns associated with it');
      err.status = 409;
      err.code = 'INVOICE_HAS_RETURNS';
      throw err;
    }
  }

  // R6: CUSTOMER: read the invoice's AccountsReceivable ledger rows
  const arRows = db
    .prepare("SELECT * FROM ledger WHERE documentRef = ? AND account = 'AccountsReceivable'")
    .all(invoiceId);
  for (const r of arRows) {
    const creditValCents = readMoneyCents(r, 'creditCents', 'credit');
    const desc = String(r.description || '');
    if (creditValCents > 0 || desc.includes('خصم من الرصيد')) {
      const err = new Error('Invoice customer balance operations unsupported for cancellation');
      err.status = 409;
      err.code = 'CANCEL_UNSUPPORTED_CUSTOMER_BALANCE';
      throw err;
    }
  }

  let newDebtCents = 0;
  for (const r of arRows) {
    const debitValCents = readMoneyCents(r, 'debitCents', 'debit');
    if (debitValCents > 0) {
      newDebtCents += debitValCents;
    }
  }

  let debtReducedCents = 0;
  let creditAddedCents = 0;
  let customerUpdated = false;
  if (metadata.customerId) {
    const customer = db
      .prepare(
        'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents, lifetimeValue, lifetimeValueCents FROM customers WHERE id = ?'
      )
      .get(metadata.customerId);
    if (customer) {
      customerUpdated = true;
      const currentDebtCents = readMoneyCents(customer, 'currentDebtCents', 'currentDebt');
      const currentCreditBalanceCents = readMoneyCents(
        customer,
        'creditBalanceCents',
        'creditBalance'
      );

      debtReducedCents = Math.min(newDebtCents, currentDebtCents);
      creditAddedCents = newDebtCents - debtReducedCents;

      const newCustomerDebtCents = currentDebtCents - debtReducedCents;
      const newCustomerCreditBalanceCents = currentCreditBalanceCents + creditAddedCents;

      const docAmountCents = readMoneyCents(doc, 'amountCents', 'amount');
      const currentLtvCents = readMoneyCents(customer, 'lifetimeValueCents', 'lifetimeValue');
      const newLifetimeValueCents = Math.max(0, currentLtvCents - Math.abs(docAmountCents));
      const newLifetimeValue = fromCents(newLifetimeValueCents);

      db.prepare(
        `
        UPDATE customers
        SET currentDebtCents   = ?,
            currentDebt        = ?,
            creditBalanceCents = ?,
            creditBalance      = ?,
            lifetimeValue      = ?,
            lifetimeValueCents = ?
        WHERE id = ?
      `
      ).run(
        newCustomerDebtCents,
        fromCents(newCustomerDebtCents),
        newCustomerCreditBalanceCents,
        fromCents(newCustomerCreditBalanceCents),
        newLifetimeValue,
        newLifetimeValueCents,
        metadata.customerId
      );

      reverseLoyaltyOnCancel(db, {
        customerId: metadata.customerId,
        invoiceId,
        origDetails: details,
      });
    }
  }

  // R4: LEDGER: for EVERY ledger row with documentRef = invoiceId insert mirrored row
  const originalLedgerRows = db
    .prepare('SELECT * FROM ledger WHERE documentRef = ?')
    .all(invoiceId);
  const cancellationId = 'CANCEL-' + crypto.randomUUID();
  const cancellationTime = new Date().toISOString();

  const hasLedgerCents =
    hasColumn(db, 'ledger', 'debitCents') && hasColumn(db, 'ledger', 'creditCents');
  const insertLedger = hasLedgerCents
    ? db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
    : db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );

  let reversalCashCents = 0;
  let reversalBankCents = 0;
  let n = 0;

  for (const orig of originalLedgerRows) {
    if (orig.id && orig.id.startsWith('LED-CANCEL-')) continue;

    const origDebitCents = readMoneyCents(orig, 'debitCents', 'debit');
    const origCreditCents = readMoneyCents(orig, 'creditCents', 'credit');
    const swappedDebitCents = origCreditCents;
    const swappedCreditCents = origDebitCents;

    // Skip rows where debit and credit are both zero
    if (swappedDebitCents === 0 && swappedCreditCents === 0) continue;

    const swappedDebit = fromCents(swappedDebitCents);
    const swappedCredit = fromCents(swappedCreditCents);

    n++;
    const reversalLedgerId = `LED-CANCEL-${cancellationId}-${n}`;
    const reversalDescription = 'عكس إلغاء: ' + (orig.description || '');

    if (hasLedgerCents) {
      insertLedger.run(
        reversalLedgerId,
        cancellationTime,
        orig.account,
        swappedDebit,
        swappedCredit,
        swappedDebitCents,
        swappedCreditCents,
        reversalDescription,
        invoiceId
      );
    } else {
      insertLedger.run(
        reversalLedgerId,
        cancellationTime,
        orig.account,
        swappedDebit,
        swappedCredit,
        reversalDescription,
        invoiceId
      );
    }

    const accLower = String(orig.account || '').toLowerCase();
    if (accLower === 'cash' && swappedCreditCents > 0) {
      reversalCashCents += swappedCreditCents;
    } else if (accLower === 'bank' && swappedCreditCents > 0) {
      reversalBankCents += swappedCreditCents;
    }
  }

  // R5: STOCK: for each stock_ledger row with voucher_ref = invoiceId AND voucher_type LIKE 'Sales Invoice%' AND qty_change < 0
  const stockRows = db
    .prepare(
      `
    SELECT * FROM stock_ledger 
    WHERE voucher_ref = ? AND voucher_type LIKE 'Sales Invoice%' AND qty_change < 0
  `
    )
    .all(invoiceId);

  const restockedProducts = [];
  const updateShopStockStmt = db.prepare(
    'UPDATE products SET shopStock = shopStock + ? WHERE id = ?'
  );
  const updateWarehouseStockStmt = db.prepare(
    'UPDATE products SET warehouseStock = warehouseStock + ? WHERE id = ?'
  );
  const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');

  const allocByProduct = new Map();
  for (const item of cart) {
    if (Array.isArray(item.batchAllocations) && item.batchAllocations.length > 0 && item.id) {
      const prev = allocByProduct.get(String(item.id)) || [];
      allocByProduct.set(String(item.id), prev.concat(item.batchAllocations));
    }
    if (Array.isArray(item.componentBatchAllocations)) {
      for (const compAlloc of item.componentBatchAllocations) {
        if (compAlloc?.productId && Array.isArray(compAlloc.allocations)) {
          const prev = allocByProduct.get(String(compAlloc.productId)) || [];
          allocByProduct.set(String(compAlloc.productId), prev.concat(compAlloc.allocations));
        }
      }
    }
  }

  const restoredQtyByProduct = new Map();

  for (const sRow of stockRows) {
    const absQty = Math.abs(sRow.qty_change);
    if (absQty <= 0) continue;

    const prodKey = String(sRow.product_id);
    const priorRestoredQty = restoredQtyByProduct.get(prodKey) || 0;
    const restockLoc = sRow.location === 'warehouse' ? 'warehouse' : 'shop';

    if (restockLoc === 'warehouse') {
      updateWarehouseStockStmt.run(absQty, sRow.product_id);
    } else {
      updateShopStockStmt.run(absQty, sRow.product_id);
    }
    restoreBatchFEFO(db, sRow.product_id, absQty, allocByProduct.get(prodKey) || [], {
      location: restockLoc,
      priorRestoredQty,
    });
    restoredQtyByProduct.set(prodKey, priorRestoredQty + absQty);

    dbModule.recordStockLedgerEntry(db, {
      productId: sRow.product_id,
      location: restockLoc,
      qtyChange: absQty,
      valuationRateCents: sRow.valuationRateCents ?? Math.round((sRow.valuation_rate || 0) * 100),
      voucherType: 'Sales Invoice Cancel',
      voucherRef: invoiceId,
      createdBy: actor,
    });

    const updatedProd = getProductStmt.get(sRow.product_id);
    if (updatedProd) restockedProducts.push(updatedProd);
  }

  // product_daily_sales: subtract details.cart line quantities at date = document date (0..10)
  const docDate = (doc.date || doc.createdAt || cancellationTime).substring(0, 10);
  const updateDailySalesStmt = db.prepare(
    'UPDATE product_daily_sales SET qty = MAX(0, qty - ?) WHERE productId = ? AND date = ?'
  );

  for (const item of cart) {
    const q = Number(item.qty) || 0;
    if (item.id && q > 0) {
      updateDailySalesStmt.run(q, item.id, docDate);
    }
  }

  // R7/R8: Insert invoice_cancellations and update documents
  const reversalSummary = {
    cashCents: reversalCashCents,
    bankCents: reversalBankCents,
    debtReducedCents,
    creditAddedCents,
    restockedLines: stockRows.length,
  };

  const cancelMetadata = {
    ip: reqIp || null,
    userRole: reqUser?.role?.name || (typeof reqUser?.role === 'string' ? reqUser.role : null),
    userId: reqUser?.uid || reqUser?.id || null,
    reversal: reversalSummary,
  };

  // P1-6: the approver id is stored only when that user really exists. Test-mode
  // fallback identities (and any deleted user) must not break the reversal write;
  // the sealed audit event still carries the raw ids.
  const approverUserId = resolveExistingUserId(db, approval.approverId);

  db.prepare(
    `
    INSERT INTO invoice_cancellations
      (id, invoiceId, idempotencyKey, reason, cancelledBy, cancelledAt, previousStatus, metadata
        ${hasColumn(db, 'invoice_cancellations', 'approver_id') ? ', approver_id' : ''})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?
        ${hasColumn(db, 'invoice_cancellations', 'approver_id') ? ', ?' : ''})
  `
  ).run(
    cancellationId,
    invoiceId,
    normalizedKey,
    normalizedReason,
    actor,
    cancellationTime,
    doc.status || null,
    JSON.stringify(cancelMetadata),
    ...(hasColumn(db, 'invoice_cancellations', 'approver_id') ? [approverUserId] : [])
  );

  db.prepare(
    `
    UPDATE documents
    SET status = 'cancelled',
        cancelledAt = ?,
        cancelledBy = ?,
        cancelReason = ?,
        cancelIdempotencyKey = ?
        ${hasColumn(db, 'documents', 'approver_id') ? ', approver_id = ?' : ''}
    WHERE id = ?
  `
  ).run(
    cancellationTime,
    actor,
    normalizedReason,
    normalizedKey,
    ...(hasColumn(db, 'documents', 'approver_id') ? [approverUserId] : []),
    invoiceId
  );

  const updatedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
  const cancellation = db
    .prepare('SELECT * FROM invoice_cancellations WHERE id = ?')
    .get(cancellationId);

  return {
    duplicate: false,
    invoice: updatedDoc,
    cancellation,
    reversal: reversalSummary,
    manualRefundRequired: reversalBankCents > 0,
    restockedProducts,
    customerUpdated,
    // P1-6: who was allowed to reverse this money, for the sealed audit event.
    approverId: approval.approverId,
    reversalCreatorId: approval.creatorId,
    approvalExempt: approval.exempt,
  };
}

module.exports = {
  cancelSaleInvoice,
  safeJsonParse,
  normalizeCancelReason,
};
