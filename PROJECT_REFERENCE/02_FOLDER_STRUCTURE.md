# Folder Structure

## A. Backend Server (`D:\SUPERPOS\server`)

```text
D:\SUPERPOS\server
├── backups/           # Automated SQLite database backups
├── config/            # Environment and config loaders
├── logs/              # Server execution logs (if any)
├── middleware/        # Express middlewares (auth.js for JWT & Roles, asyncHandler)
├── routes/            # Express route handlers
│   ├── authRoutes.js      # Login and password management
│   ├── inventoryRoutes.js # Products, Customers, Adjustments
│   ├── posRoutes.js       # Checkout, Returns, Sales stats
│   ├── syncRoutes.js      # Delta Sync for offline clients
│   └── reportRoutes.js    # Financial and inventory reports
├── services/          # External or shared services
│   ├── socketService.js   # WebSocket logic for real-time broadcasts
│   └── idempotencyService.js # Idempotency key tracking
├── utils/             # Helper utilities
├── db.js              # SQLite database initialization, Schema, and Triggers
├── index.js           # Main Express server entry point
├── checkoutLogic.js   # ACID transaction logic for sales
├── checkoutGuards.js  # Validation logic (prevent negative stock)
└── package.json       # Backend dependencies (express, better-sqlite3, socket.io)
```

## B. Desktop Cashier (`D:\SUPERPOS`)

```text
D:\SUPERPOS
├── docs/              # Project documentation and codebase exports
├── e2e/               # Playwright end-to-end tests
├── src/
│   ├── ai/            # AI Agents (SalesAgent, RestockAgent, OCR)
│   ├── api/           # Local HTTP client (client.ts) adding JWT headers
│   ├── components/    # Reusable global UI components
│   ├── core/          # Core modules (auth, db/repository, errors, financial, sync)
│   ├── db/            # Dexie.js setup (database.ts) and Outbox queue (outbox.ts)
│   ├── modules/       # Domain-driven features (Pages/Screens)
│   │   ├── Inventory/ # Product management
│   │   ├── Reports/   # Analytical dashboards
│   │   ├── Sales/     # POS interface
│   │   └── Settings/  # Configuration and UsersTab
│   ├── shared/        # Shared components, types (index.ts), and utilities
│   └── store/         # Zustand global state (useStore.ts)
├── index.html         # Main HTML entry point
├── package.json       # Frontend dependencies (React, Vite, Tailwind, Dexie)
└── vite.config.ts     # Vite configuration (port 5173)
```

## C. Mobile App (`D:\SUPERPOS-MOBILE`)

```text
D:\SUPERPOS-MOBILE
├── android/           # Generated Android native project
├── src/
│   ├── api/           # Mobile API client
│   ├── components/    # Reusable UI (ui folder for generic components)
│   ├── config/        # Mobile specific configurations
│   ├── core/          # Core utilities
│   ├── db/            # Dexie.js setup for Mobile
│   ├── screens/       # Mobile app views (e.g. Scanner, Adjustments)
│   └── store/         # Zustand global state (mirrors desktop logic)
├── capacitor.config.ts # Capacitor config for native bridge
├── package.json       # Mobile dependencies (React, Capacitor, ML Kit)
└── vite.config.ts     # Vite configuration (port 5174)
```
