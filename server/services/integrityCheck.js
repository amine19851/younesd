const fs = require('fs');
const path = require('path');
const { uploadsDir } = require('../config/paths');
const { getNegativeStockPolicy } = require('./negativeStockPolicyService');

module.exports = {
  runIntegrityChecks(db, opts = {}) {
    const {
      quick = false,
      now = new Date(),
      staleShiftHours = 24,
      backupMaxAgeHours = 36,
      sampleLimit = 20,
      backupStatus,
    } = opts;

    const result = {
      ok: true,
      generatedAt: new Date().toISOString(),
      summary: { error: 0, warning: 0, info: 0 },
      checks: [],
    };

    const addCheck = (id, title, severity, runFn) => {
      let status = 'skipped';
      let count = 0;
      let samples = [];
      let note = undefined;
      const startMs = Date.now();
      try {
        const res = runFn();
        if (res && res.skipped) {
          status = 'skipped';
          note = res.note;
        } else {
          count = res.count;
          samples = res.samples ? res.samples.slice(0, sampleLimit) : [];
          if (res.note) note = res.note;

          if (severity === 'error' || severity === 'warning') {
            status = count > 0 ? 'fail' : 'pass';
          } else {
            status = 'pass';
          }
        }
      } catch (err) {
        status = 'skipped';
        note = err.message;
      }
      const ms = Date.now() - startMs;

      if (status === 'fail') {
        result.summary[severity]++;
        if (severity === 'error') {
          result.ok = false;
        }
      }

      result.checks.push({
        id,
        title,
        severity,
        status,
        count,
        samples,
        note,
        ms,
      });
    };

    const hasTable = tableName => {
      try {
        return !!db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(tableName);
      } catch {
        return false;
      }
    };

    const hasColumn = (tableName, columnName) => {
      try {
        if (!hasTable(tableName)) return false;
        const cols = db.prepare(`PRAGMA table_info("${tableName}")`).all();
        return cols.some(c => c.name === columnName);
      } catch {
        return false;
      }
    };

    // ERROR CHECKS
    addCheck('sqlite_integrity', 'Database internal integrity', 'error', () => {
      const pragma = quick ? 'quick_check' : 'integrity_check';
      const rows = db.pragma(pragma);
      const val = rows.length === 1 && Object.values(rows[0])[0] === 'ok';
      if (!val) {
        return { count: rows.length, samples: rows };
      }
      return { count: 0, samples: [] };
    });

    addCheck('foreign_key_check', 'Foreign key constraints', 'error', () => {
      const rows = db.pragma('foreign_key_check');
      return { count: rows.length, samples: rows };
    });

    addCheck('ledger_unbalanced', 'Unbalanced ledger documents', 'error', () => {
      const rows = db
        .prepare(
          `
        SELECT documentRef, 
               SUM(COALESCE(debitCents, 0)) as d_cents,
               SUM(COALESCE(creditCents, 0)) as c_cents
        FROM ledger
        WHERE documentRef IS NOT NULL AND documentRef != ''
        GROUP BY documentRef
        HAVING d_cents <> c_cents
      `
        )
        .all();
      return {
        count: rows.length,
        samples: rows.map(r => ({
          documentRef: r.documentRef,
          debitCents: r.d_cents,
          creditCents: r.c_cents,
        })),
      };
    });

    addCheck('sale_without_ledger', 'Posted sale documents without ledger rows', 'error', () => {
      const rows = db
        .prepare(
          `
        SELECT id
        FROM documents
        WHERE type = 'sale' AND status IN ('posted','completed')
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE ledger.documentRef = documents.id)
      `
        )
        .all();
      return { count: rows.length, samples: rows.map(r => r.id) };
    });

    addCheck(
      'shift_closed_inconsistent',
      'Closed shifts with inconsistent cash math',
      'error',
      () => {
        const rows = db
          .prepare(
            `
        SELECT id
        FROM shifts
        WHERE status = 'closed'
          AND (closed_at IS NULL 
               OR expected_cash_cents IS NULL 
               OR actual_cash_cents IS NULL 
               OR difference_cents IS NULL 
               OR difference_cents <> (actual_cash_cents - expected_cash_cents))
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck(
      'shift_diff_entry_missing',
      'Closed shifts with missing difference ledger entry',
      'error',
      () => {
        const rows = db
          .prepare(
            `
        SELECT id
        FROM shifts
        WHERE status = 'closed' AND difference_cents <> 0
          AND NOT EXISTS (SELECT 1 FROM ledger WHERE ledger.documentRef = 'SHIFT-' || shifts.id)
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck('multiple_open_shifts', 'Cashiers with multiple open shifts', 'error', () => {
      const rows = db
        .prepare(
          `
        SELECT cashier_user_id, COUNT(*) as c
        FROM shifts
        WHERE status = 'open'
        GROUP BY cashier_user_id
        HAVING c > 1
      `
        )
        .all();
      return { count: rows.length, samples: rows.map(r => r.cashier_user_id) };
    });

    // WARNING CHECKS
    addCheck(
      'ledger_orphan_ref',
      'Ledger documentRef without corresponding document',
      'warning',
      () => {
        const rows = db
          .prepare(
            `
        SELECT DISTINCT documentRef
        FROM ledger
        WHERE documentRef IS NOT NULL AND documentRef != '' 
          AND documentRef NOT LIKE 'SHIFT-%'
          AND documentRef NOT LIKE 'REC-%'
          AND documentRef NOT LIKE 'MOB-COUNT-%'
          AND NOT EXISTS (SELECT 1 FROM documents WHERE documents.id = ledger.documentRef)
          AND NOT EXISTS (
            SELECT 1 FROM inventory_adjustments
            WHERE ('ADJ-' || inventory_adjustments.idempotencyKey) = ledger.documentRef
               OR inventory_adjustments.idempotencyKey = ledger.documentRef
          )
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.documentRef) };
      }
    );

    addCheck(
      'sale_without_stock_ledger',
      'Posted sales without stock ledger impact',
      'warning',
      () => {
        const rows = db
          .prepare(
            `
        SELECT id
        FROM documents
        WHERE type = 'sale' AND status IN ('posted','completed')
          AND json_valid(details) = 1 
          AND json_array_length(json_extract(details, '$.cart')) > 0
          AND NOT EXISTS (SELECT 1 FROM stock_ledger WHERE stock_ledger.voucher_ref = documents.id)
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck(
      'stock_ledger_orphan_product',
      'Stock ledger rows for missing products',
      'warning',
      () => {
        const rows = db
          .prepare(
            `
        SELECT DISTINCT product_id
        FROM stock_ledger
        WHERE NOT EXISTS (SELECT 1 FROM products WHERE products.id = stock_ledger.product_id)
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.product_id) };
      }
    );

    const negativeStockMode = hasTable('settings') ? getNegativeStockPolicy(db).mode : 'off';
    const hasAllowNegativeCol = hasColumn('products', 'allowNegativeStock');
    let negativeCheckSeverity = 'warning';
    if (negativeStockMode === 'global') {
      negativeCheckSeverity = 'info';
    } else if (negativeStockMode === 'per_product') {
      if (hasAllowNegativeCol) {
        const unauthorizedRow = db
          .prepare(
            `SELECT 1 AS hit FROM products
             WHERE (shopStock < 0 OR warehouseStock < 0)
               AND COALESCE(allowNegativeStock, 0) = 0
             LIMIT 1`
          )
          .get();
        negativeCheckSeverity = unauthorizedRow ? 'warning' : 'info';
      } else {
        negativeCheckSeverity = 'info';
      }
    }

    addCheck('negative_stock', 'Products with negative stock', negativeCheckSeverity, () => {
      if (
        negativeStockMode === 'per_product' &&
        hasAllowNegativeCol &&
        negativeCheckSeverity === 'warning'
      ) {
        const rows = db
          .prepare(
            `
          SELECT id
          FROM products
          WHERE (shopStock < 0 OR warehouseStock < 0)
            AND COALESCE(allowNegativeStock, 0) = 0
        `
          )
          .all();
        return {
          count: rows.length,
          samples: rows.map(r => r.id),
          note: 'Unauthorized negative stock under per_product policy',
        };
      }
      const rows = db
        .prepare(
          `
        SELECT id
        FROM products
        WHERE shopStock < 0 OR warehouseStock < 0
      `
        )
        .all();
      return {
        count: rows.length,
        samples: rows.map(r => r.id),
        ...(negativeStockMode !== 'off'
          ? { note: `Optional negative stock policy enabled (${negativeStockMode})` }
          : {}),
      };
    });

    addCheck('open_shift_stale', 'Stale open shifts', 'warning', () => {
      const thresholdMs = now.getTime() - staleShiftHours * 3600000;
      const thresholdIso = new Date(thresholdMs).toISOString();
      const rows = db
        .prepare(
          `
        SELECT id
        FROM shifts
        WHERE status = 'open' AND opened_at < ?
      `
        )
        .all(thresholdIso);
      return { count: rows.length, samples: rows.map(r => r.id) };
    });

    addCheck('customer_negative_balance', 'Customers with negative balances', 'warning', () => {
      const rows = db
        .prepare(
          `
        SELECT id
        FROM customers
        WHERE currentDebtCents < 0 OR creditBalanceCents < 0
      `
        )
        .all();
      return { count: rows.length, samples: rows.map(r => r.id) };
    });

    addCheck(
      'supplier_invoice_arithmetic',
      'Supplier invoices with broken arithmetic',
      'warning',
      () => {
        const rows = db
          .prepare(
            `
        SELECT id
        FROM supplier_invoices
        WHERE dueAmountCents <> (totalAmountCents - paidAmountCents)
           OR paidAmountCents > totalAmountCents
           OR dueAmountCents < 0
           OR totalAmountCents < 0
           OR paidAmountCents < 0
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck(
      'orphan_attachments',
      'Orphaned digital attachment records or missing files on disk',
      'warning',
      () => {
        if (!hasTable('document_attachments')) {
          return { skipped: true, note: 'document_attachments not available' };
        }
        const rows = db
          .prepare('SELECT id, entity_type, entity_id, file_path FROM document_attachments')
          .all();
        if (rows.length === 0) return { count: 0, samples: [] };

        const uploadsRoot = path.resolve(uploadsDir);
        const existsByQuery = {
          product: hasTable('products')
            ? db.prepare('SELECT 1 FROM products WHERE CAST(id AS TEXT) = ? LIMIT 1')
            : null,
          expense: hasTable('expenses')
            ? db.prepare('SELECT 1 FROM expenses WHERE CAST(id AS TEXT) = ? LIMIT 1')
            : null,
          supplier_invoice: hasTable('supplier_invoices')
            ? db.prepare('SELECT 1 FROM supplier_invoices WHERE CAST(id AS TEXT) = ? LIMIT 1')
            : null,
          purchase_order: hasTable('purchase_orders')
            ? db.prepare('SELECT 1 FROM purchase_orders WHERE CAST(id AS TEXT) = ? LIMIT 1')
            : null,
        };
        const docExistsStmt = hasTable('documents')
          ? db.prepare('SELECT 1 FROM documents WHERE CAST(id AS TEXT) = ? LIMIT 1')
          : null;

        const orphans = [];
        for (const row of rows) {
          const et = String(row.entity_type || '').trim();
          const eid = String(row.entity_id || '').trim();
          let parentExists = true;
          if (Object.prototype.hasOwnProperty.call(existsByQuery, et)) {
            const stmt = existsByQuery[et];
            if (stmt) parentExists = Boolean(stmt.get(eid));
          } else if (
            docExistsStmt &&
            ['purchase', 'payment', 'customer_payment', 'sale', 'return'].includes(et)
          ) {
            parentExists = Boolean(docExistsStmt.get(eid));
          }

          const safePath = row.file_path ? path.resolve(uploadsRoot, String(row.file_path)) : null;
          const fileMissing =
            !safePath ||
            safePath === uploadsRoot ||
            !safePath.startsWith(uploadsRoot + path.sep) ||
            !fs.existsSync(safePath);

          if (!parentExists || fileMissing) {
            orphans.push({
              id: row.id,
              entityType: et,
              entityId: eid,
              reason: !parentExists ? 'missing_parent_entity' : 'missing_file_on_disk',
            });
          }
        }
        return { count: orphans.length, samples: orphans };
      }
    );

    addCheck('backup_stale', 'Backups are stale or missing', 'warning', () => {
      if (backupStatus === undefined) return { skipped: true, note: 'Backup status not provided' };
      if (!backupStatus.lastBackupAt) return { count: 1, samples: ['No backup completed'] };
      const maxAgeMs = backupMaxAgeHours * 3600000;
      const backupTimeMs = new Date(backupStatus.lastBackupAt).getTime();
      if (now.getTime() - backupTimeMs > maxAgeMs) {
        return { count: 1, samples: [backupStatus.lastBackupAt] };
      }
      return { count: 0, samples: [] };
    });

    // INFO CHECKS
    addCheck('stock_ledger_drift', 'Product stock vs ledger drift', 'info', () => {
      const rows = db
        .prepare(
          `
        SELECT p.id as productId, 'shop' as location, p.shopStock as stock, 
               COALESCE((SELECT SUM(qty_change) FROM stock_ledger WHERE product_id = p.id AND location = 'shop'), 0) as ledger
        FROM products p
        WHERE (p.status IS NULL OR p.status != 'deleted')
          AND (p.metadata IS NULL OR COALESCE(json_extract(p.metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
        UNION ALL
        SELECT p.id as productId, 'warehouse' as location, p.warehouseStock as stock,
               COALESCE((SELECT SUM(qty_change) FROM stock_ledger WHERE product_id = p.id AND location = 'warehouse'), 0) as ledger
        FROM products p
        WHERE (p.status IS NULL OR p.status != 'deleted')
          AND (p.metadata IS NULL OR COALESCE(json_extract(p.metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
      `
        )
        .all();
      const drift = rows.filter(r => Math.abs(r.stock - r.ledger) > 0.000001);
      drift.sort((a, b) => Math.abs(b.stock - b.ledger) - Math.abs(a.stock - a.ledger));
      return {
        count: drift.length,
        samples: drift,
        note: 'Excludes composite bundles and soft-deleted products; highlights any unrecorded stock mutation.',
      };
    });

    addCheck(
      'cancelled_sale_live_effects',
      'Cancelled sales with live ledger effects',
      'info',
      () => {
        const rows = db
          .prepare(
            `
        SELECT id
        FROM documents
        WHERE type = 'sale' AND status = 'cancelled'
          AND (
            EXISTS (
              SELECT 1 FROM stock_ledger
              WHERE voucher_ref = documents.id
              GROUP BY product_id, location
              HAVING SUM(qty_change) != 0
            )
            OR EXISTS (
              SELECT 1 FROM ledger
              WHERE documentRef = documents.id
              GROUP BY account
              HAVING SUM(COALESCE(debitCents, 0)) !=
                     SUM(COALESCE(creditCents, 0))
            )
          )
      `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck('table_counts', 'Row counts for core tables', 'info', () => {
      const tables = [
        'products',
        'documents',
        'ledger',
        'stock_ledger',
        'customers',
        'shifts',
        'shift_cash_events',
        'suppliers',
        'supplier_invoices',
      ];
      const samples = [];
      for (const t of tables) {
        try {
          const count = db.prepare(`SELECT COUNT(*) as c FROM "${t}"`).get().c;
          samples.push({ table: t, count });
        } catch {
          samples.push({ table: t, count: 'skipped' });
        }
      }
      return { count: tables.length, samples };
    });

    addCheck('ledger_account_balances', 'Ledger account balances', 'info', () => {
      const rows = db
        .prepare(
          `
        SELECT account, 
               SUM(COALESCE(debitCents, 0)) as d_cents,
               SUM(COALESCE(creditCents, 0)) as c_cents
        FROM ledger
        GROUP BY account
      `
        )
        .all();
      return {
        count: rows.length,
        samples: rows.map(r => ({
          account: r.account,
          debitCents: r.d_cents,
          creditCents: r.c_cents,
        })),
      };
    });

    // WAVE 2 WARNING CHECKS
    addCheck(
      'product_batches_duplicate_location',
      'Duplicate product batch numbers in same location',
      'warning',
      () => {
        if (!hasTable('product_batches') || !hasColumn('product_batches', 'location')) {
          return { skipped: true, note: 'product_batches.location not available' };
        }
        const rows = db
          .prepare(
            `
            SELECT productId, batchNumber, COALESCE(location, 'shop') as location, COUNT(*) as c
            FROM product_batches
            GROUP BY productId, batchNumber, COALESCE(location, 'shop')
            HAVING c > 1
          `
          )
          .all();
        return { count: rows.length, samples: rows };
      }
    );

    addCheck(
      'product_batches_negative_qty',
      'Product batches with negative quantity',
      'warning',
      () => {
        if (!hasTable('product_batches')) {
          return { skipped: true, note: 'product_batches not available' };
        }
        const rows = db
          .prepare(
            'SELECT id, productId, batchNumber, quantityCents FROM product_batches WHERE quantityCents < 0'
          )
          .all();
        return { count: rows.length, samples: rows };
      }
    );

    addCheck(
      'product_batches_exceed_stock',
      'Active product_batches totals exceeding location stock',
      'warning',
      () => {
        if (!hasTable('product_batches')) {
          return { skipped: true, note: 'product_batches not available' };
        }
        const rows = db
          .prepare(
            `SELECT pb.productId, COALESCE(pb.location, 'shop') AS location,
                    SUM(pb.quantityCents) AS batchCents,
                    CASE WHEN COALESCE(pb.location, 'shop') = 'warehouse'
                      THEN COALESCE(p.warehouseStock, 0)
                      ELSE COALESCE(p.shopStock, 0)
                    END AS locStock
             FROM product_batches pb
             JOIN products p ON p.id = pb.productId
             WHERE pb.quantityCents > 0
               AND (p.status IS NULL OR (p.status != 'deleted' AND p.status != 'archived'))
             GROUP BY pb.productId, COALESCE(pb.location, 'shop')
             HAVING SUM(pb.quantityCents) > CAST(ROUND(MAX(0, CASE WHEN COALESCE(pb.location, 'shop') = 'warehouse' THEN COALESCE(p.warehouseStock, 0) ELSE COALESCE(p.shopStock, 0) END) * 100) AS INTEGER) + 1`
          )
          .all();
        return { count: rows.length, samples: rows };
      }
    );

    addCheck(
      'purchase_missing_inventory_ledger',
      'Posted purchases missing Inventory GL or stock ledger',
      'warning',
      () => {
        if (!hasColumn('ledger', 'account') || !hasTable('stock_ledger')) {
          return { skipped: true, note: 'ledger.account or stock_ledger not available' };
        }
        const rows = db
          .prepare(
            `
            SELECT id
            FROM documents
            WHERE type = 'purchase'
              AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
              AND (
                NOT EXISTS (
                  SELECT 1 FROM ledger l
                  WHERE l.documentRef = documents.id AND l.account = 'Inventory'
                )
                OR NOT EXISTS (
                  SELECT 1 FROM stock_ledger sl WHERE sl.voucher_ref = documents.id
                )
              )
          `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck('return_missing_ledger', 'Active returns without ledger rows', 'warning', () => {
      if (!hasTable('ledger') || !hasTable('documents')) {
        return { skipped: true, note: 'documents or ledger not available' };
      }
      const rows = db
        .prepare(
          `
            SELECT id
            FROM documents
            WHERE type = 'return'
              AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
              AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.documentRef = documents.id)
          `
        )
        .all();
      return { count: rows.length, samples: rows.map(r => r.id) };
    });

    // WAVE 2 INFO OBSERVABILITY CHECKS
    addCheck(
      'sale_missing_document_items',
      'Posted sales missing relational document_items rows',
      'info',
      () => {
        if (!hasTable('document_items') || !hasColumn('documents', 'details')) {
          return { skipped: true, note: 'document_items or documents.details not available' };
        }
        const rows = db
          .prepare(
            `
            SELECT id
            FROM documents
            WHERE type = 'sale'
              AND status IN ('posted', 'completed', 'مكتمل', 'مكتملة')
              AND json_valid(details) = 1
              AND json_array_length(json_extract(details, '$.cart')) > 0
              AND NOT EXISTS (SELECT 1 FROM document_items di WHERE di.document_id = documents.id)
          `
          )
          .all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck(
      'document_missing_cashier_user_id',
      'Documents without linked cashier_user_id',
      'info',
      () => {
        if (!hasColumn('documents', 'cashier_user_id')) {
          return { skipped: true, note: 'documents.cashier_user_id not available' };
        }
        const rows = db.prepare('SELECT id FROM documents WHERE cashier_user_id IS NULL').all();
        return { count: rows.length, samples: rows.map(r => r.id) };
      }
    );

    addCheck(
      'inventory_gl_vs_stock_valuation',
      'Inventory GL balance vs product stock valuation',
      'info',
      () => {
        if (!hasColumn('ledger', 'account') || !hasColumn('products', 'buyPriceCents')) {
          return { skipped: true, note: 'ledger.account or products.buyPriceCents not available' };
        }
        const glRow = db
          .prepare(
            `SELECT COALESCE(SUM(COALESCE(debitCents, 0) - COALESCE(creditCents, 0)), 0) as glCents
             FROM ledger WHERE account = 'Inventory'`
          )
          .get();
        const stockRow = db
          .prepare(
            `SELECT
               COALESCE(SUM(CAST(ROUND(MAX(0, COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) * COALESCE(buyPriceCents, 0)) AS INTEGER)), 0) as stockValueCents,
               COALESCE(SUM(CAST(ROUND(ABS(MIN(0, COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0))) * COALESCE(buyPriceCents, 0)) AS INTEGER)), 0) as openNegativeStockValueCents
             FROM products
             WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
               AND (metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))`
          )
          .get();
        const glCents = glRow?.glCents || 0;
        const stockValueCents = stockRow?.stockValueCents || 0;
        const openNegativeStockValueCents = stockRow?.openNegativeStockValueCents || 0;
        const diffCents = glCents - stockValueCents;
        const adjustedDiffCents = glCents - (stockValueCents - openNegativeStockValueCents);
        return {
          count: Math.abs(adjustedDiffCents) > 100 ? 1 : 0,
          samples: [
            {
              glCents,
              stockValueCents,
              diffCents,
              openNegativeStockValueCents,
              adjustedDiffCents,
            },
          ],
        };
      }
    );

    return result;
  },
};
