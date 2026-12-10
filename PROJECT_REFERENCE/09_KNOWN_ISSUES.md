# Known Issues & Technical Debt

## 1. Desktop Client Delta Sync Catch-Up Loop (Low/Medium Risk)

- **Status:** Server Delta Sync (`GET /api/sync/products?since=X`) and real-time WebSocket `products_delta` events exist.
- **Gap:** If the Desktop app stays offline while another device makes changes and reconnects, missed events rely on `loadData()` or reconnect triggers rather than a continuous periodic delta catch-up loop in `useStore.ts`.

## 2. Mobile Companion Storage Scalability (Mitigated in `Scale P0`)

- **Status:** Companion app runs on **Expo React Native** (`mobile/`, `ADR-MOBILE-BUILD-01`), with EAS profiles (`mobile/eas.json`), barcode/QR/OCR scanner, `/api/mobile/counts` submission, and server-cursor delta pull (`catalogStore.ts`).
- **Resolution (`Scale P0` — `PR #387`, merged `main @ 58c6c49d`):** Migrated `mobile/src/store/catalogStore.ts` from a single monolithic JSON blob to normalized 32-shard storage (`superpos_mobile_catalog_v2_meta` + `superpos_mobile_catalog_v2_chunk_*`) that deduplicates canonical products by ID across barcodes, writes only dirty shards on delta sync, and transparently migrates legacy data. Added `idx_products_status_updated` in `0048_scale_products_sync_indexes.sql` alongside existing `0036` `idx_products_updated_id`, and removed `COALESCE(updated_at, '')` index-bypass scans in `server/routes/mobileSyncRoutes.js` and `server/routes/syncRoutes.js`. (Optional native `expo-sqlite` migration remains available later if an APK dependency upgrade is explicitly approved.)

## 3. Server Route Duplication / Orphaned Code

- **Status:** `posRoutes.js` contains a local `broadcastLiveTicker()` function which duplicates logic found in `index.js` or `socketService.js`.
- **Gap:** Minor refactoring needed to unify socket broadcasts entirely into `services/socketService.js` to prevent memory leaks or double-firing events.

## 4. Reports API Not Consumed

- **Status:** Backend `reportRoutes.js` implements 5 endpoints (`/summary`, `/valuation`, `/low-stock`, `/movements`, `/top-products`).
- **Gap:** The Desktop `Reports` module currently calculates these metrics locally from Zustand state instead of relying on the server endpoints. This is fine for offline mode, but for massive datasets, the server endpoints should be used to avoid memory bloat.

## 5. Desktop Startup Timeout & Synchronous Backup Blocking (`FIXED_ON_MAIN` — `PR #385`)

- **Status:** Fixed cleanly in `PR #385` (`fix/electron-startup-timeout`, merged to `main @ 60d83e28`).
- **Resolution:** Deferred `startBackupSchedule()` until after `server.listen(PORT, HOST)` binds, switched attachment/upload directory backups in `executeBackupOnce()` to async copying, fixed `waitForServer` timer/destroy retry bugs with early backend-exit abort and extended `30s` wait budget (`120` retries), replaced broken `data:text/html` reload links, and added startup loading UI.

## 6. Multi-Barcode Persistence & Real Catalog Import Anomalies (`FIXED_ON_MAIN` — `PR #386`)

- **Status:** Fixed cleanly in `PR #386` (`feat/import-multi-barcode-and-cleanup`, merged to `main @ d5077cb0`).
- **Resolution:** Implemented multi-row product grouping and delimited `additionalBarcodes` persistence into `products.metadata` in `server/services/importService.js`, hardened `findProductByBarcode` in `mobileCountService.js`, and added inline preview cell editing, internal barcode generation, QR sanitization, opt-in negative-stock zeroing + CSV audit export, opt-in fractional-stock `kilo` mapping, and `< 5 DA` rounding warnings in `ImportCenterSettings.tsx`.

## 7. Large-Catalog UI Rendering & Dexie Reconcile Churn (`FIXED_ON_MAIN` — `PR #387`, `SCALE-UI-MOBILE-01`)

- **Status:** Fixed cleanly in `PR #387` (`perf/scale-ui-and-mobile-sync`, merged to `main @ 58c6c49d`).
- **Resolution:**
  - `src/db/reconcile.ts`: Switched from full `table.clear()` + re-insertion to atomic transactional incremental diffing (`bulkDelete` + `bulkAdd` / `bulkPut`) preserving pending offline entities and outbox locks.
  - `src/modules/Reports/components/LowStockRadar.tsx`: Virtualized screen table rows via `@tanstack/react-virtual` + `resolveVirtualTableSlice`, and lazily mounted `.print-area` only during `beforeprint` / print triggers.
  - `src/components/Dashboard.tsx`: Single-pass `O(N)` `criticalItems` evaluation keeping rendered list capped at `6` while exposing exact `totalCriticalCount` in the alert badge.
  - `src/modules/Inventory/components/tools/DataDoctorTab.tsx`: Virtualized drill-down table rows via `@tanstack/react-virtual` + `resolveVirtualTableSlice` and pre-grouped `duplicateNames` lookups.
  - `src/modules/Inventory/components/ProductList.tsx`: Virtualized grid view cards by responsive column rows alongside virtualized table view, removed per-card Framer Motion `layoutId` overhead, and pre-cached collators/normalized search fields.
