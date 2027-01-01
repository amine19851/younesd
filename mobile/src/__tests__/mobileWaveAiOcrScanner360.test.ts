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

import {
  MOBILE_SQLITE_SCHEMA_VERSION,
  clearOcrQueueSqlite,
  deleteOcrQueueItemSqlite,
  loadOcrQueueFromSqlite,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  updateOcrQueueErrorSqlite,
  upsertOcrQueueItemSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { useOcrQueueStore } from '../store/ocrQueueStore';
import { useSettingsStore } from '../store/settingsStore';
import { sendPhoneOcrInvoice } from '../services/syncService';
import {
  isExternalMediaFileRef,
  registerMediaFileSystemForTests,
  resolveMediaPayloadBase64,
} from '../utils/mediaFileStore';
import { resolveMobileScannedBarcode } from '../utils/scaleBarcode';

function createNodeSqliteDriver(db: DatabaseSync): MobileDatabaseDriver {
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      db.exec(sql);
    },
    runAsync: async (sql, params: SqlBindValue[] = []) => {
      const info = db.prepare(sql).run(...params);
      return { changes: Number(info.changes), lastInsertRowId: Number(info.lastInsertRowid) };
    },
    getFirstAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      return db.prepare(sql).all(...params) as T[];
    },
    withExclusiveTransactionAsync: async task => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const res = await task(driver);
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return driver;
}

const mobileRoot = path.resolve(__dirname, '../..');

