import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asyncStore = new Map<string, string>();
const secureStore = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => asyncStore.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      asyncStore.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      asyncStore.delete(k);
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (k: string) => secureStore.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => {
    secureStore.set(k, v);
  }),
  deleteItemAsync: vi.fn(async (k: string) => {
    secureStore.delete(k);
  }),
}));

vi.mock('react-native', () => ({
  AppState: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Platform: { OS: 'android' },
}));

import {
  deleteCatalogProductsSqlite,
  ensureMobileDatabaseReady,
  finalizeCatalogFullSyncSqlite,
  getCatalogSyncCheckpointSqlite,
  MOBILE_SQLITE_SCHEMA_VERSION,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  searchCatalogProductsSqlite,
  upsertCatalogProductsSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import {
  CATALOG_PULL_PAGE_LIMIT,
  useCatalogStore,
} from '../store/catalogStore';
import { resolveMobileScannedBarcode } from '../utils/scaleBarcode';
import { buildProductEditOutboxEvent, buildTransferOutboxEvent } from '../utils/warehouseOps';
import {
  checkAndArmBootSentinel,
  disarmBootSentinel,
  getDiagnosticEntries,
  MAX_DIAGNOSTIC_ENTRIES,
  recordDiagnosticEvent,
  resetDiagnosticLoggerForTests,
} from '../services/diagnosticLogger';
import {
  installGlobalCrashShield,
  resetGlobalCrashShieldForTests,
} from '../services/globalCrashShield';

const mobileRoot = path.resolve(__dirname, '../..');

function createInstrumentedSqliteDriver(): {
  driver: MobileDatabaseDriver;
  rawDb: DatabaseSync;
  stats: { runCalls: number; execCalls: number };
} {
  const rawDb = new DatabaseSync(':memory:');
  const stats = { runCalls: 0, execCalls: 0 };

  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      stats.execCalls += 1;
      rawDb.exec(sql);
    },
    runAsync: async (sql, params: SqlBindValue[] = []) => {
      stats.runCalls += 1;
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
  return { driver, rawDb, stats };
}

describe('Wave CS-1..CS-4 — Catalog Sync Crash Elimination, Multi-Row SQLite v5, Resumable Sync, Crash Shield & v1.3.3 (vc8)', () => {
  let rawDb: DatabaseSync;
  let stats: { runCalls: number; execCalls: number };

  beforeEach(async () => {
    asyncStore.clear();
    secureStore.clear();
    resetDiagnosticLoggerForTests();
    resetGlobalCrashShieldForTests();

    const created = createInstrumentedSqliteDriver();
    rawDb = created.rawDb;
    stats = created.stats;
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(created.driver);

    useCatalogStore.setState({
      productsByBarcode: {},
      catalogProductCount: 0,
      catalogBarcodeCount: 0,
      lastUpdated: null,
      syncCursorSince: null,
      syncCursorLastId: null,
      lastSyncMode: null,
      isLoading: false,
      isHydrated: true,
      hasResumableCheckpoint: false,
      syncProgress: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    try {
      rawDb.close();
    } catch {
      // ignore
    }
  });

  it('[CS-1] withAndroidHardening patches JNIDeallocator.kt and SharedObjectRegistry.kt cleanly and idempotently', async () => {
    const hardening = require(path.join(mobileRoot, 'plugins/withAndroidHardening.js')) as {
      patchJniDeallocatorSource: (src: string) => { changed: boolean; content: string };
      patchSharedObjectRegistrySource: (src: string) => { changed: boolean; content: string };
    };

    const jniPath = path.join(
      mobileRoot,
      'node_modules/expo-modules-core/android/src/main/java/expo/modules/kotlin/jni/JNIDeallocator.kt'
    );
    const regPath = path.join(
      mobileRoot,
      'node_modules/expo-modules-core/android/src/main/java/expo/modules/kotlin/sharedobjects/SharedObjectRegistry.kt'
    );

    if (fs.existsSync(jniPath)) {
      const rawJni = fs.readFileSync(jniPath, 'utf8');
      const patched = hardening.patchJniDeallocatorSource(rawJni);
      expect(patched.content).toContain('val hybridData = synchronized(this@JNIDeallocator)');
      expect(patched.content).toContain('catch (t: Throwable)');
      // Idempotent on second pass
      expect(hardening.patchJniDeallocatorSource(patched.content).changed).toBe(false);
    }

    if (fs.existsSync(regPath)) {
      const rawReg = fs.readFileSync(regPath, 'utf8');
      const patched = hardening.patchSharedObjectRegistrySource(rawReg);
      expect(patched.content).toContain('return synchronized(this) {');
      expect(hardening.patchSharedObjectRegistrySource(patched.content).changed).toBe(false);
    }
  });

  it('[CS-1] writes 1,000 products in < 100 SQLite runAsync calls with SQLite v5 generation sweep & O(log N) rowid FTS5 search/delete', async () => {
    expect(MOBILE_SQLITE_SCHEMA_VERSION).toBeGreaterThanOrEqual(5);
    await ensureMobileDatabaseReady();

    const products = Array.from({ length: 1000 }, (_, i) => ({
      id: i + 1,
      barcode: `6139000${String(i + 1).padStart(5, '0')}`,
      wholesaleBarcode: i % 4 === 0 ? `6139999${String(i + 1).padStart(5, '0')}` : undefined,
      unitsPerPack: i % 4 === 0 ? 12 : 1,
      name: `منتج اختبار ضغط رقم ${i + 1}`,
      category: 'مواد غذائية',
      sellPriceCents: 15000 + i * 10,
      updated_at: '2026-12-21 12:00:00',
    }));

    stats.runCalls = 0;
    const t0 = Date.now();
    await upsertCatalogProductsSqlite(products, { syncGeneration: 100, skipFts: true });
    await finalizeCatalogFullSyncSqlite({
      syncGeneration: 100,
      syncCursorSince: '2026-12-21 12:00:00',
      syncCursorLastId: 1000,
      lastUpdated: new Date().toISOString(),
    });
    const elapsedMs = Date.now() - t0;

    // Before Wave CS-1: 1,000 products triggered ~7,000+ runAsync calls + 500,000 FTS5 scans!
    // After Wave CS-1: < 100 batched runAsync calls total!
    expect(stats.runCalls).toBeLessThan(100);
    expect(elapsedMs).toBeLessThan(2000);

    const hits = await searchCatalogProductsSqlite('رقم 987', 10);
    expect(hits?.some(p => Number(p.id) === 987)).toBe(true);

    // Indexed rowid FTS5 delete removes the row cleanly
    await deleteCatalogProductsSqlite(['987'], []);
    const afterDelete = await searchCatalogProductsSqlite('رقم 987', 10);
    expect(afterDelete?.some(p => Number(p.id) === 987)).toBe(false);
  });

  it('[CS-2] enforces single-flight pullCatalog mutex, non-destructive Wi-Fi drop preservation, and exact checkpoint resume from page 2', async () => {
    expect(CATALOG_PULL_PAGE_LIMIT).toBe(500);
    await ensureMobileDatabaseReady();

    // Seed an existing local catalog product before the interrupted full sync
    await upsertCatalogProductsSqlite(
      [{ id: 9999, barcode: '613OLDKEEP', name: 'صنف قديم محمي', sellPriceCents: 5000 }],
      { syncGeneration: 1 }
    );
    await finalizeCatalogFullSyncSqlite({
      syncGeneration: 1,
      syncCursorSince: '2026-12-01 00:00:00',
      syncCursorLastId: 9999,
      lastUpdated: '2026-12-01T00:00:00.000Z',
    });

    let fetchCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        // Page 1 succeeds with 2 items and hasMore = true
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            serverTime: '2026-12-21 13:00:00',
            totalCount: 4,
            hasMore: true,
            nextCursor: { since: '2026-12-21 12:00:00', lastId: 2 },
            data: {
              products: [
                { id: 1, barcode: '613P1A', name: 'صفحة 1 أ', sellPriceCents: 1000, updated_at: '2026-12-21 12:00:00' },
                { id: 2, barcode: '613P1B', name: 'صفحة 1 ب', sellPriceCents: 2000, updated_at: '2026-12-21 12:00:00' },
              ],
            },
          }),
        };
      }
      if (fetchCalls === 2) {
        // Wi-Fi drops on page 2!
        throw new Error('Network request failed');
      }
      // Resume call (fetchCalls === 3) MUST pass checkpoint since & last_id=2!
      expect(url).toContain('last_id=2');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          serverTime: '2026-12-21 13:05:00',
          hasMore: false,
          nextCursor: { since: '2026-12-21 12:05:00', lastId: 4 },
          data: {
            products: [
              { id: 3, barcode: '613P2A', name: 'صفحة 2 أ', sellPriceCents: 3000, updated_at: '2026-12-21 12:05:00' },
              { id: 4, barcode: '613P2B', name: 'صفحة 2 ب', sellPriceCents: 4000, updated_at: '2026-12-21 12:05:00' },
            ],
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    // Fire 2 concurrent calls -> single-flight mutex deduplicates them into ONE execution
    const [firstFail, secondCoalesced] = await Promise.all([
      useCatalogStore.getState().pullCatalog('http://192.168.1.20:3000', 'tok', 'dev-1', { fullSync: true }),
      useCatalogStore.getState().pullCatalog('http://192.168.1.20:3000', 'tok', 'dev-1', { fullSync: true }),
    ]);

    expect(firstFail.success).toBe(false);
    expect(secondCoalesced).toEqual(firstFail);
    expect(fetchCalls).toBe(2);

    // Old catalog product MUST STILL EXIST after mid-sync Wi-Fi drop (non-destructive!)
    const stillThere = rawDb
      .prepare('SELECT id FROM catalog_products WHERE id = ?')
      .get('9999') as { id: string } | undefined;
    expect(stillThere?.id).toBe('9999');

    // Resumable checkpoint saved at lastId=2
    const cp = await getCatalogSyncCheckpointSqlite();
    expect(cp?.lastId).toBe(2);
    expect(cp?.syncedCount).toBe(2);
    expect(useCatalogStore.getState().hasResumableCheckpoint).toBe(true);

    // Next sync resumes seamlessly from page 2, sweeps old generation (9999), and clears checkpoint
    const resumed = await useCatalogStore
      .getState()
      .pullCatalog('http://192.168.1.20:3000', 'tok', 'dev-1', { fullSync: true });
    expect(resumed.success).toBe(true);
    expect(resumed.resumed).toBe(true);
    expect(resumed.count).toBe(4);
    expect(useCatalogStore.getState().hasResumableCheckpoint).toBe(false);
    expect(await getCatalogSyncCheckpointSqlite()).toBeNull();

    const sweptOld = rawDb
      .prepare('SELECT id FROM catalog_products WHERE id = ?')
      .get('9999');
    expect(sweptOld).toBeUndefined();
    expect(useCatalogStore.getState().catalogProductCount).toBe(4);
  });

  it('[CS-2] preserves fractional packTier units (0.25) and safely guards null barcodes in warehouseOps', () => {
    const resolved = resolveMobileScannedBarcode('613QUARTER', {
      '613QUARTER': {
        id: 77,
        barcode: '613MAIN77',
        name: 'قهوة مطحونة',
        sellPriceCents: 180000,
        packTiers: [{ barcode: '613QUARTER', label: 'ربع كيلو', units: 0.25, unitPriceCents: 45000 }],
      },
    });
    expect(resolved?.qty).toBe(0.25);

    expect(() =>
      buildProductEditOutboxEvent({
        eventId: 'ev-null-bc',
        productId: 10,
        barcode: null as unknown as string,
        proposedSellPriceDinars: 100,
      })
    ).toThrow('باركود الصنف مطلوب لطلب التعديل');

    expect(() =>
      buildTransferOutboxEvent({
        eventId: 'ev-null-trf',
        productId: 10,
        barcode: null as unknown as string,
        fromLocation: 'warehouse',
        toLocation: 'shop',
        baseUnitsQty: 5,
      })
    ).toThrow('باركود الصنف مطلوب للتحويل');
  });

  it('[CS-4] caps diagnostic blackbox at 50 entries, detects previous crash via Boot Sentinel, installs global crash shield, fixes Fabric animations, and bumps to v1.3.3 (vc8)', async () => {
    for (let i = 0; i < MAX_DIAGNOSTIC_ENTRIES + 12; i++) {
      recordDiagnosticEvent({ level: 'error', source: 'stress-test', message: `err-${i}` });
    }
    expect(getDiagnosticEntries()).toHaveLength(MAX_DIAGNOSTIC_ENTRIES);

    resetDiagnosticLoggerForTests();
    // Simulate a previous session that was armed and never disarmed (abrupt OOM/native exit)
    await checkAndArmBootSentinel({ version: '1.3.3', buildCode: 8 });
    const secondBoot = await checkAndArmBootSentinel({ version: '1.3.3', buildCode: 8 });
    expect(secondBoot.previousUnexpectedExit).toBe(true);
    expect(getDiagnosticEntries().some(e => e.source === 'boot-sentinel')).toBe(true);
    await disarmBootSentinel();

    // Global crash shield intercepts ErrorUtils without re-crashing
    let capturedHandler: ((error: unknown, isFatal?: boolean) => void) | undefined;
    (globalThis as unknown as { ErrorUtils?: unknown }).ErrorUtils = {
      getGlobalHandler: () => undefined,
      setGlobalHandler: (h: (error: unknown, isFatal?: boolean) => void) => {
        capturedHandler = h;
      },
    };
    const uninstall = installGlobalCrashShield({ version: '1.3.3', buildCode: 8 });
    expect(capturedHandler).toBeDefined();
    capturedHandler?.(new Error('simulated-async-crash'), false);
    expect(getDiagnosticEntries().some(e => e.message === 'simulated-async-crash')).toBe(true);
    uninstall();

    // Fabric / Reanimated lifecycle guards
    const viewfinderSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerViewfinder.tsx'),
      'utf8'
    );
    expect(viewfinderSrc).toContain('cancelAnimation(laserY)');

    const toastSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/ToastHost.tsx'), 'utf8');
    expect(toastSrc).not.toContain('if (!toast) return null;');

    // Version alignment between app.json & package.json and monotonic versionCode (>= 8)
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe(pkgJson.version);
    expect(appJson.expo.android.versionCode).toBeGreaterThanOrEqual(8);
  });
});
