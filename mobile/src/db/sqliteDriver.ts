export type SqlBindValue = string | number | null | Uint8Array;

export interface SqlRunResult {
  changes: number;
  lastInsertRowId: number;
}

export interface MobileDatabaseDriver {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlBindValue[]): Promise<SqlRunResult>;
  getFirstAsync<T = Record<string, unknown>>(
    sql: string,
    params?: SqlBindValue[]
  ): Promise<T | null>;
  getAllAsync<T = Record<string, unknown>>(sql: string, params?: SqlBindValue[]): Promise<T[]>;
  withExclusiveTransactionAsync<T>(task: (tx: MobileDatabaseDriver) => Promise<T>): Promise<T>;
  closeAsync(): Promise<void>;
}

const MOBILE_DB_FILENAME = 'younespos_mobile.db';

let customDriver: MobileDatabaseDriver | null = null;
let cachedNativeDriver: MobileDatabaseDriver | null = null;
let openingPromise: Promise<MobileDatabaseDriver | null> | null = null;

interface ExpoSqliteDatabaseLike {
  execAsync(source: string): Promise<void>;
  runAsync(
    source: string,
    ...params: SqlBindValue[]
  ): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync<T>(source: string, ...params: SqlBindValue[]): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: SqlBindValue[]): Promise<T[]>;
  withExclusiveTransactionAsync(task: (txn: ExpoSqliteDatabaseLike) => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

/**
 * Wraps a single `expo-sqlite` NativeDatabase connection.
 *
 * CRITICAL ANDROID STABILITY DESIGN (Wave CS-1):
 * `expo-sqlite`'s built-in `db.withExclusiveTransactionAsync()` spawns a brand-new
 * C++ `sqlite3*` connection (`useNewConnection: true`) on every call, which causes
 * cross-connection `SQLITE_BUSY` races and extra JNI `NativeDatabase` allocations.
 * Instead, because `migrations.ts` (`withSerializedDriverTx`) serializes ALL reads,
 * writes, and transactions through a single FIFO queue, we execute `BEGIN IMMEDIATE`
 * / `COMMIT` / `ROLLBACK` directly on this single persistent connection.
 */
function wrapExpoDatabase(db: ExpoSqliteDatabaseLike): MobileDatabaseDriver {
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      await db.execAsync(sql);
    },
    runAsync: async (sql, params = []) => {
      const res = await db.runAsync(sql, ...params);
      return {
        changes: Number(res?.changes ?? 0),
        lastInsertRowId: Number(res?.lastInsertRowId ?? 0),
      };
    },
    getFirstAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const row = await db.getFirstAsync<T>(sql, ...params);
      return row ?? null;
    },
    getAllAsync: async <T = Record<string, unknown>>(sql: string, params: SqlBindValue[] = []) => {
      const rows = await db.getAllAsync<T>(sql, ...params);
      return Array.isArray(rows) ? rows : [];
    },
    withExclusiveTransactionAsync: async <T>(
      task: (tx: MobileDatabaseDriver) => Promise<T>
    ): Promise<T> => {
      await db.execAsync('BEGIN IMMEDIATE;');
      try {
        const result = await task(driver);
        await db.execAsync('COMMIT;');
        return result;
      } catch (err) {
        try {
          await db.execAsync('ROLLBACK;');
        } catch {
          // ignore if SQLite already performed an automatic rollback
        }
        throw err;
      }
    },
    closeAsync: async () => {
      await db.closeAsync();
    },
  };
  return driver;
}

/**
 * Registers a custom SQLite driver (used by Vitest with node:sqlite or tests).
 * Pass null to restore default expo-sqlite resolution.
 */
export function registerMobileDatabaseDriver(driver: MobileDatabaseDriver | null): void {
  customDriver = driver;
  if (driver === null) {
    cachedNativeDriver = null;
    openingPromise = null;
  }
}

export function isMobileDatabaseDriverRegistered(): boolean {
  return customDriver !== null || cachedNativeDriver !== null;
}

async function openNativeExpoDriver(): Promise<MobileDatabaseDriver | null> {
  try {
    const expoSqlite = (await import('expo-sqlite')) as unknown as {
      openDatabaseAsync?: (name: string) => Promise<ExpoSqliteDatabaseLike>;
    };
    if (typeof expoSqlite?.openDatabaseAsync !== 'function') {
      return null;
    }
    const nativeDb = await expoSqlite.openDatabaseAsync(MOBILE_DB_FILENAME);
    const wrapped = wrapExpoDatabase(nativeDb);
    await wrapped.execAsync(
      [
        'PRAGMA journal_mode = WAL;',
        'PRAGMA synchronous = NORMAL;',
        'PRAGMA temp_store = MEMORY;',
        'PRAGMA cache_size = -8000;',
        'PRAGMA foreign_keys = ON;',
        'PRAGMA busy_timeout = 8000;',
      ].join(' ')
    );
    return wrapped;
  } catch {
    // Graceful fallback in non-native test/web runtimes where expo-sqlite native module is unavailable.
    return null;
  }
}

export async function getMobileDatabaseDriver(): Promise<MobileDatabaseDriver | null> {
  if (customDriver) return customDriver;
  if (cachedNativeDriver) return cachedNativeDriver;
  if (!openingPromise) {
    openingPromise = openNativeExpoDriver().then(driver => {
      cachedNativeDriver = driver;
      return driver;
    });
  }
  const resolved = await openingPromise;
  if (!resolved) {
    openingPromise = null;
  }
  return resolved;
}

export async function closeMobileDatabase(): Promise<void> {
  const target = customDriver || cachedNativeDriver;
  cachedNativeDriver = null;
  openingPromise = null;
  if (target && target !== customDriver) {
    try {
      await target.closeAsync();
    } catch {
      // ignore close errors
    }
  }
}
