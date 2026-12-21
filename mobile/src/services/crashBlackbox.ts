import { ensureMobileDatabaseReady } from '../db/migrations';

export type CrashLogLevel = 'fatal' | 'error' | 'warn' | 'breadcrumb';

export interface CrashBlackboxEntry {
  id: string;
  level: CrashLogLevel;
  source: string;
  message: string;
  stack?: string;
  timestamp: string;
}

const BLACKBOX_META_KEY = 'diagnostics_blackbox_v1';
const MAX_BLACKBOX_ENTRIES = 40;

let memoryEntries: CrashBlackboxEntry[] = [];
let hydrated = false;
let shieldInstalled = false;

function serializeError(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) {
    return {
      message: err.message || err.name || 'Unknown Error',
      ...(typeof err.stack === 'string' ? { stack: err.stack.slice(0, 1200) } : {}),
    };
  }
  if (typeof err === 'string') {
    return { message: err.slice(0, 500) };
  }
  try {
    return { message: JSON.stringify(err).slice(0, 500) };
  } catch {
    return { message: 'Unserializable runtime exception' };
  }
}

async function persistBlackboxToSqlite(entries: CrashBlackboxEntry[]): Promise<void> {
  const driver = await ensureMobileDatabaseReady().catch(() => null);
  if (!driver) return;
  await driver
    .runAsync(
      `INSERT INTO sync_meta (key, value)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [BLACKBOX_META_KEY, JSON.stringify(entries)]
    )
    .catch(() => {});
}

export async function hydrateCrashBlackbox(): Promise<CrashBlackboxEntry[]> {
  const driver = await ensureMobileDatabaseReady().catch(() => null);
  if (!driver) {
    hydrated = true;
    return memoryEntries;
  }
  const row = await driver
    .getFirstAsync<{ value: string | null }>('SELECT value FROM sync_meta WHERE key = ?', [
      BLACKBOX_META_KEY,
    ])
    .catch(() => null);
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as CrashBlackboxEntry[];
      if (Array.isArray(parsed)) {
        const existingIds = new Set(memoryEntries.map(e => e.id));
        const merged = [...memoryEntries, ...parsed.filter(p => p?.id && !existingIds.has(p.id))];
        memoryEntries = merged.slice(0, MAX_BLACKBOX_ENTRIES);
      }
    } catch {
      // ignore malformed legacy payload
    }
  }
  hydrated = true;
  return memoryEntries;
}

export function recordCrashBlackboxEvent(input: {
  level: CrashLogLevel;
  source: string;
  error?: unknown;
  message?: string;
}): CrashBlackboxEntry {
  const parsed = input.error !== undefined ? serializeError(input.error) : { message: '' };
  const entry: CrashBlackboxEntry = {
    id: `bb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    level: input.level,
    source: input.source,
    message: (input.message || parsed.message || 'Unknown diagnostic event').slice(0, 500),
    ...(parsed.stack ? { stack: parsed.stack } : {}),
    timestamp: new Date().toISOString(),
  };
  memoryEntries = [entry, ...memoryEntries].slice(0, MAX_BLACKBOX_ENTRIES);
  void persistBlackboxToSqlite(memoryEntries);
  return entry;
}

export function getCrashBlackboxEntries(): CrashBlackboxEntry[] {
  return [...memoryEntries];
}

export async function clearCrashBlackbox(): Promise<void> {
  memoryEntries = [];
  await persistBlackboxToSqlite([]);
}

export function resetCrashBlackboxForTests(): void {
  memoryEntries = [];
  hydrated = false;
  shieldInstalled = false;
}

export function isCrashBlackboxHydrated(): boolean {
  return hydrated;
}

interface GlobalErrorUtilsLike {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void;
}

/**
 * Installs a non-crashing global JS exception & unhandled promise rejection shield:
 * - Intercepts uncaught JS async exceptions via React Native's `ErrorUtils.setGlobalHandler`
 *   so background timers / network callbacks record a diagnostic entry instead of killing the Android process.
 * - For genuine fatal bootstrap errors before UI mounts, logs to SQLite blackbox first.
 */
export function installGlobalCrashShield(): void {
  if (shieldInstalled) return;
  shieldInstalled = true;

  const g = globalThis as unknown as {
    ErrorUtils?: GlobalErrorUtilsLike;
  };

  if (g.ErrorUtils && typeof g.ErrorUtils.setGlobalHandler === 'function') {
    const previousHandler =
      typeof g.ErrorUtils.getGlobalHandler === 'function'
        ? g.ErrorUtils.getGlobalHandler()
        : undefined;

    g.ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      recordCrashBlackboxEvent({
        level: isFatal ? 'fatal' : 'error',
        source: isFatal ? 'ErrorUtils:fatal' : 'ErrorUtils:nonFatal',
        error,
      });
      // In production Release builds, delegating to React Native's default ExceptionsManagerModule
      // immediately kills the entire Android process (abrupt exit to home screen).
      // Keeping the JS runtime alive preserves unsynced inventory scans and lets ErrorBoundary recover UI!
      if (typeof __DEV__ !== 'undefined' && __DEV__ && typeof previousHandler === 'function') {
        previousHandler(error, isFatal);
      }
    });
  }
}
