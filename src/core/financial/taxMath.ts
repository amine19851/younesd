import type { CartItem } from '../../shared/types';
import { addCents, mulCents, settleTotalCents, subCents, toCents } from './money';
import { toProductMetadata } from '../../shared/utils/scaleBarcode';

export interface CartTaxPolicy {
  tvaEnabled: boolean;
  taxPercent: number;
  tvaMode: 'inclusive' | 'exclusive';
}

export interface CartPayableSummary {
  subtotalCents: number;
  manualDiscountCents: number;
  promoDiscountCents: number;
  redeemDiscountCents: number;
  totalDiscountCents: number;
  netAfterDiscountCents: number;
  exclusiveAddedTaxCents: number;
  authoritativeTotalCents: number;
  settledTotalCents: number;
  roundingAdjustmentCents: number;
  rounded: boolean;
  totalTaxCents: number;
}

export function roundToStepCents(cents: number, stepCents: number): number {
  const step = Math.max(1, Math.trunc(Number(stepCents) || 0));
  const value = Math.trunc(Number(cents) || 0);
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return sign * Math.round(abs / step) * step;
}

export function allocateDiscountCents(
  lineSubtotalsCents: number[],
  discountCents: number
): number[] {
  const n = lineSubtotalsCents.length;
  const subtotal = lineSubtotalsCents.reduce((s, c) => s + c, 0);
  const safeDiscount = Math.max(0, Math.min(subtotal, Math.trunc(Number(discountCents) || 0)));

  if (safeDiscount === 0 || n === 0 || subtotal <= 0) {
    return new Array<number>(n).fill(0);
  }

  const ideal = lineSubtotalsCents.map(c => (c * safeDiscount) / subtotal);
  const floors = ideal.map(x => Math.floor(x));
  const allocated = floors.reduce((s, c) => s + c, 0);
  let remainder = safeDiscount - allocated;

  const order = ideal
    .map((x, i) => ({
      i,
      frac: x - Math.floor(x),
      sub: lineSubtotalsCents[i] ?? 0,
    }))
    .sort((a, b) => b.frac - a.frac || b.sub - a.sub);

  const result = floors.slice();
  for (let k = 0; k < order.length && remainder > 0; k++) {
    const idx = order[k]?.i;
    if (idx !== undefined) {
      result[idx] = (result[idx] ?? 0) + 1;
      remainder -= 1;
    }
  }
  return result;
}

export function resolveLineTaxRatePct(metadata: unknown, policy?: CartTaxPolicy | null): number {
  if (!policy || !policy.tvaEnabled) return 0;
  const meta = toProductMetadata(metadata);
  const raw = meta.taxRatePct;
  if (raw !== undefined && raw !== null && raw !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      return parsed;
    }
  }
  const fallback = Number(policy.taxPercent);
  return Number.isFinite(fallback) && fallback >= 0 && fallback <= 100 ? fallback : 0;
}

/**
 * Mirrors server-side taxService + settlementRounding so UI, receipt, ledger, and server checkout agree to the centime.
 */
