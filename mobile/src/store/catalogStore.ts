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
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildMobileAuthHeaders } from '../services/mobileAuthHeaders';
import {
  clearMobileAuthFailure,
  handleMobileAuthHttpFailure,
} from '../services/mobileAuthGuard';
import { useSettingsStore } from './settingsStore';
import {
  deleteCatalogProductsSqlite,
  getCatalogStatsSqlite,
  isMobileDatabaseDriverRegistered,
  loadAllCatalogProductsSqlite,
  migrateLegacyAsyncCatalogToSqlite,
  searchCatalogProductsSqlite,
  setCatalogMetaSqlite,
  upsertCatalogProductsSqlite,
} from '../db';

export type CatalogProduct = MobileCatalogProductLike;

export const LEGACY_CATALOG_STORAGE_KEY = 'superpos_mobile_catalog_store';
export const CATALOG_META_STORAGE_KEY = 'superpos_mobile_catalog_v2_meta';
export const CATALOG_SHARD_KEY_PREFIX = 'superpos_mobile_catalog_v2_chunk_';
export const CATALOG_SHARD_COUNT = 32;

export interface PullCatalogOptions {
  fullSync?: boolean;
}

export interface PullCatalogResult {
  success: boolean;
  count: number;
  error?: string;
}

interface CatalogState {
  productsByBarcode: Record<string, CatalogProduct>;
  catalogProductCount: number;
  catalogBarcodeCount: number;
  lastUpdated: string | null;
  syncCursorSince: string | null;
  lastSyncMode: 'delta' | 'full' | null;
  isLoading: boolean;
  isHydrated: boolean;
  setProducts: (list: CatalogProduct[]) => void;
  findProduct: (barcode: string) => CatalogProduct | undefined;
  resolveScannedBarcode: (
    barcode: string,
    options?: MobileScaleOptions
  ) => MobileResolvedBarcode | null;
  searchProducts: (query: string, limit?: number) => Promise<CatalogProduct[]>;
  searchCatalog: (query: string, limit?: number) => Promise<CatalogProduct[]>;
  hydrateFromSqlite: () => Promise<void>;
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
    if (p.barcode) {
      map[p.barcode.trim()] = p;
    }
    if (p.wholesaleBarcode) {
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
  for (const prod of Object.values(productsByBarcode)) {
    barcodeCount += 1;
    if (prod && prod.id !== undefined) uniqueIds.add(String(prod.id));
  }
  return { catalogProductCount: uniqueIds.size, catalogBarcodeCount: barcodeCount };
}

type PersistedCatalogSlice = {
  productsByBarcode: Record<string, CatalogProduct>;
  lastUpdated: string | null;
  syncCursorSince: string | null;
  lastSyncMode: 'full' | 'delta' | null;
};

/**
 * Custom Zustand PersistStorage that short-circuits BEFORE `JSON.stringify` whenever SQLite
 * is active, preventing multi-megabyte synchronous JS-thread freezes (ANR) on large catalogs.
 */
function createCatalogPersistStorage(): PersistStorage<PersistedCatalogSlice> {
  const sharded = createShardedCatalogStorage();
  return {
    getItem: async (name: string): Promise<StorageValue<PersistedCatalogSlice> | null> => {
      if (isMobileDatabaseDriverRegistered()) {
        return null;
      }
      const raw = await sharded.getItem(name);
      if (!raw) return null;
      try {
        return JSON.parse(raw) as StorageValue<PersistedCatalogSlice>;
      } catch {
        return null;
      }
    },
    setItem: async (name: string, value: StorageValue<PersistedCatalogSlice>): Promise<void> => {
      if (isMobileDatabaseDriverRegistered()) {
        return;
      }
      await sharded.setItem(name, JSON.stringify(value));
    },
    removeItem: async (name: string): Promise<void> => {
      if (isMobileDatabaseDriverRegistered()) {
        return;
      }
      await sharded.removeItem(name);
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
      lastSyncMode: null,
      isLoading: false,
      isHydrated: false,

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

      resolveScannedBarcode: (barcode, options) => {
        return resolveMobileScannedBarcode(barcode, get().productsByBarcode, options);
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
          const stats = await getCatalogStatsSqlite();
          if (!stats) return;
          const loaded = await loadAllCatalogProductsSqlite();
          if (!loaded) return;
          const map = buildProductBarcodeMap(loaded, {});
          set({
            productsByBarcode: map,
            catalogProductCount: stats.productCount,
            catalogBarcodeCount: stats.barcodeCount,
            syncCursorSince: stats.syncCursorSince ?? get().syncCursorSince,
            lastUpdated: stats.lastUpdated ?? get().lastUpdated,
            lastSyncMode: stats.lastSyncMode ?? get().lastSyncMode,
          });
        } finally {
          set({ isHydrated: true });
        }
      },

      pullCatalog: async (serverUrl, apiToken, deviceId, options) => {
        if (!serverUrl || !apiToken) {
          return { success: false, count: 0, error: 'الخادم أو رمز المصادقة غير مضبوط' };
        }

        const currentMap = get().productsByBarcode;
        const existingCursorSince = get().syncCursorSince;
        const forceFull = options?.fullSync === true;
        const isDelta =
          !forceFull &&
          typeof existingCursorSince === 'string' &&
          existingCursorSince.trim() !== '' &&
          Object.keys(currentMap).length > 0;

        set({ isLoading: true });
        try {
          const baseUrl = serverUrl.replace(/\/+$/, '');
          const authHeaders = buildMobileAuthHeaders({ apiToken, deviceId });
          const allProducts: CatalogProduct[] = [];
          const allDeletedIds = new Set<string>();
          const allDeletedBarcodes = new Set<string>();
          let nextSince = isDelta ? existingCursorSince.trim() : '';
          let nextLastId: string | number | undefined = undefined;
          let latestServerTime = '';
          let maxReturnedSince = '';
          const MAX_PAGES = 100;

          for (let page = 0; page < MAX_PAGES; page++) {
            const params = new URLSearchParams({ limit: '2000' });
            const scaleCfg = useSettingsStore.getState().scaleConfig;
            if (scaleCfg?.allowExpectedStock) {
              params.set('include_stock', '1');
            }
            if (scaleCfg?.allowStockLookup) {
              params.set('include_lookup_stock', '1');
            }
            if (page === 0) {
              if (isDelta && nextSince) {
                params.set('since', nextSince);
              }
            } else {
              if (nextSince) params.set('since', nextSince);
              if (nextLastId !== undefined && nextLastId !== null && nextLastId !== 0) {
                params.set('last_id', String(nextLastId));
              }
            }
            const endpoint = `${baseUrl}/api/mobile/pull?${params.toString()}`;
            const res = await fetchWithTimeout(endpoint, { method: 'GET', headers: authHeaders }, 20_000);

            if (!res.ok) {
              const errBody = (await res.json?.().catch(() => null)) as {
                code?: string;
                error?: string;
              } | null;
              const authFail = handleMobileAuthHttpFailure(res.status, errBody);
              set({ isLoading: false });
              return {
                success: false,
                count: 0,
                error: authFail.handled
                  ? authFail.message
                  : `فشل السحب من الخادم (HTTP ${res.status})`,
              };
            }
            clearMobileAuthFailure();

            const body = (await res.json().catch(() => null)) as {
              serverTime?: string;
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
            } | null;

            if (typeof body?.serverTime === 'string' && body.serverTime.trim()) {
              latestServerTime = body.serverTime.trim();
            }

            const pageProducts = Array.isArray(body?.data?.products)
              ? body.data.products
              : Array.isArray(body?.products)
                ? body.products
                : [];
            allProducts.push(...pageProducts);
            // Stream each page directly into SQLite (replaceAll on first page of full sync)
            await upsertCatalogProductsSqlite(pageProducts, {
              replaceAll: !isDelta && page === 0,
            }).catch(() => false);

            for (const p of pageProducts) {
              if (typeof p.updated_at === 'string' && p.updated_at.trim()) {
                const candidate = p.updated_at.trim();
                if (!maxReturnedSince || candidate > maxReturnedSince) {
                  maxReturnedSince = candidate;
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
            const cursorSince = typeof cursor?.since === 'string' ? cursor.since.trim() : '';
            if (cursorSince && (!maxReturnedSince || cursorSince > maxReturnedSince)) {
              maxReturnedSince = cursorSince;
            }
            if (
              body?.hasMore !== true ||
              !cursor ||
              (cursorSince === nextSince &&
                String(cursor.lastId ?? '') === String(nextLastId ?? ''))
            ) {
              break;
            }
            nextSince = cursorSince;
            nextLastId = cursor.lastId;
          }

          // Delta sync merges changes onto cached map and prunes deleted entries;
          // full sync rebuilds from scratch so stale products without deletedIds markers vanish.
          const hasChanges =
            allProducts.length > 0 || allDeletedIds.size > 0 || allDeletedBarcodes.size > 0;
          let nextMap: Record<string, CatalogProduct>;
          if (isDelta && !hasChanges) {
            nextMap = currentMap;
          } else {
            nextMap = buildProductBarcodeMap(allProducts, isDelta ? currentMap : {});
            if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
              for (const [bc, prod] of Object.entries(nextMap)) {
                if (allDeletedIds.has(String(prod.id)) || allDeletedBarcodes.has(bc)) {
                  delete nextMap[bc];
                }
              }
            }
          }

          const onlyDeletionsReturned =
            allProducts.length === 0 &&
            (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0);
          const nextSyncCursorSince =
            (onlyDeletionsReturned && latestServerTime ? latestServerTime : '') ||
            maxReturnedSince ||
            (isDelta ? existingCursorSince?.trim() || latestServerTime : latestServerTime) ||
            null;

          if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
            await deleteCatalogProductsSqlite(allDeletedIds, allDeletedBarcodes).catch(() => false);
          }

          const nowIso = new Date().toISOString();
          await setCatalogMetaSqlite({
            syncCursorSince: nextSyncCursorSince,
            lastUpdated: nowIso,
            lastSyncMode: isDelta ? 'delta' : 'full',
          }).catch(() => false);

          const counts = computeCatalogCounts(nextMap);
          set({
            productsByBarcode: nextMap,
            ...counts,
            lastUpdated: nowIso,
            syncCursorSince: nextSyncCursorSince,
            lastSyncMode: isDelta ? 'delta' : 'full',
            isLoading: false,
          });
          return { success: true, count: allProducts.length };
        } catch (err: unknown) {
          set({ isLoading: false });
          const msg = err instanceof Error ? err.message : 'تعذر الاتصال بالخادم';
          return { success: false, count: 0, error: msg };
        }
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
