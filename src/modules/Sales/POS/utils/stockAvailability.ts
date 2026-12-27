import type { CartItem, Product } from '../../../../shared/types';
import {
  VALID_NEGATIVE_STOCK_MODES,
  MAX_NEGATIVE_STOCK_CAP,
  type AppSettings,
  type NegativeStockMode,
} from '../../../Settings/parseSettings';

export interface CompositeComponent {
  productId: string | number;
  quantity: number;
}

export interface NegativeStockPolicyConfig {
  mode: NegativeStockMode;
  maxCap: number;
  blockFefo: boolean;
  requirePin: boolean;
}

export interface CartOversoldItem {
  productId: string | number;
  productName: string;
  stockBefore: number;
  requestedQty: number;
  stockAfter: number;
  oversoldQty: number;
  hasMissingCost: boolean;
}

export type CartStockPolicyResult =
  | { ok: true; oversoldItems: CartOversoldItem[] }
  | {
      ok: false;
      code: 'INSUFFICIENT_STOCK' | 'NEGATIVE_STOCK_FEFO_BLOCKED' | 'NEGATIVE_STOCK_CAP_EXCEEDED';
      message: string;
      productId?: string | number;
      productName?: string;
      maxCap?: number;
      projectedStock?: number;
    };

const STOCK_EPSILON = 1e-6;
export const MISC_PRODUCT_BARCODE = '999999999';

function formatStockQty(qty: number): string {
  const rounded = Math.round(qty * 1000) / 1000;
  return String(rounded);
}

