import type { AppliedPromotion, Promotion } from '../../api/loyaltyPromoApi';
import type { CartItem } from '../types';
import { toCents } from '../../core/financial/money';

function lineMatchesPromo(item: CartItem, promo: Promotion): boolean {
  if (!item || item.qty <= 0) return false;
  if (promo.scope === 'all') return true;
  if (promo.scope === 'category') {
    const cat = String(item.category || '')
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
      (String(item.id) === target || (item.barcode && String(item.barcode).trim() === target))
    );
  }
  return false;
}

function computePromoDiscountCents(promo: Promotion, cart: CartItem[]): number {
  const matched = cart.filter(line => lineMatchesPromo(line, promo));
  if (matched.length === 0) return 0;

  const matchedQty = matched.reduce((sum, l) => sum + Math.max(0, Number(l.qty) || 0), 0);
  const matchedSubtotalCents = matched.reduce((sum, l) => {
    const price = l.price ?? l.sellPrice ?? 0;
    return sum + Math.round(toCents(price) * Math.max(0, Number(l.qty) || 0));
  }, 0);
  if (matchedQty <= 0 || matchedSubtotalCents <= 0) return 0;

  let rawCents = 0;
  if (promo.type === 'percent') {
    if (matchedQty < promo.minQty) return 0;
    rawCents = Math.floor((matchedSubtotalCents * promo.percentBps) / 10000);
  } else if (promo.type === 'fixed') {
    if (matchedQty < promo.minQty) return 0;
    const apps = promo.minQty > 1 ? Math.floor(matchedQty / promo.minQty) : 1;
    rawCents = Math.min(matchedSubtotalCents, promo.valueCents * apps);
  } else if (promo.type === 'bundle_qty') {
    const groupSize = promo.bundleQty + promo.freeQty;
    if (groupSize <= 0 || matchedQty < groupSize) return 0;
    const freeUnits = Math.floor(matchedQty / groupSize) * promo.freeQty;
    if (freeUnits <= 0) return 0;
    const minUnitCents = Math.min(...matched.map(l => toCents(l.price ?? l.sellPrice ?? 0)));
    rawCents = Math.min(matchedSubtotalCents, freeUnits * minUnitCents);
  }

  const wholeDinarCents = Math.floor(rawCents / 100) * 100;
  return Math.max(0, Math.min(matchedSubtotalCents, wholeDinarCents));
}

/**
 * Evaluates active store promotions against cart items identically to the server engine.
 */
export function evaluatePromotionsClient(
  promotions: Promotion[],
  cart: CartItem[]
): {
  promotionDiscountCents: number;
  promotionDiscountDzd: number;
  appliedPromotions: AppliedPromotion[];
} {
  if (
    !Array.isArray(promotions) ||
    promotions.length === 0 ||
    !Array.isArray(cart) ||
    cart.length === 0
  ) {
    return { promotionDiscountCents: 0, promotionDiscountDzd: 0, appliedPromotions: [] };
  }

  const cartSubtotalCents = cart.reduce((sum, item) => {
    const qty = Math.max(0, Number(item.qty) || 0);
    if (qty <= 0) return sum;
    return sum + Math.round(toCents(item.price ?? item.sellPrice ?? 0) * qty);
  }, 0);
  if (cartSubtotalCents <= 0) {
    return { promotionDiscountCents: 0, promotionDiscountDzd: 0, appliedPromotions: [] };
  }

  const nonStackable: AppliedPromotion[] = [];
  const stackable: AppliedPromotion[] = [];

  for (const promo of promotions) {
    if (!promo.isActive) continue;
    const discountCents = computePromoDiscountCents(promo, cart);
    if (discountCents <= 0) continue;
    const item: AppliedPromotion = {
      id: promo.id,
      name: promo.name,
      type: promo.type,
      discountCents,
      discountDzd: discountCents / 100,
    };
    if (promo.stackable) stackable.push(item);
    else nonStackable.push(item);
  }

  const appliedPromotions: AppliedPromotion[] = [];
  let totalCents = 0;

  if (nonStackable.length > 0) {
    nonStackable.sort((a, b) => b.discountCents - a.discountCents);
    const best = nonStackable[0]!;
    appliedPromotions.push(best);
    totalCents += best.discountCents;
  }

  for (const st of stackable) {
    const remaining = Math.max(0, cartSubtotalCents - totalCents);
    if (remaining <= 0) break;
    const appliedCents = Math.floor(Math.min(st.discountCents, remaining) / 100) * 100;
    if (appliedCents > 0) {
      appliedPromotions.push({
        ...st,
        discountCents: appliedCents,
        discountDzd: appliedCents / 100,
      });
      totalCents += appliedCents;
    }
  }

  const promotionDiscountCents = Math.min(cartSubtotalCents, totalCents);
  return {
    promotionDiscountCents,
    promotionDiscountDzd: promotionDiscountCents / 100,
    appliedPromotions,
  };
}
