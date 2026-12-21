import { ensureMobileDatabaseReady } from './migrations';

export interface MobilePurchaseOrderItemCache {
  productId?: number | null;
  id?: number | null;
  barcode?: string | null;
  productName?: string;
  qty: number;
  receivedQty?: number;
  remainingQty?: number;
  batchNo?: string | null;
  expiryDate?: string | null;
  unitType?: string | null;
}

export interface MobilePurchaseOrderCache {
  id: string;
  orderNumber: string;
  supplierId: string | null;
  supplierName: string;
  status: string;
  expectedDelivery?: string | null;
  items: MobilePurchaseOrderItemCache[];
}

export interface MobileExpiringBatchCache {
  id: string;
  productId: number | string;
  productName?: string | null;
  barcode?: string | null;
  unitType?: string | null;
  sellPriceCents?: number;
  batchNumber?: string | null;
  expiryDate: string;
  quantityCents: number;
  location: 'shop' | 'warehouse';
}

export async function savePoCacheSqlite(pos: MobilePurchaseOrderCache[]): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM po_cache');
    const BATCH = 50;
    for (let start = 0; start < pos.length; start += BATCH) {
      const chunk = pos.slice(start, start + BATCH);
      const ph: string[] = [];
      const params: Array<string | number | null> = [];
      for (const po of chunk) {
        if (!po || po.id === undefined || po.id === null) continue;
        ph.push('(?, ?, ?, ?, ?, ?, ?, ?)');
        params.push(
          String(po.id),
          po.orderNumber || String(po.id),
          po.supplierId ?? null,
          po.supplierName || '',
          po.status || '',
          po.expectedDelivery ?? null,
          JSON.stringify(Array.isArray(po.items) ? po.items : []),
          nowSec
        );
      }
      if (ph.length > 0) {
        await tx.runAsync(
          `INSERT OR REPLACE INTO po_cache (
             id, order_number, supplier_id, supplier_name, status, expected_delivery, items_json, updated_at
           ) VALUES ${ph.join(', ')}`,
          params
        );
      }
    }
  });
  return true;
}

export async function loadPoCacheSqlite(): Promise<MobilePurchaseOrderCache[]> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return [];
  const rows = await driver.getAllAsync<{
    id: string;
    order_number: string | null;
    supplier_id: string | null;
    supplier_name: string | null;
    status: string | null;
    expected_delivery: string | null;
    items_json: string;
  }>('SELECT * FROM po_cache ORDER BY updated_at DESC, id DESC');

  return rows.map(r => {
    let items: MobilePurchaseOrderItemCache[] = [];
    try {
      const parsed = JSON.parse(r.items_json) as MobilePurchaseOrderItemCache[];
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = [];
    }
    return {
      id: r.id,
      orderNumber: r.order_number || r.id,
      supplierId: r.supplier_id ?? null,
      supplierName: r.supplier_name || '',
      status: r.status || '',
      expectedDelivery: r.expected_delivery ?? null,
      items,
    };
  });
}

export async function saveExpiringBatchesCacheSqlite(
  batches: MobileExpiringBatchCache[]
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM expiring_batches_cache');
    const BATCH = 50;
    for (let start = 0; start < batches.length; start += BATCH) {
      const chunk = batches.slice(start, start + BATCH);
      const ph: string[] = [];
      const params: Array<string | number | null> = [];
      for (const b of chunk) {
        if (!b || b.id === undefined || b.id === null || !b.expiryDate) continue;
        const rawSell = Number(b.sellPriceCents ?? 0);
        const safeSell = Number.isFinite(rawSell) ? Math.round(rawSell) : 0;
        const rawQty = Number(b.quantityCents ?? 0);
        const safeQty = Number.isFinite(rawQty) ? Math.round(rawQty) : 0;
        ph.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        params.push(
          String(b.id),
          String(b.productId ?? ''),
          b.productName ?? null,
          b.barcode ?? null,
          b.unitType ?? null,
          safeSell,
          b.batchNumber ?? null,
          String(b.expiryDate),
          safeQty,
          b.location === 'warehouse' ? 'warehouse' : 'shop',
          nowSec
        );
      }
      if (ph.length > 0) {
        await tx.runAsync(
          `INSERT OR REPLACE INTO expiring_batches_cache (
             id, product_id, product_name, barcode, unit_type, sell_price_cents,
             batch_number, expiry_date, quantity_cents, location, cached_at
           ) VALUES ${ph.join(', ')}`,
          params
        );
      }
    }
  });
  return true;
}

