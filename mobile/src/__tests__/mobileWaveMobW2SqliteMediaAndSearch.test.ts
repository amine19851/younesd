import fs from 'node:fs';
import path from 'node:path';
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
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  runMobileSqliteMigrations,
  upsertCatalogProductsSqlite,
  searchCatalogProductsSqlite,
  migrateLegacyAsyncCatalogToSqlite,
  upsertOcrQueueItemSqlite,
  loadOcrQueueFromSqlite,
  deleteOcrQueueItemSqlite,
  upsertGhostItemSqlite,
  markGhostItemsSyncedSqlite,
  syncInventoryCountsToSqlite,
  loadInventoryCountsFromSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import {
  isExternalMediaFileRef,
  registerMediaFileSystemForTests,
  resolveMediaPayloadBase64,
} from '../utils/mediaFileStore';
import { resolveWarehouseScanToBaseUnitsAsync } from '../utils/warehouseOps';
import { useCatalogStore } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import { useOcrQueueStore } from '../store/ocrQueueStore';
import { flushPendingOcrQueue } from '../services/syncService';

function createNodeSqliteTestDriver(): {
  driver: MobileDatabaseDriver;
  rawDb: DatabaseSync;
  runHistory: string[];
} {
  const rawDb = new DatabaseSync(':memory:');
  const runHistory: string[] = [];
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      rawDb.exec(sql);
    },
    runAsync: async (sql, params: SqlBindValue[] = []) => {
      runHistory.push(sql.trim().replace(/\s+/g, ' '));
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
    withTransactionAsync: async task => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        await task();
        rawDb.exec('COMMIT');
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
    },
    withExclusiveTransactionAsync: async task => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        await task(driver);
        rawDb.exec('COMMIT');
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return { driver, rawDb, runHistory };
}

