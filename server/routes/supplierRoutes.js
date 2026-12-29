const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { randomUUID: uuidv4 } = require('crypto');
const { idem } = require('../services/idempotencyService');
const { toCents, fromCents, addCents, subCents, mulCents } = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { settleSupplierInvoiceRowInTx } = require('../services/purchaseService');
const AppError = require('../errors/AppError');
const {
  assertValidQuantityValue,
  isFractionalUnitType,
  InsufficientStockError,
} = require('../checkoutGuards');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('../services/auditLog.service');
const { extractIdempotencyKey } = require('../idempotency');
const { getNowAlgiersStamp } = require('../utils/time');
const { sendInternalError } = require('../utils/sendInternalError');
const {
  emitSuppliersDelta,
  emitDocumentsDelta,
  emitLedgerDelta,
} = require('../services/realtimeDelta');

// Real-time socket emitter shim
let _io = null;
router.setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// Ensure only authorized users can access suppliers
router.use(requireRole('admin', 'manager'));

// GET /api/suppliers
router.get('/', (req, res) => {
  try {
    const suppliers = db
      .prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC')
      .all();
    res.json({ success: true, suppliers });
  } catch (err) {
    sendInternalError(res, err, 'GET /suppliers', { includeSuccessFalse: true });
  }
});

const EXTENDED_SUPPLIER_FIELDS = [
  'phoneSecondary',
  'driverPlate',
  'nif',
  'rc',
  'nis',
  'articleNo',
  'ccp',
  'rib',
  'marketRegion',
];

function getAvailableSupplierCols() {
  try {
    const cols = db.prepare('PRAGMA table_info(suppliers)').all();
    return new Set(cols.map(c => c.name));
  } catch {
    return new Set();
  }
}

// POST /api/suppliers (Create)
router.post('/', (req, res) => {
  try {
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;
    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const {
      id = uuidv4(),
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents = 50000000,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
    } = req.body;

    if (!name) return res.status(400).json({ success: false, error: 'Name is required' });
    if (
      creditLimitCents !== undefined &&
      creditLimitCents !== null &&
      (typeof creditLimitCents !== 'number' ||
        !Number.isSafeInteger(creditLimitCents) ||
        creditLimitCents < 0 ||
        creditLimitCents % 100 !== 0)
    ) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CREDIT_LIMIT',
        error: 'السقف الائتماني للمورد يجب أن يكون عدداً صحيحاً غير سالب بمضاعفات 100 سنتيم',
      });
    }

    const resolvedTaxId = tax_id || req.body.nif || null;
    const availableCols = getAvailableSupplierCols();
    const extraCols = EXTENDED_SUPPLIER_FIELDS.filter(col => availableCols.has(col));

    let newSupplier;
    db.transaction(() => {
      const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      if (existing) {
        newSupplier = existing;
      } else {
        const baseCols = [
          'id',
          'name',
          'company',
          'phone',
          'email',
          'address',
          'tax_id',
          'category',
          'creditLimitCents',
          'communicationMethod',
          'driverName',
          'paymentTerms',
          'internalNotes',
          ...extraCols,
        ];
        const placeholdersSql = baseCols.map(() => '?').join(', ');
        const stmt = db.prepare(
          `INSERT INTO suppliers (${baseCols.join(', ')}) VALUES (${placeholdersSql})`
        );

        stmt.run(
          id,
          name,
          company,
          phone,
          email,
          address,
          resolvedTaxId,
          category,
          creditLimitCents,
          communicationMethod,
          driverName,
          paymentTerms,
          internalNotes,
          ...extraCols.map(col => req.body[col] ?? null)
        );

        newSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      }

      if (idempotencyKey) {
        idem.recordOp(idempotencyKey, JSON.stringify({ supplier: newSupplier }));
      }
    })();

    io.emit('suppliers_delta', newSupplier ? { upsert: [newSupplier] } : { upsert: [] });
    res.json({ success: true, supplier: newSupplier });
  } catch (err) {
    if (String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const idempotencyKey = extractIdempotencyKey(req);
      if (idempotencyKey) {
        const again = idem.findOp(idempotencyKey);
        if (again) {
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
        }
      }
    }
    sendInternalError(res, err, 'POST /suppliers', { includeSuccessFalse: true });
  }
});

