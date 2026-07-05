# Frontend Desktop Reference

## Overview

The Desktop application (`D:\SUPERPOS`) is a robust Point-of-Sale (POS) and management dashboard. It uses React 19 and Vite, wrapped in Electron or run as a standalone PWA on a local network.

## Key Technologies

- **UI Framework:** React 19, TailwindCSS v4, Framer Motion for micro-animations.
- **State Management:** Zustand (`store/useStore.ts`)
- **Offline Storage:** Dexie.js (IndexedDB wrapper)
- **Routing:** React Router DOM (typically `HashRouter` for Electron support).

## Domain Modules (`src/modules/`)

The application is structured into strictly isolated feature domains:

- **`Sales/`**: The core POS checkout interface, barcode scanning, cart logic.
- **`Returns/`**: Processing sales returns, linking to original `DOC-SAL-*` IDs.
- **`Inventory/`**: Product management, adjustments, barcode generation.
- **`Purchases/`**: Supplier invoices, purchase orders, OCR ingestion.
- **`Reports/`**: Data visualization (Charts, data tables) using `Recharts`.
- **`Settings/`**: Configuration, users management, DB backup/restore.
- **`Treasury/`**, **`Expenses/`**, **`Assets/`**, **`Loans/`**: Financial modules tracking ledger entries.

## State Management (`useStore.ts`)

The Zustand store acts as the memory layer, preventing UI blocks during slow local DB reads.

- **Hydration:** `loadData()` reads all collections from Dexie into Zustand arrays on startup.
- **Delta Updates:** `updateProductsDelta(changedProducts)` merges changes emitted by WebSockets into both Zustand and Dexie.
- **Optimistic Methods:** `upsertProduct`, `setLedger`, `setDocuments` immediately update Zustand to keep the UI instant, then persist to Dexie.

## API & Sync Layer (`src/api/` & `src/core/`)

- **`client.ts`**: Axios/Fetch wrapper that reads the local JWT token and automatically appends the `Authorization: Bearer <token>` header to all outgoing requests.
- **`outbox.ts`**: Enqueues offline mutations. Automatically retries requests with an `idempotencyKey` when the network reconnects.

## Reusable Components (`src/components/` & `src/shared/components/`)

- **`ReportFilterBar`**: Reusable date and category filter for all report views.
- **`FactoryResetModal`**: High-security modal requiring "DELETE" confirmation to clear Dexie and reset the client state.
- **`DiagnosticsScreen`**: Internal UI to view Sync status, Outbox queue length, and WebSocket connection state.
