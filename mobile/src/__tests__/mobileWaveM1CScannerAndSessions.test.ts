import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach, vi } from 'vitest';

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
  listPendingOutboxBatch,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { enableScannerKeepAwake, disableScannerKeepAwake } from '../utils/keepAwake';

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

describe('Mobile Wave M1-C — Audit Sessions, HUD Delta/Undo, FTS5 Lookup, Ghost Capture & KeepAwake', () => {
  beforeEach(async () => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();

    const { driver } = createNodeSqliteTestDriver();
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(driver);
    await runMobileSqliteMigrations(driver);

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
  });

  it('migrates SQLite schema to version 2 and manages open/warehouse/assisted audit sessions cleanly', async () => {
    expect(MOBILE_SQLITE_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);

    const sess = useInventoryStore.getState().openAuditSession({
      name: 'جرد المستودع الشمالي',
      zone: 'الممر 3',
      location: 'warehouse',
      countMode: 'blind',
    });

    expect(sess.id).toMatch(/^MOBSESS-/);
    expect(sess.location).toBe('warehouse');
    expect(useInventoryStore.getState().activeSessionId).toBe(sess.id);

    useInventoryStore.getState().addItem('6130001001', 2, {
      location: 'warehouse',
      sessionId: sess.id,
      rawBarcode: '6130001001',
      unitResolved: true,
    });

    const added = useInventoryStore.getState().scannedItems[0]!;
    expect(added.sessionId).toBe(sess.id);
    expect(added.location).toBe('warehouse');

    // Allow microtasks for SQLite outbox enqueue
    await new Promise(resolve => setTimeout(resolve, 25));
    const batch = await listPendingOutboxBatch(20);
    expect(batch.some(ev => ev.entity_type === 'audit_session' && ev.entity_id === sess.id)).toBe(true);
    const countEv = batch.find(ev => ev.event_id === added.id);
    expect(countEv).toBeTruthy();
    const parsedPayload = JSON.parse(countEv!.payload_json);
    expect(parsedPayload.sessionId).toBe(sess.id);
    expect(parsedPayload.location).toBe('warehouse');
    expect(parsedPayload.unitResolved).toBe(true);
  });

  it('supports HUD delta increments (+5/+10) and one-tap Undo reverting back to previous quantity or removing newly created scan', () => {
    const store = useInventoryStore.getState();
    store.setScanInputMode('prompt_qty');
    expect(useInventoryStore.getState().scanInputMode).toBe('prompt_qty');

    store.addItem('613HUD01', 1);
    const item = useInventoryStore.getState().scannedItems[0]!;

    useInventoryStore.getState().adjustItemDelta(item.id, 5);
    expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(6);

    const undone = useInventoryStore.getState().undoLastScan();
    expect(undone).toBe(true);
    expect(useInventoryStore.getState().scannedItems[0]?.quantity).toBe(1);

    // Next fresh scan followed by Undo removes the item completely
    useInventoryStore.getState().addItem('613HUD02', 3);
    expect(useInventoryStore.getState().scannedItems).toHaveLength(2);
    useInventoryStore.getState().undoLastScan();
    expect(useInventoryStore.getState().scannedItems).toHaveLength(1);
    expect(useInventoryStore.getState().scannedItems[0]?.barcode).toBe('613HUD01');
  });

  it('captures offline ghost items into outbox and queries Arabic/French products via FTS5', async () => {
    await useCatalogStore.getState().setProducts([
      { id: 101, barcode: '613FTS1', name: 'حليب كانديا كامل 1 لتر', sellPriceCents: 14500, category: 'ألبان' },
      { id: 102, barcode: '613FTS2', name: 'عصير برتقال طبيعي', sellPriceCents: 18000, category: 'عصائر' },
    ]);
    await new Promise(resolve => setTimeout(resolve, 25));

    const ftsHits = await useCatalogStore.getState().searchCatalog('كانديا', 10);
    expect(ftsHits.length).toBeGreaterThanOrEqual(1);
    expect(ftsHits[0]?.barcode).toBe('613FTS1');

    const sess = useInventoryStore.getState().openAuditSession({
      name: 'ممر الغامض',
      location: 'shop',
    });

    const ghost = useInventoryStore.getState().recordGhostItem({
      barcode: '613GHOST999',
      sessionId: sess.id,
      suggestedName: 'شوكولاتة جديدة',
      suggestedPriceCents: 22000,
      countedQuantity: 4,
      notes: 'قرب الصندوق',
    });

    expect(ghost.barcode).toBe('613GHOST999');
    expect(useInventoryStore.getState().ghostItems).toHaveLength(1);

    await new Promise(resolve => setTimeout(resolve, 25));
    const batch = await listPendingOutboxBatch(20);
    const ghostEv = batch.find(ev => ev.entity_type === 'ghost_item' && ev.entity_id === '613GHOST999');
    expect(ghostEv).toBeTruthy();
    expect(JSON.parse(ghostEv!.payload_json).suggestedName).toBe('شوكولاتة جديدة');
  });

  it('safely activates and deactivates keep-awake without crashing in headless test environments', async () => {
    await expect(enableScannerKeepAwake()).resolves.toBeTypeOf('boolean');
    await expect(disableScannerKeepAwake()).resolves.toBeTypeOf('boolean');
  });
});
