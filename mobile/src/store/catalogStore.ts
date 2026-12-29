import { create } from 'zustand';
import {
  persist,
  type PersistStorage,
  type StateStorage,
  type StorageValue,
} from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  resolveMobileScannedBarcode,
  type MobileCatalogProductLike,
  type MobileResolvedBarcode,
  type MobileScaleOptions,
} from '../utils/scaleBarcode';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { discoverMovedLanServer } from '../services/lanDiscovery';
import { reconcileMobileDbEpoch } from '../services/mobileEpochGuard';
import { buildMobileAuthHeaders } from '../services/mobileAuthHeaders';
import {
  clearMobileAuthFailure,
  handleMobileAuthHttpFailure,
} from '../services/mobileAuthGuard';
import { useSettingsStore } from './settingsStore';
import {
  clearCatalogSyncCheckpointSqlite,
  deleteCatalogProductsSqlite,
  finalizeCatalogFullSyncSqlite,
  findProductByBarcodeSqlite,
  findProductByPluSqlite,
  getCatalogStatsSqlite,
  getCatalogSyncCheckpointSqlite,
  isMobileDatabaseDriverRegistered,
  loadCatalogProductsSliceSqlite,
  migrateLegacyAsyncCatalogToSqlite,
  saveCatalogSyncCheckpointSqlite,
  searchCatalogProductsSqlite,
  setCatalogMetaSqlite,
  upsertCatalogProductsSqlite,
  type CatalogSyncCheckpoint,
} from '../db';

export type CatalogProduct = MobileCatalogProductLike;

export const LEGACY_CATALOG_STORAGE_KEY = 'superpos_mobile_catalog_store';
export const CATALOG_META_STORAGE_KEY = 'superpos_mobile_catalog_v2_meta';
export const CATALOG_SHARD_KEY_PREFIX = 'superpos_mobile_catalog_v2_chunk_';
export const CATALOG_SHARD_COUNT = 32;

/** Smaller 500-item pages cut peak JSON & Hermes heap spikes by 4x on budget Android devices. */
export const CATALOG_PULL_PAGE_LIMIT = 500;
/** Keep up to 5,000 newest products in hot RAM for O(1) camera scans; larger catalogs use indexed SQLite (<1ms). */
export const CATALOG_IN_MEMORY_CAP = 5000;
/** Maximum checkpoint age before starting a fresh full-sync generation (6 hours). */
const MAX_CHECKPOINT_AGE_MS = 6 * 60 * 60 * 1000;

export interface PullCatalogOptions {
  fullSync?: boolean;
  restartFromZero?: boolean;
  autoDiscoverLan?: boolean;
}

export interface PullCatalogResult {
  success: boolean;
  count: number;
  cancelled?: boolean;
  resumed?: boolean;
  error?: string;
}

export interface CatalogSyncProgress {
  phase: 'idle' | 'fetching' | 'finalizing' | 'paused' | 'done' | 'error';
  mode: 'full' | 'delta';
  syncedItems: number;
  totalItems: number | null;
  percent: number | null;
  itemsPerSec: number;
  canCancel: boolean;
  resumedFromCheckpoint: boolean;
}

interface CatalogState {
  productsByBarcode: Record<string, CatalogProduct>;
  catalogProductCount: number;
  catalogBarcodeCount: number;
  lastUpdated: string | null;
  syncCursorSince: string | null;
  syncCursorLastId: number | null;
  lastSyncMode: 'delta' | 'full' | null;
  isLoading: boolean;
  isHydrated: boolean;
  hasResumableCheckpoint: boolean;
  syncProgress: CatalogSyncProgress | null;
  setProducts: (list: CatalogProduct[]) => void;
  findProduct: (barcode: string) => CatalogProduct | undefined;
  findProductAsync: (barcode: string) => Promise<CatalogProduct | undefined>;
  resolveScannedBarcode: (
    barcode: string,
    options?: MobileScaleOptions
  ) => MobileResolvedBarcode | null;
  resolveScannedBarcodeAsync: (
    barcode: string,
    options?: MobileScaleOptions
  ) => Promise<MobileResolvedBarcode | null>;
  searchProducts: (query: string, limit?: number) => Promise<CatalogProduct[]>;
  searchCatalog: (query: string, limit?: number) => Promise<CatalogProduct[]>;
  hydrateFromSqlite: () => Promise<void>;
  cancelCatalogSync: () => void;
  resetLocalCatalogState: () => void;
  pullCatalog: (
    serverUrl: string,
    apiToken: string,
    deviceId: string,
    options?: PullCatalogOptions
  ) => Promise<PullCatalogResult>;
}

interface PersistedCatalogSnapshot {
  state?: {
    productsByBarcode?: Record<string, CatalogProduct>;
    lastUpdated?: string | null;
    syncCursorSince?: string | null;
    lastSyncMode?: 'delta' | 'full' | null;
  };
  version?: number;
}

interface CatalogShardMetadata {
  version: number;
  lastUpdated: string | null;
  syncCursorSince: string | null;
  lastSyncMode: 'delta' | 'full' | null;
  shardCount: number;
  activeShards: number[];
  shardHashes: Record<string, string>;
}

