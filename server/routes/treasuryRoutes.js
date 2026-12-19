const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents, addCents, isWholeDinars } = require('../money');
const {
  validateExpense,
  validateLoan,
  validateAsset,
  validateDepreciationBatch,
  validateAssetDispose,
} = require('../middleware/validate');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');
const { fromCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { getNowAlgiersStamp } = require('../utils/time');
const { getTodayAlgiers, getAlgiersDate } = require('../services/profitService');

let io;
function setIo(socketIo) {
  io = socketIo;
}

// MONEY-REJECT-CENTIMES-01 (owner decision, 2026-07-30, scope: treasury only).
// The dinar has no usable subunit in this shop, so every treasury amount that
// arrives from a client MUST be a whole number of dinars. We reject with HTTP
// 400 instead of silently rounding: silent rounding is exactly how the 525
// stray-centime rows measured on 2026-07-30 (MONEY-STRAY-DEDUP-01) appeared.
// Server-derived amounts are deliberately NOT validated here. They are made
// whole at the point of division (splitCents), not at the request boundary.
function findNonWholeDinarField(fields) {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (value === '') {
      // S-2 CHECK — empty string must not reach SQLite uncaught
      return { field, value: '' };
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { field, value: null };
    }
    if (!isWholeDinars(toCents(num))) {
      return { field, value: num };
    }
  }
  return null;
}

function rejectNonWholeDinars(res, fields) {
  const bad = findNonWholeDinarField(fields);
  if (!bad) return false;
  res.status(400).json({
    code: 'NON_WHOLE_DINARS',
    field: bad.field,
    value: bad.value,
    error: `Amount must be a whole number of dinars: ${bad.field}`,
  });
  return true;
}

// Amounts carried by the optional document / ledger payload of every treasury POST.
function ledgerAmountFields(newDoc, entries) {
  const fields = {};
  if (newDoc) {
    fields['newDoc.amount'] = newDoc.amount;
    if (newDoc.amountCents !== undefined) {
      fields['newDoc.amountCents'] = newDoc.amountCents / 100;
    }
  }
  if (Array.isArray(entries)) {
    entries.forEach((entry, index) => {
      fields[`entries[${index}].debit`] = entry.debit;
      fields[`entries[${index}].credit`] = entry.credit;
      if (entry.debitCents !== undefined) {
        fields[`entries[${index}].debitCents`] = entry.debitCents / 100;
      }
      if (entry.creditCents !== undefined) {
        fields[`entries[${index}].creditCents`] = entry.creditCents / 100;
      }
    });
  }
  return fields;
}

const DISALLOWED_TREASURY_ACCOUNTS = new Set([
  'salesrevenue',
  'sales revenue',
  'accountsreceivable',
  'accounts receivable',
  'accountspayable',
  'accounts payable',
  'inventory',
  'cogs',
  'creditmarkup',
  'credit markup',
  'salestaxpayable',
]);

function insertTreasuryDocument(stmt, args) {
  try {
    stmt.run(...args);
  } catch (err) {
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const conflictErr = new Error('معرّف المستند المالي مستخدم مسبقاً (تعارض في المستند)');
      conflictErr.status = 409;
      conflictErr.code = 'DUPLICATE_DOCUMENT_ID';
      throw conflictErr;
    }
    throw err;
  }
}

function insertTreasuryLedgerEntries(entries, forcedDocumentRef = null) {
  if (!entries || !Array.isArray(entries) || entries.length === 0) return;
  const insertLedger = db.prepare(
    'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  entries.forEach(e => {
    const dCents = typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
    const cCents =
      typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
    const effectiveDocRef = forcedDocumentRef || e.documentRef || null;
    try {
      insertLedger.run(
        e.id,
        e.date,
        e.account,
        fromCents(dCents),
        fromCents(cCents),
        dCents,
        cCents,
        e.description,
        effectiveDocRef
      );
    } catch (err) {
      if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const conflictErr = new Error('معرّف قيد اليومية مستخدم مسبقاً (تعارض في القيد المحاسبي)');
        conflictErr.status = 409;
        conflictErr.code = 'DUPLICATE_LEDGER_ENTRY_ID';
        throw conflictErr;
      }
      throw err;
    }
  });
}

