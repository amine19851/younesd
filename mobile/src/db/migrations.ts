import { getMobileDatabaseDriver, type MobileDatabaseDriver } from './sqliteDriver';

export const MOBILE_SQLITE_SCHEMA_VERSION = 1;

const MIGRATION_V1_SQL = `
  CREATE TABLE IF NOT EXISTS catalog_products (
    id TEXT PRIMARY KEY NOT NULL,
    barcode TEXT,
    wholesale_barcode TEXT,
    units_per_pack REAL NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    category TEXT,
    sell_price_cents INTEGER NOT NULL DEFAULT 0,
    wholesale_price_cents INTEGER NOT NULL DEFAULT 0,
    unit_type TEXT,
    shop_stock REAL,
    warehouse_stock REAL,
    updated_at TEXT,
    raw_json TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_catalog_products_updated_at
    ON catalog_products(updated_at);

  CREATE TABLE IF NOT EXISTS catalog_barcodes (
    barcode TEXT PRIMARY KEY NOT NULL,
    product_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    label TEXT,
    units REAL NOT NULL DEFAULT 1,
    unit_price_cents INTEGER,
    FOREIGN KEY (product_id) REFERENCES catalog_products(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_catalog_barcodes_product_id
    ON catalog_barcodes(product_id);

  CREATE INDEX IF NOT EXISTS idx_catalog_barcodes_kind_barcode
    ON catalog_barcodes(kind, barcode);

  CREATE VIRTUAL TABLE IF NOT EXISTS catalog_products_fts USING fts5(
    product_id UNINDEXED,
    name,
    category,
    barcode,
    tokenize='unicode61 remove_diacritics 2'
  );

  CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    zone TEXT,
    location TEXT NOT NULL DEFAULT 'shop' CHECK (location IN ('shop', 'warehouse')),
    count_mode TEXT NOT NULL DEFAULT 'blind' CHECK (count_mode IN ('blind', 'assisted')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'closed', 'cancelled')),
    started_at INTEGER NOT NULL,
    submitted_at INTEGER,
    closed_at INTEGER,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS inventory_counts (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT,
    barcode TEXT NOT NULL,
    quantity REAL NOT NULL,
    timestamp TEXT NOT NULL,
    is_synced INTEGER NOT NULL DEFAULT 0,
    dead_letter_reason TEXT,
    raw_barcode TEXT,
    note TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_inventory_counts_synced
    ON inventory_counts(is_synced, barcode);

  CREATE TABLE IF NOT EXISTS sync_outbox (
    event_id TEXT PRIMARY KEY NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'dead_letter')),
    retry_count INTEGER NOT NULL DEFAULT 0,
    next_retry_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sync_outbox_pending
    ON sync_outbox(status, next_retry_at, created_at);
`;

let initializedDriver: MobileDatabaseDriver | null = null;

export async function runMobileSqliteMigrations(driver: MobileDatabaseDriver): Promise<number> {
  await driver.execAsync('PRAGMA foreign_keys = ON;');
  const versionRow = await driver.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
  const currentVersion = Number(versionRow?.user_version ?? 0);

  if (currentVersion < 1) {
    await driver.withExclusiveTransactionAsync(async tx => {
      await tx.execAsync(MIGRATION_V1_SQL);
      await tx.execAsync(`PRAGMA user_version = ${MOBILE_SQLITE_SCHEMA_VERSION};`);
    });
  }

  return MOBILE_SQLITE_SCHEMA_VERSION;
}

export async function ensureMobileDatabaseReady(): Promise<MobileDatabaseDriver | null> {
  const driver = await getMobileDatabaseDriver();
  if (!driver) return null;
  if (initializedDriver === driver) {
    return driver;
  }
  await runMobileSqliteMigrations(driver);
  initializedDriver = driver;
  return driver;
}

export function resetMobileDatabaseInitState(): void {
  initializedDriver = null;
}
