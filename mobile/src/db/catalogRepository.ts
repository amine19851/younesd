import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MobileCatalogProductLike, MobilePackTier } from '../utils/scaleBarcode';
import { ensureMobileDatabaseReady } from './migrations';
import type { MobileDatabaseDriver, SqlBindValue } from './sqliteDriver';

export interface CatalogSqliteStats {
  productCount: number;
  barcodeCount: number;
  syncCursorSince: string | null;
  syncCursorLastId: number | null;
  lastUpdated: string | null;
  lastSyncMode: 'delta' | 'full' | null;
}

export interface CatalogMetaPatch {
  syncCursorSince?: string | null;
  syncCursorLastId?: number | null;
  lastUpdated?: string | null;
  lastSyncMode?: 'delta' | 'full' | null;
}

export interface CatalogSyncCheckpoint {
  generation: number;
  since: string;
  lastId: number;
  syncedCount: number;
  totalCount: number | null;
  startedAt: string;
}

const META_KEY_CURSOR = 'catalog_sync_cursor_since';
const META_KEY_CURSOR_LAST_ID = 'catalog_sync_cursor_last_id';
const META_KEY_UPDATED = 'catalog_last_updated';
const META_KEY_MODE = 'catalog_last_sync_mode';
const META_KEY_LEGACY_MIGRATED = 'catalog_legacy_async_migrated_v1';
const META_KEY_CHECKPOINT = 'catalog_full_sync_checkpoint_v1';

/**
 * Batch sizes tuned so every multi-row SQL statement stays strictly below SQLite's
 * classic 999 bind-parameter floor (50 * 17 = 850, 100 * 6 = 600, 100 * 5 = 500)
 * while reducing expo-sqlite JSI NativeStatement allocations by >99%.
 */
export const PRODUCT_UPSERT_BATCH_SIZE = 50;
export const BARCODE_INSERT_BATCH_SIZE = 100;
export const FTS_INSERT_BATCH_SIZE = 100;
export const DELETE_ID_BATCH_SIZE = 200;

function extractPluCode(barcode: string | null | undefined): string | null {
  if (!barcode) return null;
  const digits = barcode.replace(/\D/g, '');
  if (digits.length >= 1 && digits.length <= 5) {
    return digits.padStart(5, '0');
  }
  return null;
}

function collectProductBarcodeRows(product: MobileCatalogProductLike): Array<{
  barcode: string;
  kind: 'primary' | 'wholesale' | 'additional' | 'pack' | 'plu';
  label: string | null;
  units: number;
  unitPriceCents: number | null;
}> {
  const rows: Array<{
    barcode: string;
    kind: 'primary' | 'wholesale' | 'additional' | 'pack' | 'plu';
    label: string | null;
    units: number;
    unitPriceCents: number | null;
  }> = [];
  const seen = new Set<string>();

  const pushUnique = (entry: (typeof rows)[number]) => {
    const clean = entry.barcode.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    rows.push({ ...entry, barcode: clean });
  };

  if (typeof product.barcode === 'string' && product.barcode.trim()) {
    pushUnique({
      barcode: product.barcode,
      kind: 'primary',
      label: null,
      units: 1,
      unitPriceCents:
        typeof product.sellPriceCents === 'number' && Number.isFinite(product.sellPriceCents)
          ? Math.round(product.sellPriceCents)
          : null,
    });
    const plu = extractPluCode(product.barcode);
    if (plu && plu !== product.barcode.trim()) {
      pushUnique({
        barcode: `PLU:${plu}`,
        kind: 'plu',
        label: null,
        units: 1,
        unitPriceCents:
          typeof product.sellPriceCents === 'number' && Number.isFinite(product.sellPriceCents)
            ? Math.round(product.sellPriceCents)
            : null,
      });
    }
  }

  if (typeof product.wholesaleBarcode === 'string' && product.wholesaleBarcode.trim()) {
    const units =
      typeof product.unitsPerPack === 'number' &&
      Number.isFinite(product.unitsPerPack) &&
      product.unitsPerPack > 0
        ? product.unitsPerPack
        : 1;
    pushUnique({
      barcode: product.wholesaleBarcode,
      kind: 'wholesale',
      label: null,
      units,
      unitPriceCents:
        typeof product.wholesalePriceCents === 'number' &&
        Number.isFinite(product.wholesalePriceCents)
          ? Math.round(product.wholesalePriceCents)
          : null,
    });
  }

  if (Array.isArray(product.additionalBarcodes)) {
    for (const ab of product.additionalBarcodes) {
      if (typeof ab === 'string' && ab.trim()) {
        pushUnique({
          barcode: ab,
          kind: 'additional',
          label: null,
          units: 1,
          unitPriceCents: null,
        });
      }
    }
  }

  if (Array.isArray(product.packTiers)) {
    for (const tier of product.packTiers as MobilePackTier[]) {
      if (typeof tier?.barcode === 'string' && tier.barcode.trim()) {
        pushUnique({
          barcode: tier.barcode,
          kind: 'pack',
          label: typeof tier.label === 'string' ? tier.label : null,
          units:
            typeof tier.units === 'number' && Number.isFinite(tier.units) && tier.units > 0
              ? tier.units
              : 1,
          unitPriceCents:
            typeof tier.unitPriceCents === 'number' && Number.isFinite(tier.unitPriceCents)
              ? Math.round(tier.unitPriceCents)
              : null,
        });
      }
    }
  }

  return rows;
}

