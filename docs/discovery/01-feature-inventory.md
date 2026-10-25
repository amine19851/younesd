# Feature & Capability Inventory (DISCOVERY-1)

## 1. Desktop Application Modules & Screens

| Module / Screen              | Route / Tab                 | Primary Purpose                                              | Status          | Unit Test?                                             | E2E Test?                  | Feeds Ledger?                                               | Feeds Reports? | Freeze Candidate?          |
| :--------------------------- | :-------------------------- | :----------------------------------------------------------- | :-------------- | :----------------------------------------------------- | :------------------------- | :---------------------------------------------------------- | :------------- | :------------------------- |
| **Sales POS**                | `activeTab === 'pos'`       | Barcode-first cash & credit checkout, cart, scale goods      | **WORKS**       | Yes (`CheckoutModal.test.tsx`, `ProductGrid.test.tsx`) | Yes (`sell-path.spec.ts`)  | **YES** (`Cash`, `AR`, `SalesRevenue`, `COGS`, `Inventory`) | **YES**        | **NO (CORE)**              |
| **Returns**                  | `activeTab === 'returns'`   | Invoice lookup, 24h return, cash/debt refund, restock        | **WORKS**       | Yes (`useReturn.test.tsx`)                             | No                         | **YES** (Reverses revenue & COGS)                           | **YES**        | **NO (CORE)**              |
| **Customers**                | `activeTab === 'customers'` | Customer directory, debt balances, repayment collection      | **WORKS**       | Yes (`customerPaymentMath.test.ts`)                    | No                         | **YES** (`Cash` debit, `AR` credit)                         | **YES**        | **NO (CORE)**              |
| **Suspended Carts**          | Modal in POS                | Hold up to 10 active carts, resume or discard                | **WORKS**       | Yes (`suspendedCarts.test.js`)                         | No                         | No (Temporary state)                                        | No             | **NO (CORE)**              |
| **Products List**            | `activeTab === 'inventory'` | Inventory table, search, category filter, stock levels       | **WORKS**       | Yes (`ProductList.test.tsx`)                           | No                         | No (Reads catalog)                                          | Yes            | **NO (CORE)**              |
| **Product Form**             | Modal / Drawer              | Add/edit product, barcodes, pricing, minStock                | **WORKS**       | Yes (`ProductForm.test.tsx`)                           | No                         | No (Catalog master)                                         | Yes            | **NO (CORE)**              |
| **Inventory Sessions**       | Sub-tab in Inventory        | Stock counting sessions, barcode entry, variance check       | **PARTIAL**     | Yes (`sessions.test.ts`)                               | No                         | No (Desktop session only)                                   | No             | **NO** (Needs overhaul)    |
| **Data Doctor**              | Sub-tab in Inventory        | Diagnostic checks (loss selling, missing/duplicate barcodes) | **WORKS**       | Yes (`DataDoctorTab.test.tsx`)                         | No                         | No                                                          | No             | Low priority               |
| **Suppliers**                | `activeTab === 'suppliers'` | Vendor directory, payable balances, purchase history         | **WORKS**       | Yes (`supplierRoutes.test.js`)                         | No                         | **YES** (`AP` credit)                                       | **YES**        | **NO (CORE)**              |
| **Supplier Invoices**        | Sub-tab in Suppliers        | Register vendor bills, line costs, payment status            | **WORKS**       | Yes (`supplierInvoices.test.js`)                       | No                         | **YES** (`Inventory`, `AP`)                                 | **YES**        | **NO (CORE)**              |
| **Purchase Orders**          | Sub-tab in Suppliers        | Draft POs to suppliers (currently local-only in Dexie)       | **UI-ONLY**     | No                                                     | No                         | **NO** (Never hits SQLite)                                  | No             | **REVISE / FIX**           |
| **Treasury Dashboard**       | `activeTab === 'treasury'`  | Cash drawer overview, quick expenses, financial ratios       | **PARTIAL**     | Yes (`treasuryMath.test.ts`)                           | No                         | **YES**                                                     | **YES**        | Streamline                 |
| **Operating Expenses**       | Sub-tab in Treasury         | Record store utility bills, salaries, rent                   | **WORKS**       | Yes (`treasuryRoutes.test.js`)                         | No                         | **YES** (`Expense` debit, `Cash` credit)                    | **YES**        | Keep (Simple)              |
| **Fixed Assets**             | Sub-tab in Treasury         | Asset registration, depreciation calculations                | **DEAD WEIGHT** | Yes (`fixedAssets.test.ts`)                            | No                         | **YES** (Writes asset entries)                              | Yes            | **YES (FREEZE CANDIDATE)** |
| **Loans & Financing**        | Sub-tab in Treasury         | Borrowings, loan amortization, installment payments          | **DEAD WEIGHT** | Yes (`loans.test.ts`)                                  | No                         | **YES** (Writes loan entries)                               | Yes            | **YES (FREEZE CANDIDATE)** |
| **Reports (Financial)**      | `activeTab === 'reports'`   | P&L, Revenue vs COGS, Gross Margin, Sales history            | **WORKS**       | Yes (`reportRoutes.test.js`)                           | No                         | Reads `documents` & `ledger`                                | **YES**        | **NO (CORE)**              |
| **Reports (Audit Logs)**     | Sub-tab in Reports          | Administrative audit log inspection table                    | **WORKS**       | Yes (`AuditLogsTab.test.tsx`)                          | No                         | Reads `audit_logs`                                          | No             | Keep (Security)            |
| **Settings (Store Profile)** | `activeTab === 'settings'`  | Store name, address, phone, NIF, NIS, RC, receipt footer     | **WORKS**       | Yes (`serverSettingsAPI.test.ts`)                      | No                         | No (Metadata only)                                          | No             | **NO (CORE)**              |
| **Settings (Taxes)**         | Sub-tab in Settings         | Tax rules and percentage configuration                       | **UI-ONLY**     | Yes (`TaxesSettings.test.tsx`)                         | No                         | **NO** (Zero effect on checkout)                            | No             | **FREEZE / HIDE**          |
| **Settings (Hardware)**      | Sub-tab in Settings         | Printer IP/port, paper size, drawer kick, test print         | **PARTIAL**     | Yes (`HardwareSettings.test.tsx`)                      | No                         | No                                                          | No             | Keep (Fix fake tests)      |
| **Settings (Shifts)**        | Sub-tab in Settings         | Shift balance rules, recovery key enrollment                 | **PARTIAL**     | Yes (`ShiftsSettings.test.tsx`)                        | Yes (`owner-auth.spec.ts`) | No                                                          | No             | Keep (Owner Auth)          |
| **Settings (Backup)**        | Sub-tab in Settings         | Manual backup button (fake delay) & sync status              | **FAKE**        | Yes (`backupRestore.test.ts`)                          | No                         | No                                                          | No             | **OVERHAUL**               |
| **Settings (Import)**        | Sub-tab in Settings         | Excel CSV product and supplier catalog import                | **WORKS**       | Yes (`ImportCenterSettings.test.tsx`)                  | No                         | No                                                          | No             | Keep (Essential)           |

