# SuperPOS Money Cents Migration Audit

## Current status

SuperPOS currently stores financial values as `REAL` (floating-point) in SQLite. This can lead to rounding errors. A migration is planned to convert all money values to `INTEGER` cents.

## REAL columns found

From `server/db.js`, the following `REAL` columns exist:

- **products**: `buyPrice`, `sellPrice`, `creditPrice`, `wholesalePrice`, `semiWholesalePrice`
- **customers**: `creditLimit`, `currentDebt`, `creditBalance`, `lifetimeValue`
- **documents**: `amount`
- **ledger**: `debit`, `credit`
- **transactions**: `amount`, `remainingDebt`
- **stock_ledger**: `qty_change`, `valuation_rate`
- **inventory_adjustments**: `valueDiff`

## Classification table

| Table                 | Column             | Current Type | Classification    | Migrate to Cents? | Notes                       |
| --------------------- | ------------------ | ------------ | ----------------- | ----------------- | --------------------------- |
| products              | buyPrice           | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | sellPrice          | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | creditPrice        | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | wholesalePrice     | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| products              | semiWholesalePrice | REAL         | MONEY_AMOUNT      | Yes               | Core product pricing        |
| customers             | creditLimit        | REAL         | MONEY_AMOUNT      | Yes               | Customer limits             |
| customers             | currentDebt        | REAL         | MONEY_AMOUNT      | Yes               | Customer debt tracking      |
| customers             | creditBalance      | REAL         | MONEY_AMOUNT      | Yes               | Customer balance            |
| customers             | lifetimeValue      | REAL         | MONEY_AMOUNT      | Yes               | Customer analytics          |
| documents             | amount             | REAL         | MONEY_AMOUNT      | Yes               | Document totals             |
| ledger                | debit              | REAL         | MONEY_AMOUNT      | Yes               | Accounting ledgers          |
| ledger                | credit             | REAL         | MONEY_AMOUNT      | Yes               | Accounting ledgers          |
| transactions          | amount             | REAL         | MONEY_AMOUNT      | Yes               | Payment amounts             |
| transactions          | remainingDebt      | REAL         | MONEY_AMOUNT      | Yes               | Debt tracking               |
| stock_ledger          | qty_change         | REAL         | QUANTITY          | No                | Do not migrate (quantity)   |
| stock_ledger          | valuation_rate     | REAL         | RATE_OR_UNIT_COST | Yes               | Unit cost in currency       |
| inventory_adjustments | valueDiff          | REAL         | MONEY_AMOUNT      | Yes               | Adjustment value difference |

## Source usage map

- The product price fields (`buyPrice`, `sellPrice`, etc.) are heavily accessed across POS and Inventory modules (`src/modules/Sales/POS`, `src/modules/Inventory`).
- Customer debt fields are used in `src/modules/Sales/Customers` and checkout logic.
- `amount`, `debit`, and `credit` are prevalent in Treasury, Reports, and Checkout computations (`src/core/financial`, `server/checkoutLogic.js`, `server/routes/posRoutes.js`).
- Computations involving these fields often occur in `src/core/financial` functions.

## Migration risks

- **Rounding Errors**: Converting from floats to integers might expose pre-existing fractional inaccuracies (e.g. `10.005` vs `10.01`).
- **Downtime / Schema Locking**: Modifying large tables might lock SQLite if not done carefully.
- **Data Inconsistencies**: If API and DB are out of sync during deployment, incorrect multipliers (x100) could be applied twice or missed entirely.
- **Client Disconnect**: Offline Dexie tables need to be migrated in sync with server changes.

## Recommended migration phases

### M1 — Expand schema

Add new INTEGER cents columns beside old REAL columns.
Backfill cents columns from REAL using Math.round(value * 100).
Make migration idempotent.
Do not delete old columns yet.

### M2 — Dual-write

Update server writes so both old REAL and new cents columns are written.
Keep API response shape unchanged initially.
Add tests comparing REAL compatibility values to cents.

### M3 — Read-from-cents

Server reads cents columns as source of truth.
API still returns decimal money values unless frontend is migrated.

### M4 — Frontend/domain migration