function parseRawProduct(rawJson: string): MobileCatalogProductLike | null {
  try {
    const parsed = JSON.parse(rawJson) as MobileCatalogProductLike;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function rebuildFtsInsideTx(tx: MobileDatabaseDriver): Promise<void> {
  await tx.execAsync(`
    DELETE FROM catalog_products_fts;
    INSERT INTO catalog_products_fts (rowid, product_id, name, category, barcode)
    SELECT
      p.rowid,
      p.id,
      COALESCE(p.name, ''),
      COALESCE(p.category, ''),
      TRIM(
        COALESCE(p.barcode, '') || ' ' ||
        COALESCE((
          SELECT GROUP_CONCAT(b.barcode, ' ')
          FROM catalog_barcodes b
          WHERE b.product_id = p.id AND b.kind != 'plu'
        ), '')
      )
    FROM catalog_products p;
  `);
}

interface WriteProductsTxOptions {
  syncGeneration?: number;
  skipFts?: boolean;
  replaceAll?: boolean;
}

interface NormalizedCatalogRow {
  productId: string;
  primaryBarcode: string;
  wholesaleBarcode: string | null;
  unitsPerPack: number;
  name: string;
  category: string | null;
  sellPriceCents: number;
  wholesalePriceCents: number;
  unitType: string | null;
  minStock: number | null;
  shopStock: number | null;
  warehouseStock: number | null;
  nearestExpiry: string | null;
  activeBatchCount: number;
  updatedAt: string | null;
  rawJson: string;
  syncGeneration: number;
  barcodeRows: ReturnType<typeof collectProductBarcodeRows>;
  ftsBarcodes: string;
}

function normalizeCatalogRow(
  product: MobileCatalogProductLike,
  syncGeneration: number
): NormalizedCatalogRow | null {
  if (!product || product.id === undefined || product.id === null) return null;
  const productId = String(product.id);
  const primaryBarcode = typeof product.barcode === 'string' ? product.barcode.trim() : '';
  const wholesaleBarcode =
    typeof product.wholesaleBarcode === 'string' ? product.wholesaleBarcode.trim() : null;
  const unitsPerPack =
    typeof product.unitsPerPack === 'number' &&
    Number.isFinite(product.unitsPerPack) &&
    product.unitsPerPack > 0
      ? product.unitsPerPack
      : 1;
  const sellPriceCents =
    typeof product.sellPriceCents === 'number' && Number.isFinite(product.sellPriceCents)
      ? Math.round(product.sellPriceCents)
      : 0;
  const wholesalePriceCents =
    typeof product.wholesalePriceCents === 'number' && Number.isFinite(product.wholesalePriceCents)
      ? Math.round(product.wholesalePriceCents)
      : 0;
  const extra = product as MobileCatalogProductLike & {
    unitType?: string;
    minStock?: number;
    shopStock?: number;
    warehouseStock?: number;
    expirySummary?: { nearestExpiry?: string | null; activeBatchCount?: number };
  };
  const minStock =
    typeof extra.minStock === 'number' && Number.isFinite(extra.minStock) ? extra.minStock : null;
  const nearestExpiry =
    typeof extra.expirySummary?.nearestExpiry === 'string' &&
    extra.expirySummary.nearestExpiry.trim()
      ? extra.expirySummary.nearestExpiry.trim()
      : null;
  const activeBatchCount =
    typeof extra.expirySummary?.activeBatchCount === 'number' &&
    Number.isFinite(extra.expirySummary.activeBatchCount)
      ? Math.max(0, Math.round(extra.expirySummary.activeBatchCount))
      : 0;

  const barcodeRows = collectProductBarcodeRows(product);
  const ftsBarcodes = barcodeRows
    .filter(r => r.kind !== 'plu')
    .map(r => r.barcode)
    .join(' ')
    .trim();

  return {
    productId,
    primaryBarcode,
    wholesaleBarcode: wholesaleBarcode || null,
    unitsPerPack,
    name: String(product.name || ''),
    category: typeof product.category === 'string' ? product.category : null,
    sellPriceCents,
    wholesalePriceCents,
    unitType: typeof extra.unitType === 'string' ? extra.unitType : null,
    minStock,
    shopStock:
      typeof extra.shopStock === 'number' && Number.isFinite(extra.shopStock)
        ? extra.shopStock
        : null,
    warehouseStock:
      typeof extra.warehouseStock === 'number' && Number.isFinite(extra.warehouseStock)
        ? extra.warehouseStock
        : null,
    nearestExpiry,
    activeBatchCount,
    updatedAt: typeof product.updated_at === 'string' ? product.updated_at : null,
    rawJson: JSON.stringify(product),
    syncGeneration,
    barcodeRows,
    ftsBarcodes: ftsBarcodes || primaryBarcode,
  };
}

/**
 * Multi-row batched writer that executes inside an open SQLite transaction:
 * - Cuts `runAsync` / `NativeStatement` calls by >99% (50 products per INSERT, 100 barcodes per INSERT).
 * - Uses indexed FTS5 `rowid` lookups (`WHERE rowid IN (...)`) instead of O(N²) full FTS5 table scans.
 * - Supports `skipFts: true` during multi-page full sync so FTS5 is rebuilt once at completion.
 */
async function writeProductsInsideTx(
  tx: MobileDatabaseDriver,
  products: MobileCatalogProductLike[],
  options?: WriteProductsTxOptions
): Promise<void> {
  const syncGeneration =
    typeof options?.syncGeneration === 'number' && Number.isFinite(options.syncGeneration)
      ? Math.max(0, Math.floor(options.syncGeneration))
      : 0;
  const skipFts = options?.skipFts === true;
  const replaceAll = options?.replaceAll === true;

  // Deduplicate by productId within the incoming page (latest occurrence wins)
  // so multi-row `INSERT ... ON CONFLICT(id)` never collides with itself.
  const deduped = new Map<string, NormalizedCatalogRow>();
  for (const product of products) {
    const norm = normalizeCatalogRow(product, syncGeneration);
    if (norm) deduped.set(norm.productId, norm);
  }
  const normalizedList = Array.from(deduped.values());
  if (normalizedList.length === 0) return;

  for (let start = 0; start < normalizedList.length; start += PRODUCT_UPSERT_BATCH_SIZE) {
    const batch = normalizedList.slice(start, start + PRODUCT_UPSERT_BATCH_SIZE);
    const productPlaceholders: string[] = [];
    const productParams: SqlBindValue[] = [];
    const batchIds: string[] = [];

    for (const row of batch) {
      batchIds.push(row.productId);
      productPlaceholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      productParams.push(
        row.productId,
        row.primaryBarcode || null,
        row.wholesaleBarcode,
        row.unitsPerPack,
        row.name,
        row.category,
        row.sellPriceCents,
        row.wholesalePriceCents,
        row.unitType,
        row.minStock,
        row.shopStock,
        row.warehouseStock,
        row.nearestExpiry,
        row.activeBatchCount,
        row.updatedAt,
        row.rawJson,
        row.syncGeneration
      );
    }

    await tx.runAsync(
      `INSERT INTO catalog_products (
         id, barcode, wholesale_barcode, units_per_pack, name, category,
         sell_price_cents, wholesale_price_cents, unit_type, min_stock,
         shop_stock, warehouse_stock, nearest_expiry, active_batch_count,
         updated_at, raw_json, sync_generation
       ) VALUES ${productPlaceholders.join(', ')}
       ON CONFLICT(id) DO UPDATE SET
         barcode = excluded.barcode,
         wholesale_barcode = excluded.wholesale_barcode,
         units_per_pack = excluded.units_per_pack,
         name = excluded.name,
         category = excluded.category,
         sell_price_cents = excluded.sell_price_cents,
         wholesale_price_cents = excluded.wholesale_price_cents,
         unit_type = excluded.unit_type,
         min_stock = excluded.min_stock,
         shop_stock = excluded.shop_stock,
         warehouse_stock = excluded.warehouse_stock,
         nearest_expiry = excluded.nearest_expiry,
         active_batch_count = excluded.active_batch_count,
         updated_at = excluded.updated_at,
         raw_json = excluded.raw_json,
         sync_generation = excluded.sync_generation`,
      productParams
    );

    const idInPlaceholders = batchIds.map(() => '?').join(', ');
    if (!replaceAll) {
      await tx.runAsync(
        `DELETE FROM catalog_barcodes WHERE product_id IN (${idInPlaceholders})`,
        batchIds
      );
    }

    // Collect barcodes across the batch; primary barcodes take priority over secondary collisions
    const batchBarcodeMap = new Map<
      string,
      {
        barcode: string;
        productId: string;
        kind: string;
        label: string | null;
        units: number;
        unitPriceCents: number | null;
      }
    >();
    for (const row of batch) {
      for (const bc of row.barcodeRows) {
        const existing = batchBarcodeMap.get(bc.barcode);
        if (!existing || (bc.kind === 'primary' && existing.kind !== 'primary')) {
          batchBarcodeMap.set(bc.barcode, {
            barcode: bc.barcode,
            productId: row.productId,
            kind: bc.kind,
            label: bc.label,
            units: bc.units,
            unitPriceCents: bc.unitPriceCents,
          });
        }
      }
    }

    const barcodeEntries = Array.from(batchBarcodeMap.values());
    for (let bStart = 0; bStart < barcodeEntries.length; bStart += BARCODE_INSERT_BATCH_SIZE) {
      const bChunk = barcodeEntries.slice(bStart, bStart + BARCODE_INSERT_BATCH_SIZE);
      const bPlaceholders: string[] = [];
      const bParams: SqlBindValue[] = [];
      for (const bc of bChunk) {
        bPlaceholders.push('(?, ?, ?, ?, ?, ?)');
        bParams.push(
          bc.barcode,
          bc.productId,
          bc.kind,
          bc.label,
          bc.units,
          bc.unitPriceCents
        );
      }
      await tx.runAsync(
        `INSERT OR REPLACE INTO catalog_barcodes
           (barcode, product_id, kind, label, units, unit_price_cents)
         VALUES ${bPlaceholders.join(', ')}`,
        bParams
      );
    }

    if (!skipFts) {
      // Resolve SQLite integer `rowid`s via primary key index (O(log N)) so FTS5 deletes use rowid B-tree!
      const rowidRows = await tx.getAllAsync<{ id: string; rowid: number }>(
        `SELECT id, rowid FROM catalog_products WHERE id IN (${idInPlaceholders})`,
        batchIds
      );
      const rowidById = new Map(rowidRows.map(r => [String(r.id), Number(r.rowid)]));
      const rowids = Array.from(rowidById.values()).filter(n => Number.isFinite(n));

      if (!replaceAll && rowids.length > 0) {
        const rowidPh = rowids.map(() => '?').join(', ');
        await tx.runAsync(
          `DELETE FROM catalog_products_fts WHERE rowid IN (${rowidPh})`,
          rowids
        );
      }

      const ftsEntries = batch
        .map(row => ({ row, rowid: rowidById.get(row.productId) }))
        .filter((entry): entry is { row: NormalizedCatalogRow; rowid: number } =>
          typeof entry.rowid === 'number' && Number.isFinite(entry.rowid)
        );

      for (let fStart = 0; fStart < ftsEntries.length; fStart += FTS_INSERT_BATCH_SIZE) {
        const fChunk = ftsEntries.slice(fStart, fStart + FTS_INSERT_BATCH_SIZE);
        const fPlaceholders: string[] = [];
        const fParams: SqlBindValue[] = [];
        for (const { row, rowid } of fChunk) {
          fPlaceholders.push('(?, ?, ?, ?, ?)');
          fParams.push(rowid, row.productId, row.name, row.category ?? '', row.ftsBarcodes);
        }
        await tx.runAsync(
          `INSERT INTO catalog_products_fts (rowid, product_id, name, category, barcode)
           VALUES ${fPlaceholders.join(', ')}`,
          fParams
        );
      }
    }
  }
}

export async function upsertCatalogProductsSqlite(
  products: MobileCatalogProductLike[],
  options?: { replaceAll?: boolean; syncGeneration?: number; skipFts?: boolean }
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;

  await driver.withExclusiveTransactionAsync(async tx => {
    if (options?.replaceAll) {
      await tx.runAsync('DELETE FROM catalog_barcodes');
      await tx.runAsync('DELETE FROM catalog_products_fts');
      await tx.runAsync('DELETE FROM catalog_products');
    }
    if (products.length > 0) {
      await writeProductsInsideTx(tx, products, {
        syncGeneration: options?.syncGeneration,
        skipFts: options?.skipFts,
        replaceAll: options?.replaceAll,
      });
    }
  });
  return true;
}

/**
 * Atomically finalizes a generation-based non-destructive Full Sync:
 * 1) Sweeps stale rows from older generations (`sync_generation < syncGeneration`).
 * 2) Rebuilds `catalog_products_fts` once in pure C++ SQL with aligned `rowid`s.
 * 3) Commits `sync_meta` cursor/timestamp/mode and clears any resumable checkpoint.
 * 4) Runs `PRAGMA wal_checkpoint(PASSIVE)` to keep WAL size compact.
 */
export async function finalizeCatalogFullSyncSqlite(params: {
  syncGeneration: number;
  syncCursorSince: string | null;
  syncCursorLastId?: number | null;
  lastUpdated: string;
}): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;

  const gen = Math.max(1, Math.floor(params.syncGeneration));
  await driver.withExclusiveTransactionAsync(async tx => {
    await tx.runAsync('DELETE FROM catalog_products WHERE sync_generation < ?', [gen]);
    await tx.runAsync(
      'DELETE FROM catalog_barcodes WHERE product_id NOT IN (SELECT id FROM catalog_products)'
    );
    await rebuildFtsInsideTx(tx);

    const upsertMeta = async (key: string, value: string | null | undefined) => {
      if (value === undefined) return;
      if (value === null) {
        await tx.runAsync('DELETE FROM sync_meta WHERE key = ?', [key]);
      } else {
        await tx.runAsync(
          'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          [key, value]
        );
      }
    };

    await upsertMeta(META_KEY_CURSOR, params.syncCursorSince);
    await upsertMeta(
      META_KEY_CURSOR_LAST_ID,
      typeof params.syncCursorLastId === 'number' && Number.isFinite(params.syncCursorLastId)
        ? String(Math.floor(params.syncCursorLastId))
        : null
    );
    await upsertMeta(META_KEY_UPDATED, params.lastUpdated);
    await upsertMeta(META_KEY_MODE, 'full');
    await tx.runAsync('DELETE FROM sync_meta WHERE key = ?', [META_KEY_CHECKPOINT]);
  });

  try {
    await driver.execAsync('PRAGMA wal_checkpoint(PASSIVE);');
  } catch {
    // non-fatal on drivers that don't support WAL checkpoint (e.g. :memory: tests)
  }
  return true;
}

export async function rebuildCatalogFtsSqlite(): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.withExclusiveTransactionAsync(async tx => {
    await rebuildFtsInsideTx(tx);
  });
  return true;
}

