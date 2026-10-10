# Database Integrity Check (Q-30)

This system provides a read-only integrity checker that examines the database for broken invariants, mathematical inconsistencies, and orphaned records, without modifying the database.

## How to Run

Via CLI:

```bash
npm run integrity-check -- --json
```

Other CLI flags:

- `--db <path>`: Check a specific database file instead of the default.
- `--quick`: Skip full database page check (uses `PRAGMA quick_check` instead of `integrity_check`).
- `--strict`: Fail (exit code 1) if there are any warnings. By default, it fails only on errors.

Via Admin Endpoint:

```
GET /api/system/integrity
```

## Exit Codes (CLI)

- **0**: OK (No errors, or no warnings if `--strict`).
- **1**: FAIL (Errors found, or warnings found with `--strict`).
- **2**: Usage error or database file cannot be opened.

## Checks

| ID                            | Severity | What it means                                                  |
| ----------------------------- | -------- | -------------------------------------------------------------- |
| `sqlite_integrity`            | error    | Corrupted SQLite pages or internal structures                  |
| `foreign_key_check`           | error    | SQLite foreign key violations                                  |
| `ledger_unbalanced`           | error    | Sum of debits ≠ Sum of credits for a document                  |
| `sale_without_ledger`         | error    | A posted/completed sale is missing ledger entries              |
| `shift_closed_inconsistent`   | error    | Closed shift cash difference math is incorrect                 |
| `shift_diff_entry_missing`    | error    | Missing ledger entry for a shift cash difference               |
| `multiple_open_shifts`        | error    | A cashier has more than one open shift concurrently            |
| `ledger_orphan_ref`           | warning  | A ledger entry points to a deleted or non-existent document    |
| `sale_without_stock_ledger`   | warning  | A posted sale with items did not record stock changes          |
| `stock_ledger_orphan_product` | warning  | Stock ledger entry exists for a deleted product                |
| `negative_stock`              | warning  | A product's shopStock or warehouseStock is < 0                 |
| `open_shift_stale`            | warning  | A shift has been open for more than 24 hours                   |
| `customer_negative_balance`   | warning  | A customer has a negative debt or credit balance               |
| `supplier_invoice_arithmetic` | warning  | Supplier invoice total/paid/due math is incorrect or negative  |
| `backup_stale`                | warning  | No offsite backup was completed in the last 36 hours           |
| `stock_ledger_drift`          | info     | Discrepancy between products stock column and stock_ledger sum |
| `cancelled_sale_live_effects` | info     | A cancelled sale still has ledger or stock_ledger entries      |
| `table_counts`                | info     | Row counts of major business entities                          |
| `ledger_account_balances`     | info     | Total debit and credit cents per account                       |

## Not Measured

The following aspects are explicitly NOT measured by this tool:

- Shift cash vs sales reconciliation.
- The precise semantic meaning of "treasury".
- Whether `lastBackupAt` corresponds to a local or an offsite backup.

## Automation Example

You can schedule the CLI using Windows Task Scheduler to run daily. Example command (documentation only):

```cmd
schtasks /create /tn "SuperPOS Integrity Check" /tr "npm run integrity-check -- --json" /sc daily /st 02:00
```
