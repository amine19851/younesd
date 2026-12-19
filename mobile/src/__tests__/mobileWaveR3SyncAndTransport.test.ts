import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
  ensureMobileDatabaseReady,
  getOutboxStats,
  enqueueOutboxEvent,
  markOutboxEventsRetry,
  listDeadLetterOutboxEvents,
  loadGhostItemsFromSqlite,
  type MobileDatabaseDriver,
  type SqlBindValue,
} from '../db';
import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems } from '../services/syncService';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

function createNodeSqliteDriver(sqlite: DatabaseSync): MobileDatabaseDriver {
  const driver: MobileDatabaseDriver = {
    async execAsync(sql: string) {
      sqlite.exec(sql);
    },
    async runAsync(sql: string, params: SqlBindValue[] = []) {
      const info = sqlite.prepare(sql).run(...params);
      return {
        changes: Number(info.changes ?? 0),
        lastInsertRowId: Number(info.lastInsertRowid ?? 0),
      };
    },
    async getFirstAsync<T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) {
      return (sqlite.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async getAllAsync<T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) {
      return sqlite.prepare(sql).all(...params) as T[];
    },
    async withExclusiveTransactionAsync<T>(task: (tx: MobileDatabaseDriver) => Promise<T>) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const res = await task(driver);
        sqlite.exec('COMMIT');
        return res;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async closeAsync() {
      sqlite.close();
    },
  };
  return driver;
}

