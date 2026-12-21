import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memStorage.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      memStorage.delete(key);
    }),
    clear: vi.fn(async () => {
      memStorage.clear();
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  isAvailableAsync: vi.fn(async () => true),
  getItemAsync: vi.fn(async (key: string) => secureStoreVault.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, val: string) => {
    secureStoreVault.set(key, val);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreVault.delete(key);
  }),
}));

import {
  ensureMobileDatabaseReady,
  MOBILE_SQLITE_SCHEMA_VERSION,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  upsertInventoryCountSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { OCR_QUEUE_STORAGE_KEY, useOcrQueueStore } from '../store/ocrQueueStore';

function createNodeSqliteTestDriver(): { driver: MobileDatabaseDriver; rawDb: DatabaseSync } {
  const rawDb = new DatabaseSync(':memory:');
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      rawDb.exec(sql);
    },
    runAsync: async (sql, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      const res = stmt.run(...params);
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowId: Number(res.lastInsertRowid ?? 0),
      };
    },
    getFirstAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      return stmt.all(...params) as T[];
    },
    withExclusiveTransactionAsync: async <T>(
      task: (tx: MobileDatabaseDriver) => Promise<T>
    ): Promise<T> => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        const result = await task(driver);
        rawDb.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    closeAsync: async () => {
      rawDb.close();
    },
  };
  return { driver, rawDb };
}

describe('Wave MS-2 — Single-Flight SQLite v4, OCR Queue SQLite Migration & Data Safety', () => {
  let rawDb: DatabaseSync;

  beforeEach(() => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();

    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(created.driver);

    useOcrQueueStore.setState({ pendingDrafts: [] });
    useInventoryStore.setState({
      scannedItems: [],
      sessions: [],
      activeSessionId: null,
      ghostItems: [],
      lastUndoSnapshot: null,
    });
    useCatalogStore.setState({
      productsByBarcode: {},
      catalogProductCount: 0,
      catalogBarcodeCount: 0,
      isLoading: false,
    });
  });

  afterEach(() => {
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    try {
      rawDb.close();
    } catch {
      // ignore
    }
  });

  it('serializes concurrent cold-boot ensureMobileDatabaseReady() calls into a single v4+ migration', async () => {
    expect(MOBILE_SQLITE_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);

    // Fire 5 concurrent cold-boot init requests (simulating AppTabs + catalog + inventory + ocr + netinfo)
    const drivers = await Promise.all([
      ensureMobileDatabaseReady(),
      ensureMobileDatabaseReady(),
      ensureMobileDatabaseReady(),
      ensureMobileDatabaseReady(),
      ensureMobileDatabaseReady(),
    ]);

    expect(drivers.every(d => d !== null)).toBe(true);
    const verRow = rawDb.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(verRow.user_version).toBe(MOBILE_SQLITE_SCHEMA_VERSION);

    const ocrTable = rawDb
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ocr_queue_local'`)
      .get() as { name: string } | undefined;
    expect(ocrTable?.name).toBe('ocr_queue_local');
  });

  it('stores OCR imageBase64 exclusively in SQLite ocr_queue_local (never AsyncStorage) and migrates legacy AsyncStorage drafts', async () => {
    // Seed a legacy pre-v1.3.1 AsyncStorage draft containing an imageBase64
    memStorage.set(
      OCR_QUEUE_STORAGE_KEY,
      JSON.stringify({
        state: {
          pendingDrafts: [
            {
              id: 'ocr-legacy-1',
              idempotencyKey: 'idem-legacy-1',
              mode: 'image',
              imageBase64: 'L'.repeat(12_000),
              mimeType: 'image/jpeg',
              createdAt: 1700000000000,
            },
          ],
        },
        version: 0,
      })
    );

    await useOcrQueueStore.getState().hydrateFromSqlite();

    // Legacy draft restored into memory + migrated into SQLite
    expect(useOcrQueueStore.getState().pendingDrafts).toHaveLength(1);
    expect(useOcrQueueStore.getState().pendingDrafts[0]?.imageBase64?.length).toBe(12_000);

    // Now enqueue a brand-new large image draft
    const bigImg = 'Z'.repeat(80_000);
    const res = useOcrQueueStore.getState().enqueueOcrDraft({
      mode: 'image',
      imageBase64: bigImg,
      mimeType: 'image/jpeg',
      idempotencyKey: 'idem-new-big',
    });
    expect(res.ok).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 40));

    // AsyncStorage must NEVER contain imageBase64 (prevents Android 2MB CursorWindow crash)
    const asyncRaw = memStorage.get(OCR_QUEUE_STORAGE_KEY) || '';
    expect(asyncRaw).not.toContain('ZZZZ');
    expect(asyncRaw).not.toContain('LLLL');
    expect(asyncRaw.length).toBeLessThan(1024);

    // Both image drafts safely stored in SQLite ocr_queue_local
    const rows = rawDb
      .prepare('SELECT id, length(image_base64) AS img_len FROM ocr_queue_local ORDER BY created_at ASC')
      .all() as Array<{ id: string; img_len: number }>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: 'ocr-legacy-1', img_len: 12_000 });
    expect(rows[1]?.img_len).toBe(80_000);
  });

  it('merges SQLite inventory counts with pre-hydration in-memory scans instead of silently dropping SQLite rows', async () => {
    await ensureMobileDatabaseReady();

    // Existing unsynced scan already stored in SQLite from prior shift
    await upsertInventoryCountSqlite({
      id: 'sql-old-1',
      barcode: '613000111111',
      quantity: 14,
      timestamp: '2026-12-19T10:00:00.000Z',
      isSynced: false,
      location: 'warehouse',
    });

    // Worker scans a brand-new item BEFORE hydrateFromSqlite() finishes!
    useInventoryStore.setState({
      scannedItems: [
        {
          id: 'mem-new-1',
          barcode: '613000222222',
          quantity: 3,
          timestamp: '2026-12-20T08:00:00.000Z',
          isSynced: false,
          location: 'shop',
        },
      ],
    });

    await useInventoryStore.getState().hydrateFromSqlite();

    const ids = useInventoryStore.getState().scannedItems.map(i => i.id);
    expect(ids).toContain('mem-new-1');
    expect(ids).toContain('sql-old-1');
  });

  it('skips synchronous JSON.stringify of catalog productsByBarcode when SQLite driver is active', async () => {
    await ensureMobileDatabaseReady();
    const stringifySpy = vi.spyOn(JSON, 'stringify');

    useCatalogStore.getState().setProducts([
      { id: 1, barcode: '613NOSTRINGIFY1', name: 'صنف سريع 1', sellPriceCents: 10000 },
      { id: 2, barcode: '613NOSTRINGIFY2', name: 'صنف سريع 2', sellPriceCents: 20000 },
    ]);
    await new Promise(resolve => setTimeout(resolve, 30));

    // Persist storage must NOT serialize productsByBarcode map into AsyncStorage
    const calledWithCatalogMap = stringifySpy.mock.calls.some(([arg]) => {
      if (!arg || typeof arg !== 'object') return false;
      const candidate = arg as { state?: { productsByBarcode?: unknown } };
      return Boolean(candidate.state && 'productsByBarcode' in candidate.state);
    });
    expect(calledWithCatalogMap).toBe(false);
  });
});
