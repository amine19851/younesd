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

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: vi.fn(async () => ({
      isConnected: true,
      isInternetReachable: true,
      type: 'wifi',
    })),
    addEventListener: vi.fn(() => () => {}),
  },
}));

import {
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  runMobileSqliteMigrations,
  MOBILE_SQLITE_SCHEMA_VERSION,
  upsertCatalogProductsSqlite,
  searchCatalogProductsSqlite,
  enqueueOutboxEvent,
  listPendingOutboxBatch,
  markOutboxEventsRetry,
  markOutboxEventsSynced,
  getOutboxStats,
  savePoCacheSqlite,
  loadPoCacheSqlite,
  saveExpiringBatchesCacheSqlite,
  loadExpiringBatchesCacheSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import {
  useCatalogStore,
  CATALOG_META_STORAGE_KEY,
  CATALOG_SHARD_KEY_PREFIX,
} from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems } from '../services/syncService';
import {
  resolveWarehouseScanToBaseUnits,
  buildReceivingOutboxEvent,
  buildTransferOutboxEvent,
  buildProductEditOutboxEvent,
  filterExpiringBatchesLocal,
  addDaysToYmd,
  addMonthsToYmd,
  classifyExpiryUrgency,
} from '../utils/warehouseOps';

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

describe('Mobile Wave M2-B — SQLite v3, Outbox Hardening, Warehouse Ops, FEFO & Packaging', () => {
  let rawDb: DatabaseSync;

  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();

    const created = createNodeSqliteTestDriver();
    rawDb = created.rawDb;
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(created.driver);
    await runMobileSqliteMigrations(created.driver);

    useCatalogStore.setState({
      productsByBarcode: {},
      catalogProductCount: 0,
      catalogBarcodeCount: 0,
      lastUpdated: null,
      syncCursorSince: null,
      lastSyncMode: null,
      isLoading: false,
    });
    useInventoryStore.setState({
      scannedItems: [],
      sessions: [],
      activeSessionId: null,
      ghostItems: [],
      lastUndoSnapshot: null,
      scanInputMode: 'accumulate',
    });
    useSettingsStore.setState({
      serverUrl: null,
      apiToken: null,
      deviceId: null,
      scaleConfig: null,
      isHydrated: true,
      securePersistWarning: null,
      authError: null,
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

  it('1. Safely upgrades legacy SQLite v2 DB to v3, creates M2 cache tables, and rebuilds FTS5 to index wholesale/additional/pack barcodes', async () => {
    expect(MOBILE_SQLITE_SCHEMA_VERSION).toBeGreaterThanOrEqual(3);

    // Build an explicit v2 database where FTS5 only indexed primary barcode
    const legacySetup = createNodeSqliteTestDriver();
    const lDb = legacySetup.rawDb;
    lDb.exec(`
      CREATE TABLE catalog_products (
        id TEXT PRIMARY KEY NOT NULL, barcode TEXT, wholesale_barcode TEXT,
        units_per_pack REAL NOT NULL DEFAULT 1, name TEXT NOT NULL, category TEXT,
        sell_price_cents INTEGER NOT NULL DEFAULT 0, wholesale_price_cents INTEGER NOT NULL DEFAULT 0,
        unit_type TEXT, shop_stock REAL, warehouse_stock REAL, updated_at TEXT, raw_json TEXT NOT NULL
      );
      CREATE TABLE catalog_barcodes (
        barcode TEXT PRIMARY KEY NOT NULL, product_id TEXT NOT NULL, kind TEXT NOT NULL,
        label TEXT, units REAL NOT NULL DEFAULT 1, unit_price_cents INTEGER
      );
      CREATE VIRTUAL TABLE catalog_products_fts USING fts5(
        product_id UNINDEXED, name, category, barcode, tokenize='unicode61 remove_diacritics 2'
      );
      CREATE TABLE sync_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
      CREATE TABLE inventory_counts (
        id TEXT PRIMARY KEY NOT NULL, session_id TEXT, barcode TEXT NOT NULL,
        quantity REAL NOT NULL, timestamp TEXT NOT NULL, is_synced INTEGER NOT NULL DEFAULT 0,
        dead_letter_reason TEXT, raw_barcode TEXT, note TEXT,
        location TEXT NOT NULL DEFAULT 'shop', unit_resolved INTEGER NOT NULL DEFAULT 0, pack_label TEXT
      );
      CREATE TABLE ghost_items_local (
        id TEXT PRIMARY KEY NOT NULL, barcode TEXT NOT NULL, session_id TEXT,
        suggested_name TEXT, suggested_price_cents INTEGER, counted_quantity REAL,
        image_base64 TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
      );
      CREATE TABLE sync_outbox (
        event_id TEXT PRIMARY KEY NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
        action TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', retry_count INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at INTEGER NOT NULL
      );
      INSERT INTO catalog_products (id, barcode, wholesale_barcode, units_per_pack, name, category, sell_price_cents, wholesale_price_cents, raw_json)
      VALUES ('901', '613M2PRI01', '613M2WH01', 12, 'قهوة أروما', 'مشروبات', 25000, 23000, '{"id":901,"barcode":"613M2PRI01","wholesaleBarcode":"613M2WH01","additionalBarcodes":["613M2ALT99"],"name":"قهوة أروما","sellPriceCents":25000}');
      INSERT INTO catalog_barcodes (barcode, product_id, kind, units) VALUES
        ('613M2PRI01', '901', 'primary', 1),
        ('613M2WH01', '901', 'wholesale', 12),
        ('613M2ALT99', '901', 'additional', 1),
        ('613M2PK24', '901', 'pack', 24);
      INSERT INTO catalog_products_fts (product_id, name, category, barcode) VALUES ('901', 'قهوة أروما', 'مشروبات', '613M2PRI01');
      PRAGMA user_version = 2;
    `);

    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(legacySetup.driver);
    const finalVer = await runMobileSqliteMigrations(legacySetup.driver);
    expect(finalVer).toBe(MOBILE_SQLITE_SCHEMA_VERSION);

    const verRow = lDb.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(verRow.user_version).toBe(MOBILE_SQLITE_SCHEMA_VERSION);

    const newTables = lDb
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name IN ('po_cache', 'mobile_receipt_drafts', 'mobile_transfer_drafts', 'mobile_product_edit_drafts', 'expiring_batches_cache')`
      )
      .all()
      .map(r => (r as { name: string }).name);
    expect(newTables.sort()).toEqual([
      'expiring_batches_cache',
      'mobile_product_edit_drafts',
      'mobile_receipt_drafts',
      'mobile_transfer_drafts',
      'po_cache',
    ]);

    // After v2 -> v3 upgrade, FTS5 search finds the product by additional/wholesale/pack barcode!
    const byAlt = await searchCatalogProductsSqlite('613M2ALT99', 10);
    const byPack = await searchCatalogProductsSqlite('613M2PK24', 10);
    const byWholesale = await searchCatalogProductsSqlite('613M2WH01', 10);
    expect(byAlt?.[0]?.id).toBe(901);
    expect(byPack?.[0]?.id).toBe(901);
    expect(byWholesale?.[0]?.id).toBe(901);

    // PO & Expiring caches round-trip cleanly in v3
    await savePoCacheSqlite([
      {
        id: 'PO-CACHE-1',
        orderNumber: 'PO-01',
        supplierId: 'SUP-1',
        supplierName: 'مورد الشمال',
        status: 'قيد الانتظار',
        items: [{ productId: 901, barcode: '613M2PRI01', productName: 'قهوة أروما', qty: 10, receivedQty: 2, remainingQty: 8 }],
      },
    ]);
    const loadedPos = await loadPoCacheSqlite();
    expect(loadedPos).toHaveLength(1);
    expect(loadedPos[0]!.orderNumber).toBe('PO-01');

    await saveExpiringBatchesCacheSqlite([
      {
        id: 'B-901',
        productId: 901,
        productName: 'قهوة أروما',
        barcode: '613M2PRI01',
        unitType: 'piece',
        sellPriceCents: 25000,
        batchNumber: 'LOT-901',
        expiryDate: '2026-12-20',
        quantityCents: 500,
        location: 'warehouse',
      },
    ]);
    const loadedBatches = await loadExpiringBatchesCacheSqlite();
    expect(loadedBatches).toHaveLength(1);
    expect(loadedBatches[0]!.batchNumber).toBe('LOT-901');

    // Re-upserting products preserves minStock & expirySummary in SQLite v3
    await upsertCatalogProductsSqlite([
      {
        id: 902,
        barcode: '613MIN02',
        name: 'ملح الطعام',
        sellPriceCents: 4000,
        minStock: 15,
        unitType: 'piece',
        expirySummary: { nearestExpiry: '2027-01-10', activeBatchCount: 2 },
      },
    ]);
    const prodMetaRow = lDb
      .prepare('SELECT min_stock, nearest_expiry, active_batch_count FROM catalog_products WHERE id = ?')
      .get('902') as { min_stock: number; nearest_expiry: string; active_batch_count: number };
    expect(prodMetaRow.min_stock).toBe(15);
    expect(prodMetaRow.nearest_expiry).toBe('2027-01-10');
    expect(prodMetaRow.active_batch_count).toBe(2);

    lDb.close();
  });

  it('2. Eliminates AsyncStorage shard dual-write when SQLite is active and strips ghost imageBase64 from AsyncStorage persist', async () => {
    useCatalogStore.getState().setProducts([
      { id: 55, barcode: '613NOSHARD', name: 'منتج SQLite صافي', sellPriceCents: 12000 },
    ]);
    await new Promise(resolve => setTimeout(resolve, 30));

    expect(memStorage.has(CATALOG_META_STORAGE_KEY)).toBe(false);
    const shardKeys = Array.from(memStorage.keys()).filter(k => k.startsWith(CATALOG_SHARD_KEY_PREFIX));
    expect(shardKeys).toHaveLength(0);

    // Record ghost item with huge base64 image -> persisted in SQLite, stripped from AsyncStorage!
    useInventoryStore.getState().recordGhostItem({
      barcode: '613BIGGHOST',
      suggestedName: 'صنف بصورة كبيرة',
      imageBase64: 'A'.repeat(25_000),
    });
    await new Promise(resolve => setTimeout(resolve, 30));

    const persistedRaw = memStorage.get('pos-inventory-storage');
    expect(persistedRaw).toBeDefined();
    const persisted = JSON.parse(persistedRaw!) as { state?: { ghostItems?: Array<{ imageBase64?: string }> } };
    expect(persisted.state?.ghostItems?.[0]?.imageBase64).toBeUndefined();

    const sqliteGhost = rawDb
      .prepare('SELECT image_base64 FROM ghost_items_local WHERE barcode = ?')
      .get('613BIGGHOST') as { image_base64: string | null };
    expect(sqliteGhost.image_base64?.length).toBe(25_000);
  });

  it('3. Hardens syncService & outboxRepository: poison isolation for M2 events, no resurrection of synced events, ignoreBackoff manual sync, and no double ghost upload', async () => {
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.55:3000',
      apiToken: 'tok-m2',
      deviceId: 'dev-m2',
    });

    // Seed an already-synced event and ensure markOutboxEventsRetry NEVER resurrects it!
    await enqueueOutboxEvent({
      eventId: 'ev-already-synced',
      entityType: 'receiving',
      entityId: 'PO-1',
      action: 'INSERT',
      payload: { items: [{ barcode: '123', baseUnitsQty: 1 }] },
    });
    await markOutboxEventsSynced(['ev-already-synced']);
    await markOutboxEventsRetry(['ev-already-synced'], 'Late transient error');
    const rowAfterRetry = rawDb
      .prepare('SELECT status FROM sync_outbox WHERE event_id = ?')
      .get('ev-already-synced') as { status: string };
    expect(rowAfterRetry.status).toBe('synced');

    // Enqueue one poisoned receiving event + one healthy transfer event
    await enqueueOutboxEvent({
      eventId: 'ev-m2-poison',
      entityType: 'receiving',
      entityId: 'PO-9',
      action: 'INSERT',
      payload: { items: [] },
    });
    await enqueueOutboxEvent({
      eventId: 'ev-m2-valid-trf',
      entityType: 'transfer',
      entityId: '613TRF01',
      action: 'INSERT',
      payload: { fromLocation: 'warehouse', toLocation: 'shop', requestedQty: 5 },
    });

    // Put valid transfer in backoff window, then verify ignoreBackoff: true picks it up immediately!
    const tFuture = Date.now() + 120_000;
    await enqueueOutboxEvent({
      eventId: 'ev-m2-backed-off',
      entityType: 'product_edit',
      entityId: '613EDIT01',
      action: 'INSERT',
      payload: { proposedSellPrice: 150 },
    });
    await markOutboxEventsRetry(['ev-m2-backed-off'], 'Temporary offline', Date.now());
    expect((await listPendingOutboxBatch(50, Date.now())).map(e => e.event_id)).not.toContain('ev-m2-backed-off');
    expect((await listPendingOutboxBatch(50, Date.now(), { ignoreBackoff: true })).map(e => e.event_id)).toContain('ev-m2-backed-off');
    expect(tFuture).toBeGreaterThan(0);

    // Record a ghost item WITH imageBase64 -> must ONLY call /api/ghost-items, NOT /api/mobile/push
    useInventoryStore.getState().recordGhostItem({
      barcode: '613GHOST-IMG-ONLY',
      imageBase64: 'BASE64_IMG_DATA',
    });
    await new Promise(resolve => setTimeout(resolve, 25));

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/mobile/push')) {
        const body = JSON.parse(String(init?.body || '{}')) as { events: Array<{ event_id: string }> };
        const poisonIdx = body.events.findIndex(e => e.event_id === 'ev-m2-poison');
        if (poisonIdx >= 0) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ code: 'INVALID_EVENT_PAYLOAD', index: poisonIdx, error: 'items required' }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ success: true, inserted: body.events.length }) };
      }
      if (url.endsWith('/api/ghost-items')) {
        return { ok: true, status: 200, json: async () => ({ id: 1, status: 'pending' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const pushRes = await pushUnsyncedItems({ ignoreBackoff: true });
    expect(pushRes.ok).toBe(true);
    expect(pushRes.deadLetterCount).toBe(1);

    const stats = await getOutboxStats();
    expect(stats?.deadLetter).toBe(1);
    expect(stats?.pending).toBe(0);

    // Ensure ghost item with image was NOT sent to /api/mobile/push
    const pushPayloads = fetchMock.mock.calls
      .filter(([u]) => String(u).endsWith('/api/mobile/push'))
      .map(([, i]) => JSON.parse(String((i as RequestInit)?.body || '{}')) as { events: Array<{ entity_id: string }> });
    const pushedBarcodes = pushPayloads.flatMap(p => p.events.map(e => e.entity_id));
    expect(pushedBarcodes).not.toContain('613GHOST-IMG-ONLY');
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/ghost-items'))).toBe(true);
  });

  it('4. Converts wholesale/pack barcodes to baseUnitsQty without double-multiply, blocks price-scale in PO receiving, and validates FEFO helpers', () => {
    const productsByBarcode = {
      '613BASE1': {
        id: 11,
        barcode: '613BASE1',
        wholesaleBarcode: '613WH12',
        unitsPerPack: 12,
        packTiers: [{ barcode: '613PACK24', label: 'فاردو 24', units: 24 }],
        name: 'عصير 1 لتر',
        sellPriceCents: 15000,
      },
      '00425': {
        id: 12,
        barcode: '00425',
        name: 'جبن ميزان',
        sellPriceCents: 100000,
        unitType: 'weight',
      },
    };
    productsByBarcode['613WH12'] = productsByBarcode['613BASE1'];
    productsByBarcode['613PACK24'] = productsByBarcode['613BASE1'];

    // Carton scan in receiving -> baseUnitsQty = 12 (unitResolved: true)
    const cartonScan = resolveWarehouseScanToBaseUnits('613WH12', productsByBarcode, undefined, {
      allowPriceScale: false,
    });
    expect(cartonScan.ok).toBe(true);
    if (cartonScan.ok) {
      expect(cartonScan.baseUnitsQty).toBe(12);
      expect(cartonScan.unitResolved).toBe(true);
      expect(cartonScan.packLabel).toContain('12');
    }

    // Price scale barcode (prefix 22) blocked in PO receiving
    const priceScaleScan = resolveWarehouseScanToBaseUnits('2200425005000', productsByBarcode, undefined, {
      allowPriceScale: false,
    });
    expect(priceScaleScan.ok).toBe(false);
    if (!priceScaleScan.ok) {
      expect(priceScaleScan.code).toBe('PRICE_SCALE_FORBIDDEN_IN_RECEIVING');
    }

    // Outbox builders validation
    const recvEv = buildReceivingOutboxEvent({
      eventId: 'ev-r1',
      poId: 'PO-5',
      supplierId: 'SUP-5',
      location: 'warehouse',
      items: [{ productId: 11, barcode: '613BASE1', baseUnitsQty: 12, unitResolved: true, batchNumber: 'B1', expiryDate: '2027-06-01' }],
    });
    expect(recvEv.entityType).toBe('receiving');
    expect((recvEv.payload.items as Array<{ baseUnitsQty: number }>)[0]!.baseUnitsQty).toBe(12);

    expect(() =>
      buildTransferOutboxEvent({
        eventId: 'ev-t-bad',
        barcode: '613BASE1',
        fromLocation: 'shop',
        toLocation: 'shop',
        baseUnitsQty: 3,
      })
    ).toThrow();

    const editEv = buildProductEditOutboxEvent({
      eventId: 'ev-e1',
      productId: 11,
      barcode: '613BASE1',
      proposedSellPriceDinars: 185,
      proposedAdditionalBarcode: '613ALT555',
    });
    expect(editEv.entityType).toBe('product_edit');
    expect(editEv.payload.proposedSellPrice).toBe(185);
    expect(editEv.payload.proposedAdditionalBarcode).toBe('613ALT555');

    // FEFO pure date & filter helpers
    expect(addDaysToYmd('2026-12-17', 7)).toBe('2026-12-24');
    expect(addMonthsToYmd('2026-12-17', 1)).toBe('2027-01-17');
    expect(classifyExpiryUrgency('2026-12-10', '2026-12-17')).toBe('expired');
    expect(classifyExpiryUrgency('2026-12-20', '2026-12-17')).toBe('critical');
    expect(classifyExpiryUrgency('2027-01-05', '2026-12-17')).toBe('soon');
    expect(classifyExpiryUrgency('2027-06-01', '2026-12-17')).toBe('ok');

    const batches = [
      { id: '1', productId: 1, batchNumber: 'EXP', expiryDate: '2026-12-01', quantityCents: 100, location: 'shop' as const },
      { id: '2', productId: 1, batchNumber: 'WH7', expiryDate: '2026-12-22', quantityCents: 200, location: 'warehouse' as const },
      { id: '3', productId: 1, batchNumber: 'SH60', expiryDate: '2027-02-01', quantityCents: 300, location: 'shop' as const },
    ];
    expect(filterExpiringBatchesLocal(batches, { horizonDays: 0, location: 'all', referenceYmd: '2026-12-17' }).map(b => b.id)).toEqual(['1']);
    expect(filterExpiringBatchesLocal(batches, { horizonDays: 7, location: 'warehouse', referenceYmd: '2026-12-17' }).map(b => b.id)).toEqual(['2']);
  });

  it('5. Enforces M2-B packaging, expo-keep-awake declaration, versionCode=2, typedRoutes href, and camera lifecycle hardening', () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const pkg = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['expo-keep-awake']).toBeTruthy();

    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')) as {
      expo?: { android?: { versionCode?: number }; experiments?: { typedRoutes?: boolean } };
    };
    expect(appJson.expo?.android?.versionCode).toBeGreaterThanOrEqual(2);
    expect(appJson.expo?.experiments?.typedRoutes).toBe(true);

    const tabsSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/app-tabs.tsx'), 'utf8');
    expect(tabsSrc).toContain('name="warehouse"');

    const webTabsSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/app-tabs.web.tsx'), 'utf8');
    expect(webTabsSrc).toContain("'/warehouse' as Href");

    const settingsSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/settings.tsx'), 'utf8');
    expect(settingsSrc).toContain('cameraActive');

    const warehouseSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/warehouse.tsx'), 'utf8');
    expect(warehouseSrc).toContain('useActiveCamera');
  });
});
