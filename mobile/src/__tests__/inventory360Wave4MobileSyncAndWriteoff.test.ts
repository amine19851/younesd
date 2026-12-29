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
  findProductByBarcodeSqlite,
  findProductByPluSqlite,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  upsertCatalogProductsSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { useCatalogStore } from '../store/catalogStore';
import { resolveMobileScannedBarcode } from '../utils/scaleBarcode';
import { buildDamageWriteoffOutboxEvent } from '../utils/warehouseOps';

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
    getFirstAsync: async <T = Record<string, unknown>>(
      sql: string,
      params: SqlBindValue[] = []
    ) => {
      const stmt = rawDb.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(
      sql: string,
      params: SqlBindValue[] = []
    ) => {
      const stmt = rawDb.prepare(sql);
      return stmt.all(...params) as T[];
    },
    withExclusiveTransactionAsync: async fn => {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        await fn(driver);
        rawDb.exec('COMMIT');
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
  };
  return { driver, rawDb };
}

describe('INV-360-W4 Mobile: Merge Tombstone Protection, 13-Digit PLU & Damage Write-Off', () => {
  let rawDb: DatabaseSync | null = null;

  beforeEach(() => {
    asyncStore.clear();
    secureStore.clear();
    resetMobileDatabaseInitState();
    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    registerMobileDatabaseDriver(created.driver);
    useCatalogStore.getState().resetLocalCatalogState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetMobileDatabaseInitState();
    if (rawDb) {
      rawDb.close();
      rawDb = null;
    }
  });

  it('1. [INV-C5] deleteCatalogProductsSqlite protects surviving merged product IDs from tombstone barcode deletion', async () => {
    await upsertCatalogProductsSqlite([
      {
        id: 10,
        name: 'منتج هدف بعد الدمج',
        barcode: '61300010',
        additionalBarcodes: ['61300011'],
        sellPriceCents: 15000,
      },
      {
        id: 11,
        name: 'منتج قديم محذوف',
        barcode: '61300099',
        sellPriceCents: 15000,
      },
    ]);

    await deleteCatalogProductsSqlite(['11'], ['61300011', '61300099'], new Set(['10']));

    const survivorByPrimary = await findProductByBarcodeSqlite('61300010');
    const survivorByMergedAlt = await findProductByBarcodeSqlite('61300011');
    const deletedProd = await findProductByBarcodeSqlite('61300099');

    expect(survivorByPrimary?.id).toBe(10);
    expect(survivorByMergedAlt?.id).toBe(10);
    expect(deletedProd).toBeNull();
  });

  it('2. Extracts 5-digit PLU from 13-digit scale product barcode (20..29) in SQLite & RAM map, and honors scaleBarcodeType="price"', async () => {
    const product = {
      id: 42,
      name: 'جبن شيدار ميزان',
      barcode: '2100421000005',
      sellPriceCents: 100000, // 1000 DZD/kg
      unitType: 'kg',
      scaleBarcodeType: 'price' as const,
    };

    await upsertCatalogProductsSqlite([product]);
    const sqlPlu = await findProductByPluSqlite('00421');
    expect(sqlPlu?.id).toBe(42);

    useCatalogStore.getState().setProducts([product]);
    const resolved = resolveMobileScannedBarcode(
      '2100421005009', // prefix 21 normally weight, overridden to price by product.scaleBarcodeType='price' => 500 DZD => 0.5 kg
      useCatalogStore.getState().productsByBarcode
    );
    expect(resolved).not.toBeNull();
    expect(resolved?.product.id).toBe(42);
    expect(resolved?.isScale).toBe(true);
    expect(resolved?.totalPriceCents).toBe(50000);
    expect(resolved?.qty).toBe(0.5);
  });

  it('3. [INV-H4] buildDamageWriteoffOutboxEvent produces valid damage_writeoff outbox event and rejects invalid qty', () => {
    const ev = buildDamageWriteoffOutboxEvent({
      eventId: 'woff-123',
      productId: 77,
      barcode: '61377777',
      productName: 'ياغورت منتهي',
      location: 'warehouse',
      baseUnitsQty: 3.5,
      batchNumber: 'LOT-EXP-1',
      expiryDate: '2025-02-01',
      reason: 'انتهاء الصلاحية',
    });

    expect(ev.entityType).toBe('damage_writeoff');
    expect(ev.entityId).toBe('61377777');
    expect(ev.action).toBe('INSERT');
    expect(ev.payload).toEqual(
      expect.objectContaining({
        productId: 77,
        barcode: '61377777',
        location: 'warehouse',
        baseUnitsQty: 3.5,
        batchNumber: 'LOT-EXP-1',
        expiryDate: '2025-02-01',
      })
    );

    expect(() =>
      buildDamageWriteoffOutboxEvent({
        eventId: 'woff-bad',
        barcode: '61377777',
        location: 'shop',
        baseUnitsQty: 0,
      })
    ).toThrow();
  });
});
