const { roundToStepCents } = require('../settlementRounding');
const { readJsonMoneyCents } = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');

const DEFAULT_TAX_POLICY = Object.freeze({
  tvaEnabled: false,
  taxPercent: 0,
  tvaMode: 'inclusive', // 'inclusive' (TTC default for retail) | 'exclusive' (HT + TVA)
});

function parseBoolSetting(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return fallback;
}

function parseTaxRate(raw, fallback = 0) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
  return n;
}

/**
 * Reads system TVA settings with 0% disabled default (`tvaEnabled: false`).
 */
function getTaxPolicy(db) {
  const keys = ['tvaEnabled', 'taxPercent', 'tvaMode'];
  const map = new Map();
  try {
    const placeholders = keys.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
      .all(...keys);
    for (const r of rows) map.set(r.key, r.value);
  } catch {
    return { ...DEFAULT_TAX_POLICY };
  }

  const tvaEnabled = parseBoolSetting(map.get('tvaEnabled'), DEFAULT_TAX_POLICY.tvaEnabled);
  const taxPercent = parseTaxRate(map.get('taxPercent'), DEFAULT_TAX_POLICY.taxPercent);
  const rawMode = String(map.get('tvaMode') || '')
    .trim()
    .toLowerCase();
  const tvaMode = rawMode === 'exclusive' ? 'exclusive' : 'inclusive';

  return {
    tvaEnabled,
    taxPercent: tvaEnabled ? taxPercent : parseTaxRate(map.get('taxPercent'), 0),
    tvaMode,
  };
}

function resolveLineTaxRatePct(prodMeta, policy) {
  if (!policy || !policy.tvaEnabled) return 0;
  if (
    prodMeta &&
    prodMeta.taxRatePct !== undefined &&
    prodMeta.taxRatePct !== null &&
    prodMeta.taxRatePct !== ''
  ) {
    return parseTaxRate(prodMeta.taxRatePct, policy.taxPercent);
  }
  return policy.taxPercent;
}

/**
 * Computes TVA added on top of discounted HT totals when `tvaMode === 'exclusive'`.
 * Rounded to whole dinars (100 cents) before final settlement rounding so DZD ledger constraints hold.
 */
function calculateExclusiveOrderTaxCents(lines, policy) {
  if (!policy || !policy.tvaEnabled || policy.tvaMode !== 'exclusive') {
    return { addedTaxCents: 0, lineTaxRates: lines.map(() => 0) };
  }
  let rawTaxCents = 0;
  const lineTaxRates = lines.map(line => {
    const rate = Math.max(0, Number(line.taxRatePct) || 0);
    if (rate > 0 && line.discountedLineTotalCents > 0) {
      rawTaxCents += Math.round((line.discountedLineTotalCents * rate) / 100);
    }
    return rate;
  });
  const addedTaxCents = rawTaxCents > 0 ? roundToStepCents(rawTaxCents, 100) : 0;
  return { addedTaxCents: Math.max(0, addedTaxCents), lineTaxRates };
}

/**
 * Extracts or finalizes TVA amount in whole dinars (`% 100 === 0`) for balanced double-entry accounting.
 */
function finalizeOrderTaxCents({
  realCart,
  discountedLineTotalsCents,
  settledTotalCents,
  exclusiveAddedTaxCents = 0,
  policy,
}) {
  if (!policy || !policy.tvaEnabled || settledTotalCents <= 0) {
    return 0;
  }

  if (policy.tvaMode === 'exclusive') {
    return Math.max(0, Math.min(settledTotalCents, exclusiveAddedTaxCents));
  }

  // Inclusive (TTC): extract TVA portion from net settled line totals
  let rawTaxCents = 0;
  for (let i = 0; i < realCart.length; i++) {
    const rate = Math.max(0, Number(realCart[i]?.taxRatePct) || 0);
    const lineGrossCents =
      realCart[i]?.effectiveLineTotalCents ?? discountedLineTotalsCents[i] ?? 0;
    if (rate > 0 && lineGrossCents > 0) {
      const lineNetHtCents = Math.round(lineGrossCents / (1 + rate / 100));
      rawTaxCents += Math.max(0, lineGrossCents - lineNetHtCents);
    }
  }
  const taxCents = rawTaxCents > 0 ? roundToStepCents(rawTaxCents, 100) : 0;
  return Math.max(0, Math.min(settledTotalCents, taxCents));
}

/**
 * Computes proportional TVA reversal in whole dinars for partial/full invoice returns.
 */
function calculateProportionalReturnTaxCents({ origDetails, refundCents, origTotalCents }) {
  if (!origDetails || typeof origDetails !== 'object' || refundCents <= 0) return 0;
  const origTaxCents = readJsonMoneyCents(origDetails, 'taxAmountCents', 'taxAmount');
  if (!Number.isFinite(origTaxCents) || origTaxCents <= 0) return 0;

  const safeOrigTotal = Math.max(1, Number(origTotalCents) || refundCents);
  const rawPropTax =
    refundCents >= safeOrigTotal
      ? origTaxCents
      : Math.round((origTaxCents * refundCents) / safeOrigTotal);
  const wholeTax = roundToStepCents(rawPropTax, 100);
  return Math.max(0, Math.min(refundCents, Math.min(origTaxCents, wholeTax)));
}

/**
 * Allocates order-level collected/reversed TVA across product lines so per-product
 * revenue & profit reports strip TVA consistently with calculateProfit().
 */
function allocateTaxDeductionByLines(lineTotalsCents, items, totalTaxCents) {
  const safeTax = Math.max(0, Math.round(Number(totalTaxCents) || 0));
  if (!Array.isArray(lineTotalsCents) || lineTotalsCents.length === 0 || safeTax <= 0) {
    return new Array(Array.isArray(lineTotalsCents) ? lineTotalsCents.length : 0).fill(0);
  }
  const positiveTotals = lineTotalsCents.map(v => Math.max(0, Math.round(Number(v) || 0)));
  const totalRev = positiveTotals.reduce((s, v) => s + v, 0);
  if (totalRev <= 0) {
    return new Array(lineTotalsCents.length).fill(0);
  }
  const cappedTax = Math.min(safeTax, totalRev);
  const taxWeights = positiveTotals.map((rev, idx) => {
    const rate = Math.max(0, Number(items?.[idx]?.taxRatePct) || 0);
    return rate > 0 ? Math.round(rev * rate) : 0;
  });
  const totalWeight = taxWeights.reduce((s, w) => s + w, 0);
  const rawAllocs =
    totalWeight > 0
      ? allocateDiscountCents(taxWeights, cappedTax)
      : allocateDiscountCents(positiveTotals, cappedTax);
  return rawAllocs.map((alloc, idx) => Math.min(positiveTotals[idx], alloc));
}

module.exports = {
  DEFAULT_TAX_POLICY,
  getTaxPolicy,
  resolveLineTaxRatePct,
  calculateExclusiveOrderTaxCents,
  finalizeOrderTaxCents,
  calculateProportionalReturnTaxCents,
  allocateTaxDeductionByLines,
};
