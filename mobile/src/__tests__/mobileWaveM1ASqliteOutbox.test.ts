import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();
let secureStoreAvailable = true;

type NetInfoListener = (state: {
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
  type: string;
}) => void;
const netInfoListeners = new Set<NetInfoListener>();

const { mockSecureGetItem, mockSecureSetItem, mockSecureDeleteItem } = vi.hoisted(() => ({
  mockSecureGetItem: vi.fn<(key: string) => Promise<string | null>>(),
  mockSecureSetItem: vi.fn<(key: string, val: string) => Promise<void>>(),
  mockSecureDeleteItem: vi.fn<(key: string) => Promise<void>>(),
}));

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
  isAvailableAsync: vi.fn(async () => secureStoreAvailable),
  getItemAsync: mockSecureGetItem,
  setItemAsync: mockSecureSetItem,
  deleteItemAsync: mockSecureDeleteItem,
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: vi.fn(async () => ({
      isConnected: true,
      isInternetReachable: true,
      type: 'wifi',
    })),
    addEventListener: vi.fn((cb: NetInfoListener) => {
      netInfoListeners.add(cb);
      return () => {
        netInfoListeners.delete(cb);
      };
    }),
  },
}));

import {
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  runMobileSqliteMigrations,
  MOBILE_SQLITE_SCHEMA_VERSION,
  upsertCatalogProductsSqlite,
  findProductByBarcodeSqlite,
  findProductByPluSqlite,
  searchCatalogProductsSqlite,
  getCatalogStatsSqlite,
  migrateLegacyAsyncCatalogToSqlite,
  enqueueOutboxEvent,
  listPendingOutboxBatch,
  markOutboxEventsRetry,
  getOutboxStats,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import {
  useCatalogStore,
  CATALOG_META_STORAGE_KEY,
  CATALOG_SHARD_KEY_PREFIX,
  LEGACY_CATALOG_STORAGE_KEY,
} from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems } from '../services/syncService';
import {
  loadSecureToken,
  registerSecureStoreDriver,
  clearSecureToken,
  SECURE_TOKEN_KEY,
} from '../services/secureTokenStorage';
import {
  startMobileNetworkMonitor,
  useNetworkStatusStore,
  isEffectivelyOnline,
} from '../services/networkMonitor';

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
          // ignore rollback errors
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

