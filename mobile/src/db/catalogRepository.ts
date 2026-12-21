import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MobileCatalogProductLike, MobilePackTier } from '../utils/scaleBarcode';
import { ensureMobileDatabaseReady } from './migrations';
import type { MobileDatabaseDriver } from './sqliteDriver';

export interface CatalogSqliteStats {
  productCount: number;
  barcodeCount: number;
  syncCursorSince: string | null;
  lastUpdated: string | null;
  lastSyncMode: 'delta' | 'full' | null;
}

export interface CatalogMetaPatch {
  syncCursorSince?: string | null;
  lastUpdated?: string | null;
  lastSyncMode?: 'delta' | 'full' | null;
}

const META_KEY_CURSOR = 'catalog_sync_cursor_since';
const META_KEY_UPDATED = 'catalog_last_updated';
const META_KEY_MODE = 'catalog_last_sync_mode';
const META_KEY_LEGACY_MIGRATED = 'catalog_legacy_async_migrated_v1';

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

const CATALOG_UPSERT_CHUNK_SIZE = 50;

async function writeProductsInsideTx(
  tx: MobileDatabaseDriver,
  products: MobileCatalogProductLike[]
): Promise<void> {
  const validProducts = products.filter(p => p && p.id !== undefined && p.id !== null);
  for (let offset = 0; offset < validProducts.length; offset += CATALOG_UPSERT_CHUNK_SIZE) {
    const chunk = validProducts.slice(offset, offset + CATALOG_UPSERT_CHUNK_SIZE);

    const productValuesSql: string[] = [];
    const productParams: Array<string | number | null> = [];
    const chunkIds: string[] = [];
    const allBarcodeRows: Array<{
      barcode: string;
      productId: string;
      kind: string;
      label: string | null;
      units: number;
      unitPriceCents: number | null;
    }> = [];
    const ftsValuesSql: string[] = [];
    const ftsParams: Array<string | number | null> = [];

    for (const product of chunk) {
      const productId = String(product.id);
      chunkIds.push(productId);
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
        typeof product.wholesalePriceCents === 'number' &&
        Number.isFinite(product.wholesalePriceCents)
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
        typeof extra.minStock === 'number' && Number.isFinite(extra.minStock)
          ? extra.minStock
          : null;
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

      productValuesSql.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      productParams.push(
        productId,
        primaryBarcode || null,
        wholesaleBarcode || null,
        unitsPerPack,
        String(product.name || ''),
        typeof product.category === 'string' ? product.category : null,
        sellPriceCents,
        wholesalePriceCents,
        typeof extra.unitType === 'string' ? extra.unitType : null,
        minStock,
        typeof extra.shopStock === 'number' && Number.isFinite(extra.shopStock)
          ? extra.shopStock
          : null,
        typeof extra.warehouseStock === 'number' && Number.isFinite(extra.warehouseStock)
          ? extra.warehouseStock
          : null,
        nearestExpiry,
        activeBatchCount,
        typeof product.updated_at === 'string' ? product.updated_at : null,
        JSON.stringify(product)
      );

      const barcodeRows = collectProductBarcodeRows(product);
      for (const row of barcodeRows) {
        allBarcodeRows.push({
          barcode: row.barcode,
          productId,
          kind: row.kind,
          label: row.label,
          units: row.units,
          unitPriceCents: row.unitPriceCents,
        });
      }

      const ftsBarcodes = barcodeRows
        .filter(r => r.kind !== 'plu')
        .map(r => r.barcode)
        .join(' ')
        .trim();

      ftsValuesSql.push('(?, ?, ?, ?)');
      ftsParams.push(
        productId,
        String(product.name || ''),
        typeof product.category === 'string' ? product.category : '',
        ftsBarcodes || primaryBarcode
      );
    }

    await tx.runAsync(
      `INSERT INTO catalog_products (
         id, barcode, wholesale_barcode, units_per_pack, name, category,
         sell_price_cents, wholesale_price_cents, unit_type, min_stock,
         shop_stock, warehouse_stock, nearest_expiry, active_batch_count,
         updated_at, raw_json
       ) VALUES ${productValuesSql.join(', ')}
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
         raw_json = excluded.raw_json`,
      productParams
    );

    const idPlaceholders = chunkIds.map(() => '?').join(', ');
    await tx.runAsync(
      `DELETE FROM catalog_barcodes WHERE product_id IN (${idPlaceholders})`,
      chunkIds
    );

    // Batch barcode inserts (<= 120 rows per statement to stay well under SQLite 999 host-parameter ceiling)
    const BARCODE_BATCH = 120;
    for (let bOffset = 0; bOffset < allBarcodeRows.length; bOffset += BARCODE_BATCH) {
      const bSlice = allBarcodeRows.slice(bOffset, bOffset + BARCODE_BATCH);
      const bPlaceholders = bSlice.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
      const bParams: Array<string | number | null> = [];
      for (const r of bSlice) {
        bParams.push(r.barcode, r.productId, r.kind, r.label, r.units, r.unitPriceCents);
      }
      await tx.runAsync(
        `INSERT OR REPLACE INTO catalog_barcodes
           (barcode, product_id, kind, label, units, unit_price_cents)
         VALUES ${bPlaceholders}`,
        bParams
      );
    }

    await tx.runAsync(
      `DELETE FROM catalog_products_fts WHERE product_id IN (${idPlaceholders})`,
      chunkIds
    );
    await tx.runAsync(
      `INSERT INTO catalog_products_fts (product_id, name, category, barcode) VALUES ${ftsValuesSql.join(', ')}`,
      ftsParams
    );
  }
}

