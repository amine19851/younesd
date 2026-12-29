import type { Product, CartItem } from '../../shared/types';
import { toCents, fromCents, mulCents, addCents } from './money';
import { toProductMetadata } from '../../shared/utils/scaleBarcode';

export interface CategoryValuationSummary {
  category: string;
  totalQty: number;
  totalCost: number;
  totalRetailValue: number;
  expectedProfit: number;
  marginPercent: number;
}

export interface InventoryValuationResult {
  totalItems: number;
  totalStockQty: number;
  totalCost: number;
  totalRetailValue: number;
  expectedGrossProfit: number;
  expectedMarginPercent: number;
  negativeLiabilityCost?: number;
  categoryBreakdown: Record<string, CategoryValuationSummary>;
}

/**
 * Calculates comprehensive inventory valuation in whole Algerian Dinars (DZD).
 * Computes:
 * - Total Cost (Frozen Capital / رأس المال المجمد)
 * - Total Retail Potential (القيمة البيعية المتوقعة)
 * - Expected Gross Profit (إجمالي الأرباح المتوقعة)
 * - Profit Margin Percentage (نسبة هامش الربح)
 * - Negative stock liability cost (separated from positive assets)
 * - Per-category distribution and margin breakdown
 */
export function calculateInventoryValuation(
  products: Array<Partial<Product>>
): InventoryValuationResult {
  let totalCostCents = 0;
  let totalRetailCents = 0;
  let negativeLiabilityCents = 0;
  let totalStockQty = 0;
  let activePhysicalCount = 0;
  const categoryMap: Record<
    string,
    {
      category: string;
      totalQty: number;
      costCents: number;
      retailCents: number;
    }
  > = {};

  for (const p of products) {
    if (p.status === 'deleted' || p.status === 'archived') continue;
    if (toProductMetadata(p.metadata).isComposite === true) continue;
    activePhysicalCount += 1;

    const shopStock = typeof p.shopStock === 'number' ? p.shopStock : 0;
    const warehouseStock = typeof p.warehouseStock === 'number' ? p.warehouseStock : 0;

    const buyPrice = typeof p.buyPrice === 'number' ? Math.max(0, p.buyPrice) : 0;
    const buyPriceCents =
      typeof p.buyPriceCents === 'number' && Number.isFinite(p.buyPriceCents)
        ? Math.max(0, p.buyPriceCents)
        : toCents(buyPrice);

    const negQty = Math.abs(Math.min(0, shopStock)) + Math.abs(Math.min(0, warehouseStock));
    if (negQty > 0 && buyPriceCents > 0) {
      negativeLiabilityCents = addCents(negativeLiabilityCents, mulCents(buyPriceCents, negQty));
    }

    const qty = Math.max(0, shopStock) + Math.max(0, warehouseStock);
    if (qty === 0) continue;

    totalStockQty += qty;

    const sellPrice = typeof p.sellPrice === 'number' ? Math.max(0, p.sellPrice) : 0;
    const sellPriceCents =
      typeof p.sellPriceCents === 'number' && Number.isFinite(p.sellPriceCents)
        ? Math.max(0, p.sellPriceCents)
        : toCents(sellPrice);

    const itemCostCents = mulCents(buyPriceCents, qty);
    const itemRetailCents = mulCents(sellPriceCents, qty);

    totalCostCents = addCents(totalCostCents, itemCostCents);
    totalRetailCents = addCents(totalRetailCents, itemRetailCents);

    const cat = p.category?.trim() || 'غير مصنف';
    const catGroup = categoryMap[cat] ?? {
      category: cat,
      totalQty: 0,
      costCents: 0,
      retailCents: 0,
    };
    catGroup.totalQty += qty;
    catGroup.costCents = addCents(catGroup.costCents, itemCostCents);
    catGroup.retailCents = addCents(catGroup.retailCents, itemRetailCents);
    categoryMap[cat] = catGroup;
  }

  const totalCost = fromCents(totalCostCents);
  const totalRetailValue = fromCents(totalRetailCents);
  const negativeLiabilityCost = fromCents(negativeLiabilityCents);
  const expectedGrossProfit = Math.round((totalRetailValue - totalCost) * 100) / 100;
  const expectedMarginPercent =
    totalRetailValue > 0
      ? Math.round((expectedGrossProfit / totalRetailValue) * 100 * 100) / 100
      : 0;

  const categoryBreakdown: Record<string, CategoryValuationSummary> = {};
  for (const [catName, data] of Object.entries(categoryMap)) {
    const catCost = fromCents(data.costCents);
    const catRetail = fromCents(data.retailCents);
    const catProfit = Math.round((catRetail - catCost) * 100) / 100;
    const catMargin = catRetail > 0 ? Math.round((catProfit / catRetail) * 100 * 100) / 100 : 0;

    categoryBreakdown[catName] = {
      category: catName,
      totalQty: data.totalQty,
      totalCost: catCost,
      totalRetailValue: catRetail,
      expectedProfit: catProfit,
      marginPercent: catMargin,
    };
  }

  return {
    totalItems: activePhysicalCount,
    totalStockQty,
    totalCost,
    totalRetailValue,
    expectedGrossProfit,
    expectedMarginPercent,
    negativeLiabilityCost,
    categoryBreakdown,
  };
}

/**
 * Updates inventory based on a transaction.
 */
export function updateInventoryAfterSale(
  currentProducts: Product[],
  cartItems: CartItem[],
  isReturnMode: boolean
): Product[] {
  const deltaById = new Map<string, number>();

  for (const cartItem of cartItems) {
    const qtyDiff =
      cartItem.qty < 0 ? Math.abs(cartItem.qty) : isReturnMode ? cartItem.qty : -cartItem.qty;
    const prod = currentProducts.find(p => String(p.id) === String(cartItem.id));
    const parsedMeta = toProductMetadata(prod?.metadata);
    const meta =
      parsedMeta.isComposite === true && Array.isArray(parsedMeta.components)
        ? (parsedMeta as {
            isComposite?: boolean;
            components?: Array<{ productId: string | number; quantity: number }>;
          })
        : null;

    if (
      meta?.isComposite === true &&
      Array.isArray(meta.components) &&
      meta.components.length > 0
    ) {
      for (const comp of meta.components) {
        const key = String(comp.productId);
        const compDelta = qtyDiff * (Number(comp.quantity) || 0);
        deltaById.set(key, (deltaById.get(key) || 0) + compDelta);
      }
    } else {
      const key = String(cartItem.id);
      deltaById.set(key, (deltaById.get(key) || 0) + qtyDiff);
    }
  }

  return currentProducts.map(p => {
    const delta = deltaById.get(String(p.id));
    if (delta !== undefined && delta !== 0) {
      return { ...p, shopStock: (p.shopStock || 0) + delta };
    }
    return p;
  });
}