export async function loadExpiringBatchesCacheSqlite(): Promise<MobileExpiringBatchCache[]> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return [];
  const rows = await driver.getAllAsync<{
    id: string;
    product_id: string;
    product_name: string | null;
    barcode: string | null;
    unit_type: string | null;
    sell_price_cents: number;
    batch_number: string | null;
    expiry_date: string;
    quantity_cents: number;
    location: string;
  }>('SELECT * FROM expiring_batches_cache ORDER BY expiry_date ASC');

  return rows.map(r => {
    const numPid = Number(r.product_id);
    return {
      id: r.id,
      productId: Number.isFinite(numPid) && numPid > 0 ? numPid : r.product_id,
      productName: r.product_name ?? null,
      barcode: r.barcode ?? null,
      unitType: r.unit_type ?? null,
      sellPriceCents: Number(r.sell_price_cents || 0),
      batchNumber: r.batch_number ?? null,
      expiryDate: r.expiry_date,
      quantityCents: Number(r.quantity_cents || 0),
      location: r.location === 'warehouse' ? 'warehouse' : 'shop',
    };
  });
}

export async function saveLocalTransferDraftSqlite(input: {
  id: string;
  productId?: number | null;
  barcode: string;
  productName?: string | null;
  fromLocation: 'shop' | 'warehouse';
  toLocation: 'shop' | 'warehouse';
  requestedQty: number;
  batchNumber?: string | null;
  notes?: string | null;
  eventId: string;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  await driver.runAsync(
    `INSERT OR REPLACE INTO mobile_transfer_drafts (
       id, product_id, barcode, product_name, from_location, to_location,
       requested_qty, batch_number, notes, status, event_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [
      input.id,
      input.productId ?? null,
      input.barcode,
      input.productName ?? null,
      input.fromLocation,
      input.toLocation,
      input.requestedQty,
      input.batchNumber ?? null,
      input.notes ?? null,
      input.eventId,
      nowSec,
    ]
  );
  return true;
}

export async function saveLocalReceiptDraftSqlite(input: {
  id: string;
  poId?: string | null;
  supplierId?: string | null;
  location: 'shop' | 'warehouse';
  itemsJson: string;
  notes?: string | null;
  eventId?: string | null;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  await driver.runAsync(
    `INSERT OR REPLACE INTO mobile_receipt_drafts (
       id, po_id, supplier_id, location, items_json, notes, status, event_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.poId ?? null,
      input.supplierId ?? null,
      input.location,
      input.itemsJson,
      input.notes ?? null,
      input.eventId ? 'queued' : 'draft',
      input.eventId ?? null,
      nowSec,
      nowSec,
    ]
  );
  return true;
}

export async function saveLocalProductEditDraftSqlite(input: {
  id: string;
  productId?: number | null;
  barcode: string;
  productName?: string | null;
  proposedSellPriceCents?: number | null;
  proposedWholesalePriceCents?: number | null;
  proposedAdditionalBarcode?: string | null;
  notes?: string | null;
  eventId: string;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  await driver.runAsync(
    `INSERT OR REPLACE INTO mobile_product_edit_drafts (
       id, product_id, barcode, product_name,
       proposed_sell_price_cents, proposed_wholesale_price_cents,
       proposed_additional_barcode, notes, status, event_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [
      input.id,
      input.productId ?? null,
      input.barcode,
      input.productName ?? null,
      input.proposedSellPriceCents ?? null,
      input.proposedWholesalePriceCents ?? null,
      input.proposedAdditionalBarcode ?? null,
      input.notes ?? null,
      input.eventId,
      nowSec,
    ]
  );
  return true;
}
