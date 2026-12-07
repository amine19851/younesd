import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  resolveMobileScannedBarcode,
  type MobileCatalogProductLike,
  type MobileResolvedBarcode,
  type MobileScaleOptions,
} from '../utils/scaleBarcode';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildMobileAuthHeaders } from '../services/mobileAuthHeaders';

export type CatalogProduct = MobileCatalogProductLike;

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
  lastUpdated: string | null;
  syncCursorSince: string | null;
  lastSyncMode: 'delta' | 'full' | null;
  isLoading: boolean;
  setProducts: (list: CatalogProduct[]) => void;
  findProduct: (barcode: string) => CatalogProduct | undefined;
  resolveScannedBarcode: (
    barcode: string,
    options?: MobileScaleOptions
  ) => MobileResolvedBarcode | null;
  pullCatalog: (
    serverUrl: string,
    apiToken: string,
    deviceId: string,
    options?: PullCatalogOptions
  ) => Promise<PullCatalogResult>;
}

function buildProductBarcodeMap(
  list: CatalogProduct[],
  initialMap: Record<string, CatalogProduct> = {}
): Record<string, CatalogProduct> {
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

export const useCatalogStore = create<CatalogState>()(
  persist(
    (set, get) => ({
      productsByBarcode: {},
      lastUpdated: null,
      syncCursorSince: null,
      lastSyncMode: null,
      isLoading: false,

      setProducts: list => {
        set({
          productsByBarcode: buildProductBarcodeMap(list, get().productsByBarcode),
          lastUpdated: new Date().toISOString(),
        });
      },

      findProduct: barcode => {
        if (!barcode) return undefined;
        return get().productsByBarcode[barcode.trim()];
      },

      resolveScannedBarcode: (barcode, options) => {
        return resolveMobileScannedBarcode(barcode, get().productsByBarcode, options);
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
              set({ isLoading: false });
              return {
                success: false,
                count: 0,
                error: `فشل السحب من الخادم (HTTP ${res.status})`,
              };
            }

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
          const nextMap = buildProductBarcodeMap(allProducts, isDelta ? currentMap : {});
          if (allDeletedIds.size > 0 || allDeletedBarcodes.size > 0) {
            for (const [bc, prod] of Object.entries(nextMap)) {
              if (allDeletedIds.has(String(prod.id)) || allDeletedBarcodes.has(bc)) {
                delete nextMap[bc];
              }
            }
          }

          const nextSyncCursorSince =
            maxReturnedSince ||
            (isDelta ? existingCursorSince?.trim() || latestServerTime : latestServerTime) ||
            null;

          set({
            productsByBarcode: nextMap,
            lastUpdated: new Date().toISOString(),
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
      name: 'superpos_mobile_catalog_store',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
