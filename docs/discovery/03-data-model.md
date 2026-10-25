# Data Model & Storage Audit (DISCOVERY-1)

## 1. SQLite Schema Overview

- **Current `user_version`:** `30` [MEASURED via in-memory migration runner].
- **Total Tables:** 40 tables [MEASURED].
- **Total Triggers:** 54 triggers [MEASURED].
- **Total Indexes:** 50 indexes [MEASURED].
- **Money Units Standard:** All financial paths calculate in **integer cents** (`*Cents`, where 100 cents = 1.00 DZD). Legacy `REAL` columns (`amount`, `buyPrice`, `sellPrice`, `debit`, `credit`) are kept in sync via automated SQLite triggers (`trg_money_cents_*_ai/au`) [CONFIRMED 0025_fix_money_cents_triggers.sql:1].

---

## 2. Table Inventory & Core Schema Details

| Table Name               | Primary Key                     | Foreign Keys                                       | Key Indexes                                                                                    | Purpose                                      | Money Columns                                                                                           |
| :----------------------- | :------------------------------ | :------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `products`               | `id` (INTEGER AUTO)             | None                                               | `barcode` (UNIQUE), `idx_products_category`, `idx_products_search`                             | Inventory catalog & stock counts             | `buyPriceCents`, `sellPriceCents`, `creditPriceCents`, `wholesalePriceCents`, `semiWholesalePriceCents` |
| `documents`              | `id` (TEXT)                     | None                                               | `idx_docs_date`, `idx_documents_type`, `idx_documents_status`, `idx_documents_idempotency_key` | Sales invoices, returns, purchase receipts   | `amountCents`                                                                                           |
| `document_items`         | `id` (INTEGER AUTO)             | `document_id` $\rightarrow$ `documents(id)`        | `idx_document_items_document_id`, `idx_document_items_product_id`                              | Shadow ledger of individual sold line items  | `priceCents`, `costCents`                                                                               |
| `ledger`                 | `id` (TEXT)                     | None                                               | `idx_ledger_ref`, `idx_ledger_date`                                                            | Double-entry general ledger entries          | `debitCents`, `creditCents`                                                                             |
| `stock_ledger`           | `id` (INTEGER AUTO)             | `product_id` $\rightarrow$ `products(id)`          | `idx_stock_ledger_date`, `idx_stock_ledger_prod`                                               | Perpetual inventory stock ledger             | `valuation_rate_cents`                                                                                  |
| `customers`              | `id` (INTEGER AUTO)             | None                                               | `idx_customers_phone`, `idx_customers_name`                                                    | Customer balances, debts, and contact info   | `currentDebtCents`, `creditBalanceCents`, `creditLimitCents`, `lifetimeValueCents`                      |
| `suppliers`              | `id` (INTEGER AUTO)             | None                                               | None                                                                                           | Vendor registry and payable balances         | `balanceCents`                                                                                          |
| `purchase_orders`        | `id` (TEXT)                     | `supplierId` $\rightarrow$ `suppliers(id)`         | `idx_purchase_orders_supplierId`                                                               | Procurement purchase orders                  | `totalAmountCents`                                                                                      |
| `supplier_invoices`      | `id` (TEXT)                     | `supplierId` $\rightarrow$ `suppliers(id)`         | `idx_supplier_invoices_supplierId`                                                             | Invoices received from vendors               | `totalAmountCents`, `paidAmountCents`, `dueAmountCents`                                                 |
| `supplier_invoice_items` | `id` (INTEGER AUTO)             | `invoice_id` $\rightarrow$ `supplier_invoices(id)` | `idx_supplier_invoice_items_invoice`                                                           | Line items of supplier invoices              | `unitCostCents`, `subtotalCents`                                                                        |
| `shifts`                 | `id` (INTEGER AUTO)             | None                                               | None                                                                                           | Cashier shift sessions and cash counts       | `opening_cash_cents`, `expected_cash_cents`, `actual_cash_cents`, `difference_cents`                    |
| `shift_cash_events`      | `id` (INTEGER AUTO)             | `shift_id` $\rightarrow$ `shifts(id)`              | `idx_shift_cash_events_shift_id`                                                               | Cash in/out movements during a shift         | `amount_cents`                                                                                          |
| `product_batches`        | `id` (TEXT)                     | `productId` $\rightarrow$ `products(id)`           | `idx_batches_product`, `idx_batches_expiry`                                                    | Expiry date batches for FEFO tracking        | `quantityCents`, `costCents`                                                                            |
| `product_daily_sales`    | `(productId, date)` (COMPOSITE) | `productId` $\rightarrow$ `products(id)`           | `idx_daily_sales_date`                                                                         | Aggregated sales history per product/day     | None                                                                                                    |
| `inventory_adjustments`  | `id` (TEXT)                     | None                                               | `idx_adj_created_at`, `idx_inventory_adjustments_productId`                                    | Reconciliations and stock adjustment records | `valueDiffCents`                                                                                        |
| `expenses`               | `id` (TEXT)                     | None                                               | None                                                                                           | Operating expenses registry                  | `amountCents`                                                                                           |
| `fixed_assets`           | `id` (TEXT)                     | None                                               | None                                                                                           | Fixed asset tracking & depreciation          | `purchaseValueCents`, `salvageValueCents`, `accumulatedDepreciationCents`                               |
| `loans`                  | `id` (TEXT)                     | None                                               | None                                                                                           | Store borrowings and debt contracts          | `totalAmountCents`, `paidAmountCents`                                                                   |
| `loan_payments`          | `id` (TEXT)                     | `loanId` $\rightarrow$ `loans(id)`                 | `idx_loan_payments_loan_id`                                                                    | Individual installments paid against loans   | `amountCents`                                                                                           |
| `sessions`               | `token` (TEXT)                  | `user_id` $\rightarrow$ `app_users(id)`            | `idx_sessions_user_id`                                                                         | Revocable server-side login sessions         | None                                                                                                    |
| `login_attempts`         | `key` (TEXT)                    | None                                               | `idx_login_attempts_updated`                                                                   | Failed login throttle tracking (user/IP)     | None                                                                                                    |
| `audit_logs`             | `id` (INTEGER AUTO)             | None                                               | `idx_audit_logs_timestamp`, `idx_audit_logs_action`, `idx_audit_logs_actor`                    | System audit trail                           | None                                                                                                    |
| `settings`               | `key` (TEXT PK)                 | None                                               | None                                                                                           | Key-value store configuration                | Text representation                                                                                     |

