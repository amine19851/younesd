# Known Issues & Technical Debt

## 1. Missing Client Sync Loop (Medium Risk)

- **Status:** The backend is fully equipped for Delta Sync (`GET /api/sync/products?since=X`), and the frontend uses WebSockets for real-time `products_delta`.
- **Gap:** If the Desktop app is offline while another device makes changes, and reconnects, it relies on manually calling `loadData()` or the websocket `delta` missing the gap period. A robust polling sync engine running in the background (`setInterval`) comparing `updated_at` timestamps needs to be finalized in `useStore.ts`.

## 2. Mobile Application Incomplete (High Risk)

- **Status:** The Mobile repository is initialized. The Lock Screen and Auth stores exist.
- **Gap:** The core `Inventory` scanner UI using ML Kit is not wired to the `POST /api/inventory/adjust` backend route. The mobile app is structurally sound but functionally empty.

## 3. Server Route Duplication / Orphaned Code

- **Status:** `posRoutes.js` contains a local `broadcastLiveTicker()` function which duplicates logic found in `index.js` or `socketService.js`.
- **Gap:** Minor refactoring needed to unify socket broadcasts entirely into `services/socketService.js` to prevent memory leaks or double-firing events.

## 4. Reports API Not Consumed

- **Status:** Backend `reportRoutes.js` implements 5 endpoints (`/summary`, `/valuation`, `/low-stock`, `/movements`, `/top-products`).
- **Gap:** The Desktop `Reports` module currently calculates these metrics locally from Zustand state instead of relying on the server endpoints. This is fine for offline mode, but for massive datasets, the server endpoints should be used to avoid memory bloat.
