import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../database';
import {
  DB_EPOCH_STORAGE_KEY,
  wipeClientLocalState,
  reconcileServerDbEpoch,
  getStoredDbEpoch,
} from '../wipeClientState';

describe('Wave GL-W1: wipeClientLocalState & db_epoch multi-terminal guard', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    for (const table of db.tables) {
      await table.clear();
    }
  });

  it('wipes all Dexie tables (including outbox & heldCarts) and operational localStorage keys while preserving display prefs when requested', async () => {
    await db.products.put({ id: 1, name: 'Test', barcode: '111' } as never);
    await db.outbox.add({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { cart: [] },
      status: 'pending',
      createdAt: Date.now(),
      idempotencyKey: 'stale-test-sale-1',
      retries: 0,
    } as never);
    await db.heldCarts.put({ id: 'held-1', timestamp: Date.now(), items: [] } as never);

    localStorage.setItem('pos_cart_v2', '{"cart":[1]}');
    localStorage.setItem('younes_cancel_invoice_outbox', '[{"id":1}]');
    localStorage.setItem('superpos_shift_denom_open_كريم', 'true');
    localStorage.setItem('younes_api_token', 'old-jwt-token');
    localStorage.setItem('younes_theme', 'dark');
    sessionStorage.setItem('temp_key', '123');

    await wipeClientLocalState({ preserveDisplayPrefs: true, nextDbEpoch: 'epoch-new-1' });

    expect(await db.products.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.heldCarts.count()).toBe(0);
    expect(localStorage.getItem('pos_cart_v2')).toBeNull();
    expect(localStorage.getItem('younes_cancel_invoice_outbox')).toBeNull();
    expect(localStorage.getItem('superpos_shift_denom_open_كريم')).toBeNull();
    expect(localStorage.getItem('younes_api_token')).toBeNull();
    expect(localStorage.getItem('younes_theme')).toBe('dark');
    expect(localStorage.getItem(DB_EPOCH_STORAGE_KEY)).toBe('epoch-new-1');
    expect(sessionStorage.getItem('temp_key')).toBeNull();
  });

  it('wipes display preferences too when preserveDisplayPrefs is false (Total Factory Wipe)', async () => {
    localStorage.setItem('younes_theme', 'dark');
    localStorage.setItem('pos_cart_width', '420');

    await wipeClientLocalState({ preserveDisplayPrefs: false, nextDbEpoch: 'epoch-wipe-3' });

    expect(localStorage.getItem('younes_theme')).toBeNull();
    expect(localStorage.getItem('pos_cart_width')).toBeNull();
    expect(getStoredDbEpoch()).toBe('epoch-wipe-3');
  });

  it('reconcileServerDbEpoch initializes silently on first sight, matches on same epoch, and stops sync + wipes outbox + dispatches force-logout on epoch mismatch', async () => {
    expect(await reconcileServerDbEpoch(null)).toBe('ignored');
    expect(await reconcileServerDbEpoch('epoch-A')).toBe('initialized');
    expect(getStoredDbEpoch()).toBe('epoch-A');
    expect(await reconcileServerDbEpoch('epoch-A')).toBe('matched');

    // Seed stale test outbox entry from epoch-A
    await db.outbox.add({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { total: 500 },
      status: 'pending',
      createdAt: Date.now(),
      idempotencyKey: 'zombie-sale-99',
      retries: 0,
    } as never);
    expect(await db.outbox.count()).toBe(1);

    const onBeforeWipe = vi.fn();
    const onReset = vi.fn();
    const forceLogoutSpy = vi.fn();
    window.addEventListener('force-logout', forceLogoutSpy);

    try {
      const outcome = await reconcileServerDbEpoch('epoch-B', { onBeforeWipe, onReset });
      expect(outcome).toBe('reset');
      expect(onBeforeWipe).toHaveBeenCalledTimes(1);
      expect(onReset).toHaveBeenCalledWith('epoch-B');
      expect(await db.outbox.count()).toBe(0);
      expect(getStoredDbEpoch()).toBe('epoch-B');
      expect(forceLogoutSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('force-logout', forceLogoutSpy);
    }
  });
});