Move shared types gradually toward cents where appropriate.
UI formats using fromCents/formatMoney.

### M5 — Deprecate old REAL

Stop relying on old REAL columns.
Only after backup + validation.

### M1 implementation status

Added nullable INTEGER cents columns beside existing REAL columns.
Backfill is idempotent and only fills NULL cents values from non-NULL REAL values.
Existing REAL columns remain untouched.
Application reads and API response shapes are unchanged.
qty_change remains quantity and is not migrated to cents.
valuation_rate has valuationRateCents because it is currency per unit.

### M2 implementation status

Added idempotent SQLite triggers for each money REAL column and cents INTEGER column pair.
INSERT writes to old REAL columns now synchronize cents columns automatically.
UPDATE writes to old REAL columns now synchronize cents columns automatically.
Existing API response shapes remain unchanged.
Application reads still use old REAL columns in this phase.
qty_change remains a quantity and has no cents trigger.
valuation_rate is synchronized into valuationRateCents because it is currency per unit.

### M3 implementation status

Safely migrated specific application read paths to prefer cents columns:

- `server/routes/posRoutes.js` (checkout item prices and customer balance limits)
- `server/routes/inventoryRoutes.js` (ledger debit/credit balance reads)
- `server/routes/reportRoutes.js` (product valuation buyPrice)
  API response shapes remain perfectly preserved as decimal floats.
  Legacy REAL columns remain in place, and M2 triggers remain active.
  `qty_change` remains treated as quantity only.

### M4 implementation status

Broader read-path migration to integer cents. All internal financial calculations now use cents where cents columns exist.

#### Migrated read paths in M4

- `posRoutes.js` `/sales/today`: SQL now uses `valuationRateCents` with COALESCE fallback, returns `fromCents()` at boundary
- `inventoryRoutes.js` `/inventory/valuation`: uses `buyPriceCents` via `readMoneyCents`, cents arithmetic for totals
- `inventoryRoutes.js` `/inventory/adjust`: `unitCost` reads `buyPriceCents`, `valueDiff` computed via `mulCents`, decimal conversion only at write/response boundary
- `inventoryRoutes.js` `/inventory/adjustments`: `totalValueDiff` sum uses `valueDiffCents` via `readMoneyCents`
- `inventoryRoutes.js` `/inventory/sessions`: SQL `SUM` uses `valueDiffCents` with COALESCE fallback
- `inventoryRoutes.js` `/inventory/sessions/:id`: `totalValueDiff` sum uses `valueDiffCents` via `readMoneyCents`
- `inventoryRoutes.js` `/customers/:id/payment`: debt validation reads `currentDebtCents` via `readMoneyCents`
- `statsService.js` `getLiveTickerData`: daily revenue uses `amountCents` via SQL COALESCE, profit computed as integer cents

#### Paths intentionally left on legacy REAL columns

- `reportRoutes.js` `/reports/summary`: prices/costs read from JSON payloads inside `documents.details` — cannot use cents columns without JSON format migration
- `reportRoutes.js` `/reports/top-products`: same JSON payload issue
- `posRoutes.js` `/returns`: sale item prices from `JSON.parse(origDoc.details)` — JSON payload; already uses `toCents()` conversion
- `reportRoutes.js` `/reports/low-stock`: display-only, returns raw product rows
- `reportRoutes.js` `/reports/movements`: display-only, returns raw stock_ledger rows
- `inventoryRoutes.js` GET `/products`, `/ledger`, `/customers`, `/documents`, `/transactions`: display-only, raw rows
- `treasuryRoutes.js` write paths: receive values from request body, triggers handle cents sync
- `systemRoutes.js` `/doctor/diagnose`: SQL comparison `buyPrice > sellPrice` — display-only diagnostic, deferred to M5
- `inventoryRoutes.js` `/purchase`: input values from request body, writes to REAL columns, triggers sync
- `inventoryRoutes.js` POST/PUT `/products`: input values from request body, writes to REAL columns, triggers sync

#### Behavioral tests added

Tests proving that when cents and legacy REAL columns disagree, cents are preferred:

- buyPriceCents vs buyPrice disagreement
- debitCents/creditCents vs debit/credit disagreement
- amountCents vs amount disagreement
- valuationRateCents vs valuation_rate disagreement
- Fallback to legacy REAL when cents is NULL
- qty_change confirmed to have no qtyChangeCents column
- M2 triggers confirmed still active (30+ triggers)

#### Confirmations

- API response shapes remain unchanged (decimal floats at boundary)
- Legacy REAL columns remain in place
- M2 triggers remain active
- `qty_change` remains quantity-only, no `qtyChangeCents`

### M5 implementation status

Completed the migration of JSON payloads (e.g. `documents.details`) to use explicit integer cents going forward.

- **JSON payload cents fields added**: `priceCents`, `costCents` appended to `POST /checkout` cart details, and `lineRefundCents`, `lineCogsCents` appended to `POST /returns` return details. Legacy decimal fields were retained.
- **Reports migrated to JSON cents-first reads**: `reportRoutes.js` `/reports/summary` and `/reports/top-products` fully converted to internal integer cents accumulators, favoring `readJsonMoneyCents()`.
- **Historical/experimental JSON fallback behavior**: Added fallback logic that uses `toCents()` on legacy decimal JSON fields if new cents keys are missing or invalid.
- **Tests added**: `server/tests/moneyCentsM5JSON.test.js` proves `readJsonMoneyCents` prefers valid integer cents, falls back correctly, and that reports prefer JSON cents when JSON cents and decimals disagree.
- **Confirmations**:
  - API response shapes remain perfectly unchanged.
  - Legacy DB REAL columns remain untouched (deferred to M6).
  - M2 triggers remain fully active.
  - `qty_change` remains quantity-only.

### M6 final status (Closeout)

The Money Cents migration is now **safely closed** under Option A (Legacy REAL Deprecated).

- **Final Migrated Areas**: All server-side internal financial calculations, including JSON payloads and checkout logic, now prefer and use integer cents as their source of truth where available.
- **Legacy REAL fields**: All legacy REAL columns (e.g. `buyPrice`, `currentDebt`, `amount`) are still present in the schema.
- **Why they remain**: They are kept for backward compatibility (Option A). The frontend and mobile apps still read and write decimal formats to the API, and some display-only reporting routes pass DB rows directly.
- **Deprecated Status**: Legacy REAL columns are now officially **deprecated**. Future feature development should rely exclusively on their `*Cents` counterparts in the backend.
- **M2 Triggers**: Remain fully active. All legacy writes are reliably mirrored to the new cents columns automatically, guaranteeing data integrity during this hybrid phase.
- **Destructive Cleanup**: Not performed in M6. Deleting the legacy columns and dropping the M2 triggers is deferred to a future comprehensive cleanup phase, pending frontend and synchronization migrations.
- **qty_change**: Confirmed once again to remain quantity-only.
- **valuation_rate**: Synchronized strictly to `valuationRateCents` (currency per unit).
- **JSON Cents**: Fully migrated. Legacy fields have fallback protection, and new documents explicitly write explicit `priceCents`/`costCents`/`lineRefundCents`/`lineCogsCents`.
- **Recommended Next Task**: Implementing supermarket sale price rounding rules (5 DA / 10 DA style).

### Supermarket sale price rules

- Purchase prices (`buyPrice`) may be decimal.
- Sale prices are normalized upward to the nearest 5 DA.
- Sale prices must be strictly greater than `buyPrice` after normalization.
- The rule applies to `sellPrice`, `creditPrice`, `wholesalePrice`, and `semiWholesalePrice`.
- The rule does not apply to `buyPrice` or `valuation_rate`.
- Cents storage remains the internal financial source. `sellPriceCents` matches the exact normalized value.
- Future settings may allow nearest 1 / 5 / 10 DA, but the default is 5 DA.

### P0.2-B Checkout Money Invariants

- Backend strictly rejects negative `amountPaidCents` and negative `cartTotalCents` at `POST /checkout`.
- Zero totals (e.g., debt settlement flows) remain supported where existing routes permit them.
- Legacy REAL columns, M2 triggers, Auth, SyncEngine, and delete logic remain untouched.