export async function getCatalogSyncCheckpointSqlite(): Promise<CatalogSyncCheckpoint | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  const row = await driver.getFirstAsync<{ value: string | null }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [META_KEY_CHECKPOINT]
  );
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<CatalogSyncCheckpoint>;
    if (
      typeof parsed.generation === 'number' &&
      Number.isFinite(parsed.generation) &&
      parsed.generation > 0 &&
      typeof parsed.since === 'string' &&
      typeof parsed.lastId === 'number' &&
      Number.isFinite(parsed.lastId)
    ) {
      return {
        generation: Math.floor(parsed.generation),
        since: parsed.since,
        lastId: Math.floor(parsed.lastId),
        syncedCount:
          typeof parsed.syncedCount === 'number' && Number.isFinite(parsed.syncedCount)
            ? Math.max(0, Math.floor(parsed.syncedCount))
            : 0,
        totalCount:
          typeof parsed.totalCount === 'number' && Number.isFinite(parsed.totalCount)
            ? Math.max(0, Math.floor(parsed.totalCount))
            : null,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : new Date().toISOString(),
      };
    }
  } catch {
    // ignore corrupt checkpoint JSON
  }
  return null;
}

export async function saveCatalogSyncCheckpointSqlite(
  checkpoint: CatalogSyncCheckpoint
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync(
    'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [META_KEY_CHECKPOINT, JSON.stringify(checkpoint)]
  );
  return true;
}

