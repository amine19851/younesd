# Environment Variables & Configuration

> **CRITICAL:** Real values must never be documented here or committed. Use `<REDACTED>` for keys.

## Backend (`D:\SUPERPOS\server\.env`)

- `PORT` = `3000` (The Express server port)
- `JWT_SECRET` = `<REDACTED>` (Used for signing Auth tokens)
- `GEMINI_API_KEY` = `<REDACTED>` (For server-side AI processing)
- `DATABASE_DIR` = `.` (Path to store the SQLite DB)
- `ADMIN_INITIAL_PASSWORD` = `<REDACTED>` (Default password generated on first boot)

## Desktop Frontend (`D:\SUPERPOS\.env`)

- `VITE_API_URL` = `http://192.168.1.9:3000` (Base URL for all backend requests)
- `VITE_SOCKET_URL` = `ws://192.168.1.9:3000` (Base URL for Socket.io)
- `VITE_GEMINI_API_KEY` = `<REDACTED>` (Optional: client-side fallback key)

## Mobile Frontend (`D:\SUPERPOS-MOBILE\.env`)

- `VITE_API_URL` = `http://192.168.1.9:3000`
- `VITE_SOCKET_URL` = `ws://192.168.1.9:3000`

## Ports Configuration (`package.json`)

The `dev` scripts use Vite's `--strictPort` flag to ensure environments don't accidentally swap ports, which would break CORS policies on the backend:

- **Server:** 3000
- **Desktop:** 5173
- **Mobile:** 5174
