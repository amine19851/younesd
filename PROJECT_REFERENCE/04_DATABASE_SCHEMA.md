# Database Schema (SQLite)

The backend uses `better-sqlite3` in WAL (Write-Ahead Logging) mode.

## 1. Core Tables

### `products`

The master record for items.

- `id` (INTEGER PK AUTOINCREMENT)
- `barcode`, `wholesaleBarcode` (TEXT)
- `name` (TEXT)
- `shopStock`, `warehouseStock` (INTEGER DEFAULT 0)
- `buyPrice`, `sellPrice`, `wholesalePrice`, `creditPrice` (REAL)
- `expiryBatches`, `salesHistory`, `metadata` (TEXT/JSON)
- `updated_at` (TEXT) — managed by SQLite Triggers.
- `idempotencyKey` (TEXT)

### `customers`

Tracks client data and debt balances.

- `id` (INTEGER PK AUTOINCREMENT)
- `name`, `phone`, `address` (TEXT)
- `creditLimit`, `currentDebt`, `creditBalance`, `lifetimeValue` (REAL)
- `blacklist` (INTEGER BOOLEAN)

### `app_users`

System authentication and roles.

- `id` (INTEGER PK AUTOINCREMENT)
- `username` (TEXT UNIQUE NOT NULL)
- `password_hash` (TEXT NOT NULL) — bcrypt hashes.
- `role` (TEXT NOT NULL DEFAULT 'cashier')
- `must_change_password` (INTEGER DEFAULT 0)

## 2. Transactional & Accounting Tables

### `documents`

Stores immutable snapshots of business events (Sales, Returns, Purchases).

- `id` (TEXT PK) — UUID format (e.g., `DOC-SAL-...`)
- `type` (TEXT) — 'sale', 'return', 'purchase', 'payment'.
- `date` (TEXT)
- `amount` (REAL)
- `details` (TEXT/JSON) — Full cart arrays or return item arrays.
- `metadata` (TEXT/JSON) — E.g., `{ customerId: 4 }`.

### `ledger`

The general financial ledger (Double-entry accounting format).

- `id` (TEXT PK)
- `date` (TEXT)
- `account` (TEXT) — E.g., 'Cash', 'AccountsReceivable', 'SalesRevenue', 'COGS', 'Inventory'.
- `debit`, `credit` (REAL DEFAULT 0)
- `description` (TEXT)
- `documentRef` (TEXT) — Links back to `documents.id`.

### `stock_ledger`

Detailed inventory movement log (FIFO/WAC tracking).

- `id` (INTEGER PK AUTOINCREMENT)
- `product_id` (INTEGER NOT NULL, FK to products)
- `location` (TEXT) — 'shop' or 'warehouse'.
- `qty_change` (REAL NOT NULL) — Negative for sales, positive for purchases/returns.
- `valuation_rate` (REAL NOT NULL) — The `buyPrice` at the time of movement.
- `voucher_type` (TEXT) — Source type.
- `voucher_ref` (TEXT) — Links to `documents.id`.

### `inventory_adjustments`

Records physical inventory counts and shrinkages.

- `id` (INTEGER PK AUTOINCREMENT)
- `productId` (INTEGER NOT NULL)
- `oldShop`, `oldWarehouse`, `countedShop`, `countedWarehouse`, `diffShop`, `diffWarehouse` (INTEGER)
- `valueDiff` (REAL) — Financial value of the shrinkage/gain.
- `idempotencyKey` (TEXT UNIQUE)
- `sessionId` (TEXT)

## 3. System Tables

### `idempotency_keys` / `processed_ops`

Ensures that network retries don't duplicate transactions.

- `idempotency_keys`: `key` (PK), `document_id`
- `processed_ops`: `op_id` (PK), `result_payload` (Caches full HTTP response for exact playback).

## Triggers

- `products_set_updated_at`: `AFTER UPDATE ON products` updates `updated_at = datetime('now')`.
- `products_set_updated_at_insert`: `AFTER INSERT ON products` sets `updated_at`.

## Migration Strategy

Migrations are handled dynamically on boot inside `db.js` using `PRAGMA table_info` checks. Example:

```javascript
const cols = db
  .prepare(`PRAGMA table_info(app_users)`)
  .all()
  .map(c => c.name);
if (!cols.includes('must_change_password')) {
  db.exec(`ALTER TABLE app_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`);
}
```