// PUT /api/suppliers/:id (Update)
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
      status,
    } = req.body;

    if (
      creditLimitCents !== undefined &&
      creditLimitCents !== null &&
      (typeof creditLimitCents !== 'number' ||
        !Number.isSafeInteger(creditLimitCents) ||
        creditLimitCents < 0 ||
        creditLimitCents % 100 !== 0)
    ) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CREDIT_LIMIT',
        error: 'السقف الائتماني للمورد يجب أن يكون عدداً صحيحاً غير سالب بمضاعفات 100 سنتيم',
      });
    }

    const resolvedTaxId = tax_id ?? req.body.nif ?? null;
    const availableCols = getAvailableSupplierCols();
    const extraCols = EXTENDED_SUPPLIER_FIELDS.filter(col => availableCols.has(col));
    const extraAssignments = extraCols
      .map(col => `${col} = coalesce(?, ${col})`)
      .join(',\n        ');

    let updated = null;
    let notFound = false;
    db.transaction(() => {
      const before = db
        .prepare('SELECT id, name, creditLimitCents, status FROM suppliers WHERE id = ?')
        .get(id);
      if (!before) {
        notFound = true;
        return;
      }

      const stmt = db.prepare(`
        UPDATE suppliers SET 
          name = coalesce(?, name),
          company = coalesce(?, company),
          phone = coalesce(?, phone),
          email = coalesce(?, email),
          address = coalesce(?, address),
          tax_id = coalesce(?, tax_id),
          category = coalesce(?, category),
          creditLimitCents = coalesce(?, creditLimitCents),
          communicationMethod = coalesce(?, communicationMethod),
          driverName = coalesce(?, driverName),
          paymentTerms = coalesce(?, paymentTerms),
          internalNotes = coalesce(?, internalNotes),
          status = coalesce(?, status)${extraAssignments ? `,\n        ${extraAssignments}` : ''},
          updated_at = datetime('now')
        WHERE id = ?
      `);

      stmt.run(
        name,
        company,
        phone,
        email,
        address,
        resolvedTaxId,
        category,
        creditLimitCents,
        communicationMethod,
        driverName,
        paymentTerms,
        internalNotes,
        status,
        ...extraCols.map(col => req.body[col] ?? null),
        id
      );

      updated = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      if (
        updated &&
        (before.creditLimitCents !== updated.creditLimitCents || before.status !== updated.status)
      ) {
        const actorRole =
          typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || null;
        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || 'system',
          actorId: req.user?.id ?? req.user?.uid ?? null,
          actorRole,
          action: 'SUPPLIER_UPDATED',
          entityType: 'supplier',
          entityId: String(id),
          ip: req.ip,
          details: {
            oldCreditLimitCents: before.creditLimitCents,
            newCreditLimitCents: updated.creditLimitCents,
            oldStatus: before.status,
            newStatus: updated.status,
          },
        });
      }
    })();

    if (notFound) {
      return res.status(404).json({
        success: false,
        error: 'المورد غير موجود',
        code: 'SUPPLIER_NOT_FOUND',
      });
    }

    if (updated) emitSuppliersDelta(io, [updated]);
    res.json({ success: true, supplier: updated });
  } catch (err) {
    sendInternalError(res, err, 'PUT /suppliers/:id', { includeSuccessFalse: true });
  }
});

// PATCH /api/suppliers/:id/archive (Archive)
router.patch('/:id/archive', (req, res) => {
  try {
    const { id } = req.params;
    const force = Boolean(req.body?.force);

    const supplier = db
      .prepare('SELECT id, name, balanceCents, isArchived FROM suppliers WHERE id = ?')
      .get(id);

    if (!supplier) {
      return res
        .status(404)
        .json({ success: false, error: 'المورد غير موجود', code: 'SUPPLIER_NOT_FOUND' });
    }

    const balanceCents = supplier.balanceCents ?? 0;

    if (balanceCents !== 0 && !force) {
      return res.status(400).json({
        success: false,
        error: 'لا يمكن أرشفة مورد لديه رصيد متبقي أو مستحق إلا بتأكيد صريح',
        code: 'ACTIVE_BALANCE_NOT_ALLOWED',
        balanceCents,
      });
    }

    db.transaction(() => {
      db.prepare(
        "UPDATE suppliers SET isArchived = 1, updated_at = datetime('now') WHERE id = ?"
      ).run(id);

      const actorRole =
        typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name || null;
      if (balanceCents !== 0 && force) {
        logAudit(
          req.user?.username || 'system',
          'SUPPLIER_ARCHIVE_ACTIVE_BALANCE',
          'supplier',
          String(id),
          { balanceCents, name: supplier.name, force: true },
          req.ip
        );
      }
      appendFromActor(db, {
        actor: req.user?.username || req.user?.fullName || 'system',
        actorId: req.user?.id ?? req.user?.uid ?? null,
        actorRole,
        action:
          balanceCents !== 0 && force ? 'SUPPLIER_ARCHIVE_ACTIVE_BALANCE' : 'SUPPLIER_ARCHIVED',
        entityType: 'supplier',
        entityId: String(id),
        ip: req.ip,
        details: { balanceCents, name: supplier.name, force },
      });
    })();

    io.emit('suppliers_delta', { deletedIds: [id] });
    res.json({ success: true, id });
  } catch (err) {
    sendInternalError(res, err, 'PATCH /suppliers/:id/archive', { includeSuccessFalse: true });
  }
});

