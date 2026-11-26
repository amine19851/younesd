import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface CatalogProduct {
  id: number | string;
  barcode: string;
  wholesaleBarcode?: string;
  additionalBarcodes?: string[];
  name: string;
  sellPriceCents: number;
  wholesalePriceCents?: number;
  category?: string;
  updated_at?: string;
}

interface CatalogState {
  productsByBarcode: Record<string, CatalogProduct>;
  lastUpdated: string | null;
  isLoading: boolean;
  setProducts: (list: CatalogProduct[]) => void;
  findProduct: (barcode: string) => CatalogProduct | undefined;
  pullCatalog: (
    serverUrl: string,
    apiToken: string,
    deviceId: string
  ) => Promise<{ success: boolean; count: number; error?: string }>;
}

export const useCatalogStore = create<CatalogState>()(
  persist(
    (set, get) => ({
      productsByBarcode: {},
      lastUpdated: null,
      isLoading: false,

      setProducts: list => {
        const map = { ...get().productsByBarcode };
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
        }
        set({ productsByBarcode: map, lastUpdated: new Date().toISOString() });
      },

      findProduct: barcode => {
        if (!barcode) return undefined;
        return get().productsByBarcode[barcode.trim()];
      },

      pullCatalog: async (serverUrl, apiToken, deviceId) => {
        if (!serverUrl || !apiToken) {
          return { success: false, count: 0, error: 'الخادم أو رمز المصادقة غير مضبوط' };
        }

        set({ isLoading: true });
        try {
          const baseUrl = serverUrl.replace(/\/+$/, '');
          const authHeaders = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiToken.trim()}`,
            'x-device-id': deviceId || 'device-expo-mobile',
            'x-device-token': apiToken.trim(),
          };
          const allProducts: CatalogProduct[] = [];
          let nextSince = '';
          let nextLastId: string | number | undefined = undefined;
          const MAX_PAGES = 100;

          for (let page = 0; page < MAX_PAGES; page++) {
            const params = new URLSearchParams({ limit: '2000' });
            if (page > 0 && nextSince) {
              params.set('since', nextSince);
              if (nextLastId !== undefined && nextLastId !== null && nextLastId !== 0) {
                params.set('last_id', String(nextLastId));
              }
            }
            const endpoint = `${baseUrl}/api/mobile/pull?${params.toString()}`;
            const res = await fetch(endpoint, { method: 'GET', headers: authHeaders });

            if (!res.ok) {
              set({ isLoading: false });
              return {
                success: false,
                count: 0,
                error: `فشل السحب من الخادم (HTTP ${res.status})`,
              };
            }

            const body = (await res.json().catch(() => null)) as {
              hasMore?: boolean;
              nextCursor?: { since?: string; lastId?: string | number };
              products?: CatalogProduct[];
              data?: { products?: CatalogProduct[] };
            } | null;

            const pageProducts = Array.isArray(body?.data?.products)
              ? body.data.products
              : Array.isArray(body?.products)
                ? body.products
                : [];
            allProducts.push(...pageProducts);

            const cursor = body?.nextCursor;
            if (
              body?.hasMore !== true ||
              !cursor ||
              typeof cursor.since !== 'string' ||
              (cursor.since === nextSince && String(cursor.lastId ?? '') === String(nextLastId ?? ''))
            ) {
              break;
            }
            nextSince = cursor.since;
            nextLastId = cursor.lastId;
          }

          get().setProducts(allProducts);
          set({ isLoading: false });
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