export function computeCartPayableSummary(input: {
  cart: Pick<CartItem, 'price' | 'sellPrice' | 'buyPrice' | 'qty' | 'metadata'>[];
  globalDiscount?: number;
  promoDiscountDzd?: number;
  redeemDiscountDzd?: number;
  taxPolicy?: CartTaxPolicy | null;
  isReturnMode?: boolean;
}): CartPayableSummary {
  const {
    cart,
    globalDiscount = 0,
    promoDiscountDzd = 0,
    redeemDiscountDzd = 0,
    taxPolicy,
    isReturnMode = false,
  } = input;

  const lineSubtotalsCents = cart.map(item =>
    mulCents(toCents(item.price ?? item.sellPrice ?? 0), Number(item.qty) || 0)
  );
  const lineBuysCents = cart.map(item =>
    mulCents(toCents(item.buyPrice || 0), Number(item.qty) || 0)
  );

  const subtotalCents = addCents(...lineSubtotalsCents);
  const totalBuyCents = addCents(...lineBuysCents);

  // Returns do not apply promotions/redemptions or capped selling-below-cost manual discounts
  if (subtotalCents <= 0 || isReturnMode) {
    const absSubCents = Math.abs(subtotalCents);
    const settlement = settleTotalCents(absSubCents);
    return {
      subtotalCents: absSubCents,
      manualDiscountCents: 0,
      promoDiscountCents: 0,
      redeemDiscountCents: 0,
      totalDiscountCents: 0,
      netAfterDiscountCents: absSubCents,
      exclusiveAddedTaxCents: 0,
      authoritativeTotalCents: absSubCents,
      settledTotalCents: settlement.settledTotalCents,
      roundingAdjustmentCents: settlement.roundingAdjustmentCents,
      rounded: settlement.rounded,
      totalTaxCents: 0,
    };
  }

  let manualDiscountCents = Math.max(0, toCents(globalDiscount));
  const afterManualCents = subCents(subtotalCents, manualDiscountCents);
  if (afterManualCents < totalBuyCents && subtotalCents >= totalBuyCents) {
    manualDiscountCents = subCents(subtotalCents, totalBuyCents);
  } else if (subtotalCents < totalBuyCents) {
    manualDiscountCents = 0;
  }

  const maxPromoCents = Math.max(0, subtotalCents - manualDiscountCents);
  const promoDiscountCents = Math.min(maxPromoCents, Math.max(0, toCents(promoDiscountDzd)));

  const maxRedeemCents = Math.max(0, subtotalCents - manualDiscountCents - promoDiscountCents);
  const redeemDiscountCents = Math.min(maxRedeemCents, Math.max(0, toCents(redeemDiscountDzd)));

  const totalDiscountCents = addCents(manualDiscountCents, promoDiscountCents, redeemDiscountCents);
  const netAfterDiscountCents = Math.max(0, subCents(subtotalCents, totalDiscountCents));

  const lineDiscountsCents = allocateDiscountCents(lineSubtotalsCents, totalDiscountCents);
  const discountedLineTotalsCents = lineSubtotalsCents.map((sub, i) =>
    Math.max(0, subCents(sub, lineDiscountsCents[i] ?? 0))
  );

  let exclusiveAddedTaxCents = 0;
  let totalTaxCents = 0;

  if (taxPolicy?.tvaEnabled) {
    if (taxPolicy.tvaMode === 'exclusive') {
      let rawTaxCents = 0;
      cart.forEach((item, i) => {
        const rate = resolveLineTaxRatePct(item.metadata, taxPolicy);
        const lineTotal = discountedLineTotalsCents[i] ?? 0;
        if (rate > 0 && lineTotal > 0) {
          rawTaxCents += Math.round((lineTotal * rate) / 100);
        }
      });
      exclusiveAddedTaxCents = rawTaxCents > 0 ? roundToStepCents(rawTaxCents, 100) : 0;
      totalTaxCents = exclusiveAddedTaxCents;
    } else {
      let rawTaxCents = 0;
      cart.forEach((item, i) => {
        const rate = resolveLineTaxRatePct(item.metadata, taxPolicy);
        const lineGross = discountedLineTotalsCents[i] ?? 0;
        if (rate > 0 && lineGross > 0) {
          const lineNetHt = Math.round(lineGross / (1 + rate / 100));
          rawTaxCents += Math.max(0, lineGross - lineNetHt);
        }
      });
      totalTaxCents = rawTaxCents > 0 ? roundToStepCents(rawTaxCents, 100) : 0;
    }
  }

  const authoritativeTotalCents = addCents(netAfterDiscountCents, exclusiveAddedTaxCents);
  const settlement = settleTotalCents(authoritativeTotalCents);
  totalTaxCents = Math.max(0, Math.min(settlement.settledTotalCents, totalTaxCents));

  return {
    subtotalCents,
    manualDiscountCents,
    promoDiscountCents,
    redeemDiscountCents,
    totalDiscountCents,
    netAfterDiscountCents,
    exclusiveAddedTaxCents,
    authoritativeTotalCents,
    settledTotalCents: settlement.settledTotalCents,
    roundingAdjustmentCents: settlement.roundingAdjustmentCents,
    rounded: settlement.rounded,
    totalTaxCents,
  };
}