export function getProductShopStock(product?: Partial<Product> | null): number {
  if (!product) return 0;
  const raw =
    product.shopStock !== undefined && product.shopStock !== null
      ? product.shopStock
      : (product as { stock?: unknown }).stock;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

export function isProductAllowedNegativeStock(product?: Partial<Product> | null): boolean {
  if (!product) return false;
  if (product.allowNegativeStock === true || Number(product.allowNegativeStock) === 1) {
    return true;
  }
  const raw = (product as { allowNegativeStock?: unknown }).allowNegativeStock;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

export function hasProductFefoBatches(product?: Partial<Product> | null): boolean {
  if (!product) return false;
  const rawBatches = product.expiryBatches as unknown;
  if (Array.isArray(rawBatches)) {
    return rawBatches.length > 0;
  }
  if (typeof rawBatches === 'string') {
    const trimmed = rawBatches.trim();
    if (!trimmed || trimmed === '[]') return false;
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveNegativeStockPolicy(
  settings?: Partial<AppSettings> | null,
  allowNegativeStockOverride?: boolean
): NegativeStockPolicyConfig {
  let mode: NegativeStockMode = 'off';
  const rawMode =
    typeof settings?.negativeStockMode === 'string' ? settings.negativeStockMode.trim() : '';

  if (allowNegativeStockOverride === false) {
    mode = 'off';
  } else if (
    allowNegativeStockOverride === true &&
    (!VALID_NEGATIVE_STOCK_MODES.has(rawMode as NegativeStockMode) || rawMode === 'off')
  ) {
    mode = 'global';
  } else if (VALID_NEGATIVE_STOCK_MODES.has(rawMode as NegativeStockMode)) {
    mode = rawMode as NegativeStockMode;
  } else if (settings?.allowNegativeStock) {
    mode = 'global';
  }

  const rawCap = Number(settings?.negativeStockMaxCap);
  const maxCap =
    Number.isFinite(rawCap) && rawCap > 0
      ? Math.min(Math.round(rawCap * 1000) / 1000, MAX_NEGATIVE_STOCK_CAP)
      : 0;
  const blockFefo =
    settings?.negativeStockBlockFefo === undefined
      ? true
      : Boolean(settings.negativeStockBlockFefo);
  const requirePin = mode !== 'off' && Boolean(settings?.requirePinForNegativeStock);

  return { mode, maxCap, blockFefo, requirePin };
}

/**
 * Determines whether a product/operation bypasses the client-side stock limit guard
 * (negative stock policy, return mode, or misc barcode 999999999).
 */
export function canBypassStockGuard(
  product: Pick<Product, 'barcode'> &
    Partial<Pick<Product, 'allowNegativeStock' | 'expiryBatches'>>,
  options: {
    allowNegativeStock?: boolean;
    isReturnMode?: boolean;
    negativeStockMode?: NegativeStockMode;
    blockFefo?: boolean;
  }
): boolean {
  if (options.isReturnMode || product.barcode === MISC_PRODUCT_BARCODE) {
    return true;
  }
  const mode: NegativeStockMode =
    options.negativeStockMode ?? (options.allowNegativeStock ? 'global' : 'off');
  if (mode === 'off') return false;
  if (mode === 'per_product' && !isProductAllowedNegativeStock(product)) {
    return false;
  }
  if ((options.blockFefo ?? true) && hasProductFefoBatches(product)) {
    return false;
  }
  return true;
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
  const resumedHasNegative = resumedItems.some(item => item.qty < 0);
  for (const rawItem of resumedItems) {
    const absQty = Math.abs(rawItem.qty);
    const normalizedQty = resumedHasNegative ? rawItem.qty : targetReturnMode ? -absQty : absQty;
    const normalizedItem: CartItem = {
      ...rawItem,
      qty: normalizedQty,
    };
    const existingIdx = merged.findIndex(
      existing =>
        existing.id === normalizedItem.id &&
        existing.qty < 0 === normalizedItem.qty < 0 &&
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
 * Evaluates full cart demand against active negative-stock policy
 * (off | per_product | global, FEFO protection, negativeStockMaxCap)
 * and identifies oversold items with missing cost warnings.
 */
export function evaluateCartStockPolicy(
  cart: Array<Pick<CartItem, 'id' | 'name' | 'barcode' | 'qty'> & Partial<Product>>,
  products: Product[],
  policy?: Partial<NegativeStockPolicyConfig>
): CartStockPolicyResult {
  const mode: NegativeStockMode =
    policy?.mode && VALID_NEGATIVE_STOCK_MODES.has(policy.mode) ? policy.mode : 'off';
  const maxCap =
    typeof policy?.maxCap === 'number' && Number.isFinite(policy.maxCap) && policy.maxCap > 0
      ? Math.min(policy.maxCap, MAX_NEGATIVE_STOCK_CAP)
      : 0;
  const blockFefo = policy?.blockFefo === undefined ? true : Boolean(policy.blockFefo);

  const productsById = buildProductsByIdMap(products);
  const demandById = new Map<
    string,
    { name: string; requiredQty: number; fallbackStock: number; rowFallback: Partial<Product> }
  >();

  const addDemand = (
    id: string,
    name: string,
    qty: number,
    fallbackStock: number,
    rowFallback: Partial<Product>
  ) => {
    const prev = demandById.get(id);
    demandById.set(id, {
      name: prev?.name || name,
      requiredQty: (prev?.requiredQty || 0) + qty,
      fallbackStock: prev ? prev.fallbackStock : fallbackStock,
      rowFallback: prev ? prev.rowFallback : rowFallback,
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
            code: 'INSUFFICIENT_STOCK',
            productId: sourceProd.id ?? row.id,
            productName: sourceProd.name || row.name,
            message: `أحد مكونات المنتج "${sourceProd.name || row.name}" غير متوفر في المخزون`,
          };
        }
        addDemand(
          String(comp.productId),
          subProd.name || row.name,
          row.qty * compQty,
          getProductShopStock(subProd),
          subProd
        );
      }
    } else {
      addDemand(
        String(row.id),
        liveProd?.name || row.name,
        row.qty,
        getProductShopStock(liveProd ?? row),
        liveProd ?? row
      );
    }
  }

  const oversoldItems: CartOversoldItem[] = [];

  for (const [id, info] of demandById.entries()) {
    const liveProd = productsById.get(id) ?? info.rowFallback;
    const available = productsById.get(id) ? getProductShopStock(liveProd) : info.fallbackStock;
    const after = available - info.requiredQty;
    if (after >= -STOCK_EPSILON) {
      continue;
    }

    const displayName = liveProd?.name || info.name;

    if (mode === 'off') {
      return {
        ok: false,
        code: 'INSUFFICIENT_STOCK',
        productId: liveProd?.id ?? id,
        productName: displayName,
        message: `المتوفر من "${displayName}" (${formatStockQty(available)}) لا يكفي للكمية المطلوبة (${formatStockQty(info.requiredQty)})`,
      };
    }

    if (mode === 'per_product' && !isProductAllowedNegativeStock(liveProd)) {
      return {
        ok: false,
        code: 'INSUFFICIENT_STOCK',
        productId: liveProd?.id ?? id,
        productName: displayName,
        message: `المتوفر من "${displayName}" (${formatStockQty(available)}) لا يكفي، والبيع بالسالب غير مفعل لهذا المنتج`,
      };
    }

    if (blockFefo && hasProductFefoBatches(liveProd)) {
      return {
        ok: false,
        code: 'NEGATIVE_STOCK_FEFO_BLOCKED',
        productId: liveProd?.id ?? id,
        productName: displayName,
        message: `لا يمكن البيع بالسالب للمنتج "${displayName}" لأنه يخضع لتتبع دفعات الصلاحية (FEFO)`,
      };
    }

    if (maxCap > 0 && after < -(maxCap + STOCK_EPSILON)) {
      const projectedStock = Math.round(after * 1000) / 1000;
      return {
        ok: false,
        code: 'NEGATIVE_STOCK_CAP_EXCEEDED',
        productId: liveProd?.id ?? id,
        productName: displayName,
        maxCap,
        projectedStock,
        message: `تجاوز الحد الأقصى المسموح للبيع بالسالب للمنتج "${displayName}" (الحد الأقصى -${formatStockQty(maxCap)}، الرصيد المتوقع ${formatStockQty(projectedStock)})`,
      };
    }

    const oversoldQty = Math.round(Math.max(0, Math.min(info.requiredQty, -after)) * 1e6) / 1e6;
    const stockAfter = Math.round(after * 1000) / 1000;
    const buyPrice = Number(liveProd?.buyPrice ?? 0);
    const hasMissingCost = !Number.isFinite(buyPrice) || buyPrice <= 0;

    oversoldItems.push({
      productId: liveProd?.id ?? id,
      productName: displayName,
      stockBefore: Math.round(available * 1000) / 1000,
      requestedQty: Math.round(info.requiredQty * 1000) / 1000,
      stockAfter,
      oversoldQty,
      hasMissingCost,
    });
  }

  return { ok: true, oversoldItems };
}

/**
 * Validates total requested stock across a cart (aggregating shared composite components
 * and handling floating-point scale quantities with 1e-6 epsilon).
 */
export function checkCartStockAvailability(
  cart: Array<Pick<CartItem, 'id' | 'name' | 'barcode' | 'qty'> & Partial<Product>>,
  products: Product[]
): { ok: true } | { ok: false; message: string } {
  const res = evaluateCartStockPolicy(cart, products, { mode: 'off' });
  if (res.ok) return { ok: true };
  return { ok: false, message: res.message };
}
