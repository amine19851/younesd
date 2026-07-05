# Architecture

## High-Level Diagram

```text
+-------------------------------------------------------------+
|                     SERVER (D:\SUPERPOS\server)             |
|                                                             |
|   +----------------+    +--------------------------+        |
|   | SQLite (WAL)   |    | Express Server (:3000)   |        |
|   | db.js          |<-->| Routes, Guards, Idemp.   |        |
|   +----------------+    +--------------------------+        |
|                               ^      ^                      |
+-------------------------------|------|----------------------+
                      HTTP/REST |      | WebSocket
                                v      v
+--------------------------------+   +--------------------------------+
| DESKTOP CASHIER (D:\SUPERPOS)  |   | MOBILE APP (D:\SUPERPOS-MOBILE)|
| Port: 5173                     |   | Port: 5174 / Capacitor         |
|                                |   |                                |
|   +------------------------+   |   |   +------------------------+   |
|   | Zustand Store          |   |   |   | Zustand Store          |   |
|   | (In-memory UI state)   |   |   |   | (In-memory UI state)   |   |
|   +------------------------+   |   |   +------------------------+   |
|               ^                |   |               ^                |
|               v                |   |               v                |
|   +------------------------+   |   |   +------------------------+   |
|   | Dexie.js (IndexedDB)   |   |   |   | Dexie.js (IndexedDB)   |   |
|   | (Offline Local Cache)  |   |   |   | (Offline Local Cache)  |   |
|   +------------------------+   |   |   +------------------------+   |
|               ^                |   |               ^                |
|               v                |   |               v                |
|   +------------------------+   |   |   +------------------------+   |
|   | Outbox Queue           |   |   |   | Outbox Queue           |   |
|   | (idempotencyKey)       |   |   |   | (idempotencyKey)       |   |
|   +------------------------+   |   |   +------------------------+   |
+--------------------------------+   +--------------------------------+
```

## Network Communication

- **Server Address:** Typically `http://192.168.1.9:3000` (or `127.0.0.1:3000` for local testing).
- **Desktop Address:** Hosted via Vite on `5173`.
- **Mobile Address:** Hosted via Vite on `5174` (accessed via local IP over Wi-Fi).
- **Protocols:**
  - **HTTP:** For stateless operations, mutations (Sales, Adjustments), and initial bulk fetching.
  - **WebSocket (Socket.io):** For real-time broadcasts (e.g., `products_delta`, `ledger_updated`).

## Authentication Flow

1. User enters `username` and `password`.
2. Frontend sends `POST /api/auth/login`.
3. Backend verifies against `app_users` table using `bcryptjs`.
4. Backend issues a JWT signed with `JWT_SECRET`.
5. Frontend stores the token locally and attaches it as `Authorization: Bearer <token>` via the local API client.
6. Backend verifies the token using `authMiddleware`. Route-level roles are checked using `requireRole('admin', 'manager')`.

## Offline-First & Sync Model

- **Optimistic UI:** When a user creates a sale, it is immediately computed locally and added to the Zustand store, creating a seamless UX without waiting for a network response.
- **Outbox Pattern:** The transaction is saved into the local `Outbox` table in Dexie with a unique `idempotencyKey`.
- **Temporary IDs:** Newly created items (e.g., new customers or draft products) in offline mode are assigned temporary IDs (e.g., `tmp_UUID`).
- **Server Reconciliation:** When the network is available, the Outbox payload is pushed. The server resolves conflicts, executes logic transactionally (ACID), maps temporary IDs to real database IDs (`idMap`), and returns them.
- **Idempotency Engine:** The Server checks the `idempotencyKey` against the `idempotency_keys` table. If a request is received twice, the server returns the cached response instead of duplicating the database transaction.
- **Delta Sync (`GET /api/sync/products`):** Uses an `updated_at` timestamp tracking system. Clients periodically request only records modified after their last sync timestamp, merging them into Dexie.
