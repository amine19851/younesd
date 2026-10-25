# Quality, Tests & Technical Debt Audit (DISCOVERY-1)

## 1. Test Suite Inventory & Metrics

- **Total Test Files:** 210 passed (`vitest run`) [MEASURED].
- **Total Individual Tests:** 1,254 passed [MEASURED].
- **Total Test Execution Duration:** 446.90s.
- **Coverage Breakdown (`vitest run --coverage`):** [MEASURED]
  - Lines: **69.80%** (Baseline: 69.76%)
  - Statements: **69.01%** (Baseline: 68.98%)
  - Functions: **64.45%** (Baseline: 64.39%)
  - Branches: **58.62%** (Baseline: 57.82%)
- **TypeScript Ratchet Status (`scripts/typecheck-ratchet.mjs`):**
  - Current Errors: **0**
  - Baseline Errors: **0**
  - Ratchet Mode: `full` (Symmetric, fail-closed).
  - TypeScript `@ts-expect-error` comments in `src/`: Exactly 14 occurrences.

---

## 2. Playwright End-to-End (E2E) Test Inventory

| Spec File                   | Test Description            | What It Covers                                                                                                                       | Execution Time |
| :-------------------------- | :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :------------- |
| `e2e/owner-auth.spec.ts:42` | Owner Auth & Recovery Flow  | UI Login $\rightarrow$ Recovery key enrollment $\rightarrow$ Logout $\rightarrow$ PIN Recovery flow $\rightarrow$ New PIN login      | 15.8s          |
| `e2e/sell-path.spec.ts:81`  | Online Sale Completes       | Search product $\rightarrow$ Add to cart $\rightarrow$ Checkout modal $\rightarrow$ Exact cash submission $\rightarrow$ Order posted | 5.7s           |
| `e2e/sell-path.spec.ts:97`  | Offline Sale Queues & Syncs | Disconnect network $\rightarrow$ POS sale queued in Dexie outbox $\rightarrow$ Reconnect $\rightarrow$ Sync flushed                  | 5.8s           |
| `e2e/sell-path.spec.ts:118` | Crash Net Shows Recovery    | Simulated unhandled crash triggers React Error Boundary and recovery screen                                                          | 5.1s           |

---

## 3. Critical Business Flows with ZERO Tests

1. **Purchase Order $\rightarrow$ Supplier Invoice Reconciliation:**
   - [PurchaseOrdersTab.tsx](file:///d:/SuperPOS_home/src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx) writes only to Dexie. There is zero automated testing for converting a purchase order into a posted vendor invoice or verifying inventory arrival.
2. **Multi-Tab Concurrent Cashier Checkout:**
   - No test verifies race conditions when two browser tabs or stations sell the last unit of stock concurrently.
3. **Hardware Print Failure Handling:**
   - No E2E or automated integration test simulates TCP network printer timeout / printer paper out while finalizing a sale.
4. **Scale Barcode Weight Parsing at Register:**
   - While `scaleBarcode.test.ts` tests the parser function in isolation, there is no integration test verifying that scanning an EAN-13 scale barcode (prefix 20-29) in POS automatically submits the correct fractional quantity into `posService.createSale`.
5. **Customer Debt Statements Generation:**
   - No test verifies statement rendering or balance integrity across 100+ transactions for a single customer.

---

## 4. Dependency Security Audit (`npm audit`)

| Workspace Layer                 | Critical | High | Moderate | Low | Total Advisories | Status / Notes                                                                                   |
| :------------------------------ | :------- | :--- | :------- | :-- | :--------------- | :----------------------------------------------------------------------------------------------- |
| **Root (Desktop & Client)**     | 1        | 1    | 0        | 0   | **2**            | `dompurify` (critical, GHSA-cg2g-xh64-v4q7), `zod` (high, GHSA-mrhx-c7xc-m3w5)                   |
| **Server (Backend Production)** | 0        | 0    | 1        | 0   | **1**            | `ip-address` (moderate, GHSA-rxp7-6hxx-x8q5). High/Critical gate clean!                          |
| **Mobile (Expo React Native)**  | 1        | 8    | 0        | 0   | **9**            | `shell-quote` (critical), `brace-expansion`, `compression`, `node-forge`, `source-map-js`, `zod` |

---

## 5. Top-15 Largest Files in Codebase

| File Path                                                    | Size (Bytes) | Primary Responsibility                                                                             |
| :----------------------------------------------------------- | :----------- | :------------------------------------------------------------------------------------------------- |
| `src/modules/Inventory/components/ProductForm.tsx`           | 58,616       | Massive monolithic form handling product creation, multiple barcodes, packs, units, and categories |
| `src/modules/Inventory/components/StockOperations.tsx`       | 42,745       | Bulk stock adjustments, pack/unpack conversions, and warehouse transfers                           |
| `server/routes/aiRoutes.js`                                  | 42,409       | Gemini AI client, invoice OCR parsing, prompt cache management, and predictive restock             |
| `src/modules/Inventory/components/ProductList.tsx`           | 41,362       | Inventory catalog table, search, category chips, fast inline pricing edits                         |
| `src/modules/Sales/POS/components/CheckoutModal.tsx`         | 37,861       | Payment tender dialog, split payments, credit markup calculations, cash keypad                     |
| `src/modules/Inventory/components/tools/DataDoctorTab.tsx`   | 36,299       | Diagnostic suite identifying negative stock, duplicate barcodes, and sell-below-cost               |
| `src/data/translations.ts`                                   | 35,911       | Static localized dictionary strings                                                                |
| `server/tests/invoiceCancelReversal.test.js`                 | 34,987       | Comprehensive integration suite verifying invoice cancellations and financial reversals            |
| `src/modules/Sales/POS/index.tsx`                            | 30,526       | Core POS terminal orchestrating product grid, barcode scanner, cart, and shortcuts                 |
| `server/routes/posRoutes.js`                                 | 29,899       | Express route definitions for checkout, returns, and invoice cancellations                         |
| `server/__tests__/authPin.test.js`                           | 29,721       | PIN authentication, lockout throttle, and owner recovery key integration suite                     |
| `server/__tests__/posRoutesRefundM4.test.js`                 | 27,356       | Return math, refund rounding, and proportional COGS reversal tests                                 |
| `src/modules/Purchases/Suppliers/SupplierSmartTable.tsx`     | 27,356       | Vendor payables directory, supplier ledger, and payment tracking                                   |
| `src/components/PinLogin.tsx`                                | 26,902       | Virtual PIN pad UI, idle timeout notification, and owner recovery key modal                        |
| `src/modules/Sales/Customers/components/CustomerProfile.tsx` | 26,432       | Customer debt ledger, transaction history, and payment collection modal                            |

---

## 6. Dead Code Candidates

1. `server/routes/shiftRoutes.js`: Completely unmounted and superseded by `shift.routes.js` [CONFIRMED docs/architecture-source-of-truth.md:Appendix].
2. `server/services/checkout.service.js`: Never called in production; used only in unit tests (`checkoutFractionalLedger.test.js`).
3. `src/modules/Settings/pages/TaxesSettings.tsx`: Manages `taxPercent` which is 100% ignored by all sales routes.
4. `src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx`: Isolated local Dexie table that never synchronizes with the server.
5. Legacy codemod scripts in repo root (`batch*.cjs`, `fix_*.cjs`, `replace_any.cjs`).