export async function clearCatalogSyncCheckpointSqlite(): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  await driver.runAsync('DELETE FROM sync_meta WHERE key = ?', [META_KEY_CHECKPOINT]);
  return true;
}

export async function deleteCatalogProductsSqlite(
  deletedIds: Iterable<string>,
  deletedBarcodes: Iterable<string>
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const idSet = new Set(Array.from(deletedIds).filter(Boolean));
  const barcodes = Array.from(deletedBarcodes)
    .map(b => b.trim())
    .filter(Boolean);
  if (idSet.size === 0 && barcodes.length === 0) return true;

  await driver.withExclusiveTransactionAsync(async tx => {
    for (let start = 0; start < barcodes.length; start += DELETE_ID_BATCH_SIZE) {
      const chunk = barcodes.slice(start, start + DELETE_ID_BATCH_SIZE);
      const ph = chunk.map(() => '?').join(', ');
      const hits = await tx.getAllAsync<{ product_id: string }>(
        `SELECT DISTINCT product_id FROM catalog_barcodes WHERE barcode IN (${ph})`,
        chunk
      );
      for (const h of hits) {
        if (h?.product_id) idSet.add(String(h.product_id));
      }
    }

    const allIds = Array.from(idSet);
    for (let start = 0; start < allIds.length; start += DELETE_ID_BATCH_SIZE) {
      const chunk = allIds.slice(start, start + DELETE_ID_BATCH_SIZE);
      const ph = chunk.map(() => '?').join(', ');

      // Resolve integer rowids first for O(log N) indexed FTS5 deletes!
      const rowidRows = await tx.getAllAsync<{ rowid: number }>(
        `SELECT rowid FROM catalog_products WHERE id IN (${ph})`,
        chunk
      );
      const rowids = rowidRows.map(r => Number(r.rowid)).filter(n => Number.isFinite(n));
      if (rowids.length > 0) {
        const rowidPh = rowids.map(() => '?').join(', ');
        await tx.runAsync(
          `DELETE FROM catalog_products_fts WHERE rowid IN (${rowidPh})`,
          rowids
        );
      }

      await tx.runAsync(`DELETE FROM catalog_barcodes WHERE product_id IN (${ph})`, chunk);
      await tx.runAsync(`DELETE FROM catalog_products WHERE id IN (${ph})`, chunk);
    }
  });
  return true;
}

