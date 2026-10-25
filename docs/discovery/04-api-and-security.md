# API & Security Audit (DISCOVERY-1)

## 1. Complete Endpoints Table

| Method     | Path                          | Auth Required? | Role Enforced                      | Validation                          | Idempotency                | Audit Log?                     | Side Effects (Money / Stock)                 |
| :--------- | :---------------------------- | :------------- | :--------------------------------- | :---------------------------------- | :------------------------- | :----------------------------- | :------------------------------------------- |
| **GET**    | `/api/health`                 | No             | None                               | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/auth/login-pin`         | No             | None                               | Manual (PIN length, format)         | None                       | Yes (`LOGIN_ATTEMPT`)          | None (issues session cookie)                 |
| **POST**   | `/api/auth/logout`            | Yes            | None                               | None                                | None                       | No                             | Revokes session                              |
| **GET**    | `/api/auth/me`                | Yes            | None                               | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/auth/change-pin`        | Yes            | None                               | Manual (`pinPolicy.js`)             | None                       | Yes (`PIN_CHANGED`)            | None                                         |
| **POST**   | `/api/auth/enroll-recovery`   | Yes            | `admin` (Owner only)               | Manual (argon2 verification)        | None                       | Yes (`RECOVERY_CODE_ENROLLED`) | Stores recovery hash                         |
| **POST**   | `/api/auth/recover-owner-pin` | No             | None                               | Manual (argon2 verify recovery key) | None                       | Yes (`OWNER_PIN_RECOVERED`)    | Updates owner PIN                            |
| **POST**   | `/api/login` (Legacy)         | No             | None                               | Manual (username/password)          | None                       | No                             | Issues JWT                                   |
| **POST**   | `/api/register` (Legacy)      | Yes            | `admin`                            | Manual                              | None                       | No                             | Inserts `app_users`                          |
| **POST**   | `/api/admin/reset-password`   | Yes            | `admin`                            | Manual                              | None                       | No                             | Updates password                             |
| **POST**   | `/api/pos/sale`               | Yes            | None (any authenticated)           | Manual (`checkoutGuards.js`)        | `idempotencyKey` required  | Yes (on error/warning)         | **Money (Cash/Card/AR) + Stock (Deduction)** |
| **POST**   | `/api/pos/returns`            | Yes            | `admin`, `manager`                 | Manual                              | `idempotencyKey` required  | Yes (`RETURN_CREATED`)         | **Money (Refund/Debt) + Stock (Restocked)**  |
| **POST**   | `/api/pos/cancel-order`       | Yes            | `admin`, `manager`                 | Zod (`validateCheckout`)            | `idempotencyKey` required  | Yes (`ORDER_CANCELLED`)        | **Money (Reversed) + Stock (Restored)**      |
| **GET**    | `/api/products`               | Yes            | None                               | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/products`               | Yes            | `admin`                            | Zod (`validateProduct`)             | `idempotencyKey` supported | Yes                            | Stock initial (no ledger entry)              |
| **PUT**    | `/api/products/:id`           | Yes            | `admin`, `manager`                 | Manual                              | None                       | Yes                            | Price/name mutation                          |
| **DELETE** | `/api/products/:id`           | Yes            | `admin`                            | None                                | None                       | Yes                            | Deletes product row                          |
| **POST**   | `/api/purchase`               | Yes            | `admin`, `manager`                 | Manual                              | `idempotencyKey` required  | Yes                            | **Money (AP) + Stock (+ increments)**        |
| **POST**   | `/api/inventory/adjust`       | Yes            | `admin`, `manager`                 | Manual                              | `idempotencyKey` required  | Yes                            | **Stock (+/- adjustment)**                   |
| **POST**   | `/api/inventory/reconcile`    | Yes            | `admin`                            | Manual                              | `idempotencyKey` required  | Yes                            | **Stock (reconciliation drift)**             |
| **POST**   | `/api/inventory/pack-unpack`  | Yes            | `admin`, `manager`                 | Manual                              | `idempotencyKey` required  | Yes                            | **Stock (unit conversion)**                  |
| **GET**    | `/api/customers`              | Yes            | None                               | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/customers`              | Yes            | `admin`, `manager`                 | Zod (`validateCustomer`)            | None                       | Yes                            | Customer record creation                     |
| **POST**   | `/api/customers/:id/payment`  | Yes            | `admin`, `manager`                 | Manual                              | `idempotencyKey` required  | Yes                            | **Money (Debt reduction, Cash debit)**       |
| **GET**    | `/api/suppliers`              | Yes            | None                               | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/suppliers`              | Yes            | `admin`, `manager`                 | Manual                              | None                       | No                             | Supplier creation                            |
| **GET**    | `/api/settings`               | Yes            | None (`safe` subset for non-admin) | None                                | None                       | No                             | None                                         |
| **POST**   | `/api/settings`               | Yes            | `admin`                            | Allowlist checked                   | None                       | No                             | Settings update                              |
| **POST**   | `/api/settings/:domain`       | Yes            | `admin`                            | `DOMAIN_ALLOWLIST` (empty in prod)  | None                       | No                             | Modular settings update                      |
| **GET**    | `/api/system/integrity`       | Yes            | `admin`                            | None                                | None                       | No                             | Runs diagnostics                             |
| **GET**    | `/api/system/audit-logs`      | Yes            | `admin`                            | None                                | None                       | No                             | Reads `audit_logs`                           |
| **POST**   | `/api/system/backup`          | Yes            | `admin`                            | None                                | None                       | Yes                            | Creates vacuum snapshot                      |
| **POST**   | `/api/system/restore`         | Yes            | `admin`                            | None                                | None                       | Yes                            | Replaces database                            |
| **POST**   | `/api/shifts/open`            | Yes            | None                               | Manual                              | None                       | Yes                            | Opens shift                                  |
| **POST**   | `/api/shifts/close`           | Yes            | None                               | Manual                              | None                       | Yes                            | Closes shift & balances cash                 |
| **POST**   | `/api/shifts/cash-event`      | Yes            | None                               | Manual                              | None                       | Yes                            | **Money (Cash in/out drawer)**               |
| **POST**   | `/api/hardware/print`         | Yes            | None                               | Manual (IP, port, base64 data)      | None                       | No                             | Sends TCP packet to printer                  |
| **POST**   | `/api/hardware/open-drawer`   | Yes            | None                               | Manual (IP, port)                   | None                       | No                             | Sends TCP drawer kick command                |
| **POST**   | `/api/mobile/push`            | Yes            | Active device registration         | Schema validated                    | `event_id`                 | No                             | Staged in `pending_mobile_counts`            |
| **GET**    | `/api/mobile/pull`            | Yes            | Active device registration         | None                                | None                       | No                             | Syncs catalog delta                          |

---

## 2. Authentication Stacks & Migration Status

### 2.1 The Two Auth Stacks

1. **Legacy Stack (`server/routes/authRoutes.js`):**
   - Protocol: Stateless JWT (`jsonwebtoken`) signed with ephemeral `JWT_SECRET`.
   - Endpoints: `POST /api/login`, `POST /api/register`, `POST /api/admin/reset-password`.
   - Stored in: `localStorage` (`token`).
   - Disabling Feasibility: The frontend (`src/`) has completely ceased calling `/api/login` (migrated to `/api/auth/login-pin` in [src/store/authSlice.ts:38](file:///d:/SuperPOS_home/src/store/authSlice.ts#L38)). The legacy stack can be unmounted or deleted without breaking any production UI flow.
2. **Current V2 Session Stack (`server/routes/auth.routes.js` & `server/services/session.service.js`):**
   - Protocol: Opaque server-side session token stored in SQLite `sessions` table.
   - Credentials: 6-digit cashier PIN hashed with Argon2id [CONFIRMED server/services/auth.service.js:7].
   - Delivery: Cookie `session_token` (HTTP-only) or `Authorization: Bearer <token>`.
   - Revocation: Instant database update (`UPDATE sessions SET revoked_at = ?`).

### 2.2 Timeouts & Session Lifecycle

- **Shift Lifetime (Absolute Expiry):** Hardcoded to **12 hours** (`SESSION_TTL_MS = 12 * 60 * 60 * 1000`) [CONFIRMED session.service.js:3].
- **Idle Timeout:** Hardcoded to **20 minutes** (`IDLE_TIMEOUT_MS = 20 * 60 * 1000`) [CONFIRMED session.service.js:4].
  - On every request, `touchSession(db, token)` updates `last_activity_at` if $> 30$ seconds elapsed.
  - If inactive for $>20$ minutes, returns HTTP 401 `SESSION_IDLE_TIMEOUT`, triggering a clean UI auto-lock to the PIN screen [CONFIRMED src/api/client.ts:85].

### 2.3 PIN Policy & Owner Recovery Key

- **Complexity:** Min 6 digits, Max 12 digits, digits only (`/^\d+$/`) [CONFIRMED pinPolicy.js:1-2]. Rejects trivial patterns (e.g. repeated `111111` or sequential `123456`).
- **Owner Recovery Key Flow:**
  - Owner enrolls a 64-hex recovery secret (`POST /api/auth/enroll-recovery`).
  - Hashed with Argon2id and stored in `settings.admin_recovery_key`.
  - In emergency, owner calls `POST /api/auth/recover-owner-pin` with recovery key + new PIN. Validated atomically, clears all throttles, and updates PIN [CONFIRMED auth.service.js:348].

---

## 3. Network, Infrastructure & Rate Limits

- **Listen Address:** `0.0.0.0` (all network interfaces) [CONFIRMED server/index.js:259].
- **Port:** Default `3000` (configurable via `process.env.PORT`).
- **Proxy Trust:** `app.set('trust proxy', false)` [CONFIRMED server/index.js:11]. X-Forwarded-For is explicitly ignored to prevent IP-spoofing rate-limit bypasses.
- **CORS Configuration:** [CONFIRMED server/config/cors.js:3-16]
  - Allowed: `http://localhost`, `capacitor://localhost`, `ionic://localhost`, `http://localhost:5173`.
  - Dynamic LAN Regex: Allows any private RFC1918 IP (`192.168.*`, `10.*`, `172.16-31.*`) on any port.
  - Credentials: `true`.
