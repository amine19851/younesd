import { toCents, fromCents, addCents, subCents, mulCents, settleTotalCents } from './money';
import { CartLineSchema } from '../../schemas/zodSchemas';
import { logDiagnostic } from '../../utils/diagnostics';

export interface CartItemMath {
  price: number;
  qty: number;
  buyPrice: number;
}

export interface CartCalculationResult {
  subtotal: number;
  total: number;
  itemCount: number;
  changeDue: number;
  appliedDiscount: number;
  totalBuyPrice: number;
}

/**
 * Calculates the totals for a shopping cart while enforcing financial rules:
 * 1. Discount cannot result in selling below the total buy price.
 * 2. If return mode is on, total is negative.
 * 3. Calculates change due for cash payments.
 */
export function calculateCartTotals(
  cart: CartItemMath[],
  globalDiscount: number,
  isReturnMode: boolean,
  cashReceived: number,
  paymentMethod: 'cash' | 'card' | 'credit'
): CartCalculationResult {
  const lineSubsCents: number[] = [];
  const lineBuysCents: number[] = [];
  const count = cart.length;

  for (const rawItem of cart) {
    const parsed = CartLineSchema.safeParse(rawItem);
    if (!parsed.success) {
      logDiagnostic('warn', 'Invalid item ignored/coerced in cart totals', parsed.error);
    }
    const item = parsed.success ? parsed.data : { ...rawItem, price: 0, buyPrice: 0, qty: 0 };
    lineSubsCents.push(mulCents(toCents(item.price || 0), item.qty || 0));
    lineBuysCents.push(mulCents(toCents(item.buyPrice || 0), item.qty || 0));
  }

  const currentSubtotalCents = addCents(...lineSubsCents);
  const totalBuyPriceCents = addCents(...lineBuysCents);

  let safeDiscountCents = toCents(globalDiscount);
  let currentTotalCents = subCents(currentSubtotalCents, safeDiscountCents);

  // Rule 1: Prevent selling below buy price via discount
  if (currentTotalCents < totalBuyPriceCents && currentSubtotalCents >= totalBuyPriceCents) {
    // If the original subtotal is above buy price, limit the discount so total == buyPrice
    safeDiscountCents = subCents(currentSubtotalCents, totalBuyPriceCents);
    currentTotalCents = subCents(currentSubtotalCents, safeDiscountCents);
  } else if (currentSubtotalCents < totalBuyPriceCents) {
    // If we are already selling below buy price (e.g. forced item price override),
    // we don't allow ANY extra global discount.
    safeDiscountCents = 0;
    currentTotalCents = currentSubtotalCents;
  }

  // Rule 2: Returns (now handled natively via negative qty)
  let finalTotalCents = currentTotalCents;

  // Apply Algerian Settlement Rounding (5 DZD)
  const settlement = settleTotalCents(finalTotalCents);
  finalTotalCents = settlement.settledTotalCents;

  // Rule 3: Change Due
  const cashReceivedCents = toCents(cashReceived);
  const changeCents =
    paymentMethod === 'cash' && cashReceivedCents > finalTotalCents
      ? subCents(cashReceivedCents, finalTotalCents)
      : 0;

  return {
    subtotal: fromCents(currentSubtotalCents),
    total: fromCents(finalTotalCents),
    itemCount: count,
    changeDue: fromCents(changeCents),
    appliedDiscount: fromCents(safeDiscountCents),
    totalBuyPrice: fromCents(totalBuyPriceCents),
  };
}
