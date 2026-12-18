import { useStore } from '../../../store/useStore';
import type { PendingPurchaseDraftItem } from '../../../store/storeTypes';
import type { Product } from '../../../shared/types';

export interface NegativeStockCandidate {
  id?: string | number;
  product_id?: string | number;
  name?: string;
  product_name?: string;
  barcode?: string;
  shopStock?: number;
  warehouseStock?: number;
  current_stock?: number;
  buyPrice?: number;
  expiryDate?: string;
}

/**
 * Returns true if the product has negative stock in shop, warehouse, or current book stock.
 */
export function hasNegativeStock(item?: NegativeStockCandidate | null): boolean {
  if (!item) return false;
  if (typeof item.current_stock === 'number' && item.current_stock < 0) return true;
  return (Number(item.shopStock) || 0) < 0 || (Number(item.warehouseStock) || 0) < 0;
}

/**
 * Computes total positive deficit quantity needed to bring negative stock back to at least 0 (min 1).
 */
export function getNegativeStockDeficitQty(item: NegativeStockCandidate): number {
  const shopDeficit = Math.max(0, -(Number(item.shopStock) || 0));
  const warehouseDeficit = Math.max(0, -(Number(item.warehouseStock) || 0));
  const bookDeficit = Math.max(0, -(Number(item.current_stock) || 0));
  const deficit = Math.max(shopDeficit + warehouseDeficit, bookDeficit);
  return Math.max(1, Math.ceil(deficit));
}

export function buildNegativeStockDraftItems(
  items: NegativeStockCandidate[],
  productsCatalog: Product[] = []
): PendingPurchaseDraftItem[] {
  const byId = new Map<string, Product>();
  const byBarcode = new Map<string, Product>();
  for (const p of productsCatalog) {
    byId.set(String(p.id), p);
    if (p.barcode) byBarcode.set(String(p.barcode), p);
  }

  const seenKeys = new Set<string>();
  const draftItems: PendingPurchaseDraftItem[] = [];

  for (const raw of items) {
    const productId = raw.id ?? raw.product_id;
    const live =
      (productId !== undefined ? byId.get(String(productId)) : undefined) ??
      (raw.barcode ? byBarcode.get(String(raw.barcode)) : undefined);
    const key = String(live?.id ?? productId ?? raw.barcode ?? raw.name ?? raw.product_name ?? '');
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const qty = getNegativeStockDeficitQty(live ?? raw);
    const unitPrice = Math.max(0, Number(live?.buyPrice ?? raw.buyPrice ?? 0) || 0);
    const barcode = live?.barcode ?? raw.barcode;
    const productName = live?.name ?? raw.name ?? raw.product_name ?? String(key);

    draftItems.push({
      ...((live?.id ?? productId) ? { productId: live?.id ?? productId } : {}),
      ...(barcode ? { barcode } : {}),
      ...(raw.expiryDate ? { expiryDate: raw.expiryDate } : {}),
      productName,
      qty,
      unitPrice,
    });
  }

  return draftItems;
}

/**
 * Stores a prefilled purchase draft in memory and navigates to the Suppliers/Purchase Orders screen.
 */
export function openPurchaseInvoiceForNegativeStock(
  items: NegativeStockCandidate[],
  source: string,
  onAfterNavigate?: () => void
): boolean {
  const state = useStore.getState();
  const catalog = Array.isArray(state.products) ? state.products : [];
  const draftItems = buildNegativeStockDraftItems(items, catalog);
  if (draftItems.length === 0) return false;

  state.setPendingPurchaseDraft?.({ items: draftItems, source });
  if (typeof window !== 'undefined') {
    window.location.hash = '#/suppliers';
  }
  onAfterNavigate?.();
  return true;
}