export async function setCatalogMetaSqlite(patch: CatalogMetaPatch): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;

  await driver.withExclusiveTransactionAsync(async tx => {
    const upsertMeta = async (key: string, value: string | null | undefined) => {
      if (value === undefined) return;
      if (value === null) {
        await tx.runAsync('DELETE FROM sync_meta WHERE key = ?', [key]);
      } else {
        await tx.runAsync(
          'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          [key, value]
        );
      }
    };
    await upsertMeta(META_KEY_CURSOR, patch.syncCursorSince);
    if (patch.syncCursorLastId !== undefined) {
      await upsertMeta(
        META_KEY_CURSOR_LAST_ID,
        patch.syncCursorLastId === null ? null : String(Math.floor(patch.syncCursorLastId))
      );
    }
    await upsertMeta(META_KEY_UPDATED, patch.lastUpdated);
    await upsertMeta(META_KEY_MODE, patch.lastSyncMode);
  });
  return true;
}

export async function getCatalogStatsSqlite(): Promise<CatalogSqliteStats | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;

  const prodRow = await driver.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM catalog_products'
  );
  const bcRow = await driver.getFirstAsync<{ cnt: number }>(
    "SELECT COUNT(*) AS cnt FROM catalog_barcodes WHERE kind != 'plu'"
  );
  const metaRows = await driver.getAllAsync<{ key: string; value: string | null }>(
    'SELECT key, value FROM sync_meta WHERE key IN (?, ?, ?, ?)',
    [META_KEY_CURSOR, META_KEY_CURSOR_LAST_ID, META_KEY_UPDATED, META_KEY_MODE]
  );
  const metaMap = new Map(metaRows.map(r => [r.key, r.value]));
  const rawMode = metaMap.get(META_KEY_MODE);
  const rawLastId = metaMap.get(META_KEY_CURSOR_LAST_ID);
  const parsedLastId = rawLastId !== undefined && rawLastId !== null ? Number(rawLastId) : NaN;

  return {
    productCount: Number(prodRow?.cnt ?? 0),
    barcodeCount: Number(bcRow?.cnt ?? 0),
    syncCursorSince: metaMap.get(META_KEY_CURSOR) ?? null,
    syncCursorLastId: Number.isFinite(parsedLastId) ? Math.floor(parsedLastId) : null,
    lastUpdated: metaMap.get(META_KEY_UPDATED) ?? null,
    lastSyncMode: rawMode === 'delta' || rawMode === 'full' ? rawMode : null,
  };
}