---

## 3. Migration Sequence & Version History

| Migration File                          | User Version | Purpose & Changes                                         |
| :-------------------------------------- | :----------- | :-------------------------------------------------------- |
| `0001_baseline.sql`                     | 1            | Initial schema baseline                                   |
| `0002_full_schema.sql`                  | 2            | Full frozen schema, triggers, core tables                 |
| `0003_money_cents_extensions.sql`       | 3            | Addition of integer cents columns                         |
| `0004_suppliers_purchases.sql`          | 4            | Procurement & supplier tables                             |
| `0005_database_integrity.sql`           | 5            | Foreign keys, checks, integrity constraints               |
| `0006_audit_logs.sql`                   | 6            | Audit trail logging table                                 |
| `0007_performance_indexes.sql`          | 7            | B-tree performance indexing on hot foreign keys           |
| `0008_user_token_version.sql`           | 8            | JWT revocation via `token_version` in `app_users`         |
| `0009_update_suppliers_schema.sql`      | 9            | Added balance and contact details to suppliers            |
| `0010_cancel_invoice.sql`               | 10           | Cancelled status and cancellation tracking                |
| `0011_ai_token_optimization.sql`        | 11           | Prompt caching for Gemini AI routes                       |
| `0012_idempotency_log.sql`              | 12           | Table for tracking client request UUIDs                   |
| `0013_mobile_sync.sql`                  | 13           | Mobile device registration and event sourcing             |
| `0014_pending_mobile_counts.sql`        | 14           | Staging table for mobile inventory counts                 |
| `0015_shifts.sql`                       | 15           | POS shifts and cash drawer tracking                       |
| `0016_batches.sql`                      | 16           | Product batches with expiry dates (FEFO)                  |
| `0017_product_daily_sales.sql`          | 17           | Daily sales tracking for restock prediction               |
| `0018_idempotency.sql`                  | 18           | Centralized idempotency storage                           |
| `0019_users_roles.sql`                  | 19           | Role-based permission tables                              |
| `0020_document_items_shadow_ledger.sql` | 20           | Itemized sales shadow ledger table                        |
| `0021_sessions.sql`                     | 21           | Server-side opaque sessions table                         |
| `0022_add_must_change_credentials.sql`  | 22           | Forced password reset flag on `app_users`                 |
| `0023_shift_v2.sql`                     | 23           | Enhanced shift cash events table                          |
| `0024_idempotency_key_index.sql`        | 24           | Index on `documents.idempotencyKey`                       |
| `0025_fix_money_cents_triggers.sql`     | 25           | Guard triggers against clobbering exact cents             |
| `0026_branch_ready_schema.sql`          | 26           | Multi-branch column `branch_id` across entities           |
| `0027_supplier_invoice_items.sql`       | 27           | Itemized breakdown of supplier invoices                   |
| `0028_session_last_activity.sql`        | 28           | `last_activity_at` on sessions for idle timeout           |
| `0029_cents_not_null.sql`               | 29           | NOT NULL constraints on all `*Cents` columns              |
| `0030_login_throttle.sql`               | 30           | Persistent login attempt tracking for brute-force defense |

