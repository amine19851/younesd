# Frontend Mobile Reference

## Overview

The Mobile application (`D:\SUPERPOS-MOBILE`) acts as a companion device to the main POS server. It uses Capacitor to compile the React web app into a native Android APK.

## Key Technologies

- **UI Framework:** React 19, TailwindCSS v4
- **Native Wrapper:** Capacitor v8.4.1
- **Barcode Scanning:** `@capacitor-mlkit/barcode-scanning` (High-performance native camera integration)
- **State Management:** Zustand
- **Storage:** Dexie.js

## Architecture & Security

- **Lock Screen Mechanism:** The app implements a strict security policy for local network devices. When the app goes to the background (`visibilitychange` event), the `useLock` store triggers, enforcing a PIN LockScreen (`src/screens/LockScreen.tsx`) before the app can be used again.
- **Auth Flow:** Uses `useAuth` to store JWT tokens securely.

## Screens (`src/screens/`)

- **`Login`**: Standard username/password login connecting to the backend.
- **`Home`**: Dashboard with quick actions.
- **`Inventory`**: The primary screen utilizing ML Kit. Allows scanning a barcode natively to pull product info, count stock physically, and send an adjustment request.
- **`Reports`**: Mobile-optimized views of daily sales and low stock.
- **`Settings`**: Configure Server IP Address, setup PIN, and sync data.

## Barcode Integration

Instead of relying on web-based WebRTC scanners (which are slow), the app uses native ML Kit bindings. This provides near-instant decoding even in low-light conditions, critical for warehouse stock counting.

## Current State / Gap Analysis

_Note: Currently, the Mobile app is structurally setup (packages, routing, lock screen) but the actual screen logic (Inventory/Reports) is mostly a placeholder waiting to be fully implemented._
