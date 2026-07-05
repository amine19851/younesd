# YounesPOS Code Audit Report

## 1. Summary

- **Total Analyzed Files:** 146 (TS/TSX/JS/JSX)
- **Dead/Unused Files:** 30 (Identified by Knip. Primarily legacy UI components in `src/components/`, entire `src/modules/MobileApp`, and unused settings tabs).
- **Duplicate Folders/Logic:** `src/components/Settings` vs `src/modules/Settings`. The `src/modules` architecture is the active one; `src/components` contains legacy, unused files.
- **Typing Health:** 219 usages of `any` across the codebase.
- **Logging Health:** 50 usages of `console.*` (mostly for errors and debugging).
- **Giant Files (>400 lines):** 17 files, most notably:
  - `server/index.js` (2466 lines) - MASSIVE backend monolith.
  - `src/modules/Purchases/Suppliers/index.tsx` (1202 lines).
  - `src/data/translations.ts` (757 lines).
  - `src/modules/Sales/POS/index.tsx` (711 lines).
  - `src/modules/Inventory/components/StockOperations.tsx` (657 lines).
- **Unused Dependencies:** 14 (mostly `@capacitor/*` mobile packages, `@zxing/*`, `localtunnel`, `xlsx`, `clsx`, `tailwind-merge`).

_Note: Knip falsely flags server entry points (`server/index.js`, `server/db.js`, `electron-main.cjs`, `preload.js`) as unused because they are not imported by the Vite frontend graph. Do NOT delete these._

---

## 2. Full Inventory Table (Key Directories Summarized)

| Path                              | Purpose                                          | Approx Lines | Dead Code? | Risk if removed                    |
| --------------------------------- | ------------------------------------------------ | ------------ | ---------- | ---------------------------------- |
| `server/index.js`                 | Express server, Websockets, Monolith backend     | 2466         | No*        | **High**                           |
| `server/db.js`                    | SQLite schema and initialization                 | 150          | No*        | **High**                           |
| `server/routes/*`                 | Backend route controllers (Inventory, POS, etc.) | ~600         | No*        | **High**                           |
| `src/modules/Sales/POS`           | Core Point of Sale, Cart, Checkout               | ~2500        | No         | **High**                           |
| `src/modules/Sales/Customers`     | CRM, Debts, Customer Ledger                      | ~1200        | No         | **High**                           |
| `src/modules/Inventory`           | Product management, AI Reorder, Stock Operations | ~3000        | No         | **High**                           |
| `src/modules/Reports`             | Financial analytics, P&L, Sales Register         | ~1500        | No         | **Medium** (Some reports unneeded) |
| `src/modules/Purchases/Suppliers` | Supplier management, POs, OCR Invoices           | ~3500        | No         | **Low** (Out of scope for v1)      |
| `src/modules/MobileApp`           | Companion app views (Scanner, POS)               | ~1500        | **Yes**    | **Low**                            |
| `src/modules/Settings`            | App configuration, Users, Backup                 | ~800         | No         | **High**                           |
| `src/components/Settings`         | Legacy settings architecture                     | ~500         | **Yes**    | **Low**                            |
| `src/modules/Loans` & `Assets`    | Treasury and Asset management                    | ~700         | No         | **Low** (Out of scope for v1)      |
| `src/shared/utils`                | Shared formatters, parsers (`parseProduct.ts`)   | ~2000        | No         | **High**                           |
| `src/core/financial`              | Core math (Cart, Ledger, Taxes)                  | ~500         | No         | **High**                           |
| `src/ai`                          | Gemini AI Agents (Restock, Assistant)            | ~500         | No         | **Low** (Nice to have)             |

---

## 3. Structural Problems

1. **Architecture Schism:** The app shifted from a standard `src/components/*` structure to a domain-driven `src/modules/*` structure. Legacy code (like `src/components/Settings` and `src/components/Invoices.tsx`) was left behind and is now dead.
2. **God File Anti-Pattern:** `server/index.js` handles Express setup, WebSocket connections, raw AI processing, and embedded database queries in 2,400+ lines. It should eventually be split into `server/routes/`.
3. **Mobile App Abandonment:** The entire `src/modules/MobileApp` and all Capacitor dependencies are sitting unused in the browser build.
4. **Over-Engineering in Suppliers:** The `Suppliers` module includes a complex OCR extraction system for invoices, which is massive overkill for a simple v1 supermarket.
5. **Typescript `any` Leaks:** `src/api/client.ts` has 28 uses of `any`, defeating type safety at the network boundary.