describe('Wave MOB-W2 — Async SQLite Lookup, Disk Media Offload, Incremental Sync & Suffix Search', () => {
  let rawDb: DatabaseSync | null = null;
  let runHistory: string[] = [];
  const fakeDisk = new Map<string, string>();

  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    fakeDisk.clear();
    vi.restoreAllMocks();
    resetMobileDatabaseInitState();
    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    runHistory = created.runHistory;
    registerMobileDatabaseDriver(created.driver);
    await runMobileSqliteMigrations(created.driver);

    registerMediaFileSystemForTests({
      documentDirectory: 'file:///mock-docs/',
      EncodingType: { Base64: 'base64' },
      makeDirectoryAsync: async () => {},
      writeAsStringAsync: async (uri, contents) => {
        fakeDisk.set(uri, contents);
      },
      readAsStringAsync: async uri => {
        const val = fakeDisk.get(uri);
        if (val === undefined) throw new Error('ENOENT');
        return val;
      },
      deleteAsync: async uri => {
        fakeDisk.delete(uri);
      },
    });

    useCatalogStore.getState().resetLocalCatalogState();
    useOcrQueueStore.setState({ pendingDrafts: [] });
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-mobw2',
      deviceId: 'dev-mobw2',
      epochMismatch: null,
      authError: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    registerMediaFileSystemForTests(undefined);
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    if (rawDb) {
      rawDb.close();
      rawDb = null;
    }
  });

  it('1. resolveWarehouseScanToBaseUnitsAsync resolves products residing ONLY in SQLite beyond the 5,000-item RAM cache', async () => {
    await upsertCatalogProductsSqlite([
      {
        id: 9001,
        barcode: '613900009001',
        name: 'عصير طبيعي عائلي (خارج ذاكرة RAM)',
        sellPriceCents: 18500,
        packTiers: [{ barcode: '613PACK9001', label: 'فاردو ×6', units: 6 }],
      },
    ]);
    // Keep RAM map deliberately empty (simulating > 5,000 SKU eviction)
    expect(useCatalogStore.getState().productsByBarcode['613900009001']).toBeUndefined();

    const res = await resolveWarehouseScanToBaseUnitsAsync(
      '613PACK9001',
      useCatalogStore.getState().resolveScannedBarcodeAsync,
      undefined,
      { allowPriceScale: false }
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.product.barcode).toBe('613900009001');
      expect(res.baseUnitsQty).toBe(6);
    }
  });

  it('2. Offloads >4KB Base64 OCR & Ghost images to disk file-ref://, resolves on upload, and deletes disk file on cleanup', async () => {
    const bigPayload = `data:image/jpeg;base64,${'A'.repeat(6000)}`;

    // OCR queue offload -> SQLite stores tiny pointer, disk stores Base64
    await upsertOcrQueueItemSqlite({
      id: 'ocr-big-1',
      idempotencyKey: 'idem-big-1',
      mode: 'image',
      imageBase64: bigPayload,
      mimeType: 'image/jpeg',
      createdAt: Date.now(),
    });
    const rows = await loadOcrQueueFromSqlite();
    expect(rows?.length).toBe(1);
    const storedRef = rows![0]!.image_base64;
    expect(isExternalMediaFileRef(storedRef)).toBe(true);
    expect(fakeDisk.size).toBe(1);

    // Just-in-time resolution during flushPendingOcrQueue sends real Base64 to server
    useOcrQueueStore.setState({
      pendingDrafts: [
        {
          id: 'ocr-big-1',
          idempotencyKey: 'idem-big-1',
          mode: 'image',
          imageBase64: storedRef!,
          mimeType: 'image/jpeg',
          createdAt: Date.now(),
        },
      ],
    });
    let uploadedImg = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}')) as { imageBase64?: string };
        uploadedImg = body.imageBase64 || '';
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, draftId: 77, items: { products: [] } }),
        };
      })
    );

    const flushRes = await flushPendingOcrQueue();
    expect(flushRes.ok).toBe(true);
    expect(uploadedImg).toBe(bigPayload);
    // Allow async deleteOcrQueueItemSqlite triggered by removeOcrDraft to settle
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(fakeDisk.size).toBe(0);

    // Ghost item offload + cleanup on markGhostItemsSyncedSqlite
    await upsertGhostItemSqlite({
      id: 'ghost-big-1',
      barcode: '613GHOST01',
      imageBase64: bigPayload,
      status: 'pending',
      createdAt: Math.floor(Date.now() / 1000),
    });
    expect(fakeDisk.size).toBe(1);
    const ghostRefRow = rawDb!
      .prepare('SELECT image_base64 FROM ghost_items_local WHERE id = ?')
      .get('ghost-big-1') as { image_base64: string };
    expect(isExternalMediaFileRef(ghostRefRow.image_base64)).toBe(true);
    expect(await resolveMediaPayloadBase64(ghostRefRow.image_base64)).toBe(bigPayload);

    await markGhostItemsSyncedSqlite(['ghost-big-1']);
    expect(fakeDisk.size).toBe(0);

    // Direct OCR delete also removes disk file
    await upsertOcrQueueItemSqlite({
      id: 'ocr-big-2',
      idempotencyKey: 'idem-big-2',
      mode: 'image',
      imageBase64: bigPayload,
      createdAt: Date.now(),
    });
    expect(fakeDisk.size).toBe(1);
    await deleteOcrQueueItemSqlite('ocr-big-2');
    expect(fakeDisk.size).toBe(0);
  });

  it('3. syncInventoryCountsToSqlite performs incremental diff without wiping unchanged rows', async () => {
    const baseItems = [
      {
        id: 'scan-1',
        barcode: '6130001',
        quantity: 2,
        timestamp: '2026-12-25T10:00:00Z',
        isSynced: false,
      },
      {
        id: 'scan-2',
        barcode: '6130002',
        quantity: 5,
        timestamp: '2026-12-25T10:01:00Z',
        isSynced: false,
      },
    ];
    await syncInventoryCountsToSqlite(baseItems);
    runHistory.length = 0;

    // Mark only scan-1 synced, leave scan-2 unchanged
    await syncInventoryCountsToSqlite([
      { ...baseItems[0]!, isSynced: true },
      baseItems[1]!,
    ]);

    expect(runHistory.some(sql => sql === 'DELETE FROM inventory_counts')).toBe(false);
    const upserts = runHistory.filter(sql => sql.startsWith('INSERT INTO inventory_counts'));
    expect(upserts.length).toBe(1);

    const rows = await loadInventoryCountsFromSqlite();
    expect(rows?.length).toBe(2);
    expect(rows?.find(r => r.id === 'scan-1')?.is_synced).toBe(1);
    expect(rows?.find(r => r.id === 'scan-2')?.is_synced).toBe(0);
  });

  it('4. searchCatalogProductsSqlite merges barcode suffix LIKE matches alongside FTS5 prefix hits', async () => {
    await upsertCatalogProductsSqlite([
      {
        id: 101,
        barcode: '456700000001',
        name: 'منتج بادئة 4567',
        sellPriceCents: 10000,
      },
      {
        id: 102,
        barcode: '613000004567',
        name: 'قهوة بن نهاية 4567',
        sellPriceCents: 35000,
      },
    ]);

    const matches = await searchCatalogProductsSqlite('4567', 20);
    const ids = (matches ?? []).map(m => Number(m.id));
    expect(ids).toContain(101);
    expect(ids).toContain(102);
  });

  it('5. migrateLegacyAsyncCatalogToSqlite marks migration done and removes corrupt legacy keys instead of looping forever', async () => {
    memStorage.set('corrupt-meta-key', '{not-valid-json');
    const first = await migrateLegacyAsyncCatalogToSqlite({
      legacyKey: 'corrupt-legacy-key',
      metaKey: 'corrupt-meta-key',
      shardKeyPrefix: 'corrupt-shard-',
    });
    expect(first.migrated).toBe(false);
    expect(memStorage.has('corrupt-meta-key')).toBe(false);

    // Marker persisted so subsequent cold boots skip immediately without touching AsyncStorage
    const marker = rawDb!
      .prepare("SELECT value FROM sync_meta WHERE key = 'catalog_legacy_async_migrated_v1'")
      .get() as { value: string };
    expect(marker?.value).toBe('1');
  });

  it('6. mobile/package.json excludes unused @expo/ui and expo-glass-effect packages', () => {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['@expo/ui']).toBeUndefined();
    expect(pkg.dependencies?.['expo-glass-effect']).toBeUndefined();
  });
});
