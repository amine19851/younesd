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
               SUM(COALESCE(debitCents, CAST(ROUND(debit*100) AS INTEGER))) as d_cents,
               SUM(COALESCE(creditCents, CAST(ROUND(credit*100) AS INTEGER))) as c_cents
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

    addCheck('negative_stock', 'Products with negative stock', 'warning', () => {
      const rows = db
        .prepare(
          `
        SELECT id
        FROM products
        WHERE shopStock < 0 OR warehouseStock < 0
      `
        )
        .all();
      return { count: rows.length, samples: rows.map(r => r.id) };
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
        UNION ALL
        SELECT p.id as productId, 'warehouse' as location, p.warehouseStock as stock,
               COALESCE((SELECT SUM(qty_change) FROM stock_ledger WHERE product_id = p.id AND location = 'warehouse'), 0) as ledger
        FROM products p
      `
        )
        .all();
      const drift = rows.filter(r => Math.abs(r.stock - r.ledger) > 0.000001);
      drift.sort((a, b) => Math.abs(b.stock - b.ledger) - Math.abs(a.stock - a.ledger));
      return {
        count: drift.length,
        samples: drift,
        note: 'products created with an initial stock have no opening ledger entry, so drift is expected and informational only.',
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
              HAVING SUM(COALESCE(debitCents, CAST(ROUND(debit*100) AS INTEGER))) !=
                     SUM(COALESCE(creditCents, CAST(ROUND(credit*100) AS INTEGER)))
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
               SUM(COALESCE(debitCents, CAST(ROUND(debit*100) AS INTEGER))) as d_cents,
               SUM(COALESCE(creditCents, CAST(ROUND(credit*100) AS INTEGER))) as c_cents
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

    return result;
  },
};
