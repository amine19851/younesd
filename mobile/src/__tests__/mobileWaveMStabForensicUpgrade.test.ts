import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const asyncStore = new Map<string, string>();
const secureStore = new Map<string, string>();
const fakeFsFiles = new Map<string, string>();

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

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///mock-doc/',
  EncodingType: { Base64: 'base64' },
  makeDirectoryAsync: vi.fn(async () => {}),
  writeAsStringAsync: vi.fn(async (uri: string, contents: string) => {
    fakeFsFiles.set(uri, contents);
  }),
  readAsStringAsync: vi.fn(async (uri: string) => {
    const val = fakeFsFiles.get(uri);
    if (val === undefined) throw new Error('ENOENT');
    return val;
  }),
  deleteAsync: vi.fn(async (uri: string) => {
    fakeFsFiles.delete(uri);
  }),
}));

import {
  ensureMobileDatabaseReady,
  findProductByBarcodeSqlite,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  searchCatalogProductsSqlite,
  upsertCatalogProductsSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import {
  clearCrashBlackbox,
  getCrashBlackboxEntries,
  hydrateCrashBlackbox,
  installGlobalCrashShield,
  recordCrashBlackboxEvent,
  resetCrashBlackboxForTests,
} from '../services/crashBlackbox';
import { useInventoryStore } from '../store/inventoryStore';
import {
  deleteOffloadedMediaFile,
  isExternalMediaFileRef,
  offloadBase64ToMediaFile,
  resolveMediaPayloadBase64,
} from '../utils/mediaFileStore';

const mobileRoot = path.resolve(__dirname, '../..');

function createSerializedProbeDriver(): {
  driver: MobileDatabaseDriver;
  rawDb: DatabaseSync;
  getMaxConcurrentOps: () => number;
} {
  const rawDb = new DatabaseSync(':memory:');
  let inFlight = 0;
  let maxConcurrent = 0;

  const track = async <T>(fn: () => Promise<T>): Promise<T> => {
    inFlight += 1;
    if (inFlight > maxConcurrent) maxConcurrent = inFlight;
    try {
      await new Promise(resolve => setTimeout(resolve, 4));
      return await fn();
    } finally {
      inFlight -= 1;
    }
  };

  const txInner: MobileDatabaseDriver = {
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
      return (stmt.get(...params) as T | undefined) ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const stmt = rawDb.prepare(sql);
      return stmt.all(...params) as T[];
    },
    withExclusiveTransactionAsync: async <T>(task: (tx: MobileDatabaseDriver) => Promise<T>) =>
      task(txInner),
    closeAsync: async () => {
      rawDb.close();
    },
  };

  const driver: MobileDatabaseDriver = {
    execAsync: sql => track(() => txInner.execAsync(sql)),
    runAsync: (sql, params) => track(() => txInner.runAsync(sql, params)),
    getFirstAsync: (sql, params) => track(() => txInner.getFirstAsync(sql, params)),
    getAllAsync: (sql, params) => track(() => txInner.getAllAsync(sql, params)),
    withExclusiveTransactionAsync: <T>(task: (tx: MobileDatabaseDriver) => Promise<T>) =>
      track(async () => {
        rawDb.exec('BEGIN IMMEDIATE');
        try {
          const res = await task(txInner);
          rawDb.exec('COMMIT');
          return res;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
      }),
    closeAsync: () => track(() => txInner.closeAsync()),
  };

  return { driver, rawDb, getMaxConcurrentOps: () => maxConcurrent };
}

describe('Waves M-STAB-1..M-PRO-4 — Forensic Crash Elimination & World-Class Hardening (v1.4.0 vc8)', () => {
  let rawDb: DatabaseSync | null = null;

  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    fakeFsFiles.clear();
    resetCrashBlackboxForTests();
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(null);
  });

  afterEach(() => {
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    if (rawDb) {
      try {
        rawDb.close();
      } catch {
        // ignore
      }
      rawDb = null;
    }
    vi.restoreAllMocks();
  });

  it('[M-STAB-1] disables reactCompiler, purges unused @expo/ui & expo-glass-effect, and eliminates Reanimated/Worklets imports from UI components', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));

    expect(appJson.expo.experiments.reactCompiler).toBe(false);
    expect(appJson.expo.version).toBe('1.4.0');
    expect(pkgJson.version).toBe('1.4.0');
    expect(appJson.expo.android.versionCode).toBe(8);

    expect(pkgJson.dependencies['@expo/ui']).toBeUndefined();
    expect(pkgJson.dependencies['expo-glass-effect']).toBeUndefined();

    const hardenedUiFiles = [
      'src/ui/BottomSheet.tsx',
      'src/ui/ToastHost.tsx',
      'src/ui/AppButton.tsx',
      'src/ui/SkeletonBlock.tsx',
      'src/components/animated-icon.tsx',
      'src/components/scanner/ScannerViewfinder.tsx',
    ];
    for (const rel of hardenedUiFiles) {
      const src = fs.readFileSync(path.join(mobileRoot, rel), 'utf8');
      expect(src, `${rel} must not import react-native-reanimated`).not.toContain(
        'react-native-reanimated'
      );
      expect(src, `${rel} must not use runOnJS worklet bridges`).not.toContain('runOnJS');
    }

    const sheetSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/BottomSheet.tsx'), 'utf8');
    expect(sheetSrc).not.toContain('GestureHandlerRootView');
    expect(sheetSrc).toContain('PanResponder.create');
  });

  it('[M-STAB-2] enforces global Camera2 mutual-exclusion lease, thermal idle standby, and HID wedge support', () => {
    const camHookSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/hooks/useActiveCamera.ts'),
      'utf8'
    );
    expect(camHookSrc).toContain('tryAcquireCameraLease');
    expect(camHookSrc).toContain('releaseCameraLease');
    expect(camHookSrc).toContain('CAMERA_HANDOFF_COOLDOWN_MS');

    const indexSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/index.tsx'), 'utf8');
    expect(indexSrc).toContain('idleStandby');
    expect(indexSrc).toContain('CAMERA_CAPTURE_TIMEOUT');
    expect(indexSrc).toContain('HardwareScannerWedge');
  });

  it('[M-STAB-3] serializes concurrent getFirstAsync/getAllAsync alongside exclusive multi-row batched catalog transactions (zero JSI overlap)', async () => {
    const probe = createSerializedProbeDriver();
    rawDb = probe.rawDb;
    registerMobileDatabaseDriver(probe.driver);

    const driver = await ensureMobileDatabaseReady();
    expect(driver).not.toBeNull();

    // Generate 130 products across 3 batched chunks (50 + 50 + 30)
    const products = Array.from({ length: 130 }, (_, idx) => ({
      id: idx + 1,
      barcode: `613888000${String(idx).padStart(4, '0')}`,
      wholesaleBarcode: `613999000${String(idx).padStart(4, '0')}`,
      name: `منتج صناعي رقم ${idx + 1}`,
      category: 'مواد غذائية',
      sellPriceCents: 15000 + idx * 100,
    }));

    // Fire batched write concurrently with multiple getFirstAsync / getAllAsync reads
    const [, p0, searchRows] = await Promise.all([
      upsertCatalogProductsSqlite(products, { replaceAll: true }),
      findProductByBarcodeSqlite('6138880000125'),
      searchCatalogProductsSqlite('صناعي', 10),
    ]);

    // Proof that withSerializedDriverTx never allowed a read to overlap an active exclusive transaction!
    expect(probe.getMaxConcurrentOps()).toBe(1);
    expect(p0?.name).toBe('منتج صناعي رقم 126');
    expect(searchRows.length).toBe(10);

    // Also verify inventoryStore skips serializing huge scannedItems into AsyncStorage when SQLite is active
    useInventoryStore.getState().addItem('6138880000001', 5);
    await new Promise(resolve => setTimeout(resolve, 35));
    const persistedInv = asyncStore.get('pos-inventory-storage') || '';
    expect(persistedInv).not.toContain('6138880000001');
  });

  it('[M-STAB-3] offloads >4KB Base64 media onto native file URIs (<200B SQLite pointer) and resolves + deletes cleanly after sync', async () => {
    const bigPayload = `data:image/jpeg;base64,${'Q'.repeat(16_384)}`;
    const ref = await offloadBase64ToMediaFile(bigPayload, 'ocr-draft-99');

    expect(isExternalMediaFileRef(ref)).toBe(true);
    expect(ref!.length).toBeLessThan(200);
    expect(fakeFsFiles.size).toBe(1);

    const restored = await resolveMediaPayloadBase64(ref);
    expect(restored).toBe(bigPayload);

    await deleteOffloadedMediaFile(ref);
    expect(fakeFsFiles.size).toBe(0);
  });

  it('[M-PRO-4] captures uncaught ErrorUtils exceptions into persistent SQLite crashBlackbox without terminating the process', async () => {
    const probe = createSerializedProbeDriver();
    rawDb = probe.rawDb;
    registerMobileDatabaseDriver(probe.driver);
    await ensureMobileDatabaseReady();

    let capturedHandler: ((err: unknown, isFatal?: boolean) => void) | undefined;
    const g = globalThis as unknown as {
      ErrorUtils?: {
        getGlobalHandler: () => undefined;
        setGlobalHandler: (fn: (err: unknown, isFatal?: boolean) => void) => void;
      };
      __DEV__?: boolean;
    };
    const prevErrorUtils = g.ErrorUtils;
    const prevDev = g.__DEV__;
    g.__DEV__ = false;
    g.ErrorUtils = {
      getGlobalHandler: () => undefined,
      setGlobalHandler: fn => {
        capturedHandler = fn;
      },
    };

    try {
      installGlobalCrashShield();
      expect(typeof capturedHandler).toBe('function');

      capturedHandler?.(new Error('Simulated background timer failure'), true);
      recordCrashBlackboxEvent({
        level: 'warn',
        source: 'Camera2Guard',
        message: 'Recovered from slow HAL release',
      });

      await new Promise(resolve => setTimeout(resolve, 35));
      expect(getCrashBlackboxEntries()).toHaveLength(2);

      // Simulate cold restart and re-hydrate from SQLite sync_meta
      resetCrashBlackboxForTests();
      expect(getCrashBlackboxEntries()).toHaveLength(0);
      const hydrated = await hydrateCrashBlackbox();
      expect(hydrated).toHaveLength(2);
      expect(hydrated[1]?.message).toContain('Simulated background timer failure');

      await clearCrashBlackbox();
      expect(getCrashBlackboxEntries()).toHaveLength(0);
    } finally {
      g.ErrorUtils = prevErrorUtils;
      g.__DEV__ = prevDev;
    }
  });
});