// Single-flight concurrency control for pullCatalog (prevents overlapping boot/pairing/manual pulls)
let activeCatalogPullPromise: Promise<PullCatalogResult> | null = null;
let activeCatalogPullMode: 'full' | 'delta' | null = null;
let activeCatalogAbortController: AbortController | null = null;

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function hashStringFnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function getShardIndexForProduct(product: CatalogProduct, shardCount: number): number {
  const idKey = String(product.id ?? product.barcode ?? '');
  let hash = 0;
  for (let i = 0; i < idKey.length; i++) {
    hash = (hash * 31 + idKey.charCodeAt(i)) >>> 0;
  }
  return hash % shardCount;
}

function extractUniqueProducts(
  productsByBarcode: Record<string, CatalogProduct>
): CatalogProduct[] {
  const seen = new Set<string>();
  const unique: CatalogProduct[] = [];
  for (const prod of Object.values(productsByBarcode)) {
    if (!prod || typeof prod !== 'object') continue;
    const key = String(prod.id ?? prod.barcode ?? '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(prod);
  }
  return unique;
}

export function createShardedCatalogStorage(): StateStorage {
  let writeChain: Promise<void> = Promise.resolve();
  const enqueue = <R>(task: () => Promise<R>): Promise<R> => {
    const next = writeChain.then(task, task);
    writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  return {
    getItem: async (_name: string): Promise<string | null> =>
      enqueue(async () => {
        if (isMobileDatabaseDriverRegistered()) {
          return null;
        }
        const metaRaw = await AsyncStorage.getItem(CATALOG_META_STORAGE_KEY);
        if (metaRaw) {
          try {
            const meta = JSON.parse(metaRaw) as CatalogShardMetadata;
            const activeShards = Array.isArray(meta.activeShards) ? meta.activeShards : [];
            const shardValues = await Promise.all(
              activeShards.map(idx => AsyncStorage.getItem(`${CATALOG_SHARD_KEY_PREFIX}${idx}`))
            );
            const restoredProducts: CatalogProduct[] = [];
            for (const raw of shardValues) {
              if (!raw) continue;
              const parsed = JSON.parse(raw) as CatalogProduct[];
              if (Array.isArray(parsed)) {
                restoredProducts.push(...parsed);
              }
            }
            const productsByBarcode = buildProductBarcodeMap(restoredProducts, {});
            return JSON.stringify({
              state: {
                productsByBarcode,
                lastUpdated: meta.lastUpdated ?? null,
                syncCursorSince: meta.syncCursorSince ?? null,
                lastSyncMode: meta.lastSyncMode ?? null,
              },
              version: typeof meta.version === 'number' ? meta.version : 0,
            });
          } catch {
            /* fall through to legacy single-key fallback */
          }
        }

        const legacyRaw = await AsyncStorage.getItem(LEGACY_CATALOG_STORAGE_KEY);
        return legacyRaw ?? null;
      }),

    setItem: async (_name: string, value: string): Promise<void> =>
      enqueue(async () => {
        if (isMobileDatabaseDriverRegistered()) {
          return;
        }
        let parsed: PersistedCatalogSnapshot;
        try {
          parsed = JSON.parse(value) as PersistedCatalogSnapshot;
        } catch {
          return;
        }

        const state = parsed.state ?? {};
        const productsByBarcode = state.productsByBarcode ?? {};
        const uniqueProducts = extractUniqueProducts(productsByBarcode);

        const buckets: CatalogProduct[][] = Array.from({ length: CATALOG_SHARD_COUNT }, () => []);
        for (const prod of uniqueProducts) {
          buckets[getShardIndexForProduct(prod, CATALOG_SHARD_COUNT)]!.push(prod);
        }

        const prevMetaRaw = await AsyncStorage.getItem(CATALOG_META_STORAGE_KEY);
        let prevHashes: Record<string, string> = {};
        let prevActiveShards: number[] = [];
        if (prevMetaRaw) {
          try {
            const prevMeta = JSON.parse(prevMetaRaw) as Partial<CatalogShardMetadata>;
            prevHashes = prevMeta.shardHashes ?? {};
            prevActiveShards = Array.isArray(prevMeta.activeShards) ? prevMeta.activeShards : [];
          } catch {
            prevHashes = {};
            prevActiveShards = [];
          }
        }

        const nextActiveShards: number[] = [];
        const nextHashes: Record<string, string> = {};
        const shardOps: Array<Promise<void>> = [];

        for (let i = 0; i < CATALOG_SHARD_COUNT; i++) {
          const bucket = buckets[i]!;
          const shardKey = `${CATALOG_SHARD_KEY_PREFIX}${i}`;
          if (bucket.length === 0) {
            if (prevActiveShards.includes(i) || shardKey in prevHashes) {
              shardOps.push(AsyncStorage.removeItem(shardKey));
            }
            continue;
          }
          bucket.sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
          const payload = JSON.stringify(bucket);
          const hash = hashStringFnv1a(payload);
          nextActiveShards.push(i);
          nextHashes[shardKey] = hash;

          if (prevHashes[shardKey] !== hash) {
            shardOps.push(AsyncStorage.setItem(shardKey, payload));
          }
        }

        if (shardOps.length > 0) {
          await Promise.all(shardOps);
        }

        const nextMeta: CatalogShardMetadata = {
          version: typeof parsed.version === 'number' ? parsed.version : 0,
          lastUpdated: state.lastUpdated ?? null,
          syncCursorSince: state.syncCursorSince ?? null,
          lastSyncMode: state.lastSyncMode ?? null,
          shardCount: CATALOG_SHARD_COUNT,
          activeShards: nextActiveShards,
          shardHashes: nextHashes,
        };
        await AsyncStorage.setItem(CATALOG_META_STORAGE_KEY, JSON.stringify(nextMeta));

        const legacyExists = await AsyncStorage.getItem(LEGACY_CATALOG_STORAGE_KEY);
        if (legacyExists !== null) {
          await AsyncStorage.removeItem(LEGACY_CATALOG_STORAGE_KEY);
        }
      }),

    removeItem: async (_name: string): Promise<void> =>
      enqueue(async () => {
        const removals: Array<Promise<void>> = [
          AsyncStorage.removeItem(CATALOG_META_STORAGE_KEY),
          AsyncStorage.removeItem(LEGACY_CATALOG_STORAGE_KEY),
        ];
        for (let i = 0; i < CATALOG_SHARD_COUNT; i++) {
          removals.push(AsyncStorage.removeItem(`${CATALOG_SHARD_KEY_PREFIX}${i}`));
        }
        await Promise.all(removals);
      }),
  };
}

function buildProductBarcodeMap(
  list: CatalogProduct[],
  initialMap: Record<string, CatalogProduct> = {}
): Record<string, CatalogProduct> {
  if (list.length === 0 && Object.keys(initialMap).length > 0) {
    return { ...initialMap };
  }
  const incomingIds = new Set(list.map(p => String(p.id)));
  const map: Record<string, CatalogProduct> = {};
  for (const [existingBc, existingProd] of Object.entries(initialMap)) {
    if (!incomingIds.has(String(existingProd.id))) {
      map[existingBc] = existingProd;
    }
  }
  for (const p of list) {
    if (typeof p.barcode === 'string' && p.barcode.trim()) {
      const clean = p.barcode.trim();
      map[clean] = p;
      const digits = clean.replace(/\D/g, '');
      if (digits.length >= 1 && digits.length <= 5) {
        const pluKey = `PLU:${digits.padStart(5, '0')}`;
        if (!map[pluKey]) map[pluKey] = p;
      } else if (digits.length === 13 && /^2[0-9]/.test(digits)) {
        const pluKey = `PLU:${digits.slice(2, 7)}`;
        if (!map[pluKey]) map[pluKey] = p;
      }
    }
    if (typeof p.wholesaleBarcode === 'string' && p.wholesaleBarcode.trim()) {
      const wb = p.wholesaleBarcode.trim();
      if (wb && !map[wb]) {
        map[wb] = p;
      }
    }
    if (Array.isArray(p.additionalBarcodes)) {
      for (const ab of p.additionalBarcodes) {
        const trimmed = typeof ab === 'string' ? ab.trim() : '';
        if (trimmed && !map[trimmed]) {
          map[trimmed] = p;
        }
      }
    }
    if (Array.isArray(p.packTiers)) {
      for (const tier of p.packTiers) {
        const trimmed = typeof tier?.barcode === 'string' ? tier.barcode.trim() : '';
        if (trimmed && !map[trimmed]) {
          map[trimmed] = p;
        }
      }
    }
  }
  return map;
}

function computeCatalogCounts(productsByBarcode: Record<string, CatalogProduct>): {
  catalogProductCount: number;
  catalogBarcodeCount: number;
} {
  const uniqueIds = new Set<string>();
  let barcodeCount = 0;
  for (const [key, prod] of Object.entries(productsByBarcode)) {
    if (!key.startsWith('PLU:')) {
      barcodeCount += 1;
    }
    if (prod && prod.id !== undefined) uniqueIds.add(String(prod.id));
  }
  return { catalogProductCount: uniqueIds.size, catalogBarcodeCount: barcodeCount };
}

function isFreshCheckpoint(cp: CatalogSyncCheckpoint | null): cp is CatalogSyncCheckpoint {
  if (!cp) return false;
  const startedMs = Date.parse(cp.startedAt);
  if (!Number.isFinite(startedMs)) return false;
  return Date.now() - startedMs <= MAX_CHECKPOINT_AGE_MS;
}

type PersistedCatalogSlice = {
  productsByBarcode: Record<string, CatalogProduct>;
  lastUpdated: string | null;
  syncCursorSince: string | null;
  lastSyncMode: 'full' | 'delta' | null;
};

/**
 * Custom Zustand PersistStorage that short-circuits BEFORE `JSON.stringify` whenever SQLite
 * is active, and wraps fallback AsyncStorage operations in try/catch so Zustand v5's unawaited
 * `setItem` can never throw an unhandled promise rejection.
 */
function createCatalogPersistStorage(): PersistStorage<PersistedCatalogSlice> {
  const sharded = createShardedCatalogStorage();
  return {
    getItem: async (name: string): Promise<StorageValue<PersistedCatalogSlice> | null> => {
      if (isMobileDatabaseDriverRegistered()) {
        return null;
      }
      try {
        const raw = await sharded.getItem(name);
        if (!raw) return null;
        return JSON.parse(raw) as StorageValue<PersistedCatalogSlice>;
      } catch {
        return null;
      }
    },
    setItem: async (name: string, value: StorageValue<PersistedCatalogSlice>): Promise<void> => {
      if (isMobileDatabaseDriverRegistered()) {
        return;
      }
      try {
        await sharded.setItem(name, JSON.stringify(value));
      } catch {
        // Never allow AsyncStorage quota / CursorWindow failure to crash the app
      }
    },
    removeItem: async (name: string): Promise<void> => {
      if (isMobileDatabaseDriverRegistered()) {
        return;
      }
      try {
        await sharded.removeItem(name);
      } catch {
        // ignore cleanup error
      }
    },
  };
}

export const useCatalogStore = create<CatalogState>()(
  persist(
    (set, get) => ({
      productsByBarcode: {},
      catalogProductCount: 0,
      catalogBarcodeCount: 0,
      lastUpdated: null,
      syncCursorSince: null,
      syncCursorLastId: null,
      lastSyncMode: null,
      isLoading: false,
      isHydrated: false,
      hasResumableCheckpoint: false,
      syncProgress: null,

      setProducts: list => {
        const nextMap = buildProductBarcodeMap(list, get().productsByBarcode);
        const nowIso = new Date().toISOString();
        const counts = computeCatalogCounts(nextMap);
        void upsertCatalogProductsSqlite(list).catch(() => {});
        void setCatalogMetaSqlite({ lastUpdated: nowIso }).catch(() => {});
        set({
          productsByBarcode: nextMap,
          ...counts,
          lastUpdated: nowIso,
        });
      },

      findProduct: barcode => {
        if (!barcode) return undefined;
        return get().productsByBarcode[barcode.trim()];
      },

      findProductAsync: async barcode => {
        const clean = (barcode || '').trim();
        if (!clean) return undefined;
        const hit = get().productsByBarcode[clean];
        if (hit) return hit;
        const sqlHit = await findProductByBarcodeSqlite(clean).catch(() => null);
        if (sqlHit) {
          // Warm hot cache for subsequent scans
          const current = get().productsByBarcode;
          if (Object.keys(current).length < CATALOG_IN_MEMORY_CAP * 2) {
            set({ productsByBarcode: buildProductBarcodeMap([sqlHit], current) });
          }
          return sqlHit;
        }
        return undefined;
      },

      resolveScannedBarcode: (barcode, options) => {
        return resolveMobileScannedBarcode(barcode, get().productsByBarcode, options);
      },

      resolveScannedBarcodeAsync: async (barcode, options) => {
        const clean = (barcode || '').trim();
        if (!clean) return null;
        const syncHit = resolveMobileScannedBarcode(clean, get().productsByBarcode, options);
        if (syncHit) return syncHit;

        // Indexed SQLite fallback (<1ms) for mega-catalogs (>5,000 products) beyond hot RAM cache
        const directSql = await findProductByBarcodeSqlite(clean).catch(() => null);
        if (directSql) {
          const singleMap = buildProductBarcodeMap([directSql], {});
          return resolveMobileScannedBarcode(clean, singleMap, options);
        }

        if (/^\d{13}$/.test(clean)) {
          const itemCode = clean.slice(2, 7);
          const pluSql = await findProductByPluSqlite(itemCode).catch(() => null);
          if (pluSql) {
            const singleMap = buildProductBarcodeMap([pluSql], {});
            return resolveMobileScannedBarcode(clean, singleMap, options);
          }
        }
        return null;
      },

      searchProducts: async (query, limit = 30) => {
        const sqliteRows = await searchCatalogProductsSqlite(query, limit).catch(() => null);
        if (sqliteRows !== null) {
          return sqliteRows;
        }
        const needle = (query || '').trim().toLowerCase();
        const unique = extractUniqueProducts(get().productsByBarcode);
        if (!needle) return unique.slice(0, limit);
        const matches: CatalogProduct[] = [];
        for (const prod of unique) {
          const name = String(prod.name || '').toLowerCase();
          const barcode = String(prod.barcode || '').toLowerCase();
          const cat = String(prod.category || '').toLowerCase();
          if (name.includes(needle) || barcode.includes(needle) || cat.includes(needle)) {
            matches.push(prod);
            if (matches.length >= limit) break;
          }
        }
        return matches;
      },

      searchCatalog: async (query, limit = 30) => {
        return get().searchProducts(query, limit);
      },

      hydrateFromSqlite: async () => {
        try {
          await migrateLegacyAsyncCatalogToSqlite({
            legacyKey: LEGACY_CATALOG_STORAGE_KEY,
            metaKey: CATALOG_META_STORAGE_KEY,
            shardKeyPrefix: CATALOG_SHARD_KEY_PREFIX,
          });
          const [stats, checkpoint] = await Promise.all([
            getCatalogStatsSqlite(),
            getCatalogSyncCheckpointSqlite().catch(() => null),
          ]);
          if (!stats) return;

          // Load bounded hot slice into RAM (<= 5,000 products) so cold-boot never OOMs on mega-catalogs
          const loaded = await loadCatalogProductsSliceSqlite(CATALOG_IN_MEMORY_CAP, 0);
          if (!loaded) return;
          const map = buildProductBarcodeMap(loaded, {});
          set({
            productsByBarcode: map,
            catalogProductCount: stats.productCount,
            catalogBarcodeCount: stats.barcodeCount,
            syncCursorSince: stats.syncCursorSince ?? get().syncCursorSince,
            syncCursorLastId: stats.syncCursorLastId ?? get().syncCursorLastId,
            lastUpdated: stats.lastUpdated ?? get().lastUpdated,
            lastSyncMode: stats.lastSyncMode ?? get().lastSyncMode,
            hasResumableCheckpoint: isFreshCheckpoint(checkpoint),
          });
        } finally {
          set({ isHydrated: true });
        }
      },

      cancelCatalogSync: () => {
        if (activeCatalogAbortController) {
          activeCatalogAbortController.abort();
        }
      },

      resetLocalCatalogState: () => {
        set({
          productsByBarcode: {},
          catalogProductCount: 0,
          catalogBarcodeCount: 0,
          lastUpdated: null,
          syncCursorSince: null,
          syncCursorLastId: null,
          lastSyncMode: null,
          hasResumableCheckpoint: false,
          syncProgress: null,
          isLoading: false,
        });
      },

      pullCatalog: async (serverUrl, apiToken, deviceId, options) => {
        if (!serverUrl || !apiToken) {
          return { success: false, count: 0, error: 'الخادم أو رمز المصادقة غير مضبوط' };
        }

        const requestedFull = options?.fullSync === true;

        // Single-flight mutex: never allow two overlapping pullCatalog loops
        if (activeCatalogPullPromise) {
          if (!requestedFull || activeCatalogPullMode === 'full') {
            return activeCatalogPullPromise;
          }
          // Wait for an active delta sync to finish before running an explicit full sync
          await activeCatalogPullPromise.catch(() => null);
        }

        const abortController = new AbortController();
        activeCatalogAbortController = abortController;
        activeCatalogPullMode = requestedFull ? 'full' : 'delta';

        const runPull = async (): Promise<PullCatalogResult> => {
          const currentMap = get().productsByBarcode;
          const existingCursorSince = get().syncCursorSince;
          const existingCursorLastId = get().syncCursorLastId;
          const sqliteAvailable = isMobileDatabaseDriverRegistered();
          const existingSqliteStats = sqliteAvailable
            ? await getCatalogStatsSqlite().catch(() => null)
            : null;
          const hasLocalCatalog =
            (existingSqliteStats?.productCount ?? 0) > 0 || Object.keys(currentMap).length > 0;
          const savedCheckpoint = sqliteAvailable
            ? await getCatalogSyncCheckpointSqlite().catch(() => null)
            : null;
          const resumableCheckpoint =
            !options?.restartFromZero && isFreshCheckpoint(savedCheckpoint)
              ? savedCheckpoint
              : null;

          const forceFull = requestedFull || Boolean(resumableCheckpoint);
          const isDelta =
            !forceFull &&
            typeof existingCursorSince === 'string' &&
            existingCursorSince.trim() !== '' &&
            hasLocalCatalog;

          activeCatalogPullMode = isDelta ? 'delta' : 'full';
          const startedAtMs = Date.now();
          const generation = resumableCheckpoint ? resumableCheckpoint.generation : startedAtMs;

          let nextSince = isDelta
            ? existingCursorSince
            : resumableCheckpoint
              ? resumableCheckpoint.since
              : '';
          let nextLastId: string | number | undefined = isDelta
            ? existingCursorLastId && existingCursorLastId > 0
              ? existingCursorLastId
              : undefined
            : resumableCheckpoint && resumableCheckpoint.lastId > 0
              ? resumableCheckpoint.lastId
              : undefined;
          let syncedCount = resumableCheckpoint ? resumableCheckpoint.syncedCount : 0;
          let totalCount: number | null = resumableCheckpoint?.totalCount ?? null;

          const updateProgress = (
            phase: CatalogSyncProgress['phase'],
            itemsSoFar: number,
            total: number | null
          ) => {
            const elapsedSec = Math.max(0.25, (Date.now() - startedAtMs) / 1000);
            const deltaItems = Math.max(
              0,
              itemsSoFar - (resumableCheckpoint?.syncedCount ?? 0)
            );
            const percent =
              total && total > 0 ? Math.min(100, Math.round((itemsSoFar / total) * 100)) : null;
            set({
              syncProgress: {
                phase,
                mode: isDelta ? 'delta' : 'full',
                syncedItems: itemsSoFar,
                totalItems: total,
                percent,
                itemsPerSec: Math.round(deltaItems / elapsedSec),
                canCancel: phase === 'fetching',
                resumedFromCheckpoint: Boolean(resumableCheckpoint),
              },
            });
          };

          set({ isLoading: true });
          updateProgress('fetching', syncedCount, totalCount);

          let pagesWritten = 0;
          try {
            const baseUrl = serverUrl.replace(/\/+$/, '');
            const authHeaders = buildMobileAuthHeaders({ apiToken, deviceId });
            // Only accumulate in RAM when SQLite is unavailable (web/legacy unit test fallback)
            const memoryFallbackProducts: CatalogProduct[] = [];
            const deltaProductsForHotCache: CatalogProduct[] = [];
            const upsertedDeltaProductIds = new Set<string>();
            const allDeletedIds = new Set<string>();
            const allDeletedBarcodes = new Set<string>();
            let latestServerTime = '';
            let maxReturnedSince = resumableCheckpoint?.since ?? '';
            let maxReturnedLastId: number | null = resumableCheckpoint?.lastId ?? null;
            const MAX_PAGES = 400; // supports up to 200,000 products at 500/page

            for (let page = 0; page < MAX_PAGES; page++) {
              if (abortController.signal.aborted) {
                set({
                  isLoading: false,
                  hasResumableCheckpoint: !isDelta && sqliteAvailable && pagesWritten > 0,
                });
                updateProgress('paused', syncedCount, totalCount);
                return {
                  success: false,
                  count: syncedCount,
                  cancelled: true,
                  error: 'تم إيقاف المزامنة مؤقتاً — يمكنك الاستئناف من نفس النقطة.',
                };
              }

              const params = new URLSearchParams({ limit: String(CATALOG_PULL_PAGE_LIMIT) });
              const scaleCfg = useSettingsStore.getState().scaleConfig;
              if (scaleCfg?.allowExpectedStock) {
                params.set('include_stock', '1');
              }
              if (scaleCfg?.allowStockLookup) {
                params.set('include_lookup_stock', '1');
              }
              if (page === 0) {
                if (nextSince) {
                  params.set('since', nextSince);
                }
                if (nextLastId !== undefined && nextLastId !== null && Number(nextLastId) > 0) {
                  params.set('last_id', String(nextLastId));
                }
              } else {
                if (nextSince) params.set('since', nextSince);
                if (nextLastId !== undefined && nextLastId !== null && nextLastId !== 0) {
                  params.set('last_id', String(nextLastId));
                }
              }

              const endpoint = `${baseUrl}/api/mobile/pull?${params.toString()}`;
              const { ok: resOk, status: resStatus, data: body } = await fetchJsonWithTimeout<{
                code?: string;
                error?: string;
                serverTime?: string;
                dbEpoch?: string;
                totalCount?: number;
                hasMore?: boolean;
                nextCursor?: { since?: string; lastId?: string | number };
                products?: CatalogProduct[];
                deletedIds?: Array<string | number>;
                deletedBarcodes?: string[];
                data?: {
                  products?: CatalogProduct[];
                  deletedIds?: Array<string | number>;
                  deletedBarcodes?: string[];
                };
              }>(
                endpoint,
                { method: 'GET', headers: authHeaders, signal: abortController.signal },
                20_000
              );

              if (!resOk) {
                const authFail = handleMobileAuthHttpFailure(resStatus, body);
                set({
                  isLoading: false,
                  hasResumableCheckpoint: !isDelta && sqliteAvailable && pagesWritten > 0,
                });
                updateProgress('error', syncedCount, totalCount);
                return {
                  success: false,
                  count: syncedCount,
                  error: authFail.handled
                    ? authFail.message
                    : `فشل السحب من الخادم (HTTP ${resStatus})`,
                };
              }
              clearMobileAuthFailure();

              if (page === 0 && typeof body?.dbEpoch === 'string' && body.dbEpoch.trim()) {
                const epochOutcome = await reconcileMobileDbEpoch(body.dbEpoch).catch(
                  () => 'ignored'
                );
                if (epochOutcome === 'quarantined') {
                  set({ isLoading: false });
                  updateProgress('paused', syncedCount, totalCount);
                  return {
                    success: false,
                    count: syncedCount,
                    error:
                      'تم تصفير قاعدة بيانات الحاسوب للانطلاق — يرجى تأكيد مسح بيانات التجربة من الهاتف أولاً.',
                  };
                }
                if (epochOutcome === 'auto_purged' && isDelta) {
                  // Restart cleanly as a full sync now that stale delta cursor & catalog were wiped
                  set({ isLoading: false });
                  return get().pullCatalog(serverUrl, apiToken, deviceId, {
                    fullSync: true,
                    restartFromZero: true,
                    autoDiscoverLan: false,
                  });
                }
              }

              if (typeof body?.serverTime === 'string' && body.serverTime.trim()) {
                latestServerTime = body.serverTime.trim();
              }
              if (
                typeof body?.totalCount === 'number' &&
                Number.isFinite(body.totalCount) &&
                body.totalCount >= 0 &&
                totalCount === null
              ) {
                totalCount = Math.floor(body.totalCount);
              }

              const pageProducts = Array.isArray(body?.data?.products)
                ? body.data.products
                : Array.isArray(body?.products)
                  ? body.products
                  : [];

              if (sqliteAvailable) {
                // Non-destructive streaming into SQLite:
                // - Full sync stamps `syncGeneration` and skips FTS5 until finalization (O(N) 1-shot rebuild)
                // - Delta sync writes batched rows + indexed rowid FTS5 updates immediately
                // - NEVER swallow SQLite write failures silently!
                const wrote = await upsertCatalogProductsSqlite(pageProducts, {
                  replaceAll: false,
                  ...(isDelta ? {} : { syncGeneration: generation, skipFts: true }),
                });
                if (!wrote) {
                  throw new Error('تعذر حفظ دفعة الكتالوج في قاعدة البيانات المحلية SQLite');
                }
                if (isDelta && pageProducts.length > 0) {
                  for (const prod of pageProducts) {
                    if (prod?.id !== undefined && prod?.id !== null) {
                      upsertedDeltaProductIds.add(String(prod.id));
                    }
                  }
                  if (deltaProductsForHotCache.length < CATALOG_IN_MEMORY_CAP) {
                    deltaProductsForHotCache.push(...pageProducts);
                  }
                }
              } else {
                memoryFallbackProducts.push(...pageProducts);
                if (isDelta) {
                  for (const prod of pageProducts) {
                    if (prod?.id !== undefined && prod?.id !== null) {
                      upsertedDeltaProductIds.add(String(prod.id));
                    }
                  }
                }
              }

              syncedCount += pageProducts.length;
              pagesWritten += 1;

              for (const p of pageProducts) {
                if (typeof p.updated_at === 'string' && p.updated_at !== '') {
                  const candidate = p.updated_at;
                  if (!maxReturnedSince || candidate > maxReturnedSince) {
                    maxReturnedSince = candidate;
                    const parsedId = Number(p.id);
                    maxReturnedLastId = Number.isFinite(parsedId) ? Math.floor(parsedId) : null;
                  } else if (candidate === maxReturnedSince) {
                    const parsedId = Number(p.id);
                    if (
                      Number.isFinite(parsedId) &&
                      (maxReturnedLastId === null || parsedId > maxReturnedLastId)
                    ) {
                      maxReturnedLastId = Math.floor(parsedId);
                    }
                  }
                }
              }

              const pageDeletedIds = Array.isArray(body?.data?.deletedIds)
                ? body.data.deletedIds
                : Array.isArray(body?.deletedIds)
                  ? body.deletedIds
                  : [];
              pageDeletedIds.forEach(id => allDeletedIds.add(String(id)));

              const pageDeletedBarcodes = Array.isArray(body?.data?.deletedBarcodes)
                ? body.data.deletedBarcodes
                : Array.isArray(body?.deletedBarcodes)
                  ? body.deletedBarcodes
                  : [];
              pageDeletedBarcodes.forEach(bc => {
                if (typeof bc === 'string' && bc.trim()) allDeletedBarcodes.add(bc.trim());
              });

              const cursor = body?.nextCursor;
              // Preserve raw cursor.since (never .trim()!) to avoid infinite page-1 loops on trailing spaces
              const cursorSince = typeof cursor?.since === 'string' ? cursor.since : '';
              const cursorLastIdNum = Number(cursor?.lastId ?? 0);
              if (cursorSince && (!maxReturnedSince || cursorSince > maxReturnedSince)) {
                maxReturnedSince = cursorSince;
                maxReturnedLastId =
                  Number.isFinite(cursorLastIdNum) && cursorLastIdNum > 0
                    ? Math.floor(cursorLastIdNum)
                    : null;
              } else if (
                cursorSince &&
                cursorSince === maxReturnedSince &&
                Number.isFinite(cursorLastIdNum) &&
                cursorLastIdNum > 0
              ) {
                maxReturnedLastId = Math.max(maxReturnedLastId ?? 0, Math.floor(cursorLastIdNum));
              }

              const hasMorePages =
                body?.hasMore === true &&
                Boolean(cursor) &&
                !(
                  cursorSince === nextSince &&
                  String(cursor?.lastId ?? '') === String(nextLastId ?? '')
                );

              // Persist resumable checkpoint after every full-sync page when more pages remain
              if (!isDelta && sqliteAvailable && hasMorePages) {
                await saveCatalogSyncCheckpointSqlite({
                  generation,
                  since: cursorSince,
                  lastId:
                    Number.isFinite(cursorLastIdNum) && cursorLastIdNum > 0
                      ? Math.floor(cursorLastIdNum)
                      : 0,
                  syncedCount,
                  totalCount,
                  startedAt: resumableCheckpoint?.startedAt ?? new Date(startedAtMs).toISOString(),
                }).catch(() => {});
              }

              updateProgress('fetching', syncedCount, totalCount);

              if (!hasMorePages) {
                break;
              }
              nextSince = cursorSince;
              nextLastId = cursor?.lastId;

              // Yield between pages so Hermes GC & 60fps UI frames stay responsive
              await yieldToEventLoop();
            }

            updateProgress('finalizing', syncedCount, totalCount ?? syncedCount);

            const onlyDeletionsReturned =
              syncedCount === 0 && (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0);
            const nextSyncCursorSince =
              (onlyDeletionsReturned && latestServerTime ? latestServerTime : '') ||
              maxReturnedSince ||
              (isDelta ? existingCursorSince || latestServerTime : latestServerTime) ||
              null;
            const nextSyncCursorLastId =
              onlyDeletionsReturned ? null : maxReturnedLastId;
            const nowIso = new Date().toISOString();

            if (sqliteAvailable) {
              if (!isDelta) {
                // Atomic generation sweep + 1-shot C++ FTS5 rebuild + WAL checkpoint + clear checkpoint
                await finalizeCatalogFullSyncSqlite({
                  syncGeneration: generation,
                  syncCursorSince: nextSyncCursorSince,
                  syncCursorLastId: nextSyncCursorLastId,
                  lastUpdated: nowIso,
                });
                const [stats, hotSlice] = await Promise.all([
                  getCatalogStatsSqlite(),
                  loadCatalogProductsSliceSqlite(CATALOG_IN_MEMORY_CAP, 0),
                ]);
                const nextMap = buildProductBarcodeMap(hotSlice ?? [], {});
                set({
                  productsByBarcode: nextMap,
                  catalogProductCount: stats?.productCount ?? syncedCount,
                  catalogBarcodeCount: stats?.barcodeCount ?? computeCatalogCounts(nextMap).catalogBarcodeCount,
                  lastUpdated: nowIso,
                  syncCursorSince: nextSyncCursorSince,
                  syncCursorLastId: nextSyncCursorLastId,
                  lastSyncMode: 'full',
                  hasResumableCheckpoint: false,
                  isLoading: false,
                });
              } else {
                if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
                  await deleteCatalogProductsSqlite(
                    allDeletedIds,
                    allDeletedBarcodes,
                    upsertedDeltaProductIds
                  );
                }
                await setCatalogMetaSqlite({
                  syncCursorSince: nextSyncCursorSince,
                  syncCursorLastId: nextSyncCursorLastId,
                  lastUpdated: nowIso,
                  lastSyncMode: 'delta',
                });
                await clearCatalogSyncCheckpointSqlite().catch(() => {});

                const hasChanges =
                  deltaProductsForHotCache.length > 0 ||
                  allDeletedIds.size > 0 ||
                  allDeletedBarcodes.size > 0;
                let nextMap = currentMap;
                if (hasChanges) {
                  nextMap = buildProductBarcodeMap(deltaProductsForHotCache, currentMap);
                  if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
                    for (const [bc, prod] of Object.entries(nextMap)) {
                      const prodIdStr = String(prod.id);
                      if (upsertedDeltaProductIds.has(prodIdStr)) {
                        continue;
                      }
                      if (allDeletedIds.has(prodIdStr) || allDeletedBarcodes.has(bc)) {
                        delete nextMap[bc];
                      }
                    }
                  }
                  // Keep in-memory hot map bounded after cumulative Delta Syncs on mega-catalogs
                  if (Object.keys(nextMap).length > CATALOG_IN_MEMORY_CAP * 2) {
                    const boundedSlice = await loadCatalogProductsSliceSqlite(
                      CATALOG_IN_MEMORY_CAP,
                      0
                    ).catch(() => null);
                    if (boundedSlice) {
                      nextMap = buildProductBarcodeMap(boundedSlice, {});
                    }
                  }
                }
                const stats = await getCatalogStatsSqlite();
                const fallbackCounts = computeCatalogCounts(nextMap);
                set({
                  productsByBarcode: nextMap,
                  catalogProductCount: stats?.productCount ?? fallbackCounts.catalogProductCount,
                  catalogBarcodeCount: stats?.barcodeCount ?? fallbackCounts.catalogBarcodeCount,
                  lastUpdated: nowIso,
                  syncCursorSince: nextSyncCursorSince,
                  syncCursorLastId: nextSyncCursorLastId,
                  lastSyncMode: 'delta',
                  hasResumableCheckpoint: false,
                  isLoading: false,
                });
              }
            } else {
              // Legacy web / non-SQLite test fallback
              const hasChanges =
                memoryFallbackProducts.length > 0 ||
                allDeletedIds.size > 0 ||
                allDeletedBarcodes.size > 0;
              let nextMap: Record<string, CatalogProduct>;
              if (isDelta && !hasChanges) {
                nextMap = currentMap;
              } else {
                nextMap = buildProductBarcodeMap(
                  memoryFallbackProducts,
                  isDelta ? currentMap : {}
                );
                if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
                  for (const [bc, prod] of Object.entries(nextMap)) {
                    const prodIdStr = String(prod.id);
                    if (upsertedDeltaProductIds.has(prodIdStr)) {
                      continue;
                    }
                    if (allDeletedIds.has(prodIdStr) || allDeletedBarcodes.has(bc)) {
                      delete nextMap[bc];
                    }
                  }
                }
              }
              const counts = computeCatalogCounts(nextMap);
              set({
                productsByBarcode: nextMap,
                ...counts,
                lastUpdated: nowIso,
                syncCursorSince: nextSyncCursorSince,
                syncCursorLastId: nextSyncCursorLastId,
                lastSyncMode: isDelta ? 'delta' : 'full',
                hasResumableCheckpoint: false,
                isLoading: false,
              });
            }

            updateProgress('done', syncedCount, totalCount ?? syncedCount);
            return {
              success: true,
              count: syncedCount,
              ...(resumableCheckpoint ? { resumed: true } : {}),
            };
          } catch (err: unknown) {
            const isCancelled =
              abortController.signal.aborted ||
              (err instanceof Error && err.name === 'AbortError');
            // Auto-heal moved DHCP LAN IP even when outbox is empty!
            if (!isCancelled && options?.autoDiscoverLan !== false && pagesWritten === 0) {
              const discovery = await discoverMovedLanServer({
                previousServerUrl: serverUrl,
                apiToken,
                deviceId,
              }).catch(() => ({ found: false, probedCount: 0, serverUrl: undefined }));
              if (discovery.found && discovery.serverUrl) {
                activeCatalogPullPromise = null;
                activeCatalogPullMode = null;
                return get().pullCatalog(discovery.serverUrl, apiToken, deviceId, {
                  ...options,
                  autoDiscoverLan: false,
                });
              }
            }
            const latestCheckpoint = isMobileDatabaseDriverRegistered()
              ? await getCatalogSyncCheckpointSqlite().catch(() => null)
              : null;
            set({
              isLoading: false,
              hasResumableCheckpoint: isFreshCheckpoint(latestCheckpoint),
            });
            updateProgress(isCancelled ? 'paused' : 'error', syncedCount, totalCount);
            const msg = isCancelled
              ? 'تم إيقاف المزامنة مؤقتاً — يمكنك الاستئناف من نفس النقطة.'
              : err instanceof Error
                ? err.message
                : 'تعذر الاتصال بالخادم';
            return {
              success: false,
              count: syncedCount,
              ...(isCancelled ? { cancelled: true } : {}),
              error: msg,
            };
          }
        };

        activeCatalogPullPromise = runPull().finally(() => {
          activeCatalogPullPromise = null;
          activeCatalogPullMode = null;
          if (activeCatalogAbortController === abortController) {
            activeCatalogAbortController = null;
          }
        });
        return activeCatalogPullPromise;
      },
    }),
    {
      name: LEGACY_CATALOG_STORAGE_KEY,
      storage: createCatalogPersistStorage(),
      partialize: state => ({
        productsByBarcode: state.productsByBarcode,
        lastUpdated: state.lastUpdated,
        syncCursorSince: state.syncCursorSince,
        lastSyncMode: state.lastSyncMode,
      }),
    }
  )
);