- **Express Rate Limiting:** [CONFIRMED server/index.js:47-61]
  - Global API: 300 requests per minute (`windowMs: 60000, max: 300`).
  - AI & OCR Endpoints: 20 requests per minute (`windowMs: 60000, max: 20`).
- **Brute-Force Login Throttle:** [CONFIRMED server/services/loginThrottle.js:1-10]
  - Per User/IP: 5 consecutive failed attempts locks user for 30s base, scaling exponentially to 15m.
  - Per IP: 20 failures across all accounts locks entire IP for 15 minutes.

---

## 4. Secret Storage & Audit Trail

- **Secret Handling (`settingsSecrets.js`):**
  - Keys containing `secret`, `token`, `password`, `api_key`, `geminiApiKey`, or `admin_recovery_key` are scrubbed from `GET /api/settings`.
  - Non-privileged cashiers receive only `PUBLIC_SETTING_KEYS`; managers/admins receive `_secrets: { [key + '_set']: boolean }`. Raw secret values never leave the server process.
- **Audit Log Table (`audit_logs`):**
  - Records: `id, actor, action, entity_type, entity_id, details (JSON), ip_address, timestamp`.
  - Logged Events: `LOGIN_ATTEMPT`, `PIN_CHANGED`, `RECOVERY_CODE_ENROLLED`, `OWNER_PIN_RECOVERED`, `ORDER_CANCELLED`, `RETURN_CREATED`, `PRICE_OVERRIDE`, `BELOW_COGS`, `PRODUCT_MERGE`, `IMPORT_PRODUCTS`.
  - UI Viewer: Rendered for admins in [src/modules/Reports/components/AuditLogsTab.tsx:25](file:///d:/SuperPOS_home/src/modules/Reports/components/AuditLogsTab.tsx#L25).