---

## 4. General Ledger Chart of Accounts

| Flow / Operation             | Debit Account        | Credit Account       | Implemented In                                                                              |
| :--------------------------- | :------------------- | :------------------- | :------------------------------------------------------------------------------------------ |
| **Cash Sale**                | `Cash`               | `SalesRevenue`       | [checkoutLogic.js:158, 188](file:///d:/SuperPOS_home/server/checkoutLogic.js#L158)          |
| **Credit Sale**              | `AccountsReceivable` | `SalesRevenue`       | [checkoutLogic.js:167, 188](file:///d:/SuperPOS_home/server/checkoutLogic.js#L167)          |
| **Card / Split Sale**        | `Bank` + `Cash`      | `SalesRevenue`       | [checkoutLogic.js:226, 238](file:///d:/SuperPOS_home/server/checkoutLogic.js#L226)          |
| **Sale COGS Deduction**      | `COGS`               | `Inventory`          | [posService.js:585-605](file:///d:/SuperPOS_home/server/services/posService.js#L585-L605)   |
| **Purchase Receipt**         | `Inventory`          | `AccountsPayable`    | [purchaseRoutes.js:146, 157](file:///d:/SuperPOS_home/server/routes/purchaseRoutes.js#L146) |
| **Sales Return (Cash)**      | `SalesRevenue`       | `Cash`               | [posRoutes.js:520](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L520)                |
| **Sales Return (Credit)**    | `SalesRevenue`       | `AccountsReceivable` | [posRoutes.js:525](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L525)                |
| **Sales Return COGS**        | `Inventory`          | `COGS`               | [posRoutes.js:538-555](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L538-L555)       |
| **Shift Shortage (Deficit)** | `cash_over_short`    | `cash`               | [shift.service.js:173, 180](file:///d:/SuperPOS_home/server/services/shift.service.js#L173) |
| **Shift Overage (Surplus)**  | `cash`               | `cash_over_short`    | [shift.service.js:173, 180](file:///d:/SuperPOS_home/server/services/shift.service.js#L173) |
| **Customer Debt Payment**    | `Cash`               | `AccountsReceivable` | [inventoryRoutes.js:330](file:///d:/SuperPOS_home/server/routes/inventoryRoutes.js#L330)    |

---

## 5. Stock Model: Triad Architecture

1. **`products.shopStock` & `products.warehouseStock`:** Direct integer/numeric counters on the `products` row. Updated immediately on checkout (`UPDATE products SET shopStock = shopStock - ?`).
2. **`stock_ledger`:** Immutable transactional journal of stock movements. Records `productId`, `location` (`'shop'` / `'warehouse'`), `qtyChange` (signed float), `valuationRateCents`, `voucherType`, and `voucherRef`.
   - Closed whitelist of 8 voucher types: `'Sales Invoice'`, `'Sales Invoice - Composite Component'`, `'Sales Return'`, `'Purchase Receipt'`, `'Inventory Adjustment'`, `'Inventory Reconciliation'`, `'Pack/Unpack'`, `'تصحيح'`.
3. **`product_batches`:** Expiry date tracking for FEFO (First-Expired, First-Out). Deducted as a secondary side effect via `deductBatchFEFO` [CONFIRMED fefoService.js:1].

---

## 6. Enforced Invariants vs Assumed Invariants

- **`debit = credit` (Balanced Entry):**
  - **Enforced:** In [treasuryRoutes.js:validateFinancials](file:///d:/SuperPOS_home/server/routes/treasuryRoutes.js#L15), total debit cents must equal total credit cents before inserting.
  - **Assumed in DB:** SQLite has **no trigger or check constraint** requiring sum of debits = sum of credits across a `documentRef`. Verified retrospectively by `integrityCheck.js:ledger_unbalanced`.
- **`ledger = cash`:**
  - **ASSUMED.** There is no real-time enforcement tying the physical cash drawer to the `ledger` balance. Discrepancies are only measured at shift closure (`difference_cents = actual - expected`).
- **`products.shopStock = SUM(stock_ledger.qty_change)`:**
  - **ASSUMED.** There is no database trigger updating `products.shopStock` from `stock_ledger` or vice-versa. Drift is explicitly acknowledged as normal in [integrityCheck.js:331](file:///d:/SuperPOS_home/server/services/integrityCheck.js#L331) because products created with initial stock have no opening ledger entry.

---

## 7. What `integrityCheck.js` Covers

Runs 18 distinct diagnostic checks [CONFIRMED server/services/integrityCheck.js:65-400]:

1. `sqlite_integrity`: `PRAGMA integrity_check` (or `quick_check`).
2. `foreign_key_check`: `PRAGMA foreign_key_check`.
3. `ledger_unbalanced`: Documents where sum of debits $\neq$ sum of credits.
4. `sale_without_ledger`: Posted sales with 0 general ledger rows.
5. `shift_closed_inconsistent`: Shifts where `difference_cents != actual - expected`.
6. `shift_diff_entry_missing`: Closed shifts with discrepancy but no ledger entry.
7. `multiple_open_shifts`: Cashiers with $>1$ active open shift simultaneously.
8. `ledger_orphan_ref`: Ledger entries referencing non-existent document IDs.
9. `sale_without_stock_ledger`: Posted sales with no `stock_ledger` entries.
10. `stock_ledger_orphan_product`: Stock ledger rows pointing to deleted products.
11. `negative_stock`: Products where `shopStock < 0` or `warehouseStock < 0`.
12. `open_shift_stale`: Open shifts older than 24 hours.
13. `customer_negative_balance`: Customers with `currentDebtCents < 0` or `creditBalanceCents < 0`.
14. `supplier_invoice_arithmetic`: Supplier invoices where `due != total - paid`.
15. `backup_stale`: Backups missing or older than 36 hours.
16. `stock_ledger_drift`: Variance between `products.shopStock` and sum of `stock_ledger`.
17. `cancelled_sale_live_effects`: Cancelled sales whose ledger rows were not reversed.
18. `table_counts`: Row counts across core business tables.

---

## 8. Dexie Schema & Versions (Client-Side Storage)

- **Database Name:** `'YounesPOS_DB'` [CONFIRMED src/db/database.ts:72].
- **Indexed Stores per Version:**
  - **Version 1:** `products` (`id, barcode, name, category`), `customers` (`id, name, phone`), `transactions` (`id, date, customerId`), `ledger` (`id, date, type`), `documents` (`id, date, type`).
  - **Version 2:** `suppliers` (`id, name, company, status`), `purchase_orders` (`id, date, supplierId, status`), `supplier_invoices` (`id, date, supplierId, status`).
  - **Version 4:** `draft_invoices` (`id, date, supplierId`), `syncQueue` (`id, type, status, timestamp`), `inventorySessionDrafts` (`sessionId`). _(Version 3 omitted/absorbed)_.
  - **Version 5:** `syncFailures` (`id, docId, endpoint, timestamp`), `errorLog` (`++id, timestamp`).
  - **Version 6:** `outbox` (`++id, status, createdAt, idempotencyKey`).
  - **Version 7:** `diagnostics_log` (`++id, ts, level`).
  - **Version 8:** `heldCarts` (`id, timestamp`).
  - **Version 9:** `fixedAssets` (`id`), `loans` (`id`), `expenses` (`id`), `expenseTemplates` (`id`).