// MONEY-FLOAT-EQ-01: every comparison below is done on integer cents.
// Comparing floats with !== made balanced entries look unbalanced.
function validateFinancials(domainAmount, newDoc, entries, options = {}) {
  const amountCents = toCents(Number(domainAmount) || 0);
  const enforceTreasuryAccounts = options.enforceTreasuryAccounts !== false;
  const allowZeroAmountEntries = Boolean(options.allowZeroAmountEntries);
  const allowUniformNegativeAmount = Boolean(options.allowUniformNegativeAmount);

  if (entries && Array.isArray(entries) && entries.length > 0) {
    let debitCents = 0;
    let creditCents = 0;
    const expectNegative = allowUniformNegativeAmount && amountCents < 0;
    for (const e of entries) {
      if (!e || typeof e !== 'object') {
        return { valid: false, error: 'Invalid ledger entry object' };
      }
      const acct = typeof e.account === 'string' ? e.account.trim() : '';
      if (!acct) {
        return { valid: false, error: 'Ledger entry account is required' };
      }
      if (enforceTreasuryAccounts && DISALLOWED_TREASURY_ACCOUNTS.has(acct.toLowerCase())) {
        return {
          valid: false,
          error: `Account "${acct}" is not allowed in treasury/cashflow ledger entries`,
        };
      }
      const hasDebit = e.debit !== undefined && e.debit !== null;
      const hasCredit = e.credit !== undefined && e.credit !== null;
      const hasDebitCents = typeof e.debitCents === 'number';
      const hasCreditCents = typeof e.creditCents === 'number';
      if (hasDebit && !Number.isFinite(Number(e.debit))) {
        return { valid: false, error: 'Invalid debit amount' };
      }
      if (hasCredit && !Number.isFinite(Number(e.credit))) {
        return { valid: false, error: 'Invalid credit amount' };
      }
      if (hasDebitCents && !Number.isInteger(e.debitCents)) {
        return { valid: false, error: 'Non-integer debitCents is not allowed' };
      }
      if (hasCreditCents && !Number.isInteger(e.creditCents)) {
        return { valid: false, error: 'Non-integer creditCents is not allowed' };
      }
      const dCents = hasDebitCents ? e.debitCents : toCents(Number(e.debit) || 0);
      const cCents = hasCreditCents ? e.creditCents : toCents(Number(e.credit) || 0);
      if (hasDebit && hasDebitCents && toCents(Number(e.debit)) !== e.debitCents) {
        return { valid: false, error: 'Conflicting debit and debitCents on ledger entry' };
      }
      if (hasCredit && hasCreditCents && toCents(Number(e.credit)) !== e.creditCents) {
        return { valid: false, error: 'Conflicting credit and creditCents on ledger entry' };
      }
      if (expectNegative) {
        if (dCents > 0 || cCents > 0) {
          return { valid: false, error: 'Mixed-sign ledger entries are not allowed' };
        }
      } else if (dCents < 0 || cCents < 0) {
        return { valid: false, error: 'Negative debit/credit amount is not allowed' };
      }
      if (dCents !== 0 && cCents !== 0) {
        return {
          valid: false,
          error: 'Each ledger entry must have strictly one non-zero side (either debit or credit)',
        };
      }
      if (dCents === 0 && cCents === 0 && !(allowZeroAmountEntries && amountCents === 0)) {
        return {
          valid: false,
          error: 'Each ledger entry must have a non-zero debit or credit amount',
        };
      }
      debitCents = addCents(debitCents, dCents);
      creditCents = addCents(creditCents, cCents);
    }
    if (debitCents !== creditCents) {
      return { valid: false, error: 'Unbalanced ledger entries: debits do not equal credits' };
    }
    if (debitCents !== amountCents) {
      return { valid: false, error: 'Ledger entries sum does not match the record amount' };
    }
  }

  if (newDoc) {
    const docCents =
      typeof newDoc.amountCents === 'number'
        ? newDoc.amountCents
        : toCents(Number(newDoc.amount) || 0);
    if (docCents !== amountCents) {
      return { valid: false, error: 'Document amount does not match the record amount' };
    }
  }

  return { valid: true };
}

// ==========================================
// GET /api/treasury/balances
// ==========================================
router.get(
  '/treasury/balances',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (!tableExists) {
      return res.json({
        success: true,
        balances: {
          cash: { balanceCents: 0, balance: 0 },
          safe: { balanceCents: 0, balance: 0 },
          bank: { balanceCents: 0, balance: 0 },
        },
        totalLiquidityCents: 0,
        totalLiquidity: 0,
        accounts: {},
      });
    }

    const rows = db
      .prepare(
        `SELECT LOWER(account) AS account,
                CAST(COALESCE(SUM(COALESCE(debitCents, 0) - COALESCE(creditCents, 0)), 0) AS INTEGER) AS balanceCents
         FROM ledger
         GROUP BY LOWER(account)`
      )
      .all();

    const accounts = {};
    for (const r of rows) {
      if (r.account) {
        accounts[r.account] = {
          balanceCents: r.balanceCents,
          balance: r.balanceCents / 100,
        };
      }
    }

    const cashCents = accounts.cash?.balanceCents || 0;
    const safeCents = accounts.safe?.balanceCents || 0;
    const bankCents = accounts.bank?.balanceCents || 0;
    const totalLiquidityCents = cashCents + safeCents + bankCents;

    res.json({
      success: true,
      balances: {
        cash: { balanceCents: cashCents, balance: cashCents / 100 },
        safe: { balanceCents: safeCents, balance: safeCents / 100 },
        bank: { balanceCents: bankCents, balance: bankCents / 100 },
      },
      totalLiquidityCents,
      totalLiquidity: totalLiquidityCents / 100,
      accounts,
    });
  })
);

// Fixed Assets
router.get(
  '/assets',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const assets = db.prepare('SELECT * FROM fixed_assets').all();
    res.json({ success: true, assets });
  })
);