// POST /api/suppliers/:id/payment (Record Payment)
router.post('/:id/payment', lockDateGuard, (req, res) => {
  try {
    const { id } = req.params;
    const { reference, paymentMethod: rawPaymentMethod } = req.body;
    const idempotencyKey = extractIdempotencyKey(req);
    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        error: 'idempotencyKey required',
      });
    }

    const methodNorm = String(rawPaymentMethod || 'cash')
      .trim()
      .toLowerCase();
    const accountByMethod = { cash: 'Cash', safe: 'Safe', bank: 'Bank' };
    const creditAccount = accountByMethod[methodNorm];
    if (!creditAccount) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PAYMENT_METHOD',
        error: 'طريقة الدفع غير صالحة (المسموح: cash, safe, bank)',
      });
    }

    let paymentAmountCents = req.body.amountCents;
    if (paymentAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      paymentAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof paymentAmountCents !== 'number' ||
      !Number.isInteger(paymentAmountCents) ||
      paymentAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: paymentAmountCents / 100,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const allowAdvancePayment = Boolean(req.body.allowAdvancePayment || req.body.allowOverpayment);
    const incomingAllocations = Array.isArray(req.body.allocatedInvoices)
      ? req.body.allocatedInvoices
      : [];
    const docId = idempotencyKey || 'DOC-SPAY-' + uuidv4();
    const nowStr = getNowAlgiersStamp();
    const totalAmount = fromCents(paymentAmountCents);

    const candidateUserId = req.user?.id ?? req.user?.uid ?? null;
    const verifiedUserId =
      candidateUserId !== null &&
      candidateUserId !== undefined &&
      db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateUserId)
        ? candidateUserId
        : null;
    const actorName = req.user?.username || req.user?.fullName || 'system';

    let replayPayload = null;
    let finalResponsePayload = null;
    let updatedSupplier = null;
    let updatedInvoices = [];

    db.transaction(() => {
      if (idempotencyKey) {
        const innerSeen = idem.findOp(idempotencyKey);
        if (innerSeen) {
          replayPayload = JSON.parse(innerSeen.result_payload);
          return;
        }
      }

      const supplier = db
        .prepare('SELECT id, name, balanceCents, isArchived, status FROM suppliers WHERE id = ?')
        .get(id);
      if (!supplier) {
        throw new AppError('Supplier not found', 404, 'SUPPLIER_NOT_FOUND');
      }
      if (supplier.isArchived === 1 || supplier.status === 'archived') {
        throw new AppError(
          `المورد "${supplier.name}" مؤرشف ولا يمكن تسجيل مدفوعات له`,
          400,
          'SUPPLIER_ARCHIVED'
        );
      }

      // Apply any allocated invoice updates atomically inside this same transaction via conditional SQL
      let totalInvoiceRoundingDeltaCents = 0;
      let totalAllocatedCents = 0;
      if (incomingAllocations.length > 0) {
        for (const alloc of incomingAllocations) {
          const invId = alloc?.invoiceId;
          const allocCents =
            alloc?.allocatedAmountCents !== undefined && alloc?.allocatedAmountCents !== null
              ? Number(alloc.allocatedAmountCents)
              : alloc?.allocatedAmount !== undefined && alloc?.allocatedAmount !== null
                ? toCents(Number(alloc.allocatedAmount))
                : alloc?.amount !== undefined && alloc?.amount !== null
                  ? toCents(Number(alloc.amount))
                  : NaN;
          if (!invId || !Number.isInteger(allocCents) || allocCents <= 0) {
            throw new AppError('بيانات تخصيص الفاتورة غير صالحة', 400, 'INVALID_ALLOCATION');
          }
          totalAllocatedCents = addCents(totalAllocatedCents, allocCents);
          const settleRes = settleSupplierInvoiceRowInTx(db, {
            invoiceId: invId,
            supplierId: id,
            allocatedAmountCents: allocCents,
          });
          totalInvoiceRoundingDeltaCents += settleRes.roundingDeltaCents;
          updatedInvoices.push(settleRes.invoice);
        }
        if (totalAllocatedCents > paymentAmountCents) {
          throw new AppError(
            'مجموع المبالغ المخصصة للفواتير يتجاوز قيمة الدفعة المسجلة',
            400,
            'ALLOCATION_EXCEEDS_PAYMENT'
          );
        }
      }

      const currentBalanceCents = supplier.balanceCents ?? 0;
      // When settling legacy fractional supplier balances (e.g., 10040 -> 10100 whole dinars), absorb rounding delta explicitly
      const settleFractionalDeltaCents =
        totalInvoiceRoundingDeltaCents > 0 &&
        currentBalanceCents > 0 &&
        currentBalanceCents % 100 !== 0
          ? Math.min(totalInvoiceRoundingDeltaCents, paymentAmountCents)
          : 0;
      const effectiveOutstandingCents = Math.max(
        0,
        addCents(currentBalanceCents, settleFractionalDeltaCents)
      );

      if (paymentAmountCents > effectiveOutstandingCents && !allowAdvancePayment) {
        throw new AppError(
          `المبلغ المطلوب سداده (${fromCents(paymentAmountCents)} دج) يتجاوز رصيد المورد المستحق (${fromCents(effectiveOutstandingCents)} دج)`,
          409,
          'SUPPLIER_PAYMENT_EXCEEDS_BALANCE',
          undefined,
          {
            outstandingCents: effectiveOutstandingCents,
            requestedCents: paymentAmountCents,
            outstanding: fromCents(effectiveOutstandingCents),
            requested: fromCents(paymentAmountCents),
          }
        );
      }

      const apReductionCents = subCents(paymentAmountCents, settleFractionalDeltaCents);

      if (allowAdvancePayment && paymentAmountCents > effectiveOutstandingCents) {
        logAudit(
          actorName,
          'SUPPLIER_ADVANCE_PAYMENT_OVERRIDE',
          'supplier',
          id,
          {
            supplierId: id,
            supplierName: supplier.name,
            outstandingCents: effectiveOutstandingCents,
            requestedCents: paymentAmountCents,
            advanceCents: subCents(paymentAmountCents, effectiveOutstandingCents),
            docId,
            reference: reference || null,
          },
          req.ip
        );
      }

      // Conditional supplier balance update (re-checks balance inside the SQL statement unless opt-in advance)
      const supUpd = db
        .prepare(
          `UPDATE suppliers
           SET balanceCents = balanceCents - ?, updated_at = datetime('now')
           WHERE id = ?
             AND (? = 1 OR balanceCents + ? >= ?)`
        )
        .run(
          apReductionCents,
          id,
          allowAdvancePayment ? 1 : 0,
          settleFractionalDeltaCents,
          apReductionCents
        );
      if (supUpd.changes === 0) {
        throw new AppError(
          `المبلغ المطلوب سداده (${fromCents(paymentAmountCents)} دج) يتجاوز رصيد المورد المستحق (${fromCents(effectiveOutstandingCents)} دج)`,
          409,
          'SUPPLIER_PAYMENT_EXCEEDS_BALANCE',
          undefined,
          {
            outstandingCents: effectiveOutstandingCents,
            requestedCents: paymentAmountCents,
          }
        );
      }

      const paymentMetadata = {
        supplierId: id,
        ...(req.body.paymentMethod != null ? { paymentMethod: methodNorm } : {}),
        ...(allowAdvancePayment ? { allowAdvancePayment: true } : {}),
      };
      if (creditAccount === 'Cash') {
        const shiftLookupId = verifiedUserId ?? candidateUserId;
        const shiftsRepo = new (require('../repositories/shifts.repository').ShiftsRepository)(db);
        const shift = shiftLookupId ? shiftsRepo.findOpenShiftForCashier(shiftLookupId) : undefined;
        if (shift) {
          const recon = shiftsRepo.getShiftReconciliation(shift.id);
          const availableCashCents = Math.max(0, Number(recon?.expectedCashCents || 0));
          if (paymentAmountCents > availableCashCents) {
            throw new AppError(
              `الرصيد النقدي المتاح في درج الوردية (${fromCents(availableCashCents)} دج) لا يكفي لصرف دفعة المورد (${fromCents(paymentAmountCents)} دج)`,
              409,
              'INSUFFICIENT_CASH_FLOAT',
              undefined,
              {
                availableCashCents,
                requestedCents: paymentAmountCents,
                availableCash: fromCents(availableCashCents),
                requested: fromCents(paymentAmountCents),
              }
            );
          }
          paymentMetadata.shiftId = shift.id;
        }
      }

      const details = {
        source: 'Supplier Payment',
        amountCents: paymentAmountCents,
        amount: totalAmount,
        paymentMethod: methodNorm,
        creditAccount,
        reference: reference || null,
        supplierId: id,
        supplierName: supplier.name,
        ...(updatedInvoices.length > 0
          ? {
              allocatedInvoices: incomingAllocations.map((a, idx) => ({
                invoiceId: a.invoiceId,
                allocatedAmountCents:
                  a.allocatedAmountCents ?? toCents(Number(a.allocatedAmount ?? a.amount)),
                newStatus: updatedInvoices[idx]?.status,
              })),
            }
          : {}),
        ...(settleFractionalDeltaCents !== 0
          ? { roundingAdjustmentCents: settleFractionalDeltaCents }
          : {}),
      };

      // 2. Insert payment document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, cashier_user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'payment',
        nowStr,
        totalAmount,
        paymentAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(paymentMetadata),
        verifiedUserId
      );

      // 3. Insert balanced ledger entries (Debit AccountsPayable [+ rounding_adjustment], Credit payment account)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `تسديد دفعة مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        Math.round(apReductionCents / 100),
        0,
        apReductionCents,
        0,
        desc,
        docId
      );

      if (settleFractionalDeltaCents !== 0) {
        const rndDebitCents = settleFractionalDeltaCents > 0 ? settleFractionalDeltaCents : 0;
        const rndCreditCents = settleFractionalDeltaCents < 0 ? -settleFractionalDeltaCents : 0;
        insertLedger.run(
          `LED-${docId}-RND`,
          nowStr,
          'rounding_adjustment',
          Math.round(rndDebitCents / 100),
          Math.round(rndCreditCents / 100),
          rndDebitCents,
          rndCreditCents,
          `تسوية تدوير سداد مورد - ${docId}`,
          docId
        );
      }

      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        creditAccount,
        0,
        Math.round(paymentAmountCents / 100),
        0,
        paymentAmountCents,
        desc,
        docId
      );

      updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

      finalResponsePayload = {
        docId,
        reference: reference || null,
        supplierId: id,
        amountCents: paymentAmountCents,
        paymentMethod: methodNorm,
        supplier: updatedSupplier,
        ...(updatedInvoices.length > 0 ? { allocatedInvoices: updatedInvoices } : {}),
      };

      appendFromActor(db, {
        actor: actorName,
        action: 'SUPPLIER_PAYMENT',
        entityType: 'document',
        entityId: docId,
        ip: req.ip,
        details: {
          supplierId: id,
          amountCents: paymentAmountCents,
          paymentMethod: methodNorm,
          allowAdvancePayment: Boolean(allowAdvancePayment),
          allocatedCount: updatedInvoices.length,
        },
      });

      if (idempotencyKey) {
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(finalResponsePayload));
      }
    })();

    if (replayPayload) {
      return res.json({ success: true, duplicate: true, ...replayPayload });
    }

    emitDocumentsDelta(io, db, [docId]);
    emitLedgerDelta(io, db, docId);
    if (updatedSupplier) emitSuppliersDelta(io, [updatedSupplier]);
    for (const inv of updatedInvoices) {
      io.emit('supplier_invoices_updated', { invoice: inv });
    }

    return res.json({
      success: true,
      ...finalResponsePayload,
    });
  } catch (err) {
    const idemKey = extractIdempotencyKey(req);
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT') && idemKey) {
      const again = idem.findOp(idemKey);
      if (again) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    if (err instanceof AppError || err.statusCode) {
      return res.status(err.statusCode).json({
        success: false,
        code: err.code || 'VALIDATION_ERROR',
        error: err.message,
        ...(err.details && typeof err.details === 'object' ? err.details : {}),
        ...(err.outstandingCents !== undefined ? { outstandingCents: err.outstandingCents } : {}),
        ...(err.requestedCents !== undefined ? { requestedCents: err.requestedCents } : {}),
      });
    }
    sendInternalError(res, err, 'POST /suppliers/:id/payment', { includeSuccessFalse: true });
  }
});