export async function findProductByBarcodeSqlite(
  barcode: string
): Promise<MobileCatalogProductLike | null> {
  const clean = (barcode || '').trim();
  if (!clean) return null;
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;

  const row = await driver.getFirstAsync<{ raw_json: string }>(
    `SELECT p.raw_json
       FROM catalog_barcodes b
       INNER JOIN catalog_products p ON p.id = b.product_id
      WHERE b.barcode = ?
      LIMIT 1`,
    [clean]
  );
  return row?.raw_json ? parseRawProduct(row.raw_json) : null;
}

export async function findProductByPluSqlite(
  itemCode5: string
): Promise<MobileCatalogProductLike | null> {
  const digits = (itemCode5 || '').replace(/\D/g, '');
  if (!digits) return null;
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;

  const padded = digits.padStart(5, '0');
  const trimmed = String(parseInt(digits, 10));
  const row = await driver.getFirstAsync<{ raw_json: string }>(
    `SELECT p.raw_json
       FROM catalog_barcodes b
       INNER JOIN catalog_products p ON p.id = b.product_id
      WHERE b.barcode IN (?, ?, ?)
      LIMIT 1`,
    [padded, trimmed, `PLU:${padded}`]
  );
  return row?.raw_json ? parseRawProduct(row.raw_json) : null;
}

