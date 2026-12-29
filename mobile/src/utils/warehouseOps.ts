import type { OutboxEnqueueInput } from '../db';
import type { MobileExpiringBatchCache } from '../db/warehouseRepository';
import {
  resolveMobileScannedBarcode,
  type MobileCatalogProductLike,
  type MobileScaleOptions,
} from './scaleBarcode';

export type WarehouseScanResolution =
  | {
      ok: true;
      product: MobileCatalogProductLike;
      baseUnitsQty: number;
      unitResolved: true;
      isScale: boolean;
      packLabel?: string;
    }
  | {
      ok: false;
      code: 'PRODUCT_NOT_FOUND' | 'PRICE_SCALE_FORBIDDEN_IN_RECEIVING';
      message: string;
    };

export interface WarehouseReceivingLineInput {
  productId?: number | string | null;
  barcode: string;
  rawBarcode?: string;
  productName?: string;
  baseUnitsQty: number;
  unitResolved?: boolean;
  location?: 'shop' | 'warehouse';
  batchNumber?: string;
  expiryDate?: string;
}

export type ExpiryUrgency = 'expired' | 'critical' | 'soon' | 'ok';

const DEFAULT_PRICE_PREFIXES = ['22', '23'];

export function isValidYmdDate(value: string): boolean {
  const clean = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const parsed = new Date(`${clean}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === clean;
}

export function getTodayLocalYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToYmd(baseYmd: string, days: number): string {
  const seed = isValidYmdDate(baseYmd) ? baseYmd : getTodayLocalYmd();
  const dt = new Date(`${seed}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return dt.toISOString().slice(0, 10);
}

export function addMonthsToYmd(baseYmd: string, months: number): string {
  const seed = isValidYmdDate(baseYmd) ? baseYmd : getTodayLocalYmd();
  const [yStr, mStr, dStr] = seed.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const day = Number(dStr);
  const targetMonth = monthIdx + Math.trunc(months);
  const candidate = new Date(Date.UTC(year, targetMonth, 1, 12, 0, 0));
  const lastDayOfTargetMonth = new Date(
    Date.UTC(candidate.getUTCFullYear(), candidate.getUTCMonth() + 1, 0, 12, 0, 0)
  ).getUTCDate();
  candidate.setUTCDate(Math.min(day, lastDayOfTargetMonth));
  return candidate.toISOString().slice(0, 10);
}

export function diffDaysBetweenYmd(fromYmd: string, toYmd: string): number {
  const start = Date.parse(`${fromYmd}T12:00:00Z`);
  const end = Date.parse(`${toYmd}T12:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 9999;
  return Math.round((end - start) / 86_400_000);
}

export function classifyExpiryUrgency(expiryYmd: string, referenceYmd = getTodayLocalYmd()): ExpiryUrgency {
  const delta = diffDaysBetweenYmd(referenceYmd, expiryYmd);
  if (delta < 0) return 'expired';
  if (delta <= 7) return 'critical';
  if (delta <= 30) return 'soon';
  return 'ok';
}

export function filterExpiringBatchesLocal<
  T extends Pick<MobileExpiringBatchCache, 'expiryDate' | 'location'>
>(
  batches: T[],
  options: { horizonDays: number; location: 'all' | 'shop' | 'warehouse'; referenceYmd?: string }
): T[] {
  const ref = options.referenceYmd && isValidYmdDate(options.referenceYmd)
    ? options.referenceYmd
    : getTodayLocalYmd();
  const cutoff = addDaysToYmd(ref, Math.max(0, options.horizonDays));
  return batches
    .filter(b => {
      if (options.location !== 'all' && b.location !== options.location) return false;
      if (options.horizonDays === 0) {
        return b.expiryDate < ref;
      }
      return b.expiryDate <= cutoff;
    })
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
}

export function resolveWarehouseScanToBaseUnits(
  rawBarcode: string,
  productsByBarcode: Record<string, MobileCatalogProductLike>,
  options?: MobileScaleOptions,
  policy: { allowPriceScale?: boolean } = {}
): WarehouseScanResolution {
  const clean = (rawBarcode || '').trim();
  if (!clean) {
    return { ok: false, code: 'PRODUCT_NOT_FOUND', message: 'الباركود فارغ' };
  }

  if (policy.allowPriceScale === false && /^\d{13}$/.test(clean)) {
    const prefix = clean.slice(0, 2);
    const pricePrefixes = options?.pricePrefixes?.length
      ? options.pricePrefixes
      : DEFAULT_PRICE_PREFIXES;
    if (pricePrefixes.includes(prefix)) {
      return {
        ok: false,
        code: 'PRICE_SCALE_FORBIDDEN_IN_RECEIVING',
        message: 'باركود الميزان السعري غير مسموح في استلام المورد — أدخل الكمية أو الوزن يدوياً',
      };
    }
  }

  const resolved = resolveMobileScannedBarcode(clean, productsByBarcode, options);
  if (!resolved) {
    return {
      ok: false,
      code: 'PRODUCT_NOT_FOUND',
      message: `الباركود "${clean}" غير مسجل في الكتالوج المحلي`,
    };
  }

  const unitsLabel =
    resolved.packLabel && resolved.qty > 1
      ? `${resolved.qty} وحدة (${resolved.packLabel})`
      : resolved.packLabel || `${resolved.qty} وحدة`;

  return {
    ok: true,
    product: resolved.product,
    baseUnitsQty: resolved.qty,
    unitResolved: true,
    isScale: resolved.isScale,
    packLabel: unitsLabel,
  };
}

/**
 * Async variant that resolves against both hot RAM and the full indexed SQLite catalog
 * (`> 5,000` SKUs), preserving the exact same scale/pack/price-scale guards.
 */
export async function resolveWarehouseScanToBaseUnitsAsync(
  rawBarcode: string,
  resolveAsync: (
    barcode: string,
    options?: MobileScaleOptions
  ) => Promise<ReturnType<typeof resolveMobileScannedBarcode>>,
  options?: MobileScaleOptions,
  policy: { allowPriceScale?: boolean } = {}
): Promise<WarehouseScanResolution> {
  const clean = (rawBarcode || '').trim();
  if (!clean) {
    return { ok: false, code: 'PRODUCT_NOT_FOUND', message: 'الباركود فارغ' };
  }

  if (policy.allowPriceScale === false && /^\d{13}$/.test(clean)) {
    const prefix = clean.slice(0, 2);
    const pricePrefixes = options?.pricePrefixes?.length
      ? options.pricePrefixes
      : DEFAULT_PRICE_PREFIXES;
    if (pricePrefixes.includes(prefix)) {
      return {
        ok: false,
        code: 'PRICE_SCALE_FORBIDDEN_IN_RECEIVING',
        message: 'باركود الميزان السعري غير مسموح في استلام المورد — أدخل الكمية أو الوزن يدوياً',
      };
    }
  }

  const resolved = await resolveAsync(clean, options);
  if (!resolved) {
    return {
      ok: false,
      code: 'PRODUCT_NOT_FOUND',
      message: `الباركود "${clean}" غير مسجل في الكتالوج المحلي`,
    };
  }

  const unitsLabel =
    resolved.packLabel && resolved.qty > 1
      ? `${resolved.qty} وحدة (${resolved.packLabel})`
      : resolved.packLabel || `${resolved.qty} وحدة`;

  return {
    ok: true,
    product: resolved.product,
    baseUnitsQty: resolved.qty,
    unitResolved: true,
    isScale: resolved.isScale,
    packLabel: unitsLabel,
  };
}

export function buildReceivingOutboxEvent(input: {
  eventId: string;
  poId?: string | null;
  supplierId?: string | null;
  location: 'shop' | 'warehouse';
  items: WarehouseReceivingLineInput[];
  notes?: string | null;
}): OutboxEnqueueInput {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('لا يمكن إنشاء حدث استلام بلا أصناف');
  }
  const normalizedItems = input.items.map(it => {
    const qty = Number(it.baseUnitsQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error(`كمية غير صالحة للصنف ${it.barcode}`);
    }
    return {
      ...(it.productId !== undefined && it.productId !== null ? { productId: it.productId } : {}),
      barcode: it.barcode.trim(),
      ...(it.rawBarcode ? { rawBarcode: it.rawBarcode.trim() } : {}),
      ...(it.productName ? { productName: it.productName.trim() } : {}),
      baseUnitsQty: Number(qty.toFixed(3)),
      unitResolved: true,
      location: it.location === 'warehouse' || it.location === 'shop' ? it.location : input.location,
      ...(it.batchNumber?.trim() ? { batchNumber: it.batchNumber.trim() } : {}),
      ...(it.expiryDate?.trim() ? { expiryDate: it.expiryDate.trim() } : {}),
    };
  });

  const cleanPoId = input.poId?.trim() || null;
  return {
    eventId: input.eventId,
    entityType: 'receiving',
    entityId: cleanPoId || `ADHOC-${input.eventId}`,
    action: 'INSERT',
    payload: {
      ...(cleanPoId ? { poId: cleanPoId } : {}),
      ...(input.supplierId?.trim() ? { supplierId: input.supplierId.trim() } : {}),
      location: input.location,
      items: normalizedItems,
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    },
  };
}

export function buildTransferOutboxEvent(input: {
  eventId: string;
  productId?: number | string | null;
  barcode: string;
  fromLocation: 'shop' | 'warehouse';
  toLocation: 'shop' | 'warehouse';
  baseUnitsQty: number;
  batchNumber?: string | null;
  notes?: string | null;
}): OutboxEnqueueInput {
  if (input.fromLocation === input.toLocation) {
    throw new Error('موقع المصدر والوجهة يجب أن يكونا مختلفين');
  }
  const qty = Number(input.baseUnitsQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('كمية التحويل يجب أن تكون موجبة');
  }
  const cleanBc = String(input.barcode ?? '').trim();
  if (!cleanBc) {
    throw new Error('باركود الصنف مطلوب للتحويل');
  }
  return {
    eventId: input.eventId,
    entityType: 'transfer',
    entityId: cleanBc,
    action: 'INSERT',
    payload: {
      ...(input.productId !== undefined && input.productId !== null ? { productId: input.productId } : {}),
      barcode: cleanBc,
      fromLocation: input.fromLocation,
      toLocation: input.toLocation,
      requestedQty: Number(qty.toFixed(3)),
      unitResolved: true,
      ...(input.batchNumber?.trim() ? { batchNumber: input.batchNumber.trim() } : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    },
  };
}

export function buildProductEditOutboxEvent(input: {
  eventId: string;
  productId?: number | string | null;
  barcode: string;
  proposedSellPriceDinars?: number | null;
  proposedWholesalePriceDinars?: number | null;
  proposedAdditionalBarcode?: string | null;
  notes?: string | null;
}): OutboxEnqueueInput {
  const cleanBc = String(input.barcode ?? '').trim();
  if (!cleanBc) {
    throw new Error('باركود الصنف مطلوب لطلب التعديل');
  }
  const sellDzd =
    input.proposedSellPriceDinars !== undefined &&
    input.proposedSellPriceDinars !== null &&
    Number.isFinite(Number(input.proposedSellPriceDinars)) &&
    Number(input.proposedSellPriceDinars) > 0
      ? Number(input.proposedSellPriceDinars)
      : undefined;
  const whDzd =
    input.proposedWholesalePriceDinars !== undefined &&
    input.proposedWholesalePriceDinars !== null &&
    Number.isFinite(Number(input.proposedWholesalePriceDinars)) &&
    Number(input.proposedWholesalePriceDinars) > 0
      ? Number(input.proposedWholesalePriceDinars)
      : undefined;
  const addBc = input.proposedAdditionalBarcode?.trim() || undefined;

  if (sellDzd === undefined && whDzd === undefined && !addBc) {
    throw new Error('يرجى إدخال سعر مقترح أو باركود بديل');
  }
  if (addBc && addBc.length > 64) {
    throw new Error('الباركود البديل يتجاوز 64 حرفاً');
  }

  return {
    eventId: input.eventId,
    entityType: 'product_edit',
    entityId: cleanBc,
    action: 'INSERT',
    payload: {
      ...(input.productId !== undefined && input.productId !== null ? { productId: input.productId } : {}),
      barcode: cleanBc,
      ...(sellDzd !== undefined ? { proposedSellPrice: sellDzd } : {}),
      ...(whDzd !== undefined ? { proposedWholesalePrice: whDzd } : {}),
      ...(addBc ? { proposedAdditionalBarcode: addBc } : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    },
  };
}

export function buildDamageWriteoffOutboxEvent(input: {
  eventId: string;
  productId?: number | string | null;
  barcode: string;
  productName?: string | null;
  location: 'shop' | 'warehouse';
  baseUnitsQty: number;
  batchNumber?: string | null;
  expiryDate?: string | null;
  reason?: string | null;
}): OutboxEnqueueInput {
  const qty = Number(input.baseUnitsQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('كمية الشطب يجب أن تكون موجبة');
  }
  const cleanBc = String(input.barcode ?? '').trim();
  const cleanPid =
    input.productId !== undefined && input.productId !== null && String(input.productId).trim() !== ''
      ? input.productId
      : null;
  if (!cleanBc && cleanPid === null) {
    throw new Error('باركود أو معرّف الصنف مطلوب لطلب شطب التالف');
  }
  return {
    eventId: input.eventId,
    entityType: 'damage_writeoff',
    entityId: cleanBc || String(cleanPid),
    action: 'INSERT',
    payload: {
      ...(cleanPid !== null ? { productId: cleanPid } : {}),
      ...(cleanBc ? { barcode: cleanBc } : {}),
      ...(input.productName?.trim() ? { productName: input.productName.trim() } : {}),
      location: input.location === 'warehouse' ? 'warehouse' : 'shop',
      baseUnitsQty: Number(qty.toFixed(3)),
      ...(input.batchNumber?.trim() ? { batchNumber: input.batchNumber.trim() } : {}),
      ...(input.expiryDate?.trim() ? { expiryDate: input.expiryDate.trim() } : {}),
      reason: input.reason?.trim() || 'تالف / منتهي الصلاحية',
    },
  };
}
