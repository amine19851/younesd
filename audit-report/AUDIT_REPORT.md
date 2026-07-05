# YounesPOS Codebase Audit Report

## 1) Executive Summary
The YounesPOS codebase demonstrates a strong architectural foundation (e.g., Electron hardening, integer-cent math logic). However, the backend is highly monolithic with `server/index.js` stretching over 2,500 lines. The biggest immediate risk is a security flaw where missing environment variables cause the API to default to an open, unauthenticated state. The system is close to prod-ready but requires separating backend concerns, locking down CORS/Auth, and completing strict TypeScript typings before wide deployment.

## 2) Metrics Table
| Metric | Count | Notes |
|---|---|---|
| raw `fetch('/api` | 18 | Direct fetch calls instead of centralized API clients. |
| `: any` | 201 | High volume of untyped interfaces. |
| `@ts-ignore` | 12 | TypeScript compiler overrides. |
| `Table<any>` | 0 | Dexie tables are well-typed. |
| `console.` | 156 | Lack of centralized logging mechanism. |
| money `Math.round(` | 82 | Legacy math rounding still used in UI/Reports. |
| files > 500 lines | 8 | Top: `server/index.js` (2582), `Suppliers/index.tsx` (1202). |
| `TODO` / `FIXME` | 0 | Clean slate, no inline tracker tags. |

## 3) Findings

### **P0 - Critical Risks**

- **ID:** P0-1
- **Title:** API Authentication Bypass Default
- **Area:** security
- **Evidence:** `server/index.js:50`
  ```javascript
  if (!API_TOKEN) return next(); // المصادقة غير مفعّلة
  ```
- **Impact:** If `API_TOKEN` is unset in `.env`, all endpoints become public and unauthenticated, allowing arbitrary DB writes.
- **Recommended fix:** Fail server startup if `API_TOKEN` is missing, or strictly require it.
- **Roadmap phase:** 7
- **Status:** not-started

### **P1 - Correctness & Reliability Risks**

- **ID:** P1-1
- **Title:** God Object / Monolithic Server File
- **Area:** architecture
- **Evidence:** `server/index.js` lines 1-2582
- **Impact:** Mixes Express setup, Socket.io, Gemini AI, SQLite schemas, checkout math, and file systems in one file.
- **Recommended fix:** Split into modular routes and controllers.
- **Roadmap phase:** 4
- **Status:** not-started

- **ID:** P1-2
- **Title:** Permissive CORS Default
- **Area:** security
- **Evidence:** `server/index.js:18`
  ```javascript
  const corsOptions = ALLOWED_ORIGINS.length > 0 ? { origin: ALLOWED_ORIGINS } : { origin: '*' };
  ```
- **Impact:** Network attacks can target the backend if the config is omitted in production.
- **Recommended fix:** Enforce strict origins natively without fallback to `*`.
- **Roadmap phase:** 7
- **Status:** not-started

- **ID:** P1-3
- **Title:** Hard-coded Arabic Strings in Server
- **Area:** i18n
- **Evidence:** `server/index.js:521`
  ```javascript
  insertLedger.run(`LED-${txTime}-SR`, nowStr, 'SalesRevenue', refundAmount, 0, 'إرجاع مبيعات', docId);
  ```
- **Impact:** Ledger descriptions are hard-coded in Arabic, preventing clean translations in multi-lingual reporting.
- **Recommended fix:** Store enum codes (e.g., `RETURN_SALES`) in the DB and translate on the client.
- **Roadmap phase:** 6
- **Status:** not-started

- **ID:** P1-4
- **Title:** UI formatting uses raw `.toFixed`
- **Area:** money
- **Evidence:** `src/modules/Reports/views/ProfitAndLossReport.tsx:245`
  ```tsx
  { category: 'الإيرادات (Income)', amount: plData.income.toFixed(2) },
  ```
- **Impact:** Money display ignores the standard `formatMoney` utility, leading to localization and rounding bugs.
- **Recommended fix:** Use central `formatDZD()` formatter across all reports.
- **Roadmap phase:** 3
- **Status:** not-started

### **P2 - Code Quality & Polish**

- **ID:** P2-1
- **Title:** Extensive use of raw 'any'
- **Area:** types
- **Evidence:** 201 matches repo-wide.
- **Impact:** Degrades TypeScript safety, increasing the chance of runtime errors during refactoring.
- **Recommended fix:** Incrementally replace `any` with strict Zod schemas and TS interfaces.
- **Roadmap phase:** 4
- **Status:** not-started

- **ID:** P2-2
- **Title:** Direct API Fetches
- **Area:** architecture
- **Evidence:** 18 instances of `fetch('/api...')`
- **Impact:** Makes global error handling, token injection, and retries extremely difficult.
- **Recommended fix:** Abstract all fetches into an API client/service wrapper.
- **Roadmap phase:** 8
- **Status:** not-started

## 4) What looks GOOD
- **Electron Hardening:** `electron-main.cjs` has `nodeIntegration: false`, `contextIsolation: true`, and `webSecurity: true` perfectly configured.
- **Money Math Isolation:** The core financial calculations operate safely in integer cents, converting to float only at boundaries.
- **Database Engine Optimization:** SQLite is configured with WAL journal mode (`journal_mode = WAL`) and optimized synchronous settings.
- **Clean Idempotency Checks:** Excellent idempotency patterns found inside `/api/checkout` and `/api/returns` using `idem.record` safely within the SQLite transaction.

## 5) Top 5 priorities (ordered)
1. **Fix Default API Auth Bypass:** Prevent unauthenticated writes if `.env` config is omitted.
2. **Restrict CORS:** Disable `*` wildcard origin fallback.
3. **Deconstruct `server/index.js`:** Split the 2,500-line monolith into dedicated route/controller services.
4. **Remove direct `fetch()` calls:** Consolidate network requests into a typed API client.
5. **Migrate UI `.toFixed` usages:** Ensure all money formatting goes through `formatMoney`/`formatDZD`.