function buildFtsMatchQuery(rawQuery: string): string {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map(t => t.replace(/["'*^():-]/g, '').trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens.map(t => `"${t}"*`).join(' ');
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, ch => `\\${ch}`);
}

export async function searchCatalogProductsSqlite(
  query: string,
  limit = 30
): Promise<MobileCatalogProductLike[] | null> {
  const clean = (query || '').trim();
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;

  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 100));
  if (!clean) {
    const recentRows = await driver.getAllAsync<{ raw_json: string }>(
      'SELECT raw_json FROM catalog_products ORDER BY name ASC LIMIT ?',
      [safeLimit]
    );
    return recentRows
      .map(r => parseRawProduct(r.raw_json))
      .filter((p): p is MobileCatalogProductLike => p !== null);
  }

  const mergedById = new Map<string, MobileCatalogProductLike>();
  const ftsQuery = buildFtsMatchQuery(clean);
  if (ftsQuery) {
    try {
      const ftsRows = await driver.getAllAsync<{ raw_json: string }>(
        `SELECT p.raw_json
           FROM catalog_products_fts f
           INNER JOIN catalog_products p ON p.id = f.product_id
          WHERE catalog_products_fts MATCH ?
          ORDER BY bm25(catalog_products_fts)
          LIMIT ?`,
        [ftsQuery, safeLimit]
      );
      for (const r of ftsRows) {
        const parsed = parseRawProduct(r.raw_json);
        if (parsed && !mergedById.has(String(parsed.id))) {
          mergedById.set(String(parsed.id), parsed);
        }
      }
    } catch {
      // Fallback to escaped LIKE search when query syntax is incompatible with FTS5
    }
  }

  // For numeric suffix searches (e.g. last 3-8 digits of an EAN barcode), FTS5 prefix-only
  // tokenization misses trailing digits — merge exact/suffix LIKE matches alongside FTS5 hits.
  const isBarcodeSuffixCandidate = /^\d{3,8}$/.test(clean);
  if (mergedById.size === 0 || (isBarcodeSuffixCandidate && mergedById.size < safeLimit)) {
    const like = `%${escapeLikePattern(clean)}%`;
    const remaining = Math.max(1, safeLimit - mergedById.size);
    const likeRows = await driver.getAllAsync<{ raw_json: string }>(
      isBarcodeSuffixCandidate
        ? `SELECT DISTINCT p.raw_json
             FROM catalog_products p
             LEFT JOIN catalog_barcodes b ON b.product_id = p.id
            WHERE p.barcode LIKE ? ESCAPE '\\'
               OR b.barcode LIKE ? ESCAPE '\\'
               OR p.name LIKE ? ESCAPE '\\'
            ORDER BY p.name ASC
            LIMIT ?`
        : `SELECT DISTINCT p.raw_json
             FROM catalog_products p
             LEFT JOIN catalog_barcodes b ON b.product_id = p.id
            WHERE p.name LIKE ? ESCAPE '\\'
               OR p.barcode LIKE ? ESCAPE '\\'
               OR b.barcode LIKE ? ESCAPE '\\'
            ORDER BY p.name ASC
            LIMIT ?`,
      [like, like, like, remaining + mergedById.size]
    );
    for (const r of likeRows) {
      if (mergedById.size >= safeLimit) break;
      const parsed = parseRawProduct(r.raw_json);
      if (parsed && !mergedById.has(String(parsed.id))) {
        mergedById.set(String(parsed.id), parsed);
      }
    }
  }

  return Array.from(mergedById.values()).slice(0, safeLimit);
}

export async function loadCatalogProductsSliceSqlite(
  limit: number,
  offset = 0
): Promise<MobileCatalogProductLike[] | null> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeOffset = Math.max(0, Math.floor(offset));
  const rows = await driver.getAllAsync<{ raw_json: string }>(
    'SELECT raw_json FROM catalog_products ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?',
    [safeLimit, safeOffset]
  );
  return rows
    .map(r => parseRawProduct(r.raw_json))
    .filter((p): p is MobileCatalogProductLike => p !== null);
}

