const crypto = require('crypto');
const AppError = require('../errors/AppError');

const DEFAULT_LOYALTY_POLICY = Object.freeze({
  loyaltyEnabled: true,
  earnDzdPerPoint: 100,
  redeemDzdPerPoint: 1,
  minRedeemPoints: 10,
});

function hasTable(db, tableName) {
  try {
    const row = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
      .get(tableName);
    return Boolean(row);
  } catch {
    return false;
  }
}

function parseBoolSetting(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return fallback;
}

function parsePositiveIntSetting(raw, fallback, min = 1) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.floor(n);
}

/**
 * Reads loyalty configuration from `settings` table with deterministic defaults
 * aligned with client-side fallback rules (1 pt per 100 DZD earned, 1 pt = 1 DZD redeemed).
 */
function getLoyaltyPolicy(db) {
  const keys = [
    'loyaltyEnabled',
    'loyaltyEarnDzdPerPoint',
    'loyaltyRedeemDzdPerPoint',
    'loyaltyMinRedeemPoints',
  ];
  const map = new Map();
  try {
    const placeholders = keys.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
      .all(...keys);
    for (const r of rows) {
      map.set(r.key, r.value);
    }
  } catch {
    return { ...DEFAULT_LOYALTY_POLICY };
  }

  return {
    loyaltyEnabled: parseBoolSetting(
      map.get('loyaltyEnabled'),
      DEFAULT_LOYALTY_POLICY.loyaltyEnabled
    ),
    earnDzdPerPoint: parsePositiveIntSetting(
      map.get('loyaltyEarnDzdPerPoint'),
      DEFAULT_LOYALTY_POLICY.earnDzdPerPoint,
      1
    ),
    redeemDzdPerPoint: parsePositiveIntSetting(
      map.get('loyaltyRedeemDzdPerPoint'),
      DEFAULT_LOYALTY_POLICY.redeemDzdPerPoint,
      1
    ),
    minRedeemPoints: parsePositiveIntSetting(
      map.get('loyaltyMinRedeemPoints'),
      DEFAULT_LOYALTY_POLICY.minRedeemPoints,
      1
    ),
  };
}

function calculateEarnedPoints(amountCents, policy = DEFAULT_LOYALTY_POLICY) {
  if (!policy || !policy.loyaltyEnabled) return 0;
  const cents = Math.floor(Number(amountCents) || 0);
  if (cents <= 0) return 0;
  const divisorCents = Math.max(1, Number(policy.earnDzdPerPoint) || 100) * 100;
  return Math.floor(cents / divisorCents);
}

function calculateRedemptionDiscountCents({
  redeemPoints,
  availablePoints,
  maxDiscountableCents,
  policy = DEFAULT_LOYALTY_POLICY,
}) {
  if (redeemPoints === undefined || redeemPoints === null || redeemPoints === 0) {
    return { pointsToRedeem: 0, discountCents: 0 };
  }
  const pts = Number(redeemPoints);
  if (!Number.isSafeInteger(pts) || pts < 0) {
    throw new AppError('عدد نقاط الاستبدال غير صالح', 400, 'INVALID_LOYALTY_POINTS');
  }
  if (pts === 0) {
    return { pointsToRedeem: 0, discountCents: 0 };
  }
  if (!policy.loyaltyEnabled) {
    throw new AppError('برنامج نقاط الولاء معطّل حالياً', 400, 'LOYALTY_DISABLED');
  }
  const minPts = Math.max(1, Number(policy.minRedeemPoints) || 1);
  if (pts < minPts) {
    throw new AppError(
      `الحد الأدنى لاستبدال النقاط هو ${minPts} نقطة`,
      400,
      'LOYALTY_BELOW_MINIMUM'
    );
  }
  const avail = Math.max(0, Math.floor(Number(availablePoints) || 0));
  if (pts > avail) {
    throw new AppError(
      `رصيد نقاط الولاء (${avail}) غير كافٍ لاستبدال ${pts} نقطة`,
      400,
      'INSUFFICIENT_LOYALTY_POINTS'
    );
  }
  const discountCents = pts * Math.max(1, Number(policy.redeemDzdPerPoint) || 1) * 100;
  const maxCents = Math.max(0, Math.floor(Number(maxDiscountableCents) || 0));
  if (discountCents > maxCents) {
    throw new AppError(
      'قيمة استبدال النقاط تتجاوز المبلغ القابل للخصم في الفاتورة',
      400,
      'LOYALTY_DISCOUNT_EXCEEDS_TOTAL'
    );
  }
  return { pointsToRedeem: pts, discountCents };
}

