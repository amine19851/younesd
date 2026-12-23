const crypto = require('crypto');
const { fromCents } = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');
const { postLedgerEntry } = require('./ledger.service');
const { hasTable, hasColumn, resolveExistingUserId } = require('./inventoryAdjustmentLedger');
const { getNowAlgiersStamp } = require('../utils/time');
const { appendFromActor } = require('./auditLog.service');

/**
 * Records a formal opening-balance document and balanced GL entry
 * (OpeningBalanceEquity DR / AccountsPayable CR) whenever a supplier is created
 * or imported with non-zero opening debt owed by the store.
 */
function recordSupplierOpeningBalance(
  db,
  {
    supplierId,
    supplierName = '',
    openingDebtCents = 0,
    actorId = null,
    source = 'Supplier Bulk Import Opening Balance',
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
  const docId = `DOC-SOPN-${crypto.randomUUID()}`;
  const nowStr = getNowAlgiersStamp();

  const detailsObj = {
    source,
    supplierId: String(supplierId),
    supplierName,
    description: `رصيد افتتاحي للمورد: ${supplierName || supplierId}`,
    amountCents: wholeDinarCents,
    amount: absDzd,
    ...(importBatchId ? { importBatchId } : {}),
  };

  const docMetadata = {
    supplierId: String(supplierId),
    supplierName,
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

  const desc = `رصيد افتتاحي للمورد: ${supplierName || supplierId}`;
  postLedgerEntry(
    db,
    [
      {
        account: 'OpeningBalanceEquity',
        debitCents: wholeDinarCents,
        creditCents: 0,
        description: desc,
        documentRef: docId,
      },
      {
        account: 'AccountsPayable',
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
    action: 'SUPPLIER_OPENING_BALANCE_CREATED',
    entityType: 'document',
    entityId: docId,
    details: {
      supplierId: String(supplierId),
      amountCents: wholeDinarCents,
      source,
      ...(importBatchId ? { importBatchId } : {}),
    },
  });

  return { docId, amountCents: wholeDinarCents };
}

module.exports = { recordSupplierOpeningBalance };
