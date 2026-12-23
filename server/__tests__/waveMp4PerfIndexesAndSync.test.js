import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { db } = require('../db');

describe('M-P4 SQLite Performance Indexes, Pragmas & Index-Backed Sync Queries', () => {
  it('applies cache_size and temp_store pragmas while preserving synchronous=FULL and WAL', () => {
    const journal = String(db.pragma('journal_mode', { simple: true })).toLowerCase();
    const syncMode = Number(db.pragma('synchronous', { simple: true }));
    const cacheSize = Number(db.pragma('cache_size', { simple: true }));
    const tempStore = Number(db.pragma('temp_store', { simple: true }));

    expect(journal).toBe('wal');
    expect(syncMode).toBe(2); // FULL
    expect(cacheSize).toBeLessThanOrEqual(-16000);
    expect(tempStore).toBe(2); // MEMORY
  });

  it('creates all 0060 performance indexes and hits B-tree indexes for sync cursors', () => {
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map(r => r.name);

    expect(indexes).toContain('idx_expenses_date_id');
    expect(indexes).toContain('idx_loans_issue_date_id');
    expect(indexes).toContain('idx_products_wholesale_barcode');
    expect(indexes).toContain('idx_stock_ledger_prod_loc_id');
    expect(indexes).toContain('idx_stock_ledger_date_type_prod');

    const suppliersPlan = db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM suppliers WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?'
      )
      .all('2026-01-01 00:00:00', 500)
      .map(r => r.detail)
      .join(' ');
    expect(suppliersPlan).toContain('idx_suppliers_updated_id');

    const customersPlan = db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM customers WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?'
      )
      .all('2026-01-01 00:00:00', 500)
      .map(r => r.detail)
      .join(' ');
    expect(customersPlan).toContain('idx_customers_updated_id');

    const poPlan = db
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM purchase_orders WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?'
      )
      .all('2026-01-01 00:00:00', 500)
      .map(r => r.detail)
      .join(' ');
    expect(poPlan).toContain('idx_purchase_orders_updated_id');
  });
});
