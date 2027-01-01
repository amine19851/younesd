import { getMobileDatabaseDriver, type MobileDatabaseDriver } from './sqliteDriver';

export const MOBILE_SQLITE_SCHEMA_VERSION = 6;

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
      await tx.execAsync('PRAGMA user_version = 1;');
    });
  }

  if (currentVersion < 2) {
    await driver.withExclusiveTransactionAsync(async tx => {
      const cols = await tx.getAllAsync<{ name: string }>('PRAGMA table_info(inventory_counts);');
      const colNames = new Set(cols.map(c => c.name));
      if (!colNames.has('location')) {
        await tx.execAsync(
          "ALTER TABLE inventory_counts ADD COLUMN location TEXT NOT NULL DEFAULT 'shop';"
        );
      }
      if (!colNames.has('unit_resolved')) {
        await tx.execAsync(
          'ALTER TABLE inventory_counts ADD COLUMN unit_resolved INTEGER NOT NULL DEFAULT 0;'
        );
      }
      if (!colNames.has('pack_label')) {
        await tx.execAsync('ALTER TABLE inventory_counts ADD COLUMN pack_label TEXT;');
      }

      await tx.execAsync(`
        CREATE TABLE IF NOT EXISTS ghost_items_local (
          id TEXT PRIMARY KEY NOT NULL,
          barcode TEXT NOT NULL,
          session_id TEXT,
          suggested_name TEXT,
          suggested_price_cents INTEGER,
          counted_quantity REAL,
          image_base64 TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ghost_items_local_session
          ON ghost_items_local(session_id, status);

        CREATE INDEX IF NOT EXISTS idx_inventory_counts_session
          ON inventory_counts(session_id, barcode);
      `);
      await tx.execAsync('PRAGMA user_version = 2;');
    });
  }

  if (currentVersion < 3) {
    await driver.withExclusiveTransactionAsync(async tx => {
      const catCols = await tx.getAllAsync<{ name: string }>('PRAGMA table_info(catalog_products);');
      const catColNames = new Set(catCols.map(c => c.name));
      if (!catColNames.has('min_stock')) {
        await tx.execAsync('ALTER TABLE catalog_products ADD COLUMN min_stock REAL;');
      }
      if (!catColNames.has('nearest_expiry')) {
        await tx.execAsync('ALTER TABLE catalog_products ADD COLUMN nearest_expiry TEXT;');
      }
      if (!catColNames.has('active_batch_count')) {
        await tx.execAsync(
          'ALTER TABLE catalog_products ADD COLUMN active_batch_count INTEGER NOT NULL DEFAULT 0;'
        );
      }

      await tx.execAsync(`
        CREATE TABLE IF NOT EXISTS po_cache (
          id TEXT PRIMARY KEY NOT NULL,
          order_number TEXT,
          supplier_id TEXT,
          supplier_name TEXT,
          status TEXT,
          expected_delivery TEXT,
          items_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_po_cache_status
          ON po_cache(status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS mobile_receipt_drafts (
          id TEXT PRIMARY KEY NOT NULL,
          po_id TEXT,
          supplier_id TEXT,
          location TEXT NOT NULL DEFAULT 'shop',
          items_json TEXT NOT NULL,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'draft',
          event_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mobile_transfer_drafts (
          id TEXT PRIMARY KEY NOT NULL,
          product_id INTEGER,
          barcode TEXT NOT NULL,
          product_name TEXT,
          from_location TEXT NOT NULL,
          to_location TEXT NOT NULL,
          requested_qty REAL NOT NULL,
          batch_number TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          event_id TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mobile_product_edit_drafts (
          id TEXT PRIMARY KEY NOT NULL,
          product_id INTEGER,
          barcode TEXT NOT NULL,
          product_name TEXT,
          proposed_sell_price_cents INTEGER,
          proposed_wholesale_price_cents INTEGER,
          proposed_additional_barcode TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          event_id TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS expiring_batches_cache (
          id TEXT PRIMARY KEY NOT NULL,
          product_id TEXT NOT NULL,
          product_name TEXT,
          barcode TEXT,
          unit_type TEXT,
          sell_price_cents INTEGER NOT NULL DEFAULT 0,
          batch_number TEXT,
          expiry_date TEXT NOT NULL,
          quantity_cents INTEGER NOT NULL DEFAULT 0,
          location TEXT NOT NULL DEFAULT 'shop',
          cached_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_expiring_batches_date_loc
          ON expiring_batches_cache(expiry_date ASC, location);

        DELETE FROM catalog_products_fts;
        INSERT INTO catalog_products_fts (product_id, name, category, barcode)
        SELECT
          p.id,
          COALESCE(p.name, ''),
          COALESCE(p.category, ''),
          TRIM(
            COALESCE(p.barcode, '') || ' ' ||
            COALESCE((
              SELECT GROUP_CONCAT(b.barcode, ' ')
              FROM catalog_barcodes b
              WHERE b.product_id = p.id AND b.kind != 'plu'
            ), '')
          )
        FROM catalog_products p;
      `);

      await tx.execAsync('PRAGMA user_version = 3;');
    });
  }

  if (currentVersion < 4) {
    await driver.withExclusiveTransactionAsync(async tx => {
      await tx.execAsync(`
        CREATE TABLE IF NOT EXISTS ocr_queue_local (
          id TEXT PRIMARY KEY NOT NULL,
          idempotency_key TEXT UNIQUE NOT NULL,
          mode TEXT NOT NULL CHECK (mode IN ('image', 'text')),
          image_base64 TEXT,
          mime_type TEXT,
          invoice_text TEXT,
          created_at INTEGER NOT NULL,
          last_error TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_ocr_queue_created
          ON ocr_queue_local(created_at ASC);
      `);
      await tx.execAsync('PRAGMA user_version = 4;');
    });
  }

  if (currentVersion < 5) {
    await driver.withExclusiveTransactionAsync(async tx => {
      const catCols = await tx.getAllAsync<{ name: string }>('PRAGMA table_info(catalog_products);');
      const catColNames = new Set(catCols.map(c => c.name));
      if (!catColNames.has('sync_generation')) {
        await tx.execAsync(
          'ALTER TABLE catalog_products ADD COLUMN sync_generation INTEGER NOT NULL DEFAULT 0;'
        );
      }

      await tx.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_catalog_products_sync_gen
          ON catalog_products(sync_generation);

        DELETE FROM catalog_products_fts;
        INSERT INTO catalog_products_fts (rowid, product_id, name, category, barcode)
        SELECT
          p.rowid,
          p.id,
          COALESCE(p.name, ''),
          COALESCE(p.category, ''),
          TRIM(
            COALESCE(p.barcode, '') || ' ' ||
            COALESCE((
              SELECT GROUP_CONCAT(b.barcode, ' ')
              FROM catalog_barcodes b
              WHERE b.product_id = p.id AND b.kind != 'plu'
            ), '')
          )
        FROM catalog_products p;
      `);

      await tx.execAsync('PRAGMA user_version = 5;');
    });
  }

  if (currentVersion < 6) {
    await driver.withExclusiveTransactionAsync(async tx => {
      const ocrCols = await tx.getAllAsync<{ name: string }>('PRAGMA table_info(ocr_queue_local);');
      const ocrColNames = new Set(ocrCols.map(c => c.name));
      if (!ocrColNames.has('images_json')) {
        await tx.execAsync('ALTER TABLE ocr_queue_local ADD COLUMN images_json TEXT;');
      }
      if (!ocrColNames.has('retry_count')) {
        await tx.execAsync(
          'ALTER TABLE ocr_queue_local ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;'
        );
      }
      if (!ocrColNames.has('permanent_failed')) {
        await tx.execAsync(
          'ALTER TABLE ocr_queue_local ADD COLUMN permanent_failed INTEGER NOT NULL DEFAULT 0;'
        );
      }
      await tx.execAsync(`PRAGMA user_version = ${MOBILE_SQLITE_SCHEMA_VERSION};`);
    });
  }

  return MOBILE_SQLITE_SCHEMA_VERSION;
}

const driverTxQueues = new WeakMap<MobileDatabaseDriver, Promise<unknown>>();
const wrappedDrivers = new WeakMap<MobileDatabaseDriver, MobileDatabaseDriver>();

function withSerializedDriverTx(driver: MobileDatabaseDriver): MobileDatabaseDriver {
  const existing = wrappedDrivers.get(driver);
  if (existing) return existing;

  const enqueueOp = <T>(op: () => Promise<T>): Promise<T> => {
    const prev = driverTxQueues.get(driver) ?? Promise.resolve();
    const next = prev.then(op, op);
    driverTxQueues.set(
      driver,
      next.then(
        () => undefined,
        () => undefined
      )
    );
    return next;
  };

  const wrapped: MobileDatabaseDriver = {
    execAsync: sql => enqueueOp(() => driver.execAsync(sql)),
    runAsync: (sql, params) => enqueueOp(() => driver.runAsync(sql, params)),
    getFirstAsync: <T = Record<string, unknown>>(
      sql: string,
      params?: Parameters<MobileDatabaseDriver['getFirstAsync']>[1]
    ) => enqueueOp(() => driver.getFirstAsync<T>(sql, params)),
    getAllAsync: <T = Record<string, unknown>>(
      sql: string,
      params?: Parameters<MobileDatabaseDriver['getAllAsync']>[1]
    ) => enqueueOp(() => driver.getAllAsync<T>(sql, params)),
    closeAsync: () => enqueueOp(() => driver.closeAsync()),
    withExclusiveTransactionAsync: <T>(
      task: (tx: MobileDatabaseDriver) => Promise<T>
    ): Promise<T> => enqueueOp(() => driver.withExclusiveTransactionAsync(task)),
  };

  wrappedDrivers.set(driver, wrapped);
  return wrapped;
}

let migrationPromise: Promise<void> | null = null;
let migratingDriver: MobileDatabaseDriver | null = null;

export async function ensureMobileDatabaseReady(): Promise<MobileDatabaseDriver | null> {
  const driver = await getMobileDatabaseDriver();
  if (!driver) return null;
  const serialized = withSerializedDriverTx(driver);
  if (initializedDriver === driver) {
    return serialized;
  }
  if (!migrationPromise || migratingDriver !== driver) {
    migratingDriver = driver;
    migrationPromise = runMobileSqliteMigrations(serialized)
      .then(() => {
        initializedDriver = driver;
      })
      .catch(err => {
        if (migratingDriver === driver) {
          migrationPromise = null;
          migratingDriver = null;
        }
        throw err;
      });
  }
  await migrationPromise;
  return serialized;
}

export function resetMobileDatabaseInitState(): void {
  initializedDriver = null;
  migrationPromise = null;
  migratingDriver = null;
}