describe('Wave 5 (MOBILE-SCAN-OCR-360) — Pack Tiers, UPC/GS1, Multi-Page Offload & v1.5.1', () => {
  let rawDb: DatabaseSync;
  const virtualFs = new Map<string, string>();

  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    virtualFs.clear();
    rawDb = new DatabaseSync(':memory:');
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(createNodeSqliteDriver(rawDb));
    registerMediaFileSystemForTests({
      documentDirectory: 'file:///mock-doc/',
      EncodingType: { Base64: 'base64' },
      makeDirectoryAsync: async () => {},
      writeAsStringAsync: async (uri, content) => {
        virtualFs.set(uri, content);
      },
      readAsStringAsync: async uri => {
        const hit = virtualFs.get(uri);
        if (hit === undefined) throw new Error('ENOENT');
        return hit;
      },
      deleteAsync: async uri => {
        virtualFs.delete(uri);
      },
    });
    useOcrQueueStore.setState({ pendingDrafts: [] });
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-w5-mobile',
      deviceId: 'dev-w5-phone',
      authError: null,
      epochMismatch: null,
    });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    registerMediaFileSystemForTests(undefined);
    registerMobileDatabaseDriver(null);
    resetMobileDatabaseInitState();
    rawDb.close();
    vi.unstubAllGlobals();
  });

  it('1. Computes packTiers totalPriceCents = unitPriceCents * units and supports symmetric UPC-A <-> EAN-13 + GS1-128', () => {
    const prodWater = {
      id: 501,
      barcode: '012345678905',
      name: 'ماء معدني 1.5 لتر',
      sellPriceCents: 4000,
      packTiers: [{ barcode: '61380006', label: 'ربطة 6', units: 6, unitPriceCents: 3800 }],
    };
    const prodMilk = {
      id: 502,
      barcode: '0613000123456',
      name: 'حليب كانديا 1 لتر',
      sellPriceCents: 13000,
    };
    const map = {
      '012345678905': prodWater,
      '61380006': prodWater,
      '0613000123456': prodMilk,
    };

    // Pack tier: 6 units * 3800 cents/unit = 22800 cents (228 DZD)
    const packRes = resolveMobileScannedBarcode('61380006', map);
    expect(packRes?.qty).toBe(6);
    expect(packRes?.totalPriceCents).toBe(22800);

    // Symmetric UPC-A (12) <-> EAN-13 (0+12)
    const ean13Match = resolveMobileScannedBarcode('0012345678905', map);
    expect(ean13Match?.product.id).toBe(501);

    const upc12Match = resolveMobileScannedBarcode('613000123456', map);
    expect(upc12Match?.product.id).toBe(502);

    // GS1-128 parenthesized with AI (01) GTIN-14 + AI (30) count 12
    const gs1Match = resolveMobileScannedBarcode('(01)00613000123456(17)271231(30)12', map);
    expect(gs1Match?.product.id).toBe(502);
    expect(gs1Match?.qty).toBe(12);
  });

  it('2. Offloads each multi-page OCR image to disk as compact file-ref:// pointers, cleans up files, and persists retryCount/permanentFailed in SQLite v6', async () => {
    expect(MOBILE_SQLITE_SCHEMA_VERSION).toBe(6);
    const bigPage1 = 'A'.repeat(6000);
    const bigPage2 = 'B'.repeat(6000);

    await upsertOcrQueueItemSqlite({
      id: 'ocr-multi-1',
      idempotencyKey: 'idem-multi-1',
      mode: 'image',
      imageBase64: bigPage1,
      imagesBase64: [bigPage1, bigPage2],
      mimeType: 'image/jpeg',
      createdAt: 1700000000000,
    });

    // Both pages offloaded to virtual native filesystem
    expect(virtualFs.size).toBe(2);

    const rows = await loadOcrQueueFromSqlite();
    expect(rows).toHaveLength(1);
    const stored = rows![0]!;
    expect(isExternalMediaFileRef(stored.image_base64)).toBe(true);
    expect(stored.images_json).toBeTruthy();
    const refs = JSON.parse(stored.images_json!) as string[];
    expect(refs).toHaveLength(2);
    expect(refs.every(r => isExternalMediaFileRef(r))).toBe(true);

    // Verify files resolve back to original payloads just-in-time for upload
    expect(await resolveMediaPayloadBase64(refs[0])).toBe(bigPage1);
    expect(await resolveMediaPayloadBase64(refs[1])).toBe(bigPage2);

    // Persist retryCount + permanentFailed and verify hydration across app restart
    await updateOcrQueueErrorSqlite('ocr-multi-1', 'فشل دائم 400', {
      retryCount: 3,
      permanentFailed: true,
    });
    useOcrQueueStore.setState({ pendingDrafts: [] });
    await useOcrQueueStore.getState().hydrateFromSqlite();

    const hydrated = useOcrQueueStore.getState().pendingDrafts[0];
    expect(hydrated?.id).toBe('ocr-multi-1');
    expect(hydrated?.imagesBase64).toHaveLength(2);
    expect(hydrated?.retryCount).toBe(3);
    expect(hydrated?.permanentFailed).toBe(true);

    // Deleting the draft cleans up ALL offloaded page files from disk
    await deleteOcrQueueItemSqlite('ocr-multi-1');
    expect(virtualFs.size).toBe(0);

    // Also verify clearOcrQueueSqlite cleans up multi-page files
    await upsertOcrQueueItemSqlite({
      id: 'ocr-multi-2',
      idempotencyKey: 'idem-multi-2',
      mode: 'image',
      imagesBase64: [bigPage1, bigPage2],
      mimeType: 'image/jpeg',
      createdAt: 1700000000001,
    });
    expect(virtualFs.size).toBe(2);
    await clearOcrQueueSqlite();
    expect(virtualFs.size).toBe(0);
  });

  it('3. Deduplicates multi-page sendPhoneOcrInvoice payload (omits duplicate imageBase64) and verifies Wave 5 scanner/OCR source guards & v1.5.1 (vc13)', async () => {
    let sentBody: Record<string, unknown> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            draftId: 808,
            items: { meta: { supplierName: 'مورد' }, products: [] },
          }),
        };
      })
    );

    const res = await sendPhoneOcrInvoice({
      images: [
        { image: 'PAGE1', mimeType: 'image/jpeg' },
        { image: 'PAGE2', mimeType: 'image/jpeg' },
      ],
    });
    expect(res.ok).toBe(true);
    expect(Array.isArray(sentBody.images)).toBe(true);
    expect(sentBody.imageBase64).toBeUndefined();

    const viewfinderSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerViewfinder.tsx'),
      'utf8'
    );
    expect(viewfinderSrc).toContain('autofocus="on"');
    expect(viewfinderSrc).toContain('isBarcodeWithinActiveRoi');

    const indexSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/index.tsx'), 'utf8');
    expect(indexSrc).toContain('lastSameFrameSeenAtRef');

    const warehouseSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/warehouse.tsx'), 'utf8');
    expect(warehouseSrc).toContain('idleTimeoutMs: 60_000');
    expect(warehouseSrc).toContain('isPairingQrString');
    expect(warehouseSrc).toContain('handleAddTransferCodeContinuous');

    const ocrSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/ocr.tsx'), 'utf8');
    expect(ocrSrc).toContain('allowsMultipleSelection');
    expect(ocrSrc).toContain('selectionLimit');

    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe('1.5.1');
    expect(appJson.expo.android.versionCode).toBe(13);
    expect(pkgJson.version).toBe('1.5.1');
  });
});
