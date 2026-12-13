import type { CartItem, Product } from '../../../../shared/types';

export interface CompositeComponent {
  productId: string | number;
  quantity: number;
}

const STOCK_EPSILON = 1e-6;
export const MISC_PRODUCT_BARCODE = '999999999';

function formatStockQty(qty: number): string {
  const rounded = Math.round(qty * 1000) / 1000;
  return String(rounded);
}

/**
 * Determines whether a product/operation bypasses the client-side stock limit guard
 * (negative stock override, return mode, or misc barcode 999999999).
 */
export function canBypassStockGuard(
  product: Pick<Product, 'barcode'>,
  options: { allowNegativeStock?: boolean; isReturnMode?: boolean }
): boolean {
  return Boolean(
    options.allowNegativeStock || options.isReturnMode || product.barcode === MISC_PRODUCT_BARCODE
  );
}

/**
 * Extracts composite component definitions when product metadata marks `isComposite: true`.
 */
export function parseCompositeMetadata(metadata: unknown): CompositeComponent[] | null {
  let raw = metadata;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const meta = raw as { isComposite?: unknown; components?: unknown };
  if (
    meta.isComposite !== true ||
    !Array.isArray(meta.components) ||
    meta.components.length === 0
  ) {
    return null;
  }
  return meta.components as CompositeComponent[];
}

export function buildProductsByIdMap(products: Product[]): Map<string, Product> {
  const map = new Map<string, Product>();
  for (const p of products) {
    map.set(String(p.id), p);
  }
  return map;
}

/**
 * Computes sellable shop stock: for composite items, returns the bottleneck component capacity.
 */
export function getEffectiveShopStock(
  product: Product,
  productsById: Map<string, Product>
): number {
  const components = parseCompositeMetadata(product.metadata);
  if (!components) {
    return Number(product.shopStock) || 0;
  }

  let minCapacity = Infinity;
  let hasPositiveComponent = false;
  for (const comp of components) {
    const compQty = Number(comp.quantity) || 0;
    if (compQty <= 0) continue;
    hasPositiveComponent = true;
    const subProd = productsById.get(String(comp.productId));
    if (!subProd) return 0;
    const subStock = Math.max(0, Number(subProd.shopStock) || 0);
    const capacity = Math.floor(subStock / compQty + STOCK_EPSILON);
    if (capacity < minCapacity) {
      minCapacity = capacity;
    }
  }

  if (!hasPositiveComponent) {
    return Number(product.shopStock) || 0;
  }
  return Number.isFinite(minCapacity) ? minCapacity : 0;
}

/**
 * Merges a resumed held cart into an active cart without mutating inputs.
 */
export function buildMergedHeldCart(
  activeCart: CartItem[],
  resumedItems: CartItem[],
  targetReturnMode: boolean
): CartItem[] {
  const merged = [...activeCart];
  for (const rawItem of resumedItems) {
    const absQty = Math.abs(rawItem.qty);
    const normalizedItem: CartItem = {
      ...rawItem,
      qty: targetReturnMode ? -absQty : absQty,
    };
    const existingIdx = merged.findIndex(
      existing =>
        existing.id === normalizedItem.id &&
        Boolean(existing.isWholesale) === Boolean(normalizedItem.isWholesale) &&
        Boolean(existing.isSemiWholesale) === Boolean(normalizedItem.isSemiWholesale) &&
        (existing.packBarcode || '') === (normalizedItem.packBarcode || '') &&
        !existing.isScale &&
        !normalizedItem.isScale &&
        existing.barcode !== MISC_PRODUCT_BARCODE &&
        normalizedItem.barcode !== MISC_PRODUCT_BARCODE &&
        !existing.isManualPrice &&
        !normalizedItem.isManualPrice
    );
    if (existingIdx >= 0 && merged[existingIdx]) {
      merged[existingIdx] = {
        ...merged[existingIdx]!,
        qty: merged[existingIdx]!.qty + normalizedItem.qty,
      };
    } else {
      merged.push(normalizedItem);
    }
  }
  return merged;
}

/**
 * Validates total requested stock across a cart (aggregating shared composite components
 * and handling floating-point scale quantities with 1e-6 epsilon).
 */
export function checkCartStockAvailability(
  cart: Array<Pick<CartItem, 'id' | 'name' | 'barcode' | 'qty'> & Partial<Product>>,
  products: Product[]
): { ok: true } | { ok: false; message: string } {
  const productsById = buildProductsByIdMap(products);
  const demandById = new Map<
    string,
    { name: string; requiredQty: number; fallbackStock: number }
  >();

  const addDemand = (id: string, name: string, qty: number, fallbackStock: number) => {
    const prev = demandById.get(id);
    demandById.set(id, {
      name: prev?.name || name,
      requiredQty: (prev?.requiredQty || 0) + qty,
      fallbackStock: prev ? prev.fallbackStock : fallbackStock,
    });
  };

  for (const row of cart) {
    if (!(row.qty > 0) || row.barcode === MISC_PRODUCT_BARCODE) continue;
    const liveProd = productsById.get(String(row.id));
    const sourceProd = liveProd ?? row;
    const components = parseCompositeMetadata(sourceProd.metadata);
    if (components) {
      for (const comp of components) {
        const compQty = Number(comp.quantity) || 0;
        if (compQty <= 0) continue;
        const subProd = productsById.get(String(comp.productId));
        if (!subProd) {
          return {
            ok: false,
            message: `أحد مكونات المنتج "${sourceProd.name || row.name}" غير متوفر في المخزون`,
          };
        }
        addDemand(
          String(comp.productId),
          subProd.name || row.name,
          row.qty * compQty,
          Number(subProd.shopStock) || 0
        );
      }
    } else {
      addDemand(
        String(row.id),
        liveProd?.name || row.name,
        row.qty,
        Number(liveProd?.shopStock ?? row.shopStock) || 0
      );
    }
  }

  for (const [id, info] of demandById.entries()) {
    const liveProd = productsById.get(id);
    const available = liveProd ? Number(liveProd.shopStock) || 0 : info.fallbackStock;
    if (info.requiredQty - available > STOCK_EPSILON) {
      return {
        ok: false,
        message: `المتوفر من "${liveProd?.name || info.name}" (${formatStockQty(available)}) لا يكفي للكمية المطلوبة (${formatStockQty(info.requiredQty)})`,
      };
    }
  }

  return { ok: true };
}
