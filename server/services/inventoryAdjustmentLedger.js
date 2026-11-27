const crypto = require('crypto');
const { toCents, fromCents, mulCents } = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');
const { getNowAlgiersStamp } = require('../utils/time');

function hasTable(db, name) {
  try {
    return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
  } catch {
    return false;
  }
}

function hasColumn(db, table, column) {
  try {
    const cols = db.prepare(`PRAGMA table_info("${table}")`).all();
    return cols.some(c => c.name === column);
  } catch {
    return false;
  }
}

function resolveExistingUserId(db, candidateId) {
  if (candidateId === undefined || candidateId === null || candidateId === '') return null;
  if (!hasTable(db, 'users')) return null;
  try {
    const row = db.prepare('SELECT id FROM users WHERE id = ?').get(candidateId);
    return row ? row.id : null;
  } catch {
    return null;
  }
}

/**
 * Records a balanced Adjustment document + Inventory GL entries for net inventory changes
 * outside checkout/return/purchase (e.g., initial product stock, barcode merge, PUT product edit,
 * CSV import, unbalanced pack-unpack, negative stock repair).
 * Whole-dinar amounts are enforced via ceilToDinarCents.
 */
function recordInventoryVarianceDocAndLedger(
  db,
  {
    qtyDelta = 0,
    unitCostCents = 0,
    rawValueCents: rawOverrideCents,
    docPrefix = 'DOC-INV',
    voucherType = 'Manual Adjustment',
    reference = null,
    description = 'تسوية مخزون',
    metadata = {},
    actorId = null,
  } = {}
) {
  if (!db || typeof db.prepare !== 'function') return null;

  const rawValueCents =
    typeof rawOverrideCents === 'number'
      ? Math.trunc(rawOverrideCents)
      : mulCents(Number(unitCostCents) || 0, Number(qtyDelta) || 0);

  if (!Number.isFinite(rawValueCents) || rawValueCents === 0) {
    return null;
  }

  if (!hasTable(db, 'documents') || !hasTable(db, 'ledger')) {
    return null;
  }

  const wholeDinarAbsCents = ceilToDinarCents(Math.abs(rawValueCents));
  if (wholeDinarAbsCents <= 0) {
    return null;
  }

  const absDzd = fromCents(wholeDinarAbsCents);
  const isGain = rawValueCents > 0;
  const docId = `${docPrefix}-${crypto.randomUUID()}`;
  const nowStr = getNowAlgiersStamp();

  const detailsObj = {
    source: voucherType,
    reference,
    description,
    amountCents: wholeDinarAbsCents,
    amount: absDzd,
    direction: isGain ? 'increase' : 'decrease',
  };

  const docMetadata = {
    ...(metadata && typeof metadata === 'object' ? metadata : {}),
    voucherType,
  };

  const hasCashierUserId = hasColumn(db, 'documents', 'cashier_user_id');
  const hasAmountCents = hasColumn(db, 'documents', 'amountCents');
  const verifiedActorId = resolveExistingUserId(db, actorId);

  if (hasCashierUserId && hasAmountCents) {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      'adjustment',
      nowStr,
      absDzd,
      wholeDinarAbsCents,
      'posted',
      JSON.stringify(detailsObj),
      JSON.stringify(docMetadata),
      verifiedActorId
    );
  } else if (hasAmountCents) {
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      docId,
      'adjustment',
      nowStr,
      absDzd,
      wholeDinarAbsCents,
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
      'adjustment',
      nowStr,
      absDzd,
      'posted',
      JSON.stringify(detailsObj),
      JSON.stringify(docMetadata)
    );
  }

  const hasDebitCents = hasColumn(db, 'ledger', 'debitCents');
  const insertLedger = hasDebitCents
    ? db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
    : db.prepare(
        `INSERT INTO ledger (id, date, account, debit, credit, description, documentRef)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

  const debitAccount = isGain ? 'Inventory' : 'Inventory Shrinkage';
  const creditAccount = isGain ? 'Inventory Gain' : 'Inventory';

  if (hasDebitCents) {
    insertLedger.run(
      `LED-${docId}-1`,
      nowStr,
      debitAccount,
      absDzd,
      0,
      wholeDinarAbsCents,
      0,
      description,
      docId
    );
    insertLedger.run(
      `LED-${docId}-2`,
      nowStr,
      creditAccount,
      0,
      absDzd,
      0,
      wholeDinarAbsCents,
      description,
      docId
    );
  } else {
    insertLedger.run(`LED-${docId}-1`, nowStr, debitAccount, absDzd, 0, description, docId);
    insertLedger.run(`LED-${docId}-2`, nowStr, creditAccount, 0, absDzd, description, docId);
  }

  return {
    docId,
    absCents: wholeDinarAbsCents,
    isGain,
    costCentsUsed: Number(unitCostCents) || toCents(0),
  };
}

module.exports = {
  recordInventoryVarianceDocAndLedger,
  hasTable,
  hasColumn,
  resolveExistingUserId,
};
