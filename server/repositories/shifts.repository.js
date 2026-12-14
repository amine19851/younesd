// @ts-check

/**
 * @typedef {Object} ShiftRow
 * @property {string} id
 * @property {number} cashier_user_id
 * @property {number} opening_float_cents
 * @property {string} status
 */

class ShiftAlreadyOpenError extends Error {
  /** @param {number} cashierUserId */
  constructor(cashierUserId) {
    super(`Cashier ${cashierUserId} already has an open shift`);
  }
}

/**
 * @contract Data access for shift lifecycle. `documents.metadata.shiftId` (JSON) links
 * back to sales — deliberately not a real column yet, so aggregation uses `json_extract`.
 */
class ShiftsRepository {
  /** @param {import('better-sqlite3').Database} db */
  constructor(db) {
    this.db = db;
  }

  /** @param {number} cashierUserId @returns {ShiftRow & { cashier_name: string } | undefined} */
  findOpenShiftForCashier(cashierUserId) {
    return /** @type {ShiftRow & { cashier_name: string } | undefined} */ (
      this.db
        .prepare(
          `SELECT s.id, s.cashier_user_id, s.opening_float_cents, s.status, s.opened_at, u.full_name as cashier_name FROM shifts s JOIN users u ON u.id = s.cashier_user_id WHERE s.cashier_user_id = ? AND s.status = 'open'`
        )
        .get(cashierUserId)
    );
  }

  /** @param {string} shiftId @returns {ShiftRow | undefined} */
  findById(shiftId) {
    return /** @type {ShiftRow | undefined} */ (
      this.db
        .prepare(
          `SELECT id, cashier_user_id, opening_float_cents, status, opened_at, closed_at, expected_cash_cents, actual_cash_cents, difference_cents FROM shifts WHERE id = ?`
        )
        .get(shiftId)
    );
  }

  /**
   * @param {string} id @param {number} cashierUserId
   * @param {number} openingFloatCents @param {string} openedAt
   */
  openShift(id, cashierUserId, openingFloatCents, openedAt) {
    if (this.findOpenShiftForCashier(cashierUserId)) throw new ShiftAlreadyOpenError(cashierUserId);
    this.db
      .prepare(
        `INSERT INTO shifts (id, cashier_user_id, opening_float_cents, status, opened_at) VALUES (?, ?, ?, 'open', ?)`
      )
      .run(id, cashierUserId, openingFloatCents, openedAt);
  }

  /**
   * @param {string} idempotencyKey
   * @returns {any}
   */
  findCashEventByIdempotencyKey(idempotencyKey) {
    if (!idempotencyKey) return undefined;
    try {
      return this.db
        .prepare(`SELECT * FROM shift_cash_events WHERE idempotency_key = ?`)
        .get(idempotencyKey);
    } catch {
      return undefined;
    }
  }

  /**
   * @param {string} id @param {string} shiftId @param {'cash_in'|'cash_out'} type
   * @param {number} amountCents @param {string} reason @param {string} createdAt
   * @param {string|null} [idempotencyKey]
   */
  recordCashEvent(id, shiftId, type, amountCents, reason, createdAt, idempotencyKey = null) {
    try {
      this.db
        .prepare(
          `INSERT INTO shift_cash_events (id, shift_id, type, amount_cents, reason, created_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, shiftId, type, amountCents, reason, createdAt, idempotencyKey || null);
    } catch (err) {
      if (err.message && err.message.includes('has no column named idempotency_key')) {
        this.db
          .prepare(
            `INSERT INTO shift_cash_events (id, shift_id, type, amount_cents, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(id, shiftId, type, amountCents, reason, createdAt);
      } else {
        throw err;
      }
    }
  }

  /** @param {string} shiftId @returns {number} */
  sumCashMovementsForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.debitCents, 0) - COALESCE(l.creditCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND json_valid(d.metadata) = 1
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    return row.total;
  }