// POST /api/suppliers/:id/return (Record Return)
router.post('/:id/return', lockDateGuard, (req, res) => {
  try {
    const { id } = req.params;
    const { reference } = req.body;
    const idempotencyKey = extractIdempotencyKey(req);
    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        error: 'idempotencyKey required',
      });
    }

    let returnAmountCents = req.body.amountCents;
    if (returnAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      returnAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof returnAmountCents !== 'number' ||
      !Number.isInteger(returnAmountCents) ||
      returnAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: returnAmountCents / 100,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const supplier = db
      .prepare('SELECT id, name, balanceCents, isArchived, status FROM suppliers WHERE id = ?')
      .get(id);
    if (!supplier) {
      return res.status(404).json({ success: false, error: 'Supplier not found' });
    }
    if (supplier.isArchived === 1 || supplier.status === 'archived') {
      return res.status(400).json({
        success: false,
        code: 'SUPPLIER_ARCHIVED',
        error: `المورد "${supplier.name}" مؤرشف ولا يمكن تسجيل مرتجع له`,
      });
    }

    const returnMetadata = { supplierId: id };
    const candidateReturnUserId = req.user?.id ?? req.user?.uid ?? null;
    const verifiedReturnUserId =
      candidateReturnUserId !== null &&
      candidateReturnUserId !== undefined &&
      db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateReturnUserId)
        ? candidateReturnUserId
        : null;

    const docId = 'DOC-SRET-' + uuidv4();
    const allowNegativeBalance = Boolean(req.body?.allowNegativeBalance);
    const nowStr = getNowAlgiersStamp();
    const totalAmount = fromCents(returnAmountCents);
    const incomingItems = Array.isArray(req.body.items) ? req.body.items : [];
    const itemizedDetails = [];
    const updatedProducts = [];
    let totalInventoryCreditCents = 0;

    db.transaction(() => {
      if (incomingItems.length > 0) {
        const dbModule = require('../db');
        const { deductBatchFEFO } = require('../services/fefoService');
        const {
          isCompositeProductRow,
          isProductDeletedOrArchived,
        } = require('../services/barcodeUniquenessService');
        const getProd = db.prepare('SELECT * FROM products WHERE id = ?');
        const updateShopStock = db.prepare(
          'UPDATE products SET shopStock = shopStock - ? WHERE id = ?'
        );
        const updateWarehouseStock = db.prepare(
          'UPDATE products SET warehouseStock = warehouseStock - ? WHERE id = ?'
        );
        let computedItemsCents = 0;

        for (const item of incomingItems) {
          const pId = item.productId || item.id;
          const prod = pId ? getProd.get(pId) : null;
          if (!prod) {
            const err = new Error(`Product ${pId} not found`);
            err.statusCode = 404;
            err.code = 'PRODUCT_NOT_FOUND';
            throw err;
          }
          if (isProductDeletedOrArchived(prod)) {
            throw new AppError(
              'لا يمكن إرجاع منتج محذوف أو مؤرشف للمورد',
              400,
              'PRODUCT_NOT_ACTIVE'
            );
          }
          if (isCompositeProductRow(prod)) {
            throw new AppError(
              'لا يمكن تسجيل مرتجع مورد على منتج مركّب مباشرةً',
              400,
              'COMPOSITE_PRODUCT_NOT_ALLOWED'
            );
          }

          const qty = assertValidQuantityValue(item.qty || item.quantity, {
            productId: prod.id,
            isScale:
              item.isScale === true || isFractionalUnitType(prod.unitType) || prod.isScale === 1,
            unitType: prod.unitType,
            barcode: prod.barcode,
          });
          const targetLoc =
            item.location === 'warehouse' || req.body.location === 'warehouse'
              ? 'warehouse'
              : 'shop';
          const available =
            Number(targetLoc === 'warehouse' ? prod.warehouseStock : prod.shopStock) || 0;
          if (available - qty < 0) {
            throw new InsufficientStockError({
              productId: prod.id,
              productName: prod.name,
              available,
              requested: qty,
            });
          }

          const unitBuyCents =
            item.buyPrice !== undefined && item.buyPrice !== null
              ? toCents(item.buyPrice)
              : item.price !== undefined && item.price !== null
                ? toCents(item.price)
                : (prod.buyPriceCents ?? toCents(prod.buyPrice || 0));
          const currentWacCents = prod.buyPriceCents ?? toCents(prod.buyPrice || 0);
          const lineValueCents = mulCents(unitBuyCents, qty);
          const lineInventoryCents = mulCents(currentWacCents, qty);
          computedItemsCents = addCents(computedItemsCents, lineValueCents);
          totalInventoryCreditCents = addCents(totalInventoryCreditCents, lineInventoryCents);

          if (targetLoc === 'warehouse') {
            updateWarehouseStock.run(qty, prod.id);
          } else {
            updateShopStock.run(qty, prod.id);
          }

          try {
            deductBatchFEFO(db, prod.id, qty, {
              location: targetLoc,
              allowExpired: Boolean(
                item.allowExpired ||
                req.body.allowExpired ||
                item.reason === 'expired' ||
                req.body.reason === 'expired'
              ),
              batchNumber: item.batchNumber || item.batchNo || null,
            });
          } catch (batchErr) {
            if (!String(batchErr?.message || '').includes('no such table')) {
              throw batchErr;
            }
          }

          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: targetLoc,
            qtyChange: -qty,
            valuationRateCents: unitBuyCents,
            voucherType: 'Purchase Return',
            voucherRef: docId,
            createdBy: req.user?.username || 'system',
          });

          itemizedDetails.push({
            productId: prod.id,
            name: prod.name,
            qty,
            buyPriceCents: unitBuyCents,
            lineTotalCents: lineValueCents,
            location: targetLoc,
          });
          const updatedProd = getProd.get(prod.id);
          if (updatedProd) updatedProducts.push(updatedProd);
        }

        if (Math.abs(returnAmountCents - computedItemsCents) > 100) {
          const mismatchErr = new Error(
            `قيمة المرتجع (${fromCents(returnAmountCents)} دج) لا تطابق مجموع الأصناف (${fromCents(computedItemsCents)} دج)`
          );
          mismatchErr.statusCode = 400;
          mismatchErr.code = 'RETURN_AMOUNT_MISMATCH';
          throw mismatchErr;
        }
      }

      const currentSup = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get(id);
      const currentBalCents = Number(currentSup?.balanceCents || 0);
      if (!allowNegativeBalance && returnAmountCents > Math.max(0, currentBalCents)) {
        const overErr = new Error(
          `قيمة المرتجع (${fromCents(returnAmountCents)} دج) تتجاوز رصيد المورد المستحق (${fromCents(Math.max(0, currentBalCents))} دج)`
        );
        overErr.statusCode = 409;
        overErr.code = 'SUPPLIER_RETURN_EXCEEDS_BALANCE';
        throw overErr;
      }

      // Update supplier balance (reduce debt)
      db.prepare(
        `
        UPDATE suppliers 
        SET balanceCents = balanceCents - ?, updated_at = datetime('now') 
        WHERE id = ?
      `
      ).run(returnAmountCents, id);

      const details = {
        source: 'Supplier Return',
        amountCents: returnAmountCents,
        amount: totalAmount,
        reference: reference || null,
        supplierId: id,
        supplierName: supplier.name,
        ...(itemizedDetails.length > 0 ? { items: itemizedDetails } : { creditMemoOnly: true }),
      };

      // Insert document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'return',
        nowStr,
        totalAmount,
        returnAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(returnMetadata),
        idempotencyKey || null,
        verifiedReturnUserId
      );

      if (itemizedDetails.length > 0) {
        const insertDocItem = db.prepare(
          `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const itemCreatedAt = new Date().toISOString();
        itemizedDetails.forEach((it, idx) => {
          insertDocItem.run(
            `ITEM-${docId}-${idx + 1}`,
            docId,
            it.productId,
            -it.qty,
            it.buyPriceCents,
            -it.lineTotalCents,
            itemCreatedAt
          );
        });
      }

      // Insert ledger entries (Debit AccountsPayable, Credit Inventory at current WAC + PurchaseDiscounts for price variance)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `مرتجع مشتريات مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        totalAmount,
        0,
        returnAmountCents,
        0,
        desc,
        docId
      );

      if (itemizedDetails.length === 0) {
        insertLedger.run(
          `LED-${docId}-2`,
          nowStr,
          'PurchaseDiscounts',
          0,
          totalAmount,
          0,
          returnAmountCents,
          desc,
          docId
        );
      } else {
        const invCreditCents = Math.max(0, totalInventoryCreditCents);
        const priceVarianceCents = returnAmountCents - invCreditCents;
        if (invCreditCents > 0) {
          insertLedger.run(
            `LED-${docId}-2`,
            nowStr,
            'Inventory',
            0,
            fromCents(invCreditCents),
            0,
            invCreditCents,
            desc,
            docId
          );
        }
        if (priceVarianceCents > 0) {
          insertLedger.run(
            `LED-${docId}-VAR`,
            nowStr,
            'PurchaseDiscounts',
            0,
            fromCents(priceVarianceCents),
            0,
            priceVarianceCents,
            `فارق تكلفة مرتجع مورد - ${supplier.name} - ${docId}`,
            docId
          );
        } else if (priceVarianceCents < 0) {
          const absVar = Math.abs(priceVarianceCents);
          insertLedger.run(
            `LED-${docId}-VAR`,
            nowStr,
            'COGS',
            fromCents(absVar),
            0,
            absVar,
            0,
            `فارق تكلفة مرتجع مورد - ${supplier.name} - ${docId}`,
            docId
          );
        }
      }

      appendFromActor(db, {
        actor: req.user?.username || req.user?.fullName || 'system',
        action: 'SUPPLIER_RETURN',
        entityType: 'document',
        entityId: docId,
        ip: req.ip,
        details: {
          supplierId: id,
          amountCents: returnAmountCents,
          reference: reference || null,
        },
      });

      if (idempotencyKey) {
        const resultPayload = {
          docId,
          reference: reference || null,
          supplierId: id,
          amountCents: returnAmountCents,
        };
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(resultPayload));
      }
    })();

    const updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

    if (updatedProducts.length > 0) {
      io.emit('products_delta', updatedProducts);
    }
    emitDocumentsDelta(io, db, [docId]);
    emitLedgerDelta(io, db, docId);
    if (updatedSupplier) emitSuppliersDelta(io, [updatedSupplier]);

    res.json({
      success: true,
      docId,
      reference,
      supplier: updatedSupplier,
    });
  } catch (err) {
    const idemKey = extractIdempotencyKey(req);
    if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT') && idemKey) {
      const again = idem.findOp(idemKey);
      if (again) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    if (err instanceof InsufficientStockError || err?.code === 'INSUFFICIENT_STOCK') {
      return res.status(409).json({
        success: false,
        code: 'INSUFFICIENT_STOCK',
        error: `المخزون المتوفر لا يكفي لإرجاع الكمية المطلوبة للمنتج ${err.productName || ''}`,
        productId: err.productId,
        available: err.available,
        requested: err.requested,
      });
    }
    if (err?.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: err.message });
    }
    if (err?.statusCode) {
      return res.status(err.statusCode).json({
        success: false,
        code: err.code || 'VALIDATION_ERROR',
        error: err.message,
      });
    }
    sendInternalError(res, err, 'POST /suppliers/:id/return', { includeSuccessFalse: true });
  }
});

const { getSupplierDetail, recordInvoiceItems } = require('../services/supplierDetail.service');

// GET /api/suppliers/:id/detail
router.get('/:id/detail', requireRole('admin', 'manager'), (req, res) => {
  const result = getSupplierDetail(db, req.params.id);
  if (!result.ok) return res.status(404).json(result);
  res.json(result);
});

// POST /api/suppliers/invoices/:invoiceId/items
router.post(
  '/invoices/:invoiceId/items',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    const result = recordInvoiceItems(db, req.params.invoiceId, req.body.items, req.user);
    if (!result.ok) return res.status(400).json(result);
    res.status(201).json(result);
  }
);

module.exports = router;