router.post(
  '/assets',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateAsset,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...asset } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, asset: null });

    const rejected = rejectNonWholeDinars(res, {
      purchaseValue: asset.purchaseValue,
      salvageValue: asset.salvageValue,
      accumulatedDepreciation: asset.accumulatedDepreciation,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const targetDomainAmount =
      newDoc && newDoc.type === 'depreciation' && newDoc.amount !== undefined
        ? newDoc.amount
        : asset.purchaseValue;
    const val = validateFinancials(targetDomainAmount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    try {
      db.transaction(() => {
        // 1. Insert new Asset (or update accumulatedDepreciation ONLY for depreciation postings)
        const existingAsset = db
          .prepare(
            'SELECT id, purchaseValueCents, accumulatedDepreciationCents FROM fixed_assets WHERE id = ?'
          )
          .get(asset.id);
        const incomingPurchaseCents = toCents(Number(asset.purchaseValue) || 0);
        const assetHasLedgerOrDoc = Boolean(
          newDoc || (Array.isArray(entries) && entries.length > 0)
        );
        if (existingAsset) {
          if (newDoc && newDoc.type === 'depreciation') {
            const nextAccCents = toCents(Number(asset.accumulatedDepreciation) || 0);
            const purchaseValCents = existingAsset.purchaseValueCents ?? 0;
            if (
              nextAccCents < (existingAsset.accumulatedDepreciationCents ?? 0) ||
              nextAccCents > purchaseValCents
            ) {
              const err = new Error('قيمة الإهلاك المتراكم غير صالحة أو تتجاوز قيمة الأصل');
              err.status = 400;
              err.code = 'INVALID_DEPRECIATION';
              throw err;
            }
            db.prepare(
              `UPDATE fixed_assets
               SET accumulatedDepreciation = ?, accumulatedDepreciationCents = ?,
                   lastDepreciationDate = ?, status = ?
               WHERE id = ?`
            ).run(
              fromCents(nextAccCents),
              nextAccCents,
              asset.lastDepreciationDate,
              asset.status,
              asset.id
            );
          } else if (
            !assetHasLedgerOrDoc &&
            incomingPurchaseCents === existingAsset.purchaseValueCents
          ) {
            db.prepare(
              `UPDATE fixed_assets
               SET name = ?, category = ?, purchaseDate = ?,
                   salvageValue = ?, salvageValueCents = ?,
                   usefulLifeMonths = ?, lastDepreciationDate = ?, status = ?
               WHERE id = ?`
            ).run(
              asset.name,
              asset.category,
              asset.purchaseDate,
              asset.salvageValue,
              toCents(Number(asset.salvageValue) || 0),
              asset.usefulLifeMonths,
              asset.lastDepreciationDate,
              asset.status,
              asset.id
            );
          } else {
            const conflictErr = new Error('معرّف الأصل الثابت مستخدم مسبقاً');
            conflictErr.status = 409;
            conflictErr.code = 'DUPLICATE_ID';
            throw conflictErr;
          }
        } else {
          db.prepare(
            `
          INSERT INTO fixed_assets (
            id, name, category, purchaseDate,
            purchaseValue, purchaseValueCents,
            salvageValue, salvageValueCents,
            usefulLifeMonths,
            accumulatedDepreciation, accumulatedDepreciationCents,
            lastDepreciationDate, status
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
          ).run(
            asset.id,
            asset.name,
            asset.category,
            asset.purchaseDate,
            asset.purchaseValue,
            toCents(Number(asset.purchaseValue) || 0),
            asset.salvageValue,
            toCents(Number(asset.salvageValue) || 0),
            asset.usefulLifeMonths,
            asset.accumulatedDepreciation,
            toCents(Number(asset.accumulatedDepreciation) || 0),
            asset.lastDepreciationDate,
            asset.status
          );
        }

        // 2. Insert Document if provided
        if (newDoc) {
          const docAmountCents =
            typeof newDoc.amountCents === 'number'
              ? newDoc.amountCents
              : toCents(Number(newDoc.amount) || 0);
          const touchesCash =
            Array.isArray(entries) && entries.length > 0
              ? entries.some(e => String(e.account || '').toLowerCase() === 'cash')
              : (asset.paymentSource || 'cash') === 'cash';
          const shift =
            touchesCash && req && (req.user?.id || req.user?.uid)
              ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                  db
                ).findOpenShiftForCashier(req.user.id || req.user.uid)
              : undefined;
          const assetMetadata = {
            assetId: asset.id,
            paymentSource: asset.paymentSource || 'cash',
          };
          if (shift) assetMetadata.shiftId = shift.id;
          if (req.user?.id || req.user?.uid) assetMetadata.recordedBy = req.user.id || req.user.uid;
          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              newDoc.id,
              newDoc.type,
              newDoc.date,
              newDoc.amount,
              docAmountCents,
              newDoc.status,
              typeof newDoc.reference === 'string' ? newDoc.reference : '',
              JSON.stringify(assetMetadata),
            ]
          );
        }

        // 3. Insert Ledger if provided
        insertTreasuryLedgerEntries(entries, newDoc?.id || null);

        logAudit(
          req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
          'UPSERT_FIXED_ASSET',
          'fixed_asset',
          asset.id,
          {
            name: asset.name,
            purchaseValue: asset.purchaseValue,
            paymentSource: asset.paymentSource || 'cash',
          },
          req.ip
        );

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'ASSET_CREATED',
          entityType: 'fixed_asset',
          entityId: asset.id,
          ip: req.ip,
          details: {
            name: asset.name,
            purchaseValue: asset.purchaseValue,
            paymentSource: asset.paymentSource || 'cash',
            documentId: newDoc?.id || null,
          },
        });

        idem.record(idempotencyKey, asset.id);
      })();
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const savedAsset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(asset.id) || asset;

    if (io) {
      io.emit('treasury_delta', { type: 'asset', data: savedAsset });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, asset: savedAsset });
  })
);

// Dispose / write-off an active fixed asset atomically
router.post(
  '/assets/:id/dispose',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateAssetDispose,
  asyncHandler(async (req, res) => {
    const assetId = String(req.params.id || '').trim();
    const { idempotencyKey, date, reason, writeOffAmount, newDoc, entries } = req.body;
    if (!assetId) return res.status(400).json({ error: 'Asset ID is required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, asset: null });

    const effectiveDate = date || getTodayAlgiers();

    const rejected = rejectNonWholeDinars(res, {
      ...(writeOffAmount !== undefined ? { writeOffAmount } : {}),
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    if (newDoc || (Array.isArray(entries) && entries.length > 0)) {
      const targetDomain = Number(writeOffAmount ?? newDoc?.amount ?? 0);
      const val = validateFinancials(targetDomain, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });
    }

    let updatedAsset = null;
    try {
      db.transaction(() => {
        const existing = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(assetId);
        if (!existing) {
          const err = new Error('الأصل الثابت غير موجود');
          err.status = 404;
          err.code = 'ASSET_NOT_FOUND';
          throw err;
        }
        if (existing.status === 'disposed') {
          const err = new Error('هذا الأصل مستبعد أو مستهلك بالكامل مسبقاً');
          err.status = 409;
          err.code = 'ASSET_ALREADY_DISPOSED';
          throw err;
        }

        const writeOffVal = Number(writeOffAmount) || 0;
        const writeOffCents = toCents(writeOffVal);
        const currentAccCents =
          existing.accumulatedDepreciationCents ??
          toCents(Number(existing.accumulatedDepreciation) || 0);
        const nextAccCents = currentAccCents + writeOffCents;
        const purchaseValCents =
          existing.purchaseValueCents ?? toCents(Number(existing.purchaseValue) || 0);
        if (nextAccCents > purchaseValCents) {
          const err = new Error('قيمة التكهين تتجاوز القيمة الدفترية المتبقية للأصل');
          err.status = 400;
          err.code = 'WRITEOFF_EXCEEDS_BOOK_VALUE';
          throw err;
        }

        db.prepare(
          `UPDATE fixed_assets
           SET status = 'disposed',
               accumulatedDepreciation = ?,
               accumulatedDepreciationCents = ?,
               lastDepreciationDate = ?
           WHERE id = ?`
        ).run(nextAccCents / 100, nextAccCents, effectiveDate, assetId);

        if (newDoc && writeOffCents > 0) {
          const docAmountCents =
            typeof newDoc.amountCents === 'number'
              ? newDoc.amountCents
              : toCents(Number(newDoc.amount) || 0);
          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              newDoc.id,
              newDoc.type || 'depreciation',
              newDoc.date || effectiveDate,
              newDoc.amount ?? writeOffVal,
              docAmountCents,
              newDoc.status || 'posted',
              newDoc.reference || reason || `استبعاد وتكهين أصل ثابت: ${existing.name}`,
              JSON.stringify({
                assetId,
                disposalReason: reason || '',
                recordedBy: req.user?.id || req.user?.uid || 'system',
              }),
            ]
          );
        }

        insertTreasuryLedgerEntries(entries, newDoc?.id || null);

        updatedAsset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?').get(assetId);
        logAudit(
          req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
          'DISPOSE_FIXED_ASSET',
          'fixed_asset',
          assetId,
          { reason: reason || '', writeOffAmount: writeOffVal, date: effectiveDate },
          req.ip
        );
        // P1-5: writing off an asset moves money — sealed in the same transaction.
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || 'system',
          action: 'ASSET_DISPOSED',
          entityType: 'fixed_asset',
          entityId: assetId,
          ip: req.ip,
          details: {
            reason: reason || '',
            writeOffAmount: writeOffVal,
            date: effectiveDate,
            documentId: newDoc?.id || null,
            entryCount: Array.isArray(entries) ? entries.length : 0,
          },
        });

        idem.record(idempotencyKey, assetId);
      })();
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (io && updatedAsset) {
      io.emit('treasury_delta', { type: 'asset', data: updatedAsset });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, asset: updatedAsset });
  })
);

// Depreciation batch — atomic: update N assets + insert 1 document + 2 ledger entries
router.post(
  '/assets/depreciation/batch',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateDepreciationBatch,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, date, totalDepreciationAmount, items, newDoc, entries } = req.body;

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, updatedAssets: [] });

    const dinarFields = {
      totalDepreciationAmount,
      ...ledgerAmountFields(newDoc, entries),
    };
    items.forEach((item, idx) => {
      dinarFields[`items[${idx}].depreciationForPeriod`] = item.depreciationForPeriod;
      dinarFields[`items[${idx}].newAccumulated`] = item.newAccumulated;
    });
    if (rejectNonWholeDinars(res, dinarFields)) return;

    const val = validateFinancials(totalDepreciationAmount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    const totalBatchCents = toCents(Number(totalDepreciationAmount) || 0);
    const seenAssetIds = new Set();
    let sumItemDeltasCents = 0;
    for (const item of items) {
      const aid = String(item.assetId || '').trim();
      if (!aid || seenAssetIds.has(aid)) {
        return res.status(400).json({
          error: `توجد أصول مكررة داخل دفعة الإهلاك (${aid || 'غير محدد'})`,
          code: 'DUPLICATE_ASSET_IN_BATCH',
        });
      }
      seenAssetIds.add(aid);
      sumItemDeltasCents = addCents(
        sumItemDeltasCents,
        toCents(Number(item.depreciationForPeriod) || 0)
      );
    }
    if (sumItemDeltasCents !== totalBatchCents) {
      return res.status(400).json({
        error: 'مجموع أقساط إهلاك الأصول لا يطابق الإجمالي المطلوب اعتماده',
        code: 'BATCH_TOTAL_MISMATCH',
      });
    }

    const updatedAssets = [];
    try {
      db.transaction(() => {
        const selectAsset = db.prepare('SELECT * FROM fixed_assets WHERE id = ?');
        const updateAsset = db.prepare(
          `UPDATE fixed_assets
           SET accumulatedDepreciation = ?,
               accumulatedDepreciationCents = ?,
               lastDepreciationDate = ?,
               status = ?
           WHERE id = ?`
        );

        for (const item of items) {
          const existing = selectAsset.get(item.assetId);
          if (!existing) {
            const err = new Error(`الأصل غير موجود: ${item.assetId}`);
            err.status = 404;
            err.code = 'ASSET_NOT_FOUND';
            throw err;
          }
          if (existing.status === 'disposed') {
            const err = new Error(`الأصل مستبعد مسبقاً: ${existing.name}`);
            err.status = 409;
            err.code = 'ASSET_ALREADY_DISPOSED';
            throw err;
          }

          const depYmd = getAlgiersDate(date) || String(date || '').slice(0, 10);
          const lastDepYmd = existing.lastDepreciationDate
            ? getAlgiersDate(existing.lastDepreciationDate) ||
              String(existing.lastDepreciationDate).slice(0, 10)
            : '';
          if (lastDepYmd && depYmd && depYmd <= lastDepYmd) {
            const err = new Error(
              `تم احتساب إهلاك الأصل (${existing.name}) مسبقاً حتى تاريخ ${lastDepYmd}`
            );
            err.status = 409;
            err.code = 'ASSET_ALREADY_DEPRECIATED_FOR_PERIOD';
            throw err;
          }

          const purchaseCents =
            existing.purchaseValueCents ?? toCents(Number(existing.purchaseValue) || 0);
          const salvageCents =
            existing.salvageValueCents ?? toCents(Number(existing.salvageValue) || 0);
          const currentAccCents =
            existing.accumulatedDepreciationCents ??
            toCents(Number(existing.accumulatedDepreciation) || 0);
          const periodCents = toCents(Number(item.depreciationForPeriod) || 0);
          const maxDepCents = Math.max(0, purchaseCents - salvageCents);
          const nextAccCents = currentAccCents + periodCents;

          if (nextAccCents > maxDepCents) {
            const err = new Error(
              `قسط الإهلاك للأصل (${existing.name}) يتجاوز القيمة القابلة للإهلاك المتبقية`
            );
            err.status = 400;
            err.code = 'DEPRECIATION_EXCEEDS_BOOK_VALUE';
            throw err;
          }

          const finalStatus = nextAccCents >= maxDepCents ? 'disposed' : item.newStatus;

          updateAsset.run(nextAccCents / 100, nextAccCents, date, finalStatus, item.assetId);
          updatedAssets.push(selectAsset.get(item.assetId));
        }

        // 2. Insert single depreciation document
        if (newDoc) {
          const docAmountCents =
            typeof newDoc.amountCents === 'number'
              ? newDoc.amountCents
              : toCents(Number(newDoc.amount) || 0);
          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              newDoc.id,
              newDoc.type,
              newDoc.date,
              newDoc.amount,
              docAmountCents,
              newDoc.status,
              newDoc.reference || '',
              JSON.stringify({
                batchDepreciation: true,
                assetCount: items.length,
                recordedBy: req.user?.id || req.user?.uid || 'system',
              }),
            ]
          );
        }

        // 3. Insert shared ledger entries
        insertTreasuryLedgerEntries(entries, newDoc?.id || null);

        logAudit(
          req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
          'BATCH_DEPRECIATION',
          'fixed_asset',
          date,
          { totalDepreciationAmount, count: items.length },
          req.ip
        );

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'ASSET_DEPRECIATION_BATCH',
          entityType: 'fixed_asset',
          entityId: newDoc?.id || `batch-${date}`,
          ip: req.ip,
          details: {
            date,
            totalDepreciationAmount,
            count: items.length,
            documentId: newDoc?.id || null,
          },
        });

        idem.record(idempotencyKey, `batch-${date}`);
      })();
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (io) {
      io.emit('treasury_delta', {
        type: 'depreciation_batch',
        data: { date, totalDepreciationAmount, count: items.length, assets: updatedAssets },
      });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, count: items.length, updatedAssets });
  })
);

// Loans
router.get(
  '/loans',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const loans = db.prepare('SELECT * FROM loans ORDER BY issueDate DESC, id DESC').all();
    res.json({ success: true, loans });
  })
);

router.get(
  '/loans/:id/payments',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const loanId = String(req.params.id || '').trim();
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
    if (!loan) {
      return res.status(404).json({ error: 'السلفة غير موجودة', code: 'LOAN_NOT_FOUND' });
    }
    const payments = db
      .prepare('SELECT * FROM loan_payments WHERE loan_id = ? ORDER BY date DESC, id DESC')
      .all(loanId);
    res.json({ success: true, loan, payments });
  })
);

router.post(
  '/loans',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateLoan,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, paymentSource, ...loan } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, loan: null });

    const rejected = rejectNonWholeDinars(res, {
      totalAmount: loan.totalAmount,
      paidAmount: loan.paidAmount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(loan.totalAmount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    const effectiveSource = paymentSource || loan.paymentSource || 'cash';

    try {
      db.transaction(() => {
        const existingLoanRow = db
          .prepare('SELECT id, totalAmountCents, paidAmountCents FROM loans WHERE id = ?')
          .get(loan.id);
        const incomingLoanTotalCents = toCents(Number(loan.totalAmount) || 0);
        const incomingLoanPaidCents = toCents(Number(loan.paidAmount) || 0);
        const loanHasLedgerOrDoc = Boolean(
          newDoc || (Array.isArray(entries) && entries.length > 0)
        );
        if (existingLoanRow) {
          const hasPaymentsOrDoc = Boolean(
            db
              .prepare(
                `SELECT 1 FROM loan_payments WHERE loan_id = ?
                 UNION ALL
                 SELECT 1 FROM documents WHERE json_extract(metadata, '$.loanId') = ?
                 LIMIT 1`
              )
              .get(loan.id, loan.id)
          );
          const sameAmounts =
            incomingLoanTotalCents === existingLoanRow.totalAmountCents &&
            incomingLoanPaidCents === existingLoanRow.paidAmountCents;
          if (!loanHasLedgerOrDoc && (sameAmounts || !hasPaymentsOrDoc)) {
            db.prepare(
              `UPDATE loans
               SET employeeName = ?, issueDate = ?, totalAmount = ?, totalAmountCents = ?,
                   paidAmount = ?, paidAmountCents = ?, status = ?, notes = ?
               WHERE id = ?`
            ).run(
              loan.employeeName,
              loan.issueDate,
              loan.totalAmount,
              incomingLoanTotalCents,
              loan.paidAmount || 0,
              incomingLoanPaidCents,
              loan.status,
              loan.notes || '',
              loan.id
            );
          } else {
            const conflictErr = new Error('معرّف السلفة مستخدم مسبقاً');
            conflictErr.status = 409;
            conflictErr.code = 'DUPLICATE_ID';
            throw conflictErr;
          }
        } else {
          db.prepare(
            `
          INSERT INTO loans (
            id, employeeName, issueDate,
            totalAmount, totalAmountCents,
            paidAmount, paidAmountCents,
            status, notes
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
          ).run(
            loan.id,
            loan.employeeName,
            loan.issueDate,
            loan.totalAmount,
            incomingLoanTotalCents,
            loan.paidAmount || 0,
            incomingLoanPaidCents,
            loan.status,
            loan.notes || ''
          );
        }

        if (newDoc) {
          const loanCents = toCents(Number(loan.totalAmount) || 0);
          const touchesCash =
            Array.isArray(entries) && entries.length > 0
              ? entries.some(e => String(e.account || '').toLowerCase() === 'cash')
              : effectiveSource === 'cash';
          const shift =
            touchesCash && req && (req.user?.id || req.user?.uid)
              ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                  db
                ).findOpenShiftForCashier(req.user.id || req.user.uid)
              : undefined;

          const docMetadata = {
            loanId: loan.id,
            paymentSource: effectiveSource,
          };
          if (shift) docMetadata.shiftId = shift.id;
          if (req.user?.id || req.user?.uid) docMetadata.recordedBy = req.user.id || req.user.uid;

          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              newDoc.id,
              newDoc.type,
              newDoc.date,
              newDoc.amount,
              loanCents,
              newDoc.status,
              newDoc.reference || '',
              JSON.stringify(docMetadata),
            ]
          );
        }

        insertTreasuryLedgerEntries(entries, newDoc?.id || null);

        logAudit(
          req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
          'ISSUE_LOAN',
          'loan',
          loan.id,
          {
            employeeName: loan.employeeName,
            totalAmount: loan.totalAmount,
            paymentSource: effectiveSource,
          },
          req.ip
        );

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          action: 'LOAN_CREATED',
          entityType: 'loan',
          entityId: loan.id,
          ip: req.ip,
          details: {
            employeeName: loan.employeeName,
            totalAmount: loan.totalAmount,
            paymentSource: effectiveSource,
            documentId: newDoc?.id || null,
          },
        });

        idem.record(idempotencyKey, loan.id);
      })();
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const savedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id) || loan;

    if (io) {
      io.emit('treasury_delta', { type: 'loan', data: savedLoan });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, loan: savedLoan });
  })
);