function recordLoyaltyLedgerEntry(
  db,
  { customerId, documentId = null, pointsDelta, reason, idempotencyKey = null }
) {
  if (!customerId || !Number.isSafeInteger(Number(pointsDelta)) || pointsDelta === 0) {
    return { skipped: true, newBalance: null };
  }
  const custId = Number(customerId);
  const cust = db.prepare('SELECT id, loyaltyPoints FROM customers WHERE id = ?').get(custId);
  if (!cust) {
    return { skipped: true, newBalance: null };
  }

  if (idempotencyKey && hasTable(db, 'loyalty_ledger')) {
    const existing = db
      .prepare('SELECT id FROM loyalty_ledger WHERE idempotency_key = ?')
      .get(idempotencyKey);
    if (existing) {
      return {
        skipped: true,
        duplicate: true,
        newBalance: Math.max(0, Math.floor(Number(cust.loyaltyPoints) || 0)),
      };
    }
  }

  const currentPts = Math.max(0, Math.floor(Number(cust.loyaltyPoints) || 0));
  const nextPts = Math.max(0, currentPts + Number(pointsDelta));

  db.prepare('UPDATE customers SET loyaltyPoints = ? WHERE id = ?').run(nextPts, custId);

  let entryId = null;
  if (hasTable(db, 'loyalty_ledger')) {
    entryId = `LOY-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO loyalty_ledger (id, customer_id, document_id, points_delta, reason, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entryId,
      custId,
      documentId ? String(documentId) : null,
      Number(pointsDelta),
      String(reason || 'adjustment'),
      idempotencyKey ? String(idempotencyKey) : null,
      new Date().toISOString()
    );
  }

  return { entryId, newBalance: nextPts, appliedDelta: nextPts - currentPts };
}

function escapeLikePattern(str) {
  return String(str).replace(/[\\%_]/g, '\\$&');
}

function reverseLoyaltyOnReturn(
  db,
  { customerId, returnDocId, originalDocId = null, refundAmountCents = 0, origTotalCents = 0 }
) {
  if (!customerId || Number(refundAmountCents) <= 0) {
    return { pointsDelta: 0 };
  }
  const custId = Number(customerId);

  if (originalDocId && hasTable(db, 'loyalty_ledger')) {
    const escapedDocId = escapeLikePattern(originalDocId);
    const safeOrigTotal = Math.max(1, Number(origTotalCents) || 0);
    const refundCents = Math.max(0, Number(refundAmountCents) || 0);
    const isFullReturn = refundCents >= safeOrigTotal;

    const earnedRow = db
      .prepare(
        "SELECT COALESCE(SUM(points_delta), 0) AS earned FROM loyalty_ledger WHERE document_id = ? AND customer_id = ? AND reason = 'sale_earn'"
      )
      .get(String(originalDocId), custId);
    const earned = Math.max(0, Number(earnedRow?.earned || 0));

    const redeemedRow = db
      .prepare(
        "SELECT COALESCE(SUM(points_delta), 0) AS redeemedNet FROM loyalty_ledger WHERE document_id = ? AND customer_id = ? AND reason = 'sale_redeem'"
      )
      .get(String(originalDocId), custId);
    const redeemed = Math.abs(Math.min(0, Number(redeemedRow?.redeemedNet || 0)));

    if (earned === 0 && redeemed === 0) return { pointsDelta: 0 };

    let netDelta = 0;
    let earnedClawback = 0;
    let redeemedRefund = 0;
    let lastBalance;

    if (earned > 0) {
      const priorEarnRow = db
        .prepare(
          "SELECT COALESCE(SUM(points_delta), 0) AS reversed FROM loyalty_ledger WHERE customer_id = ? AND reason = 'sale_return_earn_reversal' AND idempotency_key LIKE ? ESCAPE '\\'"
        )
        .get(custId, `ret-earn:${escapedDocId}:%`);
      const alreadyReversedAbs = Math.abs(Math.min(0, Number(priorEarnRow?.reversed || 0)));
      const remainingEarn = Math.max(0, earned - alreadyReversedAbs);
      const proportionalEarn = isFullReturn
        ? remainingEarn
        : Math.min(remainingEarn, Math.floor((earned * refundCents) / safeOrigTotal));
      if (proportionalEarn > 0) {
        const res = recordLoyaltyLedgerEntry(db, {
          customerId: custId,
          documentId: returnDocId,
          pointsDelta: -proportionalEarn,
          reason: 'sale_return_earn_reversal',
          idempotencyKey: `ret-earn:${originalDocId}:${returnDocId}`,
        });
        earnedClawback = proportionalEarn;
        netDelta -= proportionalEarn;
        lastBalance = res.newBalance;
      }
    }

    if (redeemed > 0) {
      const priorRedeemRow = db
        .prepare(
          "SELECT COALESCE(SUM(points_delta), 0) AS refunded FROM loyalty_ledger WHERE customer_id = ? AND reason = 'sale_return_redeem_refund' AND idempotency_key LIKE ? ESCAPE '\\'"
        )
        .get(custId, `ret-redeem:${escapedDocId}:%`);
      const alreadyRefunded = Math.max(0, Number(priorRedeemRow?.refunded || 0));
      const remainingRedeem = Math.max(0, redeemed - alreadyRefunded);
      const proportionalRedeem = isFullReturn
        ? remainingRedeem
        : Math.min(remainingRedeem, Math.floor((redeemed * refundCents) / safeOrigTotal));
      if (proportionalRedeem > 0) {
        const res = recordLoyaltyLedgerEntry(db, {
          customerId: custId,
          documentId: returnDocId,
          pointsDelta: proportionalRedeem,
          reason: 'sale_return_redeem_refund',
          idempotencyKey: `ret-redeem:${originalDocId}:${returnDocId}`,
        });
        redeemedRefund = proportionalRedeem;
        netDelta += proportionalRedeem;
        lastBalance = res.newBalance;
      }
    }

    return {
      pointsDelta: netDelta,
      ...(earnedClawback > 0 ? { earnedClawback } : {}),
      ...(redeemedRefund > 0 ? { redeemedRefund } : {}),
      ...(lastBalance !== undefined ? { newBalance: lastBalance } : {}),
    };
  }

  const policy = getLoyaltyPolicy(db);
  const clawback = calculateEarnedPoints(refundAmountCents, policy);
  if (clawback <= 0) return { pointsDelta: 0 };

  const cust = db.prepare('SELECT loyaltyPoints FROM customers WHERE id = ?').get(custId);
  const currentPts = Math.max(0, Math.floor(Number(cust?.loyaltyPoints) || 0));
  const actualClawback = Math.min(currentPts, clawback);
  if (actualClawback <= 0) return { pointsDelta: 0 };

  const res = recordLoyaltyLedgerEntry(db, {
    customerId: custId,
    documentId: returnDocId,
    pointsDelta: -actualClawback,
    reason: 'quick_return_reversal',
    idempotencyKey: `quick-ret:${returnDocId}`,
  });
  return { pointsDelta: -actualClawback, newBalance: res.newBalance };
}

function reverseLoyaltyOnCancel(db, { customerId, invoiceId, origDetails = null }) {
  if (!customerId || !invoiceId) return { pointsDelta: 0 };
  const custId = Number(customerId);

  let netDelta = 0;
  if (hasTable(db, 'loyalty_ledger')) {
    const sumRow = db
      .prepare(
        "SELECT COALESCE(SUM(points_delta), 0) AS netDelta FROM loyalty_ledger WHERE document_id = ? AND customer_id = ? AND reason != 'sale_cancel'"
      )
      .get(String(invoiceId), custId);
    netDelta = Number(sumRow?.netDelta || 0);
  }
  if (netDelta === 0 && origDetails && typeof origDetails === 'object') {
    const earned = Number(origDetails.loyaltyEarnedPoints || 0);
    const redeemed = Number(origDetails.loyaltyRedeemedPoints || 0);
    netDelta = earned - redeemed;
  }

  if (netDelta === 0) return { pointsDelta: 0 };
  const reversalDelta = -netDelta;
  const res = recordLoyaltyLedgerEntry(db, {
    customerId: custId,
    documentId: invoiceId,
    pointsDelta: reversalDelta,
    reason: 'sale_cancel',
    idempotencyKey: `cancel:${invoiceId}`,
  });
  return { pointsDelta: reversalDelta, newBalance: res.newBalance };
}

function getCustomerLoyaltyHistory(db, customerId, limit = 50) {
  const cust = db
    .prepare('SELECT id, name, loyaltyPoints FROM customers WHERE id = ?')
    .get(Number(customerId));
  if (!cust) {
    throw new AppError('الزبون غير موجود', 404, 'CUSTOMER_NOT_FOUND');
  }
  const entries = hasTable(db, 'loyalty_ledger')
    ? db
        .prepare(
          'SELECT * FROM loyalty_ledger WHERE customer_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(Number(customerId), Math.min(200, Math.max(1, Number(limit) || 50)))
    : [];
  return {
    customerId: cust.id,
    customerName: cust.name,
    loyaltyPoints: Math.max(0, Math.floor(Number(cust.loyaltyPoints) || 0)),
    entries,
  };
}

function formatPromotionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    valueCents: row.value_cents,
    valueDzd: row.value_cents / 100,
    percentBps: row.percent_bps,
    percent: row.percent_bps / 100,
    minQty: row.min_qty,
    bundleQty: row.bundle_qty,
    freeQty: row.free_qty,
    scope: row.scope,
    targetValue: row.target_value || null,
    startDate: row.start_date || null,
    endDate: row.end_date || null,
    isActive: row.is_active === 1 || row.is_active === true,
    stackable: row.stackable === 1 || row.stackable === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizePromotionInput(body, existing = null) {
  const name = String(body.name ?? existing?.name ?? '').trim();
  if (!name) {
    throw new AppError('اسم العرض مطلوب', 400, 'INVALID_PROMOTION');
  }
  const type = String(body.type ?? existing?.type ?? '').trim();
  if (!['percent', 'fixed', 'bundle_qty'].includes(type)) {
    throw new AppError('نوع العرض غير مدعوم', 400, 'INVALID_PROMOTION');
  }
  const scope = String(body.scope ?? existing?.scope ?? 'all').trim();
  if (!['all', 'category', 'product'].includes(scope)) {
    throw new AppError('نطاق العرض غير مدعوم', 400, 'INVALID_PROMOTION');
  }

  let valueCents = existing?.value_cents ?? 0;
  if (body.valueCents !== undefined) {
    valueCents = Math.round(Number(body.valueCents) || 0);
  } else if (body.valueDzd !== undefined) {
    valueCents = Math.round((Number(body.valueDzd) || 0) * 100);
  }

  let percentBps = existing?.percent_bps ?? 0;
  if (body.percentBps !== undefined) {
    percentBps = Math.round(Number(body.percentBps) || 0);
  } else if (body.percent !== undefined) {
    percentBps = Math.round((Number(body.percent) || 0) * 100);
  }

  const minQty = Math.max(
    1,
    Math.floor(Number(body.minQty ?? body.min_qty ?? existing?.min_qty ?? 1) || 1)
  );
  const bundleQty = Math.max(
    0,
    Math.floor(Number(body.bundleQty ?? body.bundle_qty ?? existing?.bundle_qty ?? 0) || 0)
  );
  const freeQty = Math.max(
    0,
    Math.floor(Number(body.freeQty ?? body.free_qty ?? existing?.free_qty ?? 0) || 0)
  );

  if (type === 'percent' && (percentBps <= 0 || percentBps > 10000)) {
    throw new AppError('نسبة التخفيض يجب أن تكون بين 0.01% و 100%', 400, 'INVALID_PROMOTION');
  }
  if (type === 'fixed' && valueCents <= 0) {
    throw new AppError('قيمة الخصم الثابت يجب أن تكون أكبر من الصفر', 400, 'INVALID_PROMOTION');
  }
  if (type === 'bundle_qty' && (bundleQty <= 0 || freeQty <= 0)) {
    throw new AppError('كميات عرض الحزمة (اشتري X مجاناً Y) غير صالحة', 400, 'INVALID_PROMOTION');
  }

  const rawTarget = body.targetValue ?? body.target_value ?? existing?.target_value ?? null;
  const targetValue =
    rawTarget !== null && rawTarget !== undefined && String(rawTarget).trim() !== ''
      ? String(rawTarget).trim()
      : null;
  if (scope !== 'all' && !targetValue) {
    throw new AppError('يرجى تحديد الفئة أو المنتج المستهدف للعرض', 400, 'INVALID_PROMOTION');
  }

  const rawStart = body.startDate ?? body.start_date ?? existing?.start_date ?? null;
  const rawEnd = body.endDate ?? body.end_date ?? existing?.end_date ?? null;
  const startDate = rawStart ? String(rawStart).trim() : null;
  const endDate = rawEnd ? String(rawEnd).trim() : null;

  const isActive =
    body.isActive !== undefined
      ? Boolean(body.isActive)
      : body.is_active !== undefined
        ? Boolean(body.is_active)
        : existing
          ? Boolean(existing.is_active)
          : true;

  const stackable =
    body.stackable !== undefined
      ? Boolean(body.stackable)
      : existing
        ? Boolean(existing.stackable)
        : false;

  return {
    name,
    type,
    valueCents,
    percentBps,
    minQty,
    bundleQty,
    freeQty,
    scope,
    targetValue,
    startDate,
    endDate,
    isActive: isActive ? 1 : 0,
    stackable: stackable ? 1 : 0,
  };
}

function lineMatchesPromo(line, promo) {
  if (!line || line.qty <= 0) return false;
  if (promo.scope === 'all') return true;
  if (promo.scope === 'category') {
    const cat = String(line.category || '')
      .trim()
      .toLowerCase();
    const target = String(promo.targetValue || '')
      .trim()
      .toLowerCase();
    return Boolean(target && cat === target);
  }
  if (promo.scope === 'product') {
    const target = String(promo.targetValue || '').trim();
    return Boolean(
      target &&
      (String(line.productId) === target ||
        (line.barcode && String(line.barcode).trim() === target))
    );
  }
  return false;
}

function computeSinglePromoDiscountCents(promo, cartLines) {
  const matched = cartLines.filter(line => lineMatchesPromo(line, promo));
  if (matched.length === 0) return 0;

  const matchedQty = matched.reduce((sum, l) => sum + Number(l.qty || 0), 0);
  const matchedSubtotalCents = matched.reduce(
    (sum, l) => sum + Number(l.lineSubtotalCents || 0),
    0
  );
  if (matchedQty <= 0 || matchedSubtotalCents <= 0) return 0;

  let rawDiscountCents = 0;

  if (promo.type === 'percent') {
    if (matchedQty < promo.minQty) return 0;
    rawDiscountCents = Math.floor((matchedSubtotalCents * promo.percentBps) / 10000);
  } else if (promo.type === 'fixed') {
    if (matchedQty < promo.minQty) return 0;
    const applications = promo.minQty > 1 ? Math.floor(matchedQty / promo.minQty) : 1;
    rawDiscountCents = Math.min(matchedSubtotalCents, promo.valueCents * applications);
  } else if (promo.type === 'bundle_qty') {
    const groupSize = promo.bundleQty + promo.freeQty;
    if (groupSize <= 0 || matchedQty < groupSize) return 0;
    const freeUnits = Math.floor(matchedQty / groupSize) * promo.freeQty;
    if (freeUnits <= 0) return 0;
    // Discount value uses cheapest matching unit price (retail standard)
    const minUnitCents = Math.min(...matched.map(l => Math.max(0, Number(l.unitPriceCents) || 0)));
    rawDiscountCents = Math.min(matchedSubtotalCents, freeUnits * minUnitCents);
  }

  // Round discount to whole dinars (100 cents) so DZD documents & ledger invariants never drift
  const wholeDinarDiscount = Math.floor(rawDiscountCents / 100) * 100;
  return Math.max(0, Math.min(matchedSubtotalCents, wholeDinarDiscount));
}

function evaluatePromotionsList(promos, cartLines) {
  if (
    !Array.isArray(promos) ||
    promos.length === 0 ||
    !Array.isArray(cartLines) ||
    cartLines.length === 0
  ) {
    return { promotionDiscountCents: 0, appliedPromotions: [] };
  }
  const cartSubtotalCents = cartLines.reduce(
    (sum, l) => sum + Math.max(0, Number(l.lineSubtotalCents) || 0),
    0
  );
  if (cartSubtotalCents <= 0) {
    return { promotionDiscountCents: 0, appliedPromotions: [] };
  }

  const nonStackable = [];
  const stackable = [];

  for (const rawPromo of promos) {
    const promo = rawPromo.value_cents !== undefined ? formatPromotionRow(rawPromo) : rawPromo;
    if (!promo || !promo.isActive) continue;
    const discountCents = computeSinglePromoDiscountCents(promo, cartLines);
    if (discountCents <= 0) continue;
    const item = {
      id: promo.id,
      name: promo.name,
      type: promo.type,
      discountCents,
      discountDzd: discountCents / 100,
    };
    if (promo.stackable) stackable.push(item);
    else nonStackable.push(item);
  }

  const selected = [];
  let totalDiscount = 0;

  if (nonStackable.length > 0) {
    nonStackable.sort((a, b) => b.discountCents - a.discountCents);
    const best = nonStackable[0];
    selected.push(best);
    totalDiscount += best.discountCents;
  }

  for (const st of stackable) {
    const remainingCap = Math.max(0, cartSubtotalCents - totalDiscount);
    if (remainingCap <= 0) break;
    const appliedCents = Math.floor(Math.min(st.discountCents, remainingCap) / 100) * 100;
    if (appliedCents > 0) {
      selected.push({ ...st, discountCents: appliedCents, discountDzd: appliedCents / 100 });
      totalDiscount += appliedCents;
    }
  }

  return {
    promotionDiscountCents: Math.min(cartSubtotalCents, totalDiscount),
    appliedPromotions: selected,
  };
}

function getActivePromotions(db, nowDateStr) {
  if (!hasTable(db, 'promotions')) return [];
  const rows = db
    .prepare(
      `SELECT * FROM promotions
       WHERE is_active = 1
         AND (start_date IS NULL OR start_date = '' OR start_date <= ?)
         AND (end_date IS NULL OR end_date = '' OR end_date >= ?)
       ORDER BY created_at DESC`
    )
    .all(nowDateStr, nowDateStr);
  return rows.map(formatPromotionRow);
}

function evaluatePromotions(db, { cartLines, nowDateStr }) {
  const active = getActivePromotions(db, nowDateStr);
  return evaluatePromotionsList(active, cartLines);
}

module.exports = {
  DEFAULT_LOYALTY_POLICY,
  getLoyaltyPolicy,
  calculateEarnedPoints,
  calculateRedemptionDiscountCents,
  recordLoyaltyLedgerEntry,
  reverseLoyaltyOnReturn,
  reverseLoyaltyOnCancel,
  getCustomerLoyaltyHistory,
  formatPromotionRow,
  normalizePromotionInput,
  evaluatePromotionsList,
  getActivePromotions,
  evaluatePromotions,
};