export async function upsertCatalogProductsSqlite(
  products: MobileCatalogProductLike[],
  options?: { replaceAll?: boolean }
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
      await writeProductsInsideTx(tx, products);
    }
  });
  return true;
}

export async function deleteCatalogProductsSqlite(
  deletedIds: Iterable<string>,
  deletedBarcodes: Iterable<string>
): Promise<boolean> {
  const driver = await ensureMobileDatabaseReady();
  if (!driver) return false;
  const ids = Array.from(deletedIds).filter(Boolean);
  const barcodes = Array.from(deletedBarcodes)
    .map(b => b.trim())
    .filter(Boolean);
  if (ids.length === 0 && barcodes.length === 0) return true;

  await driver.withExclusiveTransactionAsync(async tx => {
    for (const id of ids) {
      await tx.runAsync('DELETE FROM catalog_products_fts WHERE product_id = ?', [id]);
      await tx.runAsync('DELETE FROM catalog_barcodes WHERE product_id = ?', [id]);
      await tx.runAsync('DELETE FROM catalog_products WHERE id = ?', [id]);
    }
    for (const bc of barcodes) {
      const hit = await tx.getFirstAsync<{ product_id: string }>(
        'SELECT product_id FROM catalog_barcodes WHERE barcode = ?',
        [bc]
      );
      if (hit?.product_id) {
        await tx.runAsync('DELETE FROM catalog_products_fts WHERE product_id = ?', [
          hit.product_id,
        ]);
        await tx.runAsync('DELETE FROM catalog_barcodes WHERE product_id = ?', [hit.product_id]);
        await tx.runAsync('DELETE FROM catalog_products WHERE id = ?', [hit.product_id]);
      }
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
    'SELECT key, value FROM sync_meta WHERE key IN (?, ?, ?)',
    [META_KEY_CURSOR, META_KEY_UPDATED, META_KEY_MODE]
  );
  const metaMap = new Map(metaRows.map(r => [r.key, r.value]));
  const rawMode = metaMap.get(META_KEY_MODE);

  return {
    productCount: Number(prodRow?.cnt ?? 0),
    barcodeCount: Number(bcRow?.cnt ?? 0),
    syncCursorSince: metaMap.get(META_KEY_CURSOR) ?? null,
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
      if (ftsRows.length > 0) {
        return ftsRows
          .map(r => parseRawProduct(r.raw_json))
          .filter((p): p is MobileCatalogProductLike => p !== null);
      }
    } catch {
      // Fallback to escaped LIKE search when query syntax is incompatible with FTS5
    }
  }

  const like = `%${escapeLikePattern(clean)}%`;
  const likeRows = await driver.getAllAsync<{ raw_json: string }>(
    `SELECT DISTINCT p.raw_json
       FROM catalog_products p
       LEFT JOIN catalog_barcodes b ON b.product_id = p.id
      WHERE p.name LIKE ? ESCAPE '\\'
         OR p.barcode LIKE ? ESCAPE '\\'
         OR b.barcode LIKE ? ESCAPE '\\'
      ORDER BY p.name ASC
      LIMIT ?`,
    [like, like, like, safeLimit]
  );
  return likeRows
    .map(r => parseRawProduct(r.raw_json))
    .filter((p): p is MobileCatalogProductLike => p !== null);
}

export async function loadAllCatalogProductsSqlite(): Promise<MobileCatalogProductLike[] | null> {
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
    return { migrated: false, productCount: 0 };
  }

  const products = Array.from(uniqueMap.values());
  await driver.withExclusiveTransactionAsync(async tx => {
    if (products.length > 0) {
      await writeProductsInsideTx(tx, products);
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