router.post(
  '/loans/:id/payment',
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { idempotencyKey, newDoc, entries, payment, paymentSource } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true });

    if (!payment || typeof payment !== 'object') {
      return res.status(400).json({ error: 'payment object required', code: 'INVALID_PAYMENT' });
    }
    const numAmount = Number(payment.amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      return res
        .status(400)
        .json({ error: 'payment.amount must be a positive number', code: 'INVALID_AMOUNT' });
    }

    const rejected = rejectNonWholeDinars(res, {
      'payment.amount': payment?.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(payment.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    const existingLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);
    if (!existingLoan) {
      return res.status(404).json({ error: 'Loan not found', code: 'LOAN_NOT_FOUND' });
    }
    const currentPaidCents =
      existingLoan.paidAmountCents ?? toCents(Number(existingLoan.paidAmount) || 0);
    const totalCents =
      existingLoan.totalAmountCents ?? toCents(Number(existingLoan.totalAmount) || 0);
    const remainingCents = Math.max(0, totalCents - currentPaidCents);
    const paymentCents = toCents(numAmount);

    if (remainingCents <= 0 || existingLoan.status === 'paid') {
      return res.status(409).json({
        error: 'تم سداد هذه السلفة بالكامل مسبقاً',
        code: 'LOAN_ALREADY_PAID',
        remainingCents: 0,
      });
    }

    if (paymentCents > remainingCents) {
      return res.status(400).json({
        error: `المبلغ المدفوع (${numAmount} دج) يتجاوز الرصيد المتبقي للقرض (${remainingCents / 100} دج)`,
        code: 'OVERPAYMENT_NOT_ALLOWED',
        remainingCents,
      });
    }

    const effectiveSource =
      paymentSource === 'safe' || paymentSource === 'bank' ? paymentSource : 'cash';

    let updatedLoan = null;
    let paymentApplied = false;
    try {
      db.transaction(() => {
        // LOAN-PAYMENT-DOUBLE-01: the payment row is inserted with OR IGNORE, so a
        // replayed payment id inserts nothing. The balance must move ONLY when the
        // row was actually written, otherwise the same payment is counted twice.
        const inserted = db
          .prepare(
            `
        INSERT OR IGNORE INTO loan_payments (
          id, loan_id, date,
          amount, amountCents,
          notes
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `
          )
          .run(
            payment.id,
            id,
            payment.date,
            payment.amount,
            toCents(Number(payment.amount) || 0),
            payment.notes || ''
          );

        paymentApplied = inserted.changes > 0;

        if (paymentApplied) {
          // MONEY-FLOAT-EQ-01: cents is the source of truth; derive legacy float from cents.
          db.prepare(
            `
        UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
        WHERE id = ?
      `
          ).run(paymentCents, paymentCents, id);

          // MONEY-FLOAT-EQ-01: compare integer cents, never floats.
          db.prepare(
            `
        UPDATE loans SET status = 'paid'
        WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)
      `
          ).run(id);
        }

        updatedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);

        const docId = newDoc?.id || `DOC-LPAY-${payment.id || Date.now()}`;
        const docDate = newDoc?.date || payment.date || getNowAlgiersStamp();
        const docAmount = newDoc?.amount ?? numAmount;
        const docAmountCents = toCents(docAmount);

        if (paymentApplied) {
          const touchesCash =
            Array.isArray(entries) && entries.length > 0
              ? entries.some(e => String(e.account || '').toLowerCase() === 'cash')
              : effectiveSource === 'cash';

          const shift =
            touchesCash && req && (req.user?.id || req.user?.uid)
              ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                  db
                ).findOpenShiftForCashier(req.user.id || req.user.uid)
              : undefined;
          const loanMetadata = {
            loanId: id,
            paymentSource: effectiveSource,
          };
          if (shift) loanMetadata.shiftId = shift.id;
          if (req.user?.id || req.user?.uid) loanMetadata.recordedBy = req.user.id || req.user.uid;

          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              docId,
              newDoc?.type || 'loan_payment',
              docDate,
              docAmount,
              docAmountCents,
              newDoc?.status || 'posted',
              newDoc?.reference || `سداد سلفة: ${existingLoan.employeeName}`,
              JSON.stringify(loanMetadata),
            ]
          );

          if (entries && Array.isArray(entries) && entries.length > 0) {
            insertTreasuryLedgerEntries(entries, docId);
          } else {
            // Auto-generate balanced entries to keep ledger in sync while respecting paymentSource
            const debitAccount = effectiveSource === 'cash' ? 'Cash' : effectiveSource;
            insertTreasuryLedgerEntries([
              {
                id: `LED-${docId}-1`,
                date: docDate,
                account: debitAccount,
                debit: docAmount,
                credit: 0,
                debitCents: docAmountCents,
                creditCents: 0,
                description: `دخول نقدية سداد سلفة: ${existingLoan.employeeName}`,
                documentRef: docId,
              },
              {
                id: `LED-${docId}-2`,
                date: docDate,
                account: 'loans_receivable',
                debit: 0,
                credit: docAmount,
                debitCents: 0,
                creditCents: docAmountCents,
                description: `سداد سلفة: ${existingLoan.employeeName}`,
                documentRef: docId,
              },
            ]);
          }

          logAudit(
            req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
            'LOAN_PAYMENT',
            'loan',
            id,
            { amount: numAmount, paymentSource: effectiveSource, paymentId: payment.id },
            req.ip
          );
        }

        // P1-5: only a payment that actually applied is sealed (a replayed
        // idempotency key inserts nothing and must not create a ledger row).
        if (paymentApplied) {
          appendFromActor(db, {
            actor: req.user?.username || req.user?.fullName || 'system',
            action: 'LOAN_PAYMENT',
            entityType: 'loan',
            entityId: String(id),
            ip: req.ip,
            details: {
              paymentId: payment.id,
              amount: Number(payment.amount) || 0,
              paymentSource: effectiveSource,
              documentId: newDoc?.id || (payment?.id ? `DOC-LPAY-${payment.id}` : null),
            },
          });
        }

        idem.record(idempotencyKey, payment.id);
      })();
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (io) {
      if (updatedLoan) io.emit('treasury_delta', { type: 'loan', data: updatedLoan });
      const resolvedLoanDocId = newDoc?.id || (payment?.id ? `DOC-LPAY-${payment.id}` : null);
      if (resolvedLoanDocId) emitDocumentsDelta(io, db, [resolvedLoanDocId]);
      if (entries && entries.length > 0) {
        emitLedgerDelta(io, entries);
      } else if (resolvedLoanDocId) {
        emitLedgerDelta(io, db, resolvedLoanDocId);
      }
    }

    res.json({ success: true, duplicate: false, applied: paymentApplied, loan: updatedLoan });
  })
);