---

## 2. Server Backend Capabilities & Freeze Candidates

### 2.1 Gemini AI & Multimodal Engine (`server/routes/aiRoutes.js`)

- **Capabilities:**
  - `POST /api/ocr/scan-invoice`: Multimodal invoice OCR using Gemini 1.5/2.0 Flash.
  - `POST /api/ai/generate`: Free-form prompt generation.
  - `POST /api/predictive-restock`: Historical run-rate forecasting.
  - `POST /api/bulk-auto-categorize`: Automated category assignment for products.
- **Feeds Financials/Ledger:** **NO**. Zero ledger or financial impact.
- **Verdict:** **HIGH-PRIORITY FREEZE CANDIDATE**. High failure rate on photographed paper/thermal invoices; requires cloud internet connectivity and proprietary API key; introduces high latency and unpredictable parsing errors for a local retail shop.

### 2.2 Cloud Sync Engine (`server/routes/syncRoutes.js`)

- **Capabilities:** `GET /api/sync/products`, `/sync/suppliers`, `/sync/documents` (timestamp delta polling).
- **Feeds Financials/Ledger:** **NO**.
- **Verdict:** **FREEZE CANDIDATE**. Incomplete multi-master sync with no conflict resolution mechanism (last-write-wins by wall clock date).

### 2.3 Mobile Stock-Count Engine (`mobile/` & `server/routes/mobileSyncRoutes.js`)

- **Capabilities:** Expo mobile app with camera barcode scanner pushing scan events to `pending_mobile_counts`.
- **Feeds Financials/Ledger:** **NO**. Completely isolated; zero ledger writes.
- **Verdict:** **FREEZE UNTIL RE-ARCHITECTED**. Currently a dead-end pipeline that does not reconcile inventory or write `stock_ledger` entries.

### 2.4 Treasury: Fixed Assets & Loans

- **Capabilities:** Complex multi-year depreciation schedules, loan interest, and amortization.
- **Feeds Financials/Ledger:** **YES** (Writes to `ledger`).
- **Verdict:** **FREEZE CANDIDATE**. A single grocery/supermarket owner in Algeria requires an accurate till, inventory, supplier payables, and customer debts. Asset depreciation and borrowing schedules are accounting-firm tasks, not daily POS register operations.