describe('Wave R3 Mobile Sync, SQLite Integrity, Image Lifecycle & LAN Transport Guard', () => {
  let sqlite: DatabaseSync;

  beforeEach(async () => {
    vi.restoreAllMocks();
    memStorage.clear();
    secureStoreVault.clear();
    sqlite = new DatabaseSync(':memory:');
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(createNodeSqliteDriver(sqlite));
    await ensureMobileDatabaseReady();
    useInventoryStore.setState({
      scannedItems: [],
      sessions: [],
      activeSessionId: null,
      ghostItems: [],
      lastUndoSnapshot: null,
    });
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-r3-valid',
      deviceId: 'dev-r3-01',
      isConfigured: true,
    });
  });

  it('[P1-MOB-4] allows LAN http:// and public https://, but hard-blocks public WAN http:// in fetchWithTimeout', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    // LAN HTTP allowed
    await fetchWithTimeout('http://192.168.1.50:3000/api/mobile/health');
    await fetchWithTimeout('http://10.0.0.15:3000/api/mobile/health');
    await fetchWithTimeout('http://172.16.0.10:3000/api/mobile/health');
    await fetchWithTimeout('http://pos.local:3000/api/mobile/health');
    // Public HTTPS allowed
    await fetchWithTimeout('https://shop.example.com/api/mobile/health');
    expect(fetchMock).toHaveBeenCalledTimes(5);

    // Public WAN HTTP blocked before fetch is called
    await expect(
      fetchWithTimeout('http://shop.example.com/api/mobile/push')
    ).rejects.toThrow(/INSECURE_PUBLIC_HTTP_BLOCKED/);
    await expect(
      fetchWithTimeout('http://8.8.8.8:3000/api/mobile/push')
    ).rejects.toThrow(/INSECURE_PUBLIC_HTTP_BLOCKED/);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('[P1-MOB-1] rerunRequested in pushUnsyncedItems waits for the second pass to complete before resolving the second caller', async () => {
    const store = useInventoryStore.getState();
    store.addItem('6130000001111', 1);

    let callNum = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });
    const pushedBarcodesPerCall: string[][] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        callNum += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        pushedBarcodesPerCall.push(
          (body.events || []).map((e: { entity_id: string }) => e.entity_id)
        );
        if (callNum === 1) {
          await firstGate;
        } else {
          await new Promise(r => setTimeout(r, 25));
        }
        return new Response(JSON.stringify({ success: true, inserted: 1 }), { status: 200 });
      })
    );

    const p1 = pushUnsyncedItems({ ignoreBackoff: true });
    await new Promise(r => setTimeout(r, 10));
    useInventoryStore.getState().addItem('6130000002222', 2);
    const p2 = pushUnsyncedItems({ ignoreBackoff: true });

    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    const item2 = useInventoryStore
      .getState()
      .scannedItems.find(i => i.barcode === '6130000002222');
    expect(item2?.isSynced).toBe(true);
    expect(pushedBarcodesPerCall.length).toBe(2);
    expect(pushedBarcodesPerCall[1]).toContain('6130000002222');
  });

  it('[P1-MOB-2] preserves ghost imageBase64 across restart hydration, sends event_id to /api/ghost-items, isolates failures, and strips imageBase64 after sync', async () => {
    const rec1 = useInventoryStore.getState().recordGhostItem({
      barcode: '6139990001111',
      suggestedName: 'صنف 1',
      imageBase64: 'data:image/jpeg;base64,AAA111',
    });
    const rec2 = useInventoryStore.getState().recordGhostItem({
      barcode: '6139990002222',
      suggestedName: 'صنف 2',
      imageBase64: 'data:image/jpeg;base64,BBB222',
    });
    await new Promise(r => setTimeout(r, 30));

    useInventoryStore.setState({
      ghostItems: useInventoryStore.getState().ghostItems.map(g => {
        const { imageBase64: _removed, ...rest } = g;
        return rest;
      }),
    });
    expect(useInventoryStore.getState().ghostItems[0]?.imageBase64).toBeUndefined();

    await useInventoryStore.getState().hydrateFromSqlite();
    const hydrated1 = useInventoryStore.getState().ghostItems.find(g => g.id === rec1.id);
    const hydrated2 = useInventoryStore.getState().ghostItems.find(g => g.id === rec2.id);
    expect(hydrated1?.imageBase64).toBe('data:image/jpeg;base64,AAA111');
    expect(hydrated2?.imageBase64).toBe('data:image/jpeg;base64,BBB222');

    const receivedEventIds: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.event_id) receivedEventIds.push(body.event_id);
        if (body.barcode === '6139990001111') {
          return new Response(JSON.stringify({ id: 101, status: 'pending' }), { status: 200 });
        }
        throw new Error('Wi-Fi dropped mid-loop');
      })
    );

    await pushUnsyncedItems({ ignoreBackoff: true });
    await new Promise(r => setTimeout(r, 30));

    expect(receivedEventIds).toContain(rec1.id);
    expect(receivedEventIds).toContain(rec2.id);

    const after1 = useInventoryStore.getState().ghostItems.find(g => g.id === rec1.id);
    const after2 = useInventoryStore.getState().ghostItems.find(g => g.id === rec2.id);
    expect(after1?.status).toBe('synced');
    expect(after1?.imageBase64).toBeUndefined();
    expect(after2?.status).toBe('pending');

    const sqlGhosts = await loadGhostItemsFromSqlite();
    const sql1 = sqlGhosts?.find(g => g.id === rec1.id);
    expect(sql1?.status).toBe('synced');
    expect(sql1?.image_base64).toBeNull();
  });

  it('[P1-MOB-3] cleans pending sync_outbox row on undoLastScan/removeItem and caps permanent 4xx retries to dead_letter', async () => {
    useInventoryStore.getState().addItem('6131110000001', 1);
    const id1 = useInventoryStore.getState().scannedItems[0]?.id;
    await new Promise(r => setTimeout(r, 20));
    expect((await getOutboxStats()).pending).toBe(1);

    useInventoryStore.getState().undoLastScan();
    await new Promise(r => setTimeout(r, 20));
    expect((await getOutboxStats()).pending).toBe(0);

    useInventoryStore.getState().addItem('6131110000002', 3);
    const id2 = useInventoryStore.getState().scannedItems[0]?.id ?? '';
    await new Promise(r => setTimeout(r, 20));
    expect((await getOutboxStats()).pending).toBe(1);

    useInventoryStore.getState().removeItem(id2);
    await new Promise(r => setTimeout(r, 20));
    expect((await getOutboxStats()).pending).toBe(0);
    expect(id1).toBeTruthy();
    expect(id2).toBeTruthy();
    expect(id1).not.toBe(id2);

    await enqueueOutboxEvent({
      eventId: 'ev-r3-perm4xx',
      entityType: 'transfer',
      entityId: 'BAR-1',
      action: 'INSERT',
      payload: { quantity: 1 },
    });
    for (let i = 0; i < 5; i++) {
      await markOutboxEventsRetry(['ev-r3-perm4xx'], 'HTTP 422', Date.now(), {
        isPermanentClientError: true,
      });
    }
    const dead = await listDeadLetterOutboxEvents();
    expect(dead.some(d => d.event_id === 'ev-r3-perm4xx')).toBe(true);
  });

  it('[M-07/M-08] has no UTF-8 BOM in mobile stores, defines test script in mobile/package.json, and bumps versionCode to 3', () => {
    for (const rel of ['src/store/inventoryStore.ts', 'src/store/settingsStore.ts']) {
      const buf = fs.readFileSync(path.resolve(__dirname, '../..', rel));
      const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      expect(hasBom).toBe(false);
    }
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')
    );
    expect(typeof pkg.scripts?.test).toBe('string');
    const appJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../app.json'), 'utf8')
    );
    expect(appJson.expo.android.versionCode).toBeGreaterThanOrEqual(3);
  });
});
