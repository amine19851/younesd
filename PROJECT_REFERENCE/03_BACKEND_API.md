# Backend API Reference

## Authentication (`routes/authRoutes.js`)

| Method | Path                        | Auth | Idempotent | Description                                              |
| ------ | --------------------------- | ---- | ---------- | -------------------------------------------------------- |
| `POST` | `/api/auth/login`           | No   | No         | Returns JWT and role based on `username` and `password`. |
| `GET`  | `/api/auth/me`              | Yes  | No         | Returns current user info from the JWT token.            |
| `POST` | `/api/auth/change-password` | Yes  | No         | Changes the user's password.                             |

## POS & Sales (`routes/posRoutes.js`)

| Method | Path               | Auth | Idempotent | Description                                                                                                                                                                                                                   |
| ------ | ------------------ | ---- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/api/checkout`    | Yes  | **Yes**    | **ACID Transaction.** Submits a cart. Validates stock, updates `products`, creates a `document`, creates multiple `ledger` and `stock_ledger` entries. Resolves temporary customer IDs. Returns `idMap` and broadcasts delta. |
| `POST` | `/api/returns`     | Yes  | **Yes**    | **ACID Transaction.** Processes sales returns. Reverses ledger entries (Sales/COGS/AR), updates `products`, and creates a return `document`.                                                                                  |
| `GET`  | `/api/sales/today` | No   | No         | Returns total sales amount and count for the current day from `stock_ledger`.                                                                                                                                                 |

## Inventory & Customers (`routes/inventoryRoutes.js`)

| Method   | Path                         | Auth        | Idempotent | Description                                                                                                                                                                           |
| -------- | ---------------------------- | ----------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/products`              | Yes         | No         | Fetch all products.                                                                                                                                                                   |
| `POST`   | `/api/products`              | Yes (Admin) | **Yes**    | Create a new product. Maps temporary IDs. Broadcasts delta.                                                                                                                           |
| `PUT`    | `/api/products/:id`          | Yes (Admin) | No         | Update a product.                                                                                                                                                                     |
| `DELETE` | `/api/products/:id`          | Yes (Admin) | No         | Delete a product.                                                                                                                                                                     |
| `POST`   | `/api/inventory/adjust`      | Yes (Admin) | **Yes**    | **ACID Transaction.** Records a physical count adjustment. Updates `products.shopStock`, logs to `inventory_adjustments`, and makes financial entries to `ledger` and `stock_ledger`. |
| `POST`   | `/api/inventory/reconcile`   | Yes (Admin) | No         | Bulk inventory reconciliation.                                                                                                                                                        |
| `POST`   | `/api/inventory/pack-unpack` | Yes (Admin) | No         | Transfer stock between warehouse and shop.                                                                                                                                            |
| `GET`    | `/api/inventory/low-stock`   | Yes         | No         | Returns products where total stock < `minStock`.                                                                                                                                      |
| `GET`    | `/api/customers`             | Yes         | No         | Fetch all customers with their debts.                                                                                                                                                 |
| `POST`   | `/api/customers`             | Yes         | **Yes**    | Create a new customer.                                                                                                                                                                |
| `POST`   | `/api/customers/:id/payment` | Yes         | **Yes**    | **ACID Transaction.** Registers a debt payment for a customer.                                                                                                                        |
| `GET`    | `/api/customers/:id/ledger`  | Yes         | No         | Fetches a detailed statement (ledger entries) for a specific customer.                                                                                                                |
| `POST`   | `/api/purchase`              | Yes (Admin) | **Yes**    | **ACID Transaction.** Records an incoming purchase/supply. Updates costs via WAC, creates `documents`, and updates `ledger` (Inventory/AP).                                           |

## Ledger & Documents

| Method | Path                    | Auth        | Idempotent | Description                                      |
| ------ | ----------------------- | ----------- | ---------- | ------------------------------------------------ |
| `GET`  | `/api/ledger`           | Yes (Admin) | No         | Fetch the general financial ledger (latest 200). |
| `GET`  | `/api/documents`        | Yes         | No         | Fetch ERP documents (sales, returns, purchases). |
| `GET`  | `/api/inventory/ledger` | Yes (Admin) | No         | Fetch the `stock_ledger` (qty movements).        |

## Sync (`routes/syncRoutes.js`)

| Method | Path                         | Auth | Idempotent | Description                                                  |
| ------ | ---------------------------- | ---- | ---------- | ------------------------------------------------------------ |
| `GET`  | `/api/sync/products?since=X` | Yes  | No         | Fetch products modified after `since`. Returns `serverTime`. |

## Reporting (`routes/reportRoutes.js`)

| Method | Path                        | Auth        | Idempotent | Description                              |
| ------ | --------------------------- | ----------- | ---------- | ---------------------------------------- |
| `GET`  | `/api/reports/summary`      | Yes (Admin) | No         | Financial summary (sales, COGS, profit). |
| `GET`  | `/api/reports/valuation`    | Yes (Admin) | No         | Total value of current inventory.        |
| `GET`  | `/api/reports/movements`    | Yes (Admin) | No         | Stock movement history.                  |
| `GET`  | `/api/reports/top-products` | Yes (Admin) | No         | Best selling products.                   |

> **Note on Authentication:** All routes under `/api/*` are globally protected by `authMiddleware` in `index.js`. Role-based access control (RBAC) is applied specifically per route using `requireRole('admin', 'manager')`.
