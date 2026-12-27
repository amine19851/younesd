import { db } from './database';
import { clearApiToken } from '../api/client';
import { logger } from '../shared/utils/logger';

export const DB_EPOCH_STORAGE_KEY = 'superpos_db_epoch';

const OPERATIONAL_LOCAL_STORAGE_KEYS = [
  'pos_cart_v2',
  'pos_cart_v2_backup',
  'younes_cart',
  'younes_cancel_invoice_outbox',
  'younespos_offline_queue',
  'younes_api_token',
  'pos_token',
  'younes_activeTab',
  'orphan_doctor_run_v1',
  'system_sanitized_v1',
  'admin_reset_approved',
  'younes_products',
  'younes_customers',
  'younes_transactions',
  'younes_ledger',
  'younes_documents',
  'younes_fixed_assets',
  'younes_loans',
  'younes_expense_templates',
];

const DISPLAY_PREF_LOCAL_STORAGE_KEYS = [
  'younes_display_settings',
  'younes_theme',
  'pos_cart_width',
  'pos_cart_width_schema',
  'pos_cart_density',
  'pos_shortcuts_bar_visible',
  'pos_view_mode',
  'younes_server_ip',
];

export interface WipeClientStateOptions {
  preserveDisplayPrefs?: boolean;
  nextDbEpoch?: string | null;
}

/**
 * Clears all IndexedDB (Dexie) tables — including outbox, heldCarts, syncQueue,
 * and cached ERP entities — plus operational localStorage/sessionStorage keys so
 * no stale test-phase data or queued offline sales can replay into a freshly reset DB.
 */
export async function wipeClientLocalState(options: WipeClientStateOptions = {}): Promise<void> {
  const { preserveDisplayPrefs = true, nextDbEpoch = null } = options;

  // 1. Clear every table in Dexie (YounesPOS_DB)
  try {
    const tables = Array.isArray(db?.tables) ? db.tables : [];
    for (const table of tables) {
      try {
        if (table && typeof table.clear === 'function') {
          await table.clear();
        }
      } catch (err) {
        logger.warn(`[wipeClientLocalState] Failed clearing Dexie table ${table?.name}:`, err);
      }
    }
  } catch (err) {
    logger.warn('[wipeClientLocalState] Failed iterating Dexie tables:', err);
  }

  // 2. Clear API bearer token and operational localStorage keys
  try {
    clearApiToken();
  } catch {
    /* ignore */
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (!preserveDisplayPrefs) {
        window.localStorage.clear();
      } else {
        for (const key of OPERATIONAL_LOCAL_STORAGE_KEYS) {
          window.localStorage.removeItem(key);
        }
        // Remove dynamic cashier shift denomination prefs and any unknown operational caches
        const toRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          if (!key) continue;
          if (
            key.startsWith('superpos_shift_denom_open_') ||
            key.startsWith('pos_cart_') ||
            key.startsWith('superpos_draft_')
          ) {
            toRemove.push(key);
          }
        }
        for (const key of toRemove) {
          window.localStorage.removeItem(key);
        }
      }

      if (nextDbEpoch && typeof nextDbEpoch === 'string' && nextDbEpoch.trim()) {
        window.localStorage.setItem(DB_EPOCH_STORAGE_KEY, nextDbEpoch.trim());
      } else {
        window.localStorage.removeItem(DB_EPOCH_STORAGE_KEY);
      }
    } catch (err) {
      logger.warn('[wipeClientLocalState] Failed clearing localStorage:', err);
    }

    // Keep reference to DISPLAY_PREF_LOCAL_STORAGE_KEYS documented for full wipe verification
    void DISPLAY_PREF_LOCAL_STORAGE_KEYS;
  }

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.clear();
    } catch {
      /* ignore */
    }
  }
}

export function getStoredDbEpoch(): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const val = window.localStorage.getItem(DB_EPOCH_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export type EpochReconcileOutcome = 'ignored' | 'initialized' | 'matched' | 'reset';

/**
 * Compares the server's `dbEpoch` with the browser's persisted epoch.
 * When they diverge (meaning the shop database underwent a Go-Live / Factory Reset),
 * immediately stops offline syncing and wipes all local Dexie/Outbox data BEFORE any
 * queued test-phase sales can be replayed to the clean production server.
 */
export async function reconcileServerDbEpoch(
  serverDbEpoch: string | null | undefined,
  hooks: {
    onBeforeWipe?: () => void;
    onReset?: (nextEpoch: string) => void;
    dispatchForceLogout?: boolean;
  } = {}
): Promise<EpochReconcileOutcome> {
  const cleanServerEpoch = typeof serverDbEpoch === 'string' ? serverDbEpoch.trim() : '';
  if (!cleanServerEpoch) return 'ignored';
  if (typeof window === 'undefined' || !window.localStorage) return 'ignored';

  const stored = getStoredDbEpoch();
  if (!stored) {
    try {
      window.localStorage.setItem(DB_EPOCH_STORAGE_KEY, cleanServerEpoch);
    } catch {
      /* ignore */
    }
    return 'initialized';
  }

  if (stored === cleanServerEpoch) {
    return 'matched';
  }

  logger.warn(
    `[dbEpoch] Server database epoch changed (${stored} -> ${cleanServerEpoch}); wiping local Dexie & Outbox to prevent stale replay.`
  );
  hooks.onBeforeWipe?.();
  await wipeClientLocalState({ preserveDisplayPrefs: true, nextDbEpoch: cleanServerEpoch });

  if (hooks.dispatchForceLogout !== false) {
    window.dispatchEvent(
      new CustomEvent('force-logout', {
        detail: { reason: 'db_reset' },
      })
    );
  }
  hooks.onReset?.(cleanServerEpoch);
  return 'reset';
}
