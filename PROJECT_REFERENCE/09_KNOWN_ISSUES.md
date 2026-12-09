# Known Issues & Technical Debt

## 1. Desktop Client Delta Sync Catch-Up Loop (Low/Medium Risk)

- **Status:** Server Delta Sync (`GET /api/sync/products?since=X`) and real-time WebSocket `products_delta` events exist.
- **Gap:** If the Desktop app stays offline while another device makes changes and reconnects, missed events rely on `loadData()` or reconnect triggers rather than a continuous periodic delta catch-up loop in `useStore.ts`.

## 2. Mobile Companion Storage Scalability (High Risk)

- **Status:** Companion app runs on **Expo React Native** (`mobile/`, `ADR-MOBILE-BUILD-01`), with EAS profiles (`mobile/eas.json`), barcode/QR/OCR scanner, `/api/mobile/counts` submission, and server-cursor delta pull (`catalogStore.ts`).
- **Gap:** `mobile/src/store/catalogStore.ts` serializes the entire `productsByBarcode` map into a single `@react-native-async-storage/async-storage` JSON key, and `server/routes/mobileSyncRoutes.js` lines 811 and 821 use `COALESCE(updated_at, '') > ?`, bypassing index scans at 2,700–10,000+ SKUs. Planned migration to SQLite storage + indexed cursor queries in `Scale P0`.

## 3. Server Route Duplication / Orphaned Code

- **Status:** `posRoutes.js` contains a local `broadcastLiveTicker()` function which duplicates logic found in `index.js` or `socketService.js`.
- **Gap:** Minor refactoring needed to unify socket broadcasts entirely into `services/socketService.js` to prevent memory leaks or double-firing events.

## 4. Reports API Not Consumed

- **Status:** Backend `reportRoutes.js` implements 5 endpoints (`/summary`, `/valuation`, `/low-stock`, `/movements`, `/top-products`).
- **Gap:** The Desktop `Reports` module currently calculates these metrics locally from Zustand state instead of relying on the server endpoints. This is fine for offline mode, but for massive datasets, the server endpoints should be used to avoid memory bloat.

## 5. Desktop Startup Timeout & Synchronous Backup Blocking (Critical Risk — Tracked in `DESKTOP-STARTUP-TIMEOUT-01`)

- **Status:** Observed in shop `backend.log` (~15s boot on nearly empty DB before `server.listen`).
- **Root Cause:** `server/index.js` calls `startBackupSchedule()` synchronously prior to `server.listen(PORT, HOST)`; `executeBackupOnce()` in `server/services/backupService.js` runs synchronous `VACUUM INTO`, verification, and `copyDirRecursiveSync` while `copyDirRecursiveAsync` (`line 113`) sits unused. In `electron-main.cjs`, `waitForServer(port, maxRetries = 40)` caps waiting at 10s, `req.destroy()` triggers double retries on timeout/error, and the offline error page's `location.reload()` reloads `data:text/html` instead of the server URL.
- **Next Action:** Tracked on `fix/electron-startup-timeout` per `ADR-POST-C3-STABILITY-C4-ORDER-01`.

## 6. Multi-Barcode Persistence & Real Catalog Import Anomalies (High Risk — Tracked in `IMPORT-MULTI-BARCODE-01`)

- **Status:** `Wave C1`–`C3` delivered structured errors, Web Worker parsing, `.xlsx` templates, and column mapping (`PR #383`).
- **Gap:** `server/services/importService.js` does not persist `products.metadata` (`additionalBarcodes`), causing multi-barcode vendor sheets (`Table REQ_EtatStock.xlsx`: `5,079` rows representing `~2,753` unique products with `859` multi-barcode groups, `2,589` negative stocks, `104` fractional stocks, QR control chars, and `0`-price rows) to import as duplicate rows or fail without opt-in remediation. Additionally `server/services/mobileCountService.js` (`findProductByBarcode`) lacks deleted-status filtering, caps fallback queries at `LIMIT 20`, and omits `packTiers`.
- **Next Action:** Tracked on `Wave C4` (`feat/import-multi-barcode-and-cleanup`).

## 7. Large-Catalog UI Rendering & Dexie Reconcile Churn (Medium/High Risk — Tracked in `SCALE-UI-MOBILE-01`)

- **Status:** Verified statically before bulk shop ingestion (`2,770+` products).
- **Gap:** `LowStockRadar.tsx` renders all rows twice (screen + hidden print layout), `Dashboard.tsx` (`line 529`), `DataDoctorTab.tsx` (`line 278`), and `ProductList.tsx` render unbounded lists, and `src/db/reconcile.ts` (`lines 248-250`) clears and re-inserts the entire local Dexie table (`table.clear()`).
- **Next Action:** Tracked in `Scale P0` (`perf/scale-ui-and-mobile-sync`) ahead of the `v1.1.x` shop release tag.
