# SuperPOS Project Overview

## 1. What is SuperPOS?

SuperPOS is a comprehensive Point-of-Sale (POS) and mini-ERP system built with a robust **offline-first** architecture. The core paradigm is "One PC = Server, Many Clients = Offline-First". It is designed to handle sales, inventory management, supplier returns, and reports across multiple devices locally on a network, while ensuring data consistency through server-authoritative synchronization.

The system incorporates AI assistants for natural language processing (Voice Commands), Restock Analysis, Sales insights, and OCR-based invoice ingestion.

## 2. Core Components

### A. Backend Server (`D:\SUPERPOS\server`)

- **Role:** The central source of truth. Handles data persistence, complex transactional logic (ACID), security, and AI integrations.
- **Port:** HTTP/WebSocket `http://127.0.0.1:3000`
- **Tech Stack:**
  - Node.js & Express (v5.2.1)
  - `better-sqlite3` (v12.10.0) with WAL mode for performance.
  - `socket.io` (v4.8.3) for real-time delta updates.
  - `@google/generative-ai` (v0.24.1) for AI features.
  - `jsonwebtoken` (v9.0.3) & `bcryptjs` (v3.0.3) for Auth.

### B. Desktop Cashier (`D:\SUPERPOS`)

- **Role:** The primary POS terminal and management dashboard. Operates seamlessly offline.
- **Port:** HTTP `http://192.168.1.9:5173` (Vite dev server usually, or served statically)
- **Tech Stack:**
  - React (v19.2.6) & Vite
  - Zustand (v5.0.14) for global state management.
  - Dexie.js (v4.4.3) for local IndexedDB storage (Offline Cache).
  - TailwindCSS (v4.3.0) & Framer Motion for UI/Aesthetics.
  - Playwright & Vitest for testing.

### C. Mobile App (`D:\SUPERPOS-MOBILE`)

- **Role:** Companion app for inventory adjustments, barcode scanning, and remote management.
- **Port:** HTTP `http://192.168.1.9:5174`
- **Tech Stack:**
  - Capacitor (v8.4.1) for native features.
  - `@capacitor-mlkit/barcode-scanning` (v8.1.0) for high-performance barcode reading.
  - React (v19.2.7) & TailwindCSS (v4.3.2)
  - Dexie.js & Zustand for local state mirroring the Desktop app.

## 3. Main Data Flow

1. **Initial Load (Hydration):** When a client (Desktop/Mobile) starts, it loads its entire state from local IndexedDB (Dexie).
2. **Delta Sync:** The client connects to the Server via HTTP/WebSocket. It requests a Delta Sync (`/api/sync/products?since=...`) to update its local Dexie database with changes made while it was offline.
3. **Local Interaction:** Users perform actions (Sales, Returns). The frontend computes expected totals, updates its local Zustand state, and allows the user to continue immediately (Optimistic UI).
4. **Outbox Queuing:** Actions are placed in an Outbox queue with a unique `idempotencyKey`.
5. **Server Reconciliation:** The Outbox engine sends the payload to the Server. The Server performs strict validation, handles stock logic, writes to the ledger, and returns the final state.
6. **Real-time Broadcast:** The Server emits a WebSocket event (e.g., `products_delta`, `ledger_updated`) to all connected clients to ensure everyone remains in sync.