---

## 4. Feature Decision Matrix (For Single-Store Supermarket V1)

| Feature/Module             | Files                                                | Status  | Decision           | Reason                                     | Risk   |
| -------------------------- | ---------------------------------------------------- | ------- | ------------------ | ------------------------------------------ | ------ |
| **POS / Sales**            | `src/modules/Sales/POS`                              | works   | **KEEP**           | Essential for checkout operations.         | High   |
| **Products & Stock**       | `src/modules/Inventory`                              | works   | **KEEP**           | Core item management.                      | High   |
| **Customers & Debts**      | `src/modules/Sales/Customers`                        | works   | **KEEP**           | Credit sales are crucial for local stores. | High   |
| **Returns**                | `src/modules/Returns`                                | works   | **KEEP**           | Basic retail requirement.                  | High   |
| **Profit & Sales Reports** | `ProfitAndLossReport.tsx`, `SalesRegisterReport.tsx` | works   | **KEEP**           | Minimum required analytics.                | High   |
| **Settings Core**          | `src/modules/Settings`                               | works   | **KEEP**           | App configuration and backups.             | High   |
| **Gemini AI Restock**      | `src/ai/agents/RestockAgent.ts`                      | works   | **KEEP**           | Simple implementation; requested by user.  | Low    |
| **Mobile App (Scanner)**   | `src/modules/MobileApp`                              | dead    | **DELETE-LATER**   | Unused; out of scope for V1.               | Low    |
| **Suppliers / POs**        | `src/modules/Purchases`                              | bloated | **HIDE**           | Too complex for simple V1.                 | Low    |
| **Supplier Invoice OCR**   | `.../components/OCR`                                 | bloated | **DELETE-LATER**   | Massive overkill for simple store.         | Low    |
| **Extra Reports**          | `TreasuryReport`, `Assets...`                        | works   | **HIDE**           | Clutters UI for simple operations.         | Low    |
| **Loans & Assets**         | `src/modules/Loans`, `Assets`                        | works   | **HIDE**           | Not needed for basic supermarket.          | Low    |
| **Loyalty Points**         | In Customer Profiles                                 | works   | **HIDE**           | Out of scope for V1.                       | Low    |
| **Multi-tier Pricing**     | DB Schema / UI                                       | works   | **NEEDS DECISION** | Deeply tied to the DB Schema.              | Medium |

---

## 5. Recommended Safe Deletion Order (Later Phase, NOT NOW)

When we are ready to trim the fat, we should follow this sequence to avoid breaking the build:

1. Uninstall unused mobile and utility packages (`npm uninstall @capacitor/core @capacitor/camera ... xlsx localtunnel`).
2. Delete `src/components/Settings` and other dead files flagged by Knip.
3. Delete `src/modules/MobileApp` entirely.
4. Remove OCR logic (`src/modules/Purchases/Suppliers/components/OCR`).
5. (Optional) Fully remove `Loans`, `Assets`, and `Purchases` if decided they will never return.

---

## 6. Open Questions / NEEDS DECISION

- **Multi-tier Pricing:** The database and models support `wholesalePrice`, `semiWholesalePrice`, and `creditPrice`. For a simple supermarket, this is visual clutter. Do we _hide_ these fields in the UI, or do we _remove_ them entirely from the DB schema and Typescript interfaces? (Hiding is safer; removing requires DB migrations).
- **Loans / Assets / Treasury:** Currently marked to HIDE. Should we completely strip `src/modules/Loans` and `src/modules/Assets` from the codebase, or just hide their sidebar navigation links?
- **Server Monolith (`server/index.js`):** It's 2,466 lines. Should we invest time later to extract its routes into `server/routes/`, or leave it alone since it works?