  /** @param {string} shiftId @returns {number} */
  sumSalesForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(amountCents, 0)), 0) as total FROM documents
         WHERE type = 'sale' AND status = 'posted'
           AND json_valid(metadata) = 1
           AND COALESCE(json_extract(metadata, '$.isVoided'), 0) != 1
           AND json_extract(metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    return row.total;
  }

  /** @param {string} shiftId @returns {{ cashIn: number, cashOut: number }} */
  sumCashEvents(shiftId) {
    const row = /** @type {{ cash_in: number, cash_out: number }} */ (
      this.db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN type='cash_in' THEN amount_cents ELSE 0 END),0) as cash_in,
                  COALESCE(SUM(CASE WHEN type='cash_out' THEN amount_cents ELSE 0 END),0) as cash_out
           FROM shift_cash_events WHERE shift_id = ?`
        )
        .get(shiftId)
    );
    return { cashIn: row.cash_in, cashOut: row.cash_out };
  }

  /** @param {string} shiftId @returns {number} */
  countSalesForShift(shiftId) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as n FROM documents WHERE type='sale' AND status='posted' AND json_valid(metadata) = 1 AND COALESCE(json_extract(metadata, '$.isVoided'), 0) != 1 AND json_extract(metadata,'$.shiftId') = ?`
      )
      .get(shiftId);
    return row.n;
  }

  /** @param {number} userId @returns {string} */
  findCashierFullName(userId) {
    const row = this.db.prepare(`SELECT full_name FROM users WHERE id = ?`).get(userId);
    return row ? row.full_name : 'غير معروف';
  }

  /**
   * @param {string} shiftId
   * @returns {{
   *   openingCashCents: number,
   *   cashSalesCents: number,
   *   customerPaymentsCents: number,
   *   cashInEventsCents: number,
   *   supplierPaymentsCents: number,
   *   expensesCents: number,
   *   cashReturnsCents: number,
   *   otherCashMovementsCents: number,
   *   expectedCashCents: number
   * }}
   */
  getShiftReconciliation(shiftId) {
    const shift = this.findById(shiftId);
    const openingCashCents = shift ? shift.opening_float_cents || 0 : 0;

    // 1. مبيعات نقدية صافية (صافي المدين - الدائن لحساب النقد في فواتير البيع)
    const cashSalesRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.debitCents, 0) - COALESCE(l.creditCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.type = 'sale'
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND json_valid(d.metadata) = 1
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    const cashSalesCents = cashSalesRow ? cashSalesRow.total : 0;

    // 2. تحصيل ديون الزبائن نقداً
    const custPayRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.debitCents, 0) - COALESCE(l.creditCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.type = 'payment'
           AND json_valid(d.metadata) = 1
           AND json_extract(d.metadata, '$.customerId') IS NOT NULL
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    const customerPaymentsCents = custPayRow ? custPayRow.total : 0;

    // 3. إيداعات ومسحوبات الصندوق اليدوية (Cash In / Cash Out)
    const events = this.sumCashEvents(shiftId);
    const cashInEventsCents = events.cashIn;
    const cashOutEventsCents = events.cashOut;

    // 4. دفعات الموردين المسحوبة من الصندوق
    const supPayRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.creditCents, 0) - COALESCE(l.debitCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.type = 'payment'
           AND json_valid(d.metadata) = 1
           AND json_extract(d.metadata, '$.supplierId') IS NOT NULL
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    const supplierPaymentsCents = supPayRow ? supPayRow.total : 0;

    // 5. مصاريف ونثريات الصندوق التشغيلية فقط (استبعاد التحويلات للخزنة/البنك/رأس المال واستبعاد events.cashOut)
    const expRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.creditCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND (d.type = 'cashflow' OR d.type = 'expense')
           AND json_valid(d.metadata) = 1
           AND (json_extract(d.metadata, '$.supplierId') IS NULL)
           AND COALESCE(l.creditCents, 0) > 0
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND NOT EXISTS (
             SELECT 1 FROM ledger l2
             WHERE l2.documentRef = d.id
               AND COALESCE(l2.debitCents, 0) > 0
               AND LOWER(l2.account) IN ('safe', 'bank', 'equity', 'owner equity', 'drawings')
           )
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    const ledgerExpensesCents = expRow ? expRow.total : 0;
    const expensesCents = ledgerExpensesCents + cashOutEventsCents;
    const operatingExpensesCents = ledgerExpensesCents;

    // 6. مرجوعات مبيعات نقدية للزبائن
    const retRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(COALESCE(l.creditCents, 0) - COALESCE(l.debitCents, 0)), 0) as total
         FROM ledger l
         JOIN documents d ON d.id = l.documentRef
         WHERE LOWER(l.account) = 'cash'
           AND d.type = 'return'
           AND json_valid(d.metadata) = 1
           AND json_extract(d.metadata, '$.supplierId') IS NULL
           AND d.status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND COALESCE(json_extract(d.metadata, '$.isVoided'), 0) != 1
           AND json_extract(d.metadata, '$.shiftId') = ?`
      )
      .get(shiftId);
    const cashReturnsCents = retRow ? retRow.total : 0;

    // 7. حركات الخزينة الأخرى المرتبطة بالوردية (قروض، سداد قروض، شراء أصول نقداً، إيداعات وتحويلات)
    const totalLedgerCashCents = this.sumCashMovementsForShift(shiftId);
    const accountedLedgerCashCents =
      cashSalesCents +
      customerPaymentsCents -
      supplierPaymentsCents -
      ledgerExpensesCents -
      cashReturnsCents;
    const otherCashMovementsCents = totalLedgerCashCents - accountedLedgerCashCents;

    // النقد المتوقع (متطابق رياضياً مع sumCashMovementsForShift + الأحداث غير الدفترية)
    const expectedCashCents =
      openingCashCents +
      cashSalesCents +
      customerPaymentsCents +
      cashInEventsCents -
      supplierPaymentsCents -
      expensesCents -
      cashReturnsCents +
      otherCashMovementsCents;

    return {
      openingCashCents,
      cashSalesCents,
      customerPaymentsCents,
      cashInEventsCents,
      cashOutEventsCents,
      supplierPaymentsCents,
      expensesCents,
      operatingExpensesCents,
      cashReturnsCents,
      otherCashMovementsCents,
      expectedCashCents,
    };
  }

  /**
   * @param {string} shiftId
   * @returns {{
   *   revenueCents: number,
   *   cogsCents: number,
   *   grossProfitCents: number,
   *   expensesCents: number,
   *   netProfitCents: number,
   *   grossMarginPercent: number,
   *   netMarginPercent: number
   * }}
   */
  getShiftProfitability(shiftId) {
    // استخراج فواتير المبيعات
    const sales = this.db
      .prepare(
        `SELECT id, details, amount, amountCents FROM documents
         WHERE type = 'sale'
           AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND json_valid(metadata) = 1
           AND COALESCE(json_extract(metadata, '$.isVoided'), 0) != 1
           AND json_extract(metadata, '$.shiftId') = ?`
      )
      .all(shiftId);

    let totalRevenueCents = 0;
    let totalCogsCents = 0;

    for (const sale of sales) {
      let details = {};
      try {
        details = JSON.parse(sale.details || '{}');
      } catch {
        details = {};
      }

      const rawRevCents =
        sale.amountCents != null && sale.amountCents > 0
          ? sale.amountCents
          : Math.round((sale.amount || 0) * 100);
      const saleTaxCents =
        details?.taxAmountCents != null
          ? Number(details.taxAmountCents) || 0
          : details?.taxAmount != null
            ? Math.round(Number(details.taxAmount) * 100)
            : 0;
      const revCents =
        saleTaxCents > 0 ? Math.max(0, rawRevCents - Math.abs(saleTaxCents)) : rawRevCents;
      totalRevenueCents += revCents;

      const cart = Array.isArray(details) ? details : details.cart || [];
      for (const item of cart) {
        const qty = Number(item.qty || item.quantity || 1);
        if (qty <= 0) continue;

        let unitCostCents = 0;
        const hasExplicitCostCents =
          item.costCents != null &&
          item.costCents !== '' &&
          Number.isFinite(Number(item.costCents)) &&
          Number(item.costCents) >= 0;
        const hasExplicitCost =
          item.cost != null &&
          item.cost !== '' &&
          Number.isFinite(Number(item.cost)) &&
          Number(item.cost) >= 0;

        if (hasExplicitCostCents) {
          unitCostCents = Math.round(Number(item.costCents));
        } else if (hasExplicitCost) {
          unitCostCents = Math.round(Number(item.cost) * 100);
        } else if (item.productId || item.id) {
          const prod = this.db
            .prepare(`SELECT buyPrice, buyPriceCents FROM products WHERE id = ?`)
            .get(item.productId || item.id);
          if (prod) {
            unitCostCents =
              prod.buyPriceCents != null && prod.buyPriceCents > 0
                ? prod.buyPriceCents
                : Math.round((prod.buyPrice || 0) * 100);
          }
        }

        totalCogsCents += Math.round(unitCostCents * qty);
      }
    }

    // استخراج مرتجعات الزبائن فقط (استبعاد مرتجعات الموردين)
    const returns = this.db
      .prepare(
        `SELECT id, details, amount, amountCents FROM documents
         WHERE type = 'return'
           AND json_valid(metadata) = 1
           AND json_extract(metadata, '$.supplierId') IS NULL
           AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND COALESCE(json_extract(metadata, '$.isVoided'), 0) != 1
           AND json_extract(metadata, '$.shiftId') = ?`
      )
      .all(shiftId);

    let totalReturnCents = 0;
    let totalRestoredCogsCents = 0;

    for (const ret of returns) {
      let details = {};
      try {
        details = JSON.parse(ret.details || '{}');
      } catch {
        details = {};
      }

      const rawRetCents =
        ret.amountCents != null && ret.amountCents !== 0
          ? Math.abs(ret.amountCents)
          : Math.abs(Math.round((ret.amount || 0) * 100));
      const retTaxCents =
        details?.taxAmountCents != null
          ? Math.abs(Number(details.taxAmountCents) || 0)
          : details?.taxAmount != null
            ? Math.abs(Math.round(Number(details.taxAmount) * 100))
            : 0;
      const retCents = retTaxCents > 0 ? Math.max(0, rawRetCents - retTaxCents) : rawRetCents;
      totalReturnCents += retCents;

      const items = details.items || [];
      for (const it of items) {
        const lineCogs = it.lineCogsCents || Math.round((it.lineCogs || 0) * 100);
        totalRestoredCogsCents += lineCogs;
      }
    }

    const netRevenueCents = Math.max(0, totalRevenueCents - totalReturnCents);
    const netCogsCents = Math.max(0, totalCogsCents - totalRestoredCogsCents);
    const grossProfitCents = netRevenueCents - netCogsCents;

    // استخراج المصاريف التشغيلية الفعلية للوردية (استبعاد مسحوبات الدرج cash_out والتحويلات للخزنة)
    const recon = this.getShiftReconciliation(shiftId);
    const expensesCents = recon.operatingExpensesCents ?? recon.expensesCents;
    const netProfitCents = grossProfitCents - expensesCents;

    const grossMarginPercent =
      netRevenueCents > 0 ? Math.round((grossProfitCents / netRevenueCents) * 1000) / 10 : 0;
    const netMarginPercent =
      netRevenueCents > 0 ? Math.round((netProfitCents / netRevenueCents) * 1000) / 10 : 0;

    return {
      revenueCents: netRevenueCents,
      cogsCents: netCogsCents,
      grossProfitCents,
      expensesCents,
      netProfitCents,
      grossMarginPercent,
      netMarginPercent,
    };
  }

  /**
   * Summarize negative-stock (oversold) sales occurring during a shift for the Z-Report.
   * @param {string} shiftId
   * @returns {{
   *   oversoldSalesCount: number,
   *   oversoldItemsCount: number,
   *   totalOversoldQty: number,
   *   hasZeroCostOversold: boolean,
   *   items: Array<{
   *     productId: number|string,
   *     productName: string,
   *     totalOversoldQty: number,
   *     occurrences: number,
   *     minStockAfter: number,
   *     hasMissingCost: boolean,
   *     lastSaleDocId: string
   *   }>
   * }}
   */
  getShiftOversoldSummary(shiftId) {
    const sales = this.db
      .prepare(
        `SELECT id, details FROM documents
         WHERE type = 'sale'
           AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
           AND json_valid(metadata) = 1
           AND COALESCE(json_extract(metadata, '$.isVoided'), 0) != 1
           AND json_extract(metadata, '$.shiftId') = ?`
      )
      .all(shiftId);

    let oversoldSalesCount = 0;
    let totalOversoldQty = 0;
    let hasZeroCostOversold = false;
    const itemMap = new Map();

    const mergeEntry = (entry, docId) => {
      const pid = entry.productId ?? entry.id;
      if (pid === undefined || pid === null) return;
      const qty = Number(entry.oversoldQty || 0);
      if (!(qty > 0)) return;
      const mapKey = String(pid);
      const existing = itemMap.get(mapKey);
      const stockAfter = Number(entry.stockAfter ?? 0);
      const missingCost = Boolean(
        entry.hasMissingCost || (entry.costCents != null && Number(entry.costCents) === 0)
      );
      if (missingCost) hasZeroCostOversold = true;
      totalOversoldQty += qty;

      if (existing) {
        existing.totalOversoldQty = Math.round((existing.totalOversoldQty + qty) * 1e6) / 1e6;
        existing.occurrences += 1;
        existing.minStockAfter = Math.min(existing.minStockAfter, stockAfter);
        existing.hasMissingCost = existing.hasMissingCost || missingCost;
        existing.lastSaleDocId = docId;
      } else {
        itemMap.set(mapKey, {
          productId: pid,
          productName: String(entry.productName || entry.name || `#${pid}`),
          totalOversoldQty: Math.round(qty * 1e6) / 1e6,
          occurrences: 1,
          minStockAfter: stockAfter,
          hasMissingCost: missingCost,
          lastSaleDocId: docId,
        });
      }
    };

    for (const sale of sales) {
      let details = {};
      try {
        details = JSON.parse(sale.details || '{}');
      } catch {
        details = {};
      }
      if (Array.isArray(details?.oversoldItems) && details.oversoldItems.length > 0) {
        oversoldSalesCount += 1;
        for (const entry of details.oversoldItems) {
          mergeEntry(entry, sale.id);
        }
      } else {
        const cart = Array.isArray(details) ? details : details?.cart || [];
        const fallbackEntries = cart.filter(line => line && line.soldNegative === true);
        if (fallbackEntries.length > 0) {
          oversoldSalesCount += 1;
          for (const line of fallbackEntries) {
            mergeEntry(line, sale.id);
          }
        }
      }
    }

    const items = Array.from(itemMap.values());
    return {
      oversoldSalesCount,
      oversoldItemsCount: items.length,
      totalOversoldQty: Math.round(totalOversoldQty * 1e6) / 1e6,
      hasZeroCostOversold,
      items,
    };
  }

  /**
   * @param {string} shiftId @param {number} expectedCashCents @param {number} actualCashCents
   * @param {number} differenceCents @param {string} closedAt
   * @returns {number} rows changed — 0 means it was already closed (caller must not re-post ledger)
   */
  closeShift(shiftId, expectedCashCents, actualCashCents, differenceCents, closedAt) {
    const result = this.db
      .prepare(
        `UPDATE shifts SET status='closed', expected_cash_cents=?, actual_cash_cents=?, difference_cents=?, closed_at=?
         WHERE id = ? AND status = 'open'`
      )
      .run(expectedCashCents, actualCashCents, differenceCents, closedAt, shiftId);
    return result.changes;
  }
}

module.exports = { ShiftsRepository, ShiftAlreadyOpenError };