export async function loadAllCatalogProductsSqlite(
  maxRows?: number
): Promise<MobileCatalogProductLike[] | null> {
  if (typeof maxRows === 'number' && Number.isFinite(maxRows) && maxRows > 0) {
    return loadCatalogProductsSliceSqlite(maxRows, 0);
  }
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return null;
  const rows = await driver.getAllAsync<{ raw_json: string }>(
    'SELECT raw_json FROM catalog_products'
  );
  return rows
    .map(r => parseRawProduct(r.raw_json))
    .filter((p): p is MobileCatalogProductLike => p !== null);
}

export async function migrateLegacyAsyncCatalogToSqlite(keys: {
  legacyKey: string;
  metaKey: string;
  shardKeyPrefix: string;
}): Promise<{ migrated: boolean; productCount: number }> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return { migrated: false, productCount: 0 };

  const already = await driver.getFirstAsync<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [META_KEY_LEGACY_MIGRATED]
  );
  if (already?.value === '1') {
    return { migrated: false, productCount: 0 };
  }

  const uniqueMap = new Map<string, MobileCatalogProductLike>();
  let syncCursorSince: string | null = null;
  let lastUpdated: string | null = null;
  let lastSyncMode: 'delta' | 'full' | null = null;
  const keysToDelete: string[] = [];

  try {
    const rawMeta = await AsyncStorage.getItem(keys.metaKey);
    if (rawMeta) {
      keysToDelete.push(keys.metaKey);
      const parsedMeta = JSON.parse(rawMeta) as {
        activeShards?: number[];
        syncCursorSince?: string | null;
        lastUpdated?: string | null;
        lastSyncMode?: 'delta' | 'full' | null;
      };
      syncCursorSince = parsedMeta.syncCursorSince ?? null;
      lastUpdated = parsedMeta.lastUpdated ?? null;
      lastSyncMode = parsedMeta.lastSyncMode ?? null;
      const activeShards = Array.isArray(parsedMeta.activeShards) ? parsedMeta.activeShards : [];
      for (const idx of activeShards) {
        const shardKey = `${keys.shardKeyPrefix}${idx}`;
        keysToDelete.push(shardKey);
        const rawShard = await AsyncStorage.getItem(shardKey);
        if (!rawShard) continue;
        const shardItems = JSON.parse(rawShard) as MobileCatalogProductLike[];
        if (Array.isArray(shardItems)) {
          for (const item of shardItems) {
            if (item && item.id !== undefined) {
              uniqueMap.set(String(item.id), item);
            }
          }
        }
      }
    } else {
      const rawLegacy = await AsyncStorage.getItem(keys.legacyKey);
      if (rawLegacy) {
        keysToDelete.push(keys.legacyKey);
        const parsedLegacy = JSON.parse(rawLegacy) as {
          state?: {
            productsByBarcode?: Record<string, MobileCatalogProductLike>;
            syncCursorSince?: string | null;
            lastUpdated?: string | null;
            lastSyncMode?: 'delta' | 'full' | null;
          };
        };
        syncCursorSince = parsedLegacy?.state?.syncCursorSince ?? null;
        lastUpdated = parsedLegacy?.state?.lastUpdated ?? null;
        lastSyncMode = parsedLegacy?.state?.lastSyncMode ?? null;
        const map = parsedLegacy?.state?.productsByBarcode;
        if (map && typeof map === 'object') {
          for (const item of Object.values(map)) {
            if (item && item.id !== undefined) {
              uniqueMap.set(String(item.id), item);
            }
          }
        }
      }
    }
  } catch {
    // Corrupt legacy AsyncStorage shard/JSON — mark migration completed & remove unreadable keys
    // so cold boot never enters an infinite parse-failure loop.
    await driver
      .runAsync(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [META_KEY_LEGACY_MIGRATED, '1']
      )
      .catch(() => {});
    for (const key of keysToDelete) {
      await AsyncStorage.removeItem(key).catch(() => {});
    }
    return { migrated: false, productCount: 0 };
  }

  const products = Array.from(uniqueMap.values());
  await driver.withExclusiveTransactionAsync(async tx => {
    if (products.length > 0) {
      await writeProductsInsideTx(tx, products, { skipFts: true });
      await rebuildFtsInsideTx(tx);
    }
    if (syncCursorSince !== null) {
      await tx.runAsync(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [META_KEY_CURSOR, syncCursorSince]
      );
    }
    if (lastUpdated !== null) {
      await tx.runAsync(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [META_KEY_UPDATED, lastUpdated]
      );
    }
    if (lastSyncMode !== null) {
      await tx.runAsync(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [META_KEY_MODE, lastSyncMode]
      );
    }
    await tx.runAsync(
      'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [META_KEY_LEGACY_MIGRATED, '1']
    );
  });

  for (const key of keysToDelete) {
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // ignore cleanup error after successful SQLite commit
    }
  }

  return { migrated: products.length > 0, productCount: products.length };
}