// Expenses
router.get(
  '/expenses',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const expenses = db.prepare('SELECT * FROM expenses ORDER BY date DESC, id DESC').all();
    res.json({ success: true, expenses });
  })
);

router.post(
  '/expenses',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateExpense,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...expense } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, expense: null });

    const rejected = rejectNonWholeDinars(res, {
      amount: expense.amount,
      ...(expense.amountCents !== undefined && expense.amountCents !== null
        ? { amountCents: Number(expense.amountCents) / 100 }
        : {}),
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const amountCents = toCents(Number(expense.amount) || 0);
    if (
      expense.amountCents !== undefined &&
      expense.amountCents !== null &&
      Number(expense.amountCents) !== amountCents
    ) {
      return res.status(400).json({
        error: 'Conflicting expense amount and amountCents',
        code: 'AMOUNT_CENTS_MISMATCH',
        amountCents: Number(expense.amountCents),
        expectedAmountCents: amountCents,
      });
    }

    const val = validateFinancials(expense.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    const paymentSource = expense.paymentSource || 'cash';
    const recipient = expense.recipient ? String(expense.recipient).trim() : null;

    try {
      db.transaction(() => {
        const existingExp = db
          .prepare('SELECT id, amountCents FROM expenses WHERE id = ?')
          .get(expense.id);
        const expHasLedgerOrDoc = Boolean(newDoc || (Array.isArray(entries) && entries.length > 0));
        if (existingExp) {
          const hadPostedLedger = Boolean(
            db
              .prepare(
                `SELECT 1 FROM audit_log
                 WHERE action = 'EXPENSE_CREATED'
                   AND (entity_id = ? OR json_extract(payload_json, '$.expenseId') = ?)
                   AND COALESCE(json_extract(payload_json, '$.entryCount'), 0) > 0
                 LIMIT 1`
              )
              .get(expense.id, expense.id)
          );
          if (!expHasLedgerOrDoc && (!hadPostedLedger || amountCents === existingExp.amountCents)) {
            db.prepare(
              `UPDATE expenses
               SET amount = ?, amountCents = ?, date = ?, notes = ?, category = ?, reference = ?, paymentSource = ?, recipient = ?
               WHERE id = ?`
            ).run(
              expense.amount,
              amountCents,
              expense.date,
              expense.notes || '',
              expense.category || '',
              expense.reference || '',
              paymentSource,
              recipient,
              expense.id
            );
          } else {
            const conflictErr = new Error('معرّف المصروف مستخدم مسبقاً');
            conflictErr.status = 409;
            conflictErr.code = 'DUPLICATE_ID';
            throw conflictErr;
          }
        } else {
          db.prepare(
            `
          INSERT INTO expenses (
            id, amount, amountCents,
            date, notes, category, reference,
            paymentSource, recipient
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
          ).run(
            expense.id,
            expense.amount,
            amountCents,
            expense.date,
            expense.notes || '',
            expense.category || '',
            expense.reference || '',
            paymentSource,
            recipient
          );
        }

        if (newDoc) {
          const expenseCents = amountCents;
          const touchesCash =
            paymentSource === 'cash' ||
            (Array.isArray(entries) &&
              entries.some(e => String(e.account || '').toLowerCase() === 'cash'));
          const shift =
            touchesCash && req && (req.user?.id || req.user?.uid)
              ? new (require('../repositories/shifts.repository').ShiftsRepository)(
                  db
                ).findOpenShiftForCashier(req.user.id || req.user.uid)
              : undefined;

          const docMetadata = {
            category: expense.category || 'expense',
            paymentSource,
            recipient: recipient || undefined,
          };
          if (shift) docMetadata.shiftId = shift.id;
          if (req.user?.id) docMetadata.recordedBy = req.user.id;

          insertTreasuryDocument(
            db.prepare(
              'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            ),
            [
              newDoc.id,
              newDoc.type,
              newDoc.date,
              newDoc.amount,
              expenseCents,
              newDoc.status || 'posted',
              newDoc.reference || '',
              JSON.stringify(docMetadata),
              idempotencyKey,
            ]
          );
        }

        insertTreasuryLedgerEntries(entries, newDoc?.id || null);

        idem.record(idempotencyKey, expense.id);

        // P1-5: expenses move cash — sealed inside the same transaction.
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || 'system',
          action: 'EXPENSE_CREATED',
          entityType: 'expense',
          entityId: newDoc?.id || expense.id || null,
          ip: req.ip,
          details: {
            expenseId: expense.id || null,
            amount: fromCents(amountCents),
            category: expense.category || null,
            entryCount: Array.isArray(entries) ? entries.length : 0,
            idempotencyKey,
          },
        });
      })();
    } catch (err) {
      if (err?.status) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const savedExpense = {
      ...expense,
      amountCents,
      paymentSource,
      recipient,
    };

    if (io) {
      io.emit('treasury_delta', { type: 'expense', data: savedExpense });
      if (newDoc?.id) emitDocumentsDelta(io, db, [newDoc.id]);
      if (entries && entries.length > 0) emitLedgerDelta(io, entries);
    }

    res.json({ success: true, duplicate: false, expense: savedExpense });
  })
);

// Expense Templates
router.get(
  '/expense-templates',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const templates = db.prepare('SELECT * FROM expense_templates ORDER BY name ASC').all();
    // SQLite returns 0/1 for booleans.
    const mapped = templates.map(t => ({ ...t, isFixed: t.isFixed === 1 }));
    res.json({ success: true, templates: mapped });
  })
);

router.post(
  '/expense-templates',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { idempotencyKey, ...template } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, template: null });

    const rejected = rejectNonWholeDinars(res, {
      amount: template.amount,
    });
    if (rejected) return;

    if (template.amount !== undefined && Number(template.amount) <= 0) {
      return res.status(400).json({ error: 'amount must be positive' });
    }

    if (!template.id || typeof template.id !== 'string' || !template.id.trim()) {
      return res.status(400).json({ error: 'template id is required' });
    }
    if (!template.name || typeof template.name !== 'string' || !template.name.trim()) {
      return res.status(400).json({ error: 'template name is required' });
    }

    const tplAmountCents = toCents(Number(template.amount) || 0);

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expense_templates (
          id, name, amount, amountCents,
          category, frequency, isFixed
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        template.id,
        template.name,
        template.amount,
        tplAmountCents,
        template.category || '',
        template.frequency || 'adhoc',
        template.isFixed ? 1 : 0
      );
      idem.record(idempotencyKey, template.id);
      logAudit(
        req.user?.fullName || req.user?.username || String(req.user?.id ?? 'system'),
        'UPSERT_EXPENSE_TEMPLATE',
        'expense_template',
        template.id,
        { name: template.name, amountCents: tplAmountCents },
        req.ip
      );
    })();

    const mapped = { ...template, amountCents: tplAmountCents, isFixed: !!template.isFixed };
    if (io) {
      io.emit('treasury_delta', { type: 'expense_template', data: mapped });
    }

    res.json({ success: true, duplicate: false, template: mapped });
  })
);

router.delete(
  '/expense-templates/:id',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const templateId = String(req.params.id || '').trim();
    if (!templateId) {
      return res.status(400).json({ error: 'template id required' });
    }

    const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
    if (idempotencyKey) {
      const seen = idem.find(idempotencyKey);
      if (seen) {
        return res.json({ success: true, duplicate: true, deletedId: templateId });
      }
    }

    let deletedChanges = 0;
    db.transaction(() => {
      const info = db.prepare('DELETE FROM expense_templates WHERE id = ?').run(templateId);
      deletedChanges = info.changes;
      if (deletedChanges > 0) {
        if (idempotencyKey) {
          idem.record(idempotencyKey, templateId);
        }
        logAudit(
          req.user?.fullName || req.user?.username || 'system',
          'DELETE_EXPENSE_TEMPLATE',
          'expense_template',
          templateId,
          { deleted: true },
          req.ip
        );
      }
    })();

    if (deletedChanges === 0) {
      return res.status(404).json({ error: 'Expense template not found' });
    }

    if (io) {
      io.emit('treasury_delta', { type: 'expense_template_deleted', data: { id: templateId } });
    }

    res.json({
      success: true,
      duplicate: false,
      deletedId: templateId,
      deleted: true,
    });
  })
);

module.exports = {
  router,
  setIo,
  findNonWholeDinarField,
  rejectNonWholeDinars,
  ledgerAmountFields,
  validateFinancials,
};
