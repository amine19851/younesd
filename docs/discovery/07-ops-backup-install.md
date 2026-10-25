# Operations, Backup & Packaging Audit (DISCOVERY-1)

## 1. Backup Engine Architecture

- **Mechanism:** Uses SQLite native `VACUUM INTO ?` command [CONFIRMED server/services/backupService.js:93]. Reads directly through the active Write-Ahead Log (WAL) to produce a consistent, non-blocking point-in-time snapshot without locking database writers.
- **Destination:** [server/config/paths.js](file:///d:/SuperPOS_home/server/config/paths.js)
  - In Dev: `server/backups/superpos-YYYY-MM-DD-HHmmss.db`
  - In Packaged Desktop: `%APPDATA%\SuperPOS\backups\superpos-YYYY-MM-DD-HHmmss.db`
- **Integrity Verification:** [server/services/backupService.js:21-78]
  Every backup undergoes 5-point verification before acceptance:
  1. File size check: fails if $< 10,240$ bytes (`BACKUP_TOO_SMALL`).
  2. Readonly SQLite mount and `PRAGMA integrity_check` execution.
  3. `PRAGMA user_version` parity match with live database.
  4. Exact row count parity verification across every user table (`sqlite_master`).
  5. SHA-256 checksum generation, saved alongside as `.manifest.json`.
- **Retention & Rotation:** [server/services/backupService.js:150-180]
  Keeps the last 14 backups by default; older `.db` and `.manifest.json` files are unlinked automatically during `rotateBackups()`.
- **Scheduled Trigger:** [server/index.js:18-20]
  Automated backup runs every 6 hours via `startBackupSchedule()` when `NODE_ENV !== 'test'`.
- **Restore Procedure:** [server/services/backupService.js:528-620]
  - Pre-restore verification on source file (`PRAGMA integrity_check`).
  - Creation of a `.bak-<timestamp>` rollback snapshot of the current active database.
  - Active connection closure and atomic filesystem replacement (`renameSync`).
  - Post-restore verification on target. Auto-rollback if corrupt.
  - Script available: `npm run restore:backup -- <path-to-backup.db>` [CONFIRMED package.json:37]. Fully tested in [server/**tests**/backupRestoreRecoveryConsistency.test.js:1](file:///d:/SuperPOS_home/server/__tests__/backupRestoreRecoveryConsistency.test.js#L1).
  - **UI Defect:** The frontend [BackupSettings.tsx:16-27](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L16-L27) has only a fake `setTimeout(2000)` button and no restore UI.

---

## 2. Database Engine & Crash Recovery

- **Driver:** `better-sqlite3` (synchronous local C++ binding) [CONFIRMED server/db.js:4].
- **Pragmas Configured on Boot:** [server/db.js:29-32]
  - `journal_mode = WAL` (enables concurrent readers and single writer).
  - `synchronous = FULL` (guarantees fsync on commit, safe against power loss / OS crashes).
  - `foreign_keys = ON` (enforces relational constraints).
  - `busy_timeout = 5000` (5-second lock wait before emitting `SQLITE_BUSY`).
- **Boot Integrity Check:** [server/db.js:39-46]
  Executes `db.pragma('integrity_check', { simple: true })` on startup. If not `'ok'`, logs error and immediately calls `process.exit(1)` (fail-closed).
- **Startup Migrations:** [server/db.js:36](file:///d:/SuperPOS_home/server/db.js#L36) $\rightarrow$ [server/migrate.js:1](file:///d:/SuperPOS_home/server/migrate.js#L1)
  - Reads `server/migrations/` sequentially from `user_version + 1` to 30.
  - Executes each in an atomic transaction; records version in `PRAGMA user_version` and `_migrations` table.
  - On migration syntax or constraint error: transaction rolls back, halts server boot (`process.exit(1)`).
- **Graceful Shutdown Handler:** [server/services/shutdownService.js:1](file:///d:/SuperPOS_home/server/services/shutdownService.js#L1)
  - Intercepts `SIGINT`, `SIGTERM`, `SIGHUP`, `SIGBREAK`, and IPC `'shutdown'`.
  - Stops HTTP connection intake $\rightarrow$ triggers instant backup $\rightarrow$ waits for offsite queue to idle $\rightarrow$ closes SQLite handle cleanly $\rightarrow$ exits 0.

---

## 3. Desktop Packaging & Installation

- **Toolchain:** Electron `44.9.0` + Electron-Builder `26.15.3` [CONFIRMED package.json:88-89].
- **Target:** Windows x64 NSIS installer (`.exe`) [CONFIRMED electron-builder.yml:32].
- **Packaging Architecture:**
  - Frontend SPA (`dist/`) bundled into installer.
  - Standalone Node runtime bundled via `extraResources: bin/win-x64/node.exe -> bin/node.exe` [CONFIRMED electron-builder.yml:28].
  - Electron main process (`electron-main.cjs`) spawns the bundled Node backend as a child process on port 3000.
  - Health probe: `waitForServer(3000)` polls `GET /api/health` up to 40 times (10s total). Once healthy, loads `http://127.0.0.1:3000` into `BrowserWindow` [CONFIRMED electron-main.cjs:71-73].
- **Data Persistence on Uninstall / Upgrade:**
  - Database stored in `%APPDATA%\SuperPOS\database.sqlite` (`app.getPath('userData')`) [CONFIRMED electron-db-helper.cjs:8].
  - In `electron-builder.yml`, `deleteAppDataOnUninstall` is not enabled.
  - **Verdict:** SQLite databases, backups, and logs are **preserved across app uninstalls and upgrades**.
- **Auto-Start & Auto-Update:**
  - Auto-start on Windows boot: **NOT CONFIGURED** (requires manual app launch or user desktop shortcut).
  - Auto-update (`electron-updater`): **NOT INSTALLED / SUSPENDED** by architectural decision ADR-BUILD-02. Upgrades are applied via new installer builds.

---

## 4. CI/CD Gate Architecture

- **Official Gate Command:** `npm run verify:ci` [CONFIRMED package.json:15].
  Executes: `npm run lint && npm run format:check && npm run test:cov && npm run typecheck:ratchet && npm run e2e`.
- **GitHub Actions Workflows:**
  1. `desktop.yml` (`desktop (full gate)`):
     - Sets up Node 24.16.0, runs `npm ci`.
     - Validates database schema for float money leaks (`fail-fast`).
     - Injects ephemeral `JWT_SECRET`.
     - Runs Vitest full test suite + coverage check.
     - Runs ratchet typecheck (`scripts/typecheck-ratchet.mjs` against `quality-baseline.json`).
     - Runs 4 Playwright Chromium E2E tests against live web server.
  2. `server.yml` (`server (backend tests and prod audit)`):
     - Runs server unit/integration tests.
     - Runs production vulnerability audit: `npm audit --omit=dev --audit-level=high` in `server/`.
  3. `main-guard.yml` (`Audit PR changes`):
     - Blocks direct pushes to `main` without PR. Enforces branch guard `PRO-GUARD-01`.
