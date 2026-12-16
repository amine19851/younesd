const crypto = require('crypto');
const { AR_ACCOUNT } = require('../constants');
const { fromCents } = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');
const { postLedgerEntry } = require('./ledger.service');
const { hasTable, hasColumn, resolveExistingUserId } = require('./inventoryAdjustmentLedger');
const { getNowAlgiersStamp } = require('../utils/time');
const { appendFromActor } = require('./auditLog.service');

/**
 * Records a formal opening-balance document and balanced GL entry (AccountsReceivable DR / OpeningBalanceEquity CR)
 * whenever a customer is created or imported with non-zero opening debt.
 */
function recordCustomerOpeningBalance(
  db,
  {
    customerId,
    customerName = '',
    openingDebtCents = 0,
    actorId = null,
    source = 'Customer Opening Balance',
    importBatchId = null,
    schemaInfo = null,
  } = {}
) {
  const rawCents = Math.round(Number(openingDebtCents || 0));
  if (!Number.isFinite(rawCents) || rawCents <= 0) return null;
  if (!db || typeof db.prepare !== 'function') return null;

  const hasDocuments = schemaInfo ? Boolean(schemaInfo.hasDocuments) : hasTable(db, 'documents');
  const hasLedger = schemaInfo ? Boolean(schemaInfo.hasLedger) : hasTable(db, 'ledger');
  if (!hasDocuments || !hasLedger) return null;

  const wholeDinarCents = ceilToDinarCents(rawCents);
  if (wholeDinarCents <= 0) return null;

  const absDzd = fromCents(wholeDinarCents);
  const docId = `DOC-OPN-${crypto.randomUUID()}`;
  const nowStr = getNowAlgiersStamp();

  const detailsObj = {
    source,
    customerId: Number(customerId),
    customerName,
    description: `رصيد افتتاحي للعميل: ${customerName || customerId}`,
    amountCents: wholeDinarCents,
    amount: absDzd,
    ...(importBatchId ? { importBatchId } : {}),
  };

  const docMetadata = {
    customerId: Number(customerId),
    voucherType: source,
    ...(importBatchId ? { importBatchId } : {}),
  };

  const hasCashierUserId = schemaInfo
    ? Boolean(schemaInfo.hasCashierUserId)
    : hasColumn(db, 'documents', 'cashier_user_id');
  const hasAmountCents = schemaInfo
    ? Boolean(schemaInfo.hasAmountCents)
    : hasColumn(db, 'documents', 'amountCents');
  const resolvedActorId =
    schemaInfo && Object.prototype.hasOwnProperty.call(schemaInfo, 'resolvedActorId')
      ? schemaInfo.resolvedActorId
      : resolveExistingUserId(db, actorId);

  if (hasCashierUserId && hasAmountCents) {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      'opening_balance',
      nowStr,
      absDzd,
      wholeDinarCents,
      'posted',
      JSON.stringify(detailsObj),
      JSON.stringify(docMetadata),
      resolvedActorId
    );
  } else if (hasAmountCents) {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      'opening_balance',
      nowStr,
      absDzd,
      wholeDinarCents,
      'posted',
      JSON.stringify(detailsObj),
      JSON.stringify(docMetadata)
    );
  } else {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, status, details, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      'opening_balance',
      nowStr,
      absDzd,
      'posted',
      JSON.stringify(detailsObj),
      JSON.stringify(docMetadata)
    );
  }

  const desc = `رصيد افتتاحي للعميل: ${customerName || customerId}`;
  postLedgerEntry(
    db,
    [
      {
        account: AR_ACCOUNT,
        debitCents: wholeDinarCents,
        creditCents: 0,
        description: desc,
        documentRef: docId,
      },
      {
        account: 'OpeningBalanceEquity',
        debitCents: 0,
        creditCents: wholeDinarCents,
        description: desc,
        documentRef: docId,
      },
    ],
    nowStr
  );

  appendFromActor(db, {
    actor: resolvedActorId !== null ? String(resolvedActorId) : 'system',
    action: 'OPENING_BALANCE_CREATED',
    entityType: 'document',
    entityId: docId,
    details: {
      customerId: Number(customerId),
      amountCents: wholeDinarCents,
      source,
      ...(importBatchId ? { importBatchId } : {}),
    },
  });

  return { docId, amountCents: wholeDinarCents };
}

module.exports = { recordCustomerOpeningBalance };