describe('Mobile Wave M1-A — SQLite Foundation, FTS5, Outbox & Hardening', () => {
  let rawDb: DatabaseSync;

  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    netInfoListeners.clear();
    secureStoreAvailable = true;
    registerSecureStoreDriver(null);
    vi.restoreAllMocks();

    mockSecureGetItem.mockImplementation(async (key: string) => secureStoreVault.get(key) ?? null);
    mockSecureSetItem.mockImplementation(async (key: string, val: string) => {
      secureStoreVault.set(key, val);
    });
    mockSecureDeleteItem.mockImplementation(async (key: string) => {
      secureStoreVault.delete(key);
    });

    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(created.driver);
    await runMobileSqliteMigrations(created.driver);

    await clearSecureToken();
    mockSecureGetItem.mockClear();
    mockSecureSetItem.mockClear();
    mockSecureDeleteItem.mockClear();
    useInventoryStore.setState({ scannedItems: [] });
    useCatalogStore.setState({
      productsByBarcode: {},
      catalogProductCount: 0,
      catalogBarcodeCount: 0,
      lastUpdated: null,
      syncCursorSince: null,
      lastSyncMode: null,
      isLoading: false,
    });
    useSettingsStore.setState({
      serverUrl: null,
      apiToken: null,
      deviceId: null,
      scaleConfig: null,
      isHydrated: false,
      securePersistWarning: null,
    });
    useNetworkStatusStore.setState({
      isConnected: true,
      isInternetReachable: true,
      connectionType: 'wifi',
      lastOnlineAt: null,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    try {
      rawDb.close();
    } catch {
      // ignore already closed
    }
  });

  it('indexes multi-barcodes, packTiers, PLU codes and supports Arabic/French FTS5 search in real SQLite', async () => {
    const versionRow = rawDb.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(versionRow.user_version).toBe(MOBILE_SQLITE_SCHEMA_VERSION);

    await upsertCatalogProductsSqlite(
      [
        {
          id: 101,
          barcode: '6130001001',
          wholesaleBarcode: '613000100199',
          unitsPerPack: 12,
          additionalBarcodes: ['613000100188'],
          packTiers: [{ barcode: '613000100124', label: 'فاردو 24', units: 24, unitPriceCents: 4500 }],
          name: 'حليب كونديا كامل الدسم 1 لتر',
          category: 'الألبان والمشروبات',
          sellPriceCents: 13500,
          wholesalePriceCents: 12500,
        },
        {
          id: 202,
          barcode: '00425',
          name: 'Fromage Rouge Edam',
          category: 'Fromagerie',
          sellPriceCents: 185000,
        },
      ],
      { replaceAll: true }
    );

    const byPrimary = await findProductByBarcodeSqlite('6130001001');
    const byPack = await findProductByBarcodeSqlite('613000100124');
    const byAdditional = await findProductByBarcodeSqlite('613000100188');
    const byWholesale = await findProductByBarcodeSqlite('613000100199');
    const byPlu = await findProductByPluSqlite('425');

    expect(byPrimary?.id).toBe(101);
    expect(byPack?.id).toBe(101);
    expect(byAdditional?.id).toBe(101);
    expect(byWholesale?.id).toBe(101);
    expect(byPlu?.id).toBe(202);

    const arabicHits = await searchCatalogProductsSqlite('كونديا');
    expect(arabicHits?.map(p => p.id)).toEqual([101]);

    const frenchHits = await searchCatalogProductsSqlite('Edam');
    expect(frenchHits?.map(p => p.id)).toEqual([202]);

    const stats = await getCatalogStatsSqlite();
    expect(stats?.productCount).toBe(2);
    expect(stats?.barcodeCount).toBe(5);
  });

  it('migrates legacy sharded AsyncStorage catalog once into SQLite and cleans up old keys', async () => {
    memStorage.set(
      CATALOG_META_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        lastUpdated: '2026-12-15T10:00:00.000Z',
        syncCursorSince: '2026-12-15 10:00:00',
        lastSyncMode: 'full',
        shardCount: 32,
        activeShards: [0],
        shardHashes: { '0': 'abc' },
      })
    );
    memStorage.set(
      `${CATALOG_SHARD_KEY_PREFIX}0`,
      JSON.stringify([
        { id: 77, barcode: '6137777777', name: 'قهوة بونال 250غ', sellPriceCents: 42000 },
      ])
    );

    const res = await migrateLegacyAsyncCatalogToSqlite({
      legacyKey: LEGACY_CATALOG_STORAGE_KEY,
      metaKey: CATALOG_META_STORAGE_KEY,
      shardKeyPrefix: CATALOG_SHARD_KEY_PREFIX,
    });

    expect(res).toEqual({ migrated: true, productCount: 1 });
    expect(memStorage.has(CATALOG_META_STORAGE_KEY)).toBe(false);
    expect(memStorage.has(`${CATALOG_SHARD_KEY_PREFIX}0`)).toBe(false);

    const hit = await findProductByBarcodeSqlite('6137777777');
    expect(hit?.name).toBe('قهوة بونال 250غ');

    // Second run is a no-op
    const second = await migrateLegacyAsyncCatalogToSqlite({
      legacyKey: LEGACY_CATALOG_STORAGE_KEY,
      metaKey: CATALOG_META_STORAGE_KEY,
      shardKeyPrefix: CATALOG_SHARD_KEY_PREFIX,
    });
    expect(second.migrated).toBe(false);
  });

  it('rotates event_id when an item is modified while push is in flight (prevents silent INSERT OR IGNORE loss)', () => {
    const store = useInventoryStore.getState();
    store.addItem('6135550001', 2);
    const originalId = useInventoryStore.getState().scannedItems[0]!.id;

    // Simulate user scanning +3 while HTTP push for qty=2 was in flight
    useInventoryStore.getState().addItem('6135550001', 3);
    expect(useInventoryStore.getState().scannedItems[0]!.quantity).toBe(5);

    // Push response for sent snapshot (qty=2) returns
    useInventoryStore.getState().markSnapshotSynced([{ id: originalId, quantity: 2 }]);

    const updated = useInventoryStore.getState().scannedItems[0]!;
    expect(updated.isSynced).toBe(false);
    expect(updated.quantity).toBe(5);
    expect(updated.id).not.toBe(originalId);
  });

  it('isolates a poison-pill event (HTTP 400 INVALID_EVENT_PAYLOAD) into dead_letter and syncs remaining healthy events', async () => {
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-m1a',
      deviceId: 'dev-m1a',
    });

    const inv = useInventoryStore.getState();
    inv.addItem('6130000001', 4);
    inv.addItem('6130000002', 9);
    inv.addItem('6130000003', 6);

    const badItemId = useInventoryStore.getState().scannedItems[1]!.id;

    const fetchMock = vi
      .fn()
      // First push fails on index 1 (badItemId)
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({
          code: 'INVALID_EVENT_PAYLOAD',
          index: 1,
          error: 'الكمية غير متوافقة مع وحدة المنتج',
        }),
      })
      // Automatic retry without the isolated poison pill succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, inserted: 2 }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await pushUnsyncedItems();
    expect(res.ok).toBe(true);
    expect(res.syncedCount).toBe(2);
    expect(res.deadLetterCount).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const items = useInventoryStore.getState().scannedItems;
    expect(items[0]!.isSynced).toBe(true);
    expect(items[1]!.isSynced).toBe(false);
    expect(items[1]!.deadLetterReason).toContain('غير متوافقة');
    expect(items[2]!.isSynced).toBe(true);

    // Retrying dead-letter item rotates its event_id and clears deadLetterReason
    useInventoryStore.getState().retryDeadLetterItem(badItemId);
    const retried = useInventoryStore.getState().scannedItems[1]!;
    expect(retried.deadLetterReason).toBeUndefined();
    expect(retried.id).not.toBe(badItemId);
  });

  it('tracks exponential backoff retries in SQLite sync_outbox', async () => {
    const t0 = 1_700_000_000_000;
    await enqueueOutboxEvent({
      eventId: 'evt-retry-1',
      entityType: 'inventory_count',
      entityId: '613999',
      action: 'INSERT',
      payload: { counted: 3 },
      createdAtSec: Math.floor(t0 / 1000),
    });

    const initialDue = await listPendingOutboxBatch(10, t0);
    expect(initialDue.map(e => e.event_id)).toEqual(['evt-retry-1']);

    await markOutboxEventsRetry(['evt-retry-1'], 'Network timeout', t0);
    // Immediately after failure, event is in backoff window (5000ms)
    expect(await listPendingOutboxBatch(10, t0 + 1_000)).toHaveLength(0);
    // Once backoff elapses, it becomes eligible again
    const dueAfter = await listPendingOutboxBatch(10, t0 + 6_000);
    expect(dueAfter).toHaveLength(1);
    expect(dueAfter[0]!.retry_count).toBe(1);
    expect(dueAfter[0]!.last_error).toBe('Network timeout');

    const stats = await getOutboxStats();
    expect(stats).toEqual({ pending: 1, synced: 0, deadLetter: 0 });
  });

  it('triggers onReconnect debounced callback when NetInfo transitions from offline to online', async () => {
    vi.useFakeTimers();
    const onReconnect = vi.fn();

    const stop = startMobileNetworkMonitor({ onReconnect, debounceMs: 500 });
    await vi.advanceTimersByTimeAsync(10);

    // Go offline
    netInfoListeners.forEach(cb =>
      cb({ isConnected: false, isInternetReachable: false, type: 'none' })
    );
    expect(isEffectivelyOnline(useNetworkStatusStore.getState())).toBe(false);
    expect(onReconnect).not.toHaveBeenCalled();

    // Return online
    netInfoListeners.forEach(cb =>
      cb({ isConnected: true, isInternetReachable: true, type: 'wifi' })
    );
    expect(isEffectivelyOnline(useNetworkStatusStore.getState())).toBe(true);
    expect(onReconnect).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(500);
    expect(onReconnect).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does NOT delete Keystore token on transient SecureStore read errors and keeps legacy token if SecureStore write fails', async () => {
    secureStoreVault.set(SECURE_TOKEN_KEY, 'valid-token-kept');
    mockSecureGetItem.mockRejectedValueOnce(new Error('KEYSTORE_LOCKED_TRANSIENT'));

    await loadSecureToken();
    expect(mockSecureDeleteItem).not.toHaveBeenCalled();
    expect(secureStoreVault.get(SECURE_TOKEN_KEY)).toBe('valid-token-kept');

    // Legacy migration: if SecureStore write fails, legacy AsyncStorage apiToken must NOT be deleted
    secureStoreVault.clear();
    memStorage.set(
      'pos-settings-storage',
      JSON.stringify({
        state: {
          serverUrl: 'http://192.168.1.10:3000',
          deviceId: 'dev-legacy',
          apiToken: 'legacy-secret-123',
        },
        version: 0,
      })
    );
    mockSecureSetItem.mockRejectedValueOnce(new Error('KEYSTORE_WRITE_DENIED'));

    const token = await useSettingsStore.getState().hydrateSecureToken();
    expect(token).toBe('legacy-secret-123');
    expect(useSettingsStore.getState().securePersistWarning).toContain('المخزن الآمن');
  });

  it('configures expo-sqlite (~57.0.2) with enableFTS=true and useSQLCipher=false in app.json and package.json', () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const pkg = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['expo-sqlite']).toMatch(/^\^?~?57\./);

    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')) as {
      expo?: { plugins?: Array<string | [string, Record<string, unknown>]> };
    };
    const sqlitePlugin = appJson.expo?.plugins?.find(
      p => Array.isArray(p) && p[0] === 'expo-sqlite'
    ) as [string, Record<string, unknown>] | undefined;

    expect(sqlitePlugin).toBeDefined();
    expect(sqlitePlugin?.[1]).toEqual(
      expect.objectContaining({ enableFTS: true, useSQLCipher: false })
    );
  });
});
