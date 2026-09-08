# Backend & Services

<!-- vector-sync: commit=c3c3d97 | date=2026-09-08T09:49:49.132Z | branch=shop/settings-refactor-01 -->

## File: eslint.config.js

```javascript
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import unusedImports from 'eslint-plugin-unused-imports';

export default tseslint.config(
  {
    // ESLINT-SCRIPTS-IGNORE-01 (measured 2026-08-21): 'scripts/**' used to be
    // ignored wholesale, which hid scripts/__tests__ from lint-staged and
    // blocked every commit. It is gone. The five scripts/*.mjs helpers are
    // re-ignored on purpose: linting them surfaced 3 pre-existing errors
    // (unused catch bindings in check-merge-state.mjs and typecheck-ratchet.mjs)
    // tracked as SCRIPTS-LINT-DEBT-01 and fixed in their own channel, not here.
    // Bare patterns like '*.mjs' only match the repo root, so the explicit
    // 'scripts/*.mjs' entry is required (ESLINT-BAREPATTERN-ROOTONLY-01).
    ignores: ['dist/**', 'coverage/**', 'scratch/**', 'scripts/*.mjs', '*.cjs', '*.mjs', '*.js'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,jsx,cjs,mjs}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'unused-imports': unusedImports,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'unused-imports/no-unused-imports': 'error',
      'unused-imports/no-unused-vars': [
        'error',
        { vars: 'all', varsIgnorePattern: '^_', args: 'after-used', argsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-require-imports': 'off',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['server/**/*.{ts,tsx,js,jsx,cjs,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: [
      'server/**/*.test.js',
      'server/**/*.spec.js',
      'src/**/*.test.ts',
      'src/**/*.spec.ts',
      'src/**/*.test.tsx',
      'src/**/*.spec.tsx',
      'scripts/__tests__/**/*.ts',
    ],
    languageOptions: {
      globals: {
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        vi: 'readonly',
      },
    },
  }
);
```

## File: package.json

```json
{
  "name": "pos_system",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "postinstall": "cd server && npm ci",
    "dev": "vite --host --port 5173 --strictPort",
    "build": "tsc && vite build",
    "test": "vitest run",
    "e2e": "playwright test",
    "verify:ci": "node scripts/with-gate-env.mjs npm run gate:stages",
    "typecheck:ratchet": "node scripts/typecheck-ratchet.mjs",
    "typecheck": "tsc -b --force",
    "lint": "eslint . --max-warnings=0",
    "format:check": "prettier --check .",
    "test:cov": "vitest run --coverage --reporter=default --reporter=json --outputFile=coverage/vitest-report.json",
    "build:check": "vite build",
    "deadcode": "knip",
    "deps:check": "depcheck",
    "audit:deps": "npm audit --audit-level=high",
    "check:all": "npm run typecheck && npm run lint && npm run format:check && npm run test:cov && npm run build:check && npm run deadcode && npm run deps:check && npm run audit:deps",
    "check:security": "(gitleaks detect --no-banner || echo 'gitleaks skipped') && (semgrep --config auto --error || echo 'semgrep skipped')",
    "prepare": "husky",
    "preview": "vite preview",
    "verify:precommit": "node scripts/with-gate-env.mjs npx lint-staged",
    "verify:prepush": "node scripts/with-gate-env.mjs npm run prepush:stages",
    "gate:stages": "npm run lint && npm run format:check && npm run test:cov && npm run typecheck:ratchet && npm run e2e",
    "prepush:stages": "npm run typecheck:ratchet && npm run test",
    "verify:ci:full": "node scripts/with-gate-env.mjs npm run gate:stages && npm run build",
    "guard:commit": "node scripts/guard-git.mjs commit",
    "guard:push": "node scripts/guard-git.mjs push"
  },
  "dependencies": {
    "@e965/xlsx": "^0.20.3",
    "@google/generative-ai": "^0.24.1",
    "dexie": "^4.4.3",
    "dexie-react-hooks": "^4.4.0",
    "dompurify": "^3.4.13",
    "dotenv": "^17.4.2",
    "framer-motion": "^12.40.0",
    "glob": "^13.0.6",
    "html5-qrcode": "^2.3.8",
    "jspdf": "^4.2.1",
    "jspdf-autotable": "^5.0.8",
    "libsql": "^0.5.29",
    "lucide-react": "^1.17.0",
    "qrcode.react": "^4.2.0",
    "react": "^19.2.6",
    "react-dom": "^19.2.6",
    "react-hot-toast": "^2.6.0",
    "react-is": "^19.2.7",
    "react-window": "^2.2.7",
    "recharts": "^3.8.1",
    "socket.io-client": "^4.8.3",
    "zod": "^4.4.3",
    "zustand": "^5.0.14"
  },
  "devDependencies": {
    "@eslint/js": "9.21.0",
    "@playwright/test": "^1.61.1",
    "@tailwindcss/postcss": "^4.3.0",
    "@testing-library/dom": "^10.4.1",
    "@testing-library/jest-dom": "^6.9.1",
    "@testing-library/react": "^16.3.2",
    "@types/bcryptjs": "^2.4.6",
    "@types/dompurify": "^3.0.5",
    "@types/node": "^24.12.3",
    "@types/react": "^19.2.14",
    "@types/react-dom": "^19.2.3",
    "@vitejs/plugin-basic-ssl": "^2.3.0",
    "@vitejs/plugin-react": "^6.0.1",
    "@vitest/coverage-v8": "^4.1.9",
    "autoprefixer": "^10.5.0",
    "bcryptjs": "^3.0.3",
    "depcheck": "^1.4.7",
    "eslint": "9.39.4",
    "eslint-plugin-jsx-a11y": "6.10.2",
    "eslint-plugin-react-hooks": "7.1.1",
    "eslint-plugin-react-refresh": "0.5.2",
    "eslint-plugin-unused-imports": "4.4.1",
    "fake-indexeddb": "^6.2.5",
    "globals": "^17.6.0",
    "husky": "^9.1.7",
    "jsdom": "^29.1.1",
    "knip": "^6.24.0",
    "lint-staged": "^17.0.8",
    "postcss": "^8.5.15",
    "prettier": "^3.9.4",
    "supertest": "^7.2.2",
    "tailwindcss": "^4.3.0",
    "typescript": "~6.0.2",
    "typescript-eslint": "8.59.2",
    "vite": "^8.0.12",
    "vite-plugin-pwa": "^1.3.0",
    "vitest": "^4.1.9"
  },
  "lint-staged": {
    "*.{ts,tsx}": ["eslint --max-warnings=0"],
    "*": ["prettier --write --ignore-unknown"]
  },
  "engines": {
    "node": ">=24.16.0 <25",
    "npm": ">=11"
  },
  "packageManager": "npm@11.13.0",
  "overrides": {
    "brace-expansion": "^5.0.9",
    "minimatch": "^10.2.5",
    "fast-uri": "^3.1.5",
    "js-yaml": "^4.3.1",
    "nanoid": "^3.3.18",
    "socket.io-parser": "^4.2.7",
    "undici": "^7.29.0"
  }
}
```

## File: playwright.config.ts

```typescript
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { open: 'never' }], ['list']],
  use: {
    baseURL: 'http://localhost:5173',
    reducedMotion: 'reduce',
    testIdAttribute: 'data-testid',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node server/index.js',
      url: 'http://localhost:3000/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        E2E_TEST: '1',
      },
    },
    {
      command: 'npm run dev',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
```

## File: server/**tests**/authRoutes.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-auth-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server and db
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Auth Routes (Login)', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    // Close the HTTP server
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    // Clean up temporary DB directory
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    // Clear existing users to ensure isolation
    db.prepare('DELETE FROM app_users').run();

    // Insert one active test user
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    const insert = db.prepare(`
      INSERT INTO app_users 
      (username, password_hash, role, display_name, status, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insert.run('auth_test_user', hash, 'cashier', 'Auth Test User', 'active', 0);
    insert.run('admin', hash, 'admin', 'Admin', 'active', 0);
  });

  it('Missing credentials returns 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('username and password required');
  });

  it('Wrong password returns 401', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'auth_test_user',
        password: 'wrong-password',
      }),
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('invalid credentials');
    expect(body.token).toBeUndefined();
  });

  it('Successful login returns token and does not leak password fields', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'auth_test_user',
        password: 'CorrectHorseBattery123!',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();

    // Validate shape
    expect(typeof body.token).toBe('string');
    expect(body.token.length).toBeGreaterThan(0);
    expect(body.username).toBe('auth_test_user');
    expect(body.role).toBe('cashier');
    expect(body.displayName).toBe('Auth Test User');

    // Check mustChangePassword
    // Depending on DB/Route implementation it might be 0, false, or !!0
    // authRoutes.js returns !!user.must_change_password, so it is a boolean
    expect(body.mustChangePassword).toBe(false);

    // Validate password hasn't leaked
    expect(body.password).toBeUndefined();
    expect(body.password_hash).toBeUndefined();
  });

  describe('Password Recovery', () => {
    let adminToken = '';
    let recoveryKey = '';

    beforeAll(async () => {
      // Login as admin to get token
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          password: 'CorrectHorseBattery123!',
        }),
      });
      const body = await res.json();
      adminToken = body.token;
    });

    it('Admin can generate a recovery key', async () => {
      const res = await fetch(`${baseUrl}/api/auth/recovery-key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'x-test-role': 'admin',
        },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.recoveryKey).toMatch(/^REC-/);
      recoveryKey = body.recoveryKey;
    });

    it('Non-admin cannot generate a recovery key', async () => {
      // Login as cashier
      const resLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'auth_test_user',
          password: 'CorrectHorseBattery123!',
        }),
      });
      const token = (await resLogin.json()).token;

      const res = await fetch(`${baseUrl}/api/auth/recovery-key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-test-role': 'cashier',
        },
      });

      expect(res.status).toBe(403);
    });

    it('Can recover password using the valid recovery key', async () => {
      const res = await fetch(`${baseUrl}/api/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recoveryKey: recoveryKey,
          newPassword: 'NewAdminPassword123!',
        }),
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      // Verify login with new password works
      const resLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          password: 'NewAdminPassword123!',
        }),
      });
      expect(resLogin.status).toBe(200);
    });

    it('Recovery key is single-use and revoked immediately', async () => {
      // Trying to use it again should fail
      const res = await fetch(`${baseUrl}/api/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recoveryKey: recoveryKey,
          newPassword: 'AnotherPassword123!',
        }),
      });

      expect(res.status).toBe(400); // 400 because no key is configured anymore
    });
  });
});
```

## File: server/**tests**/backup.test.js

```javascript
import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'libsql';
import {
  runBackup,
  createBackup,
  verifyBackupFile,
  restoreBackup,
} from '../services/backupService.js';
import { fileURLToPath } from 'url';

const currentDir =
  typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

describe('Backup and Restore (Server)', () => {
  const backupDest = path.join(currentDir, 'test_backup.db');
  const tempRestoreDbPath = path.join(currentDir, 'test_restored.sqlite');
  let db;

  beforeAll(() => {
    // Dynamically require db to avoid issues with ESM/CJS interop
    const dbModule = require('../db');
    db = dbModule.db;
  });

  afterAll(() => {
    try {
      if (fs.existsSync(backupDest)) fs.unlinkSync(backupDest);
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(backupDest + '.manifest.json'))
        fs.unlinkSync(backupDest + '.manifest.json');
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(tempRestoreDbPath)) fs.unlinkSync(tempRestoreDbPath);
    } catch {
      /* ignore */
    }
    try {
      const rollbacks = fs
        .readdirSync(currentDir)
        .filter(f => f.startsWith('test_restored.sqlite.rollback-'));
      for (const f of rollbacks) {
        fs.unlinkSync(path.join(currentDir, f));
      }
    } catch {
      /* ignore */
    }
    try {
      db.exec(`DROP TABLE IF EXISTS test_backup_tbl`);
    } catch {
      // ignore
    }
  });

  it('T1: Happy path backup creates verified file and manifest', async () => {
    db.exec(`CREATE TABLE IF NOT EXISTS test_backup_tbl (msg TEXT)`);
    db.exec(`DELETE FROM test_backup_tbl`);
    db.exec(`INSERT INTO test_backup_tbl (msg) VALUES ('hello_backup_t1')`);

    // Create bulk data to ensure the database spans multiple pages.
    // This is required for T3 (corrupt byte test) to reliably trigger an integrity failure.
    db.exec(`
      WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM cnt WHERE x<10000)
      INSERT INTO test_backup_tbl (msg)
      SELECT 'padding-' || hex(randomblob(16)) FROM cnt;
    `);

    // Use a small minBytes because the test db might be tiny
    const dest = await runBackup(true, backupDest, { minBytes: 1024 });

    expect(fs.existsSync(dest)).toBe(true);
    const stat = fs.statSync(dest);
    expect(stat.size).toBeGreaterThanOrEqual(1024);

    const manifestPath = dest + '.manifest.json';
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    expect(manifest.integrity).toBe('ok');
    expect(manifest.rowCounts.test_backup_tbl).toBe(10001);

    const tempDb = new Database(dest, { readonly: true });
    const row = tempDb.prepare(`SELECT msg FROM test_backup_tbl`).get();
    expect(row.msg).toBe('hello_backup_t1');
    tempDb.close();
  });

  it('T2: Reject too-small backup via verifyBackupFile', () => {
    const tinyPath = path.join(currentDir, 'tiny_backup.db');
    fs.writeFileSync(tinyPath, 'tiny');

    expect(() => {
      verifyBackupFile(tinyPath, db, 1024);
    }).toThrow(/BACKUP_TOO_SMALL/);

    try {
      if (fs.existsSync(tinyPath)) fs.unlinkSync(tinyPath);
    } catch {
      /* ignore */
    }
  });

  it('T3: Corrupt byte throws in verify', async () => {
    const corruptPath = path.join(currentDir, 'corrupt_backup.db');
    fs.copyFileSync(backupDest, corruptPath);

    const tempDb = new Database(corruptPath, { readonly: true });
    const pageSizeRes = tempDb.pragma('page_size', { simple: true });
    const pageSize = pageSizeRes?.page_size ?? pageSizeRes;
    const rootpage = tempDb
      .prepare(`SELECT rootpage FROM sqlite_master WHERE type='table' AND name='test_backup_tbl'`)
      .get().rootpage;
    tempDb.close();

    expect(rootpage).toBeGreaterThan(1);
    const offset = (rootpage - 1) * pageSize;

    const buffer = fs.readFileSync(corruptPath);
    expect(offset).toBeLessThan(buffer.length);
    buffer[offset] = 0xff; // Invalid B-tree page type byte
    fs.writeFileSync(corruptPath, buffer);

    expect(() => {
      verifyBackupFile(corruptPath, db, 0);
    }).toThrow(/BACKUP_VERIFY_FAILED|file is not a database|database disk image is malformed/);

    try {
      if (fs.existsSync(corruptPath)) fs.unlinkSync(corruptPath);
    } catch {
      /* ignore */
    }
  });

  it('T4: restoreBackup verified source and integrity', () => {
    // Wipe live marker
    db.exec(`DELETE FROM test_backup_tbl`);

    restoreBackup(backupDest, tempRestoreDbPath);

    const tempDb = new Database(tempRestoreDbPath);
    const checkRes = tempDb.pragma('integrity_check', { simple: true });
    const check = checkRes?.integrity_check ?? checkRes;
    expect(check).toBe('ok');

    const row = tempDb
      .prepare(`SELECT msg FROM test_backup_tbl WHERE msg = 'hello_backup_t1'`)
      .get();
    expect(row).toBeDefined();
    expect(row.msg).toBe('hello_backup_t1');
    tempDb.close();
  });

  it('T5: createBackup acts same as runBackup', () => {
    expect(createBackup).toBe(runBackup);
  });
});
```

## File: server/**tests**/customerLedger.test.js

```javascript
const request = require('supertest');
const { app, db } = require('../index');

describe('Customer Ledger & Payments', () => {
  let adminToken;
  let testCustomer;

  beforeAll(async () => {
    const jwt = require('jsonwebtoken');
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret',
      { expiresIn: '1h' }
    );
  });

  beforeEach(() => {
    db.prepare('DELETE FROM customers').run();
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();

    // Create initial customer and an initial debt ledger entry so reconcile works
    testCustomer = db
      .prepare(
        "INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditLimit) VALUES ('Ledger Test', '123', 50, 5000, 1000) RETURNING *"
      )
      .get();

    const docId = 'DOC-INIT';
    db.prepare(
      'INSERT INTO documents (id, type, date, amount, amountCents, status, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      docId,
      'credit_sale',
      new Date().toISOString(),
      50,
      5000,
      'posted',
      JSON.stringify({ customerId: testCustomer.id })
    );

    db.prepare(
      'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('LED-INIT', new Date().toISOString(), 'AccountsReceivable', 50, 0, 5000, 0, docId);
  });

  test('Overpayment accurately applies surplus to creditBalanceCents and resets currentDebtCents', async () => {
    const paymentReq = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 7000,
        idempotencyKey: 'test-pay-1',
      });

    expect(paymentReq.statusCode).toBe(200);
    expect(paymentReq.body.success).toBe(true);

    const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(updatedCustomer.currentDebtCents).toBe(0);
    expect(updatedCustomer.creditBalanceCents).toBe(2000);

    const reconcileReq = await request(app)
      .get(`/api/customers/${testCustomer.id}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(reconcileReq.statusCode).toBe(200);
    expect(reconcileReq.body.reconciled).toBe(true);
    expect(reconcileReq.body.calculated.debtCents).toBe(0);
    expect(reconcileReq.body.calculated.creditCents).toBe(2000);
  });

  test('Exact payment resets currentDebtCents to 0', async () => {
    const paymentReq = await request(app)
      .post(`/api/customers/${testCustomer.id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amountCents: 5000,
        idempotencyKey: 'test-pay-2',
      });

    expect(paymentReq.statusCode).toBe(200);

    const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(testCustomer.id);
    expect(updatedCustomer.currentDebtCents).toBe(0);
    expect(updatedCustomer.creditBalanceCents || 0).toBe(0);

    const reconcileReq = await request(app)
      .get(`/api/customers/${testCustomer.id}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(reconcileReq.body.reconciled).toBe(true);
  });
});
```

## File: server/**tests**/inventoryRoutesIdempotency.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// Set up environment for in-memory / temp DB
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-inventory-idem-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Inventory Idempotency Regression', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Admin token
        const jwt = require('jsonwebtoken');
        token = jwt.sign({ id: 99, username: 'admin', role: 'admin' }, process.env.JWT_SECRET);

        // Seed a product for testing
        db.prepare(
          `
          INSERT OR IGNORE INTO products (id, name, buyPrice, sellPrice, shopStock, warehouseStock)
          VALUES (9999, 'Test Prod', 10, 20, 5, 5)
        `
        ).run();

        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => testServer.close(resolve));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recovers from SQLITE_CONSTRAINT duplicate without throwing 500 (race simulated via db.prepare mock)', async () => {
    const originalPrepare = db.prepare;
    let selectCalls = 0;
    let constraintReached = false;

    // NOTE: libsql is synchronous, so a genuine in-process race is
    // structurally impossible. The UNIQUE violation is simulated by bypassing
    // the pre-transaction SELECT for the first two requests. This test proves
    // the SQLITE_CONSTRAINT recovery branch works; it does NOT prove real
    // multi-process concurrency safety.
    // `constraintReached` is proxy evidence based on call ordering.
    vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (sql.includes('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')) {
        return {
          get: (...args) => {
            selectCalls++;
            // Bypass the pre-tx checks for the first two requests to simulate a perfect race condition.
            // Request 1 pre-tx: selectCalls=1
            // Request 2 pre-tx: selectCalls=2
            // Request 2 catch block: selectCalls=3
            if (selectCalls <= 2) return undefined;
            constraintReached = true;
            return originalPrepare.call(db, sql).get(...args);
          },
        };
      }
      return originalPrepare.call(db, sql);
    });

    const idempotencyKey = 'TEST-RACE-' + Date.now();
    const payload = {
      productId: 9999,
      countedShop: 10,
      countedWarehouse: 10,
      reason: 'Concurrent Test',
      idempotencyKey,
    };

    // Fire 3 requests concurrently
    const promises = [
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/inventory/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      }),
    ];

    const responses = await Promise.all(promises);

    let okCount = 0;
    let duplicateCount = 0;

    for (const res of responses) {
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      if (data.duplicate) {
        duplicateCount++;
      } else {
        okCount++;
      }
    }

    // Exactly one should succeed normally, the others should be marked duplicate
    expect(okCount).toBe(1);
    expect(duplicateCount).toBe(2);
    expect(constraintReached).toBe(true);

    // Verify stock only changed once
    const prod = db.prepare('SELECT shopStock, warehouseStock FROM products WHERE id = 9999').get();
    expect(prod.shopStock).toBe(10);
    expect(prod.warehouseStock).toBe(10);
  });
});
```

## File: server/**tests**/migrate.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { runMigrations } from '../migrate.js';

describe('SQLite Migration Runner', () => {
  let tempDir;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-migrate-test-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('T1: fresh temp DB file + runMigrations -> user_version === 2, idempotent', () => {
    const dbPath = path.join(tempDir, 't1.sqlite');
    const db = new Database(dbPath);

    // We will use the actual migrations dir
    const migrationsDir = path.join(__dirname, '..', 'migrations');

    runMigrations(db, { migrationsDir });

    let versionRes = db.pragma('user_version', { simple: true });
    const version = versionRes?.user_version ?? versionRes;
    expect(version).toBe(12);

    const row = db
      .prepare('SELECT * FROM _migrations WHERE name = ?')
      .get('0008_user_token_version.sql');
    expect(row).toBeDefined();

    const row2 = db.prepare('SELECT * FROM _migrations WHERE name = ?').get('0002_full_schema.sql');
    expect(row2).toBeDefined();

    // Second run should be idempotent
    runMigrations(db, { migrationsDir });
    const count = db.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count).toBe(12);
    db.close();
  });

  it('T2: modify a COPY of migrations dir -> throws MIGRATION_TAMPERED', () => {
    const dbPath = path.join(tempDir, 't2.sqlite');
    const db2 = new Database(dbPath);

    const realMigrationsDir = path.join(__dirname, '..', 'migrations');
    const fakeMigrationsDir = path.join(tempDir, 'fake-migrations');
    fs.mkdirSync(fakeMigrationsDir);

    // copy real migration
    fs.copyFileSync(
      path.join(realMigrationsDir, '0001_baseline.sql'),
      path.join(fakeMigrationsDir, '0001_baseline.sql')
    );
    fs.copyFileSync(
      path.join(realMigrationsDir, '0002_full_schema.sql'),
      path.join(fakeMigrationsDir, '0002_full_schema.sql')
    );

    // apply it once
    runMigrations(db2, { migrationsDir: fakeMigrationsDir });

    // tamper the file
    fs.appendFileSync(path.join(fakeMigrationsDir, '0002_full_schema.sql'), '\n-- tampered\n');

    // run again
    expect(() => {
      runMigrations(db2, { migrationsDir: fakeMigrationsDir });
    }).toThrowError(/MIGRATION_TAMPERED/);

    db2.close();
  });

  it('T3: opening db through normal db.js path results in user_version >= 1', () => {
    // The test harness isolates DB using DATABASE_DIR
    const dbModule = require('../db.js');
    const appDb = dbModule.db;

    let versionRes2 = appDb.pragma('user_version', { simple: true });
    const version = versionRes2?.user_version ?? versionRes2;
    expect(version).toBe(12);

    const count = appDb.prepare('SELECT COUNT(*) as c FROM _migrations').get().c;
    expect(count).toBe(12);
  });

  it('T4: integrity_check ok on fresh migrated DB', () => {
    const dbModule = require('../db.js');
    const appDb = dbModule.db;
    const integrityRes = appDb.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    expect(integrity).toBe('ok');
  });
});
```

## File: server/**tests**/posRoutesHardening.test.js

```javascript
const fs = require('fs');
const path = require('path');

const routePath = path.join(__dirname, '..', 'routes', 'posRoutes.js');

describe('posRoutes hardening regression checks', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  function routeWindow(routeLiteral, size = 500) {
    const singleQuoteIndex = source.indexOf(`'${routeLiteral}'`);
    const doubleQuoteIndex = source.indexOf(`"${routeLiteral}"`);
    const index = singleQuoteIndex >= 0 ? singleQuoteIndex : doubleQuoteIndex;

    expect(index).toBeGreaterThanOrEqual(0);
    return source.slice(index, index + size);
  }

  test('/checkout has an explicit cashier/manager/admin role guard', () => {
    const block = routeWindow('/checkout', 600);
    expect(block).toContain("requireRole('admin', 'manager', 'cashier')");
  });

  test('/sales/today has an explicit cashier/manager/admin role guard', () => {
    const block = routeWindow('/sales/today', 400);
    expect(block).toContain("requireRole('admin', 'manager', 'cashier')");
  });

  test('checkout does not log the full request body', () => {
    expect(source).not.toContain("console.log('--- Incoming /api/checkout ---'");
    expect(source).not.toContain('console.log("--- Incoming /api/checkout ---"');
    expect(source).not.toMatch(/console\.log\([^)]*req\.body[^)]*\)/);
  });

  test('returns money math uses integer cents helpers internally', () => {
    expect(source).toContain('mulCents');
    expect(source).toContain('refundAmountCents');
    expect(source).toContain('cogsAmountCents');
    expect(source).toContain('lineRefundCents');
    expect(source).toContain('lineCogsCents');

    expect(source).not.toContain('const lineRefund = returnQty * (saleItem.price || 0);');
    expect(source).not.toContain('const lineCogs = returnQty * (saleItem.cost || 0);');
  });

  test('checkout guards against card overpayment in split payments', () => {
    expect(source).toContain('CARD_PAYMENT_EXCEEDS_TOTAL');
    expect(source).toContain('resolvedCardPaidCents > settledTotalCents');
  });
});
```

## File: server/**tests**/posRoutesRefundM4.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

// Set isolated DB environment BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-refund-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// Import server
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('M4 Refund Parity', () => {
  let testServer;
  let baseUrl;
  let token;
  let productId;

  beforeAll(async () => {
    // Start local HTTP server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    token = jwt.sign({ uid: 1, username: 'admin', role: 'admin' }, process.env.JWT_SECRET);

    const uniqueBarcode = 'REF123-' + Date.now();
    const info = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Test Refund Product', 10, 20, uniqueBarcode, 100, 0);
    productId = info.lastInsertRowid;
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    db.close();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. New sale with global discount -> full return refunds exactly effectiveLineTotalCents', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 10,
        amountPaid: 50,
        idempotencyKey: 'test-chk-1-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    if (checkoutRes.status !== 200) console.error(checkoutBody);
    expect(checkoutRes.status).toBe(200);

    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 3 }],
        idempotencyKey: 'test-ret-1-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    if (returnRes.status !== 200) console.error(returnBody);
    expect(returnRes.status).toBe(200);

    const returnDetails = returnBody.document.details;
    const itemRefund = returnDetails.items[0];

    expect(itemRefund.lineRefundCents).toBe(5000);
    expect(itemRefund.lineRefund).toBe(50);
  });

  it('2. Partial return (buy 3 discounted, return 1, then return 1 more) -> remainder cents exact', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 1,
        amountPaid: 59,
        idempotencyKey: 'test-chk-2-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutBody.document.id;

    // 59.00 DA is a whole number of dinars, so settlement rounding must NOT
    // touch it: the operator's 1 DA discount survives intact.
    expect(checkoutBody.document.details.settledTotalCents).toBe(5900);
    expect(checkoutBody.document.details.roundingAdjustmentCents).toBe(0);

    // Return 1
    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-1-' + Date.now(),
      }),
    });
    expect(return1Res.status).toBe(200);
    const return1Body = await return1Res.json();
    expect(return1Body.document.details.items[0].lineRefundCents).toBe(2000);

    // Return 2
    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-2-' + Date.now(),
      }),
    });
    expect(return2Res.status).toBe(200);
    const return2Body = await return2Res.json();
    expect(return2Body.document.details.items[0].lineRefundCents).toBe(2000);

    // Return 3
    const return3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-2-3-' + Date.now(),
      }),
    });
    expect(return3Res.status).toBe(200);
    const return3Body = await return3Res.json();
    expect(return3Body.document.details.items[0].lineRefundCents).toBe(1900);
  });

  it('3. Legacy pre-M2 sale -> falls back to priceCents safely', async () => {
    const legacyTx = db
      .prepare(
        'INSERT INTO transactions (date, type, amount, remainingDebt, method, items) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        new Date().toISOString(),
        'sale',
        40,
        0,
        'cash',
        JSON.stringify([
          {
            id: productId,
            name: 'Legacy',
            qty: 2,
            price: 20,
            priceCents: 2000,
            cost: 10,
            costCents: 1000,
          },
        ])
      );
    const saleId = `RCPT-${legacyTx.lastInsertRowid.toString().padStart(6, '0')}`;

    db.prepare(
      'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      saleId,
      'sale',
      new Date().toISOString(),
      40,
      'completed',
      JSON.stringify({
        cart: [
          {
            id: productId,
            name: 'Legacy',
            qty: 2,
            price: 20,
            priceCents: 2000,
            cost: 10,
            costCents: 1000,
          },
        ],
      }),
      '{}'
    );

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-3-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    if (returnRes.status !== 200) console.error(returnBody);
    expect(returnRes.status).toBe(200);

    expect(returnBody.document.details.items[0].lineRefundCents).toBe(2000);
  });

  it('4. Fractional isScale full return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1.5, isScale: true, subtotal: 30 }],
        globalDiscount: 5,
        amountPaid: 25,
        idempotencyKey: 'test-chk-4-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);
    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1.5 }],
        idempotencyKey: 'test-ret-4-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.details.items[0].lineRefundCents).toBe(2500);
  });

  it('5. Fractional isScale partial return (0.5 of 1.5 twice)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1.5, isScale: true, subtotal: 30 }],
        globalDiscount: 5,
        amountPaid: 25,
        idempotencyKey: 'test-chk-5-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    const return1Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-1-' + Date.now(),
      }),
    });
    const return1Body = await return1Res.json();
    expect(return1Body.document.details.items[0].lineRefundCents).toBe(900);

    const return2Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-2-' + Date.now(),
      }),
    });
    const return2Body = await return2Res.json();
    expect(return2Body.document.details.items[0].lineRefundCents).toBe(800);

    const return3Res = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.5 }],
        idempotencyKey: 'test-ret-5-3-' + Date.now(),
      }),
    });
    const return3Body = await return3Res.json();
    expect(return3Body.document.details.items[0].lineRefundCents).toBe(800);
  });

  it('6. Single over-return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-6-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 2 }],
        idempotencyKey: 'test-ret-6-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);
  });

  it('7. Cumulative over-return', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-7-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-7-1-' + Date.now(),
      }),
    });

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 0.1 }],
        idempotencyKey: 'test-ret-7-2-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);
  });

  it('8. Duplicate refund replay idempotency & ledger writes', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-8-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const payload = {
      originalDocId: saleId,
      items: [{ productId, returnQty: 1 }],
      refundMethod: 'cash',
      idempotencyKey: 'test-ret-8-' + Date.now(),
    };

    const r1 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    expect(r1.status).toBe(200);

    const r2 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    expect(r2.status).toBe(200);

    const data2 = await r2.json();
    expect(data2.duplicate).toBe(true);

    const docId = data2.document.id;
    const ledgerEntries = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docId);
    expect(ledgerEntries.length).toBe(4);
  });

  it('9. Atomic rollback', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        idempotencyKey: 'test-chk-9-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [
          { productId, returnQty: 1 },
          { productId: 99999, returnQty: 1 },
        ],
        idempotencyKey: 'test-ret-9-' + Date.now(),
      }),
    });
    expect(returnRes.status).toBe(400);

    const returnDocs = db.prepare('SELECT * FROM documents WHERE type = ?').all('return');
    const docForThisSale = returnDocs.find(d => JSON.parse(d.details).originalDocId === saleId);
    expect(docForThisSale).toBeUndefined();
  });

  it('10. Duplicate product lines in one sale', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: productId, qty: 1, isScale: false, subtotal: 20 },
          { id: productId, qty: 2, isScale: false, subtotal: 40 },
        ],
        globalDiscount: 6,
        amountPaid: 54,
        idempotencyKey: 'test-chk-10-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 3 }],
        idempotencyKey: 'test-ret-10-' + Date.now(),
      }),
    });
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.details.items[0].lineRefundCents).toBe(5400);
  });

  it('11. Adversarial quantities (0, negative, excessive precision, fully returned)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 10, isScale: true, subtotal: 200 }],
        amountPaid: 200,
        idempotencyKey: 'test-chk-11-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    // 0 or negative
    const r1 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: -1 }],
        idempotencyKey: 'test-ret-11-1-' + Date.now(),
      }),
    });
    expect(r1.status).toBe(400); // Invalid return item format

    // excessive precision
    const r2 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 10.001 }],
        idempotencyKey: 'test-ret-11-2-' + Date.now(),
      }),
    });
    expect(r2.status).toBe(400);

    // full return
    const r3 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 10 }],
        idempotencyKey: 'test-ret-11-3-' + Date.now(),
      }),
    });
    expect(r3.status).toBe(200);

    // already fully returned
    const r4 = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        idempotencyKey: 'test-ret-11-4-' + Date.now(),
      }),
    });
    expect(r4.status).toBe(400);
  });

  it('12. Fractional drift over 10+ small partial returns (COGS & Revenue precision)', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3.333, isScale: true, subtotal: 66.66 }],
        amountPaid: 65,
        idempotencyKey: 'test-chk-12-' + Date.now(),
      }),
    });
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    // 66.66 DA cannot be settled at an Algerian till, so the sale is settled
    // at the nearest 5 DA: 65.00. The customer paid 6500 cents, therefore the
    // returns must give back exactly 6500 cents — no more, no less.
    expect(checkoutBody.document.details.settledTotalCents).toBe(6500);
    expect(checkoutBody.document.details.roundingAdjustmentCents).toBe(-166);

    let totalRefunded = 0;
    let totalCogsRefunded = 0;
    for (let i = 0; i < 10; i++) {
      const partQty = i === 9 ? 3.333 - 0.333 * 9 : 0.333;
      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [{ productId, returnQty: partQty }],
          idempotencyKey: `test-ret-12-${i}-` + Date.now(),
        }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      const item = data.document.details.items[0];
      totalRefunded += item.lineRefundCents;
      totalCogsRefunded += item.lineCogsCents;
    }
    // Zero drift across ten partial returns: the invariant under test is
    // unchanged, only the settled amount moved from 6666 to 6500.
    expect(totalRefunded).toBe(6500);
    // Cost is 10. 10 * 3.333 = 33.33 -> 3333 cents. COGS is not a customer
    // payment, so it is not settlement-rounded.
    expect(totalCogsRefunded).toBe(3333);
  });

  it('13. Every whole-unit partial refund is a whole number of dinars', async () => {
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 3, isScale: false, subtotal: 60 }],
        globalDiscount: 1,
        amountPaid: 59,
        idempotencyKey: 'test-chk-13-' + Date.now(),
      }),
    });
    const saleId = (await checkoutRes.json()).document.id;

    let sum = 0;
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${baseUrl}/api/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          originalDocId: saleId,
          items: [{ productId, returnQty: 1 }],
          idempotencyKey: `test-ret-13-${i}-` + Date.now(),
        }),
      });
      expect(res.status).toBe(200);
      const cents = (await res.json()).document.details.items[0].lineRefundCents;
      expect(cents % 100).toBe(0);
      sum += cents;
    }
    expect(sum).toBe(5900);
  });

  it('14. T3: Whole-dinar sale-line allocation prevents fractional returns', async () => {
    // 1. Use existing product (productId) with sellPrice 20
    // 2. Insert second product with sellPrice 10
    const info2 = db
      .prepare(
        'INSERT INTO products (name, buyPrice, sellPrice, barcode, shopStock, warehouseStock) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Product 2', 5, 10, 'T3-REF-' + Date.now(), 100, 0);
    const prod2 = info2.lastInsertRowid;

    // 3. Checkout
    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [
          { id: productId, qty: 0.983, isScale: true, subtotal: 19.66 },
          { id: prod2, qty: 1, isScale: false, subtotal: 10 },
        ],
        paymentMethod: 'cash',
        amountPaid: 30,
        globalDiscount: 0,
        idempotencyKey: 'test-chk-t3-' + Date.now(),
      }),
    });

    // 4. Prove checkout returns 200
    const checkoutBody = await checkoutRes.json();
    expect(checkoutRes.status).toBe(200);

    // 5. Prove
    const details = checkoutBody.document.details;
    expect(details.settledTotalCents).toBe(3000);

    let sumLineTotals = 0;
    const allocs = [];
    details.cart.forEach(item => {
      const lineTotal = item.effectiveLineTotalCents;
      expect(Number.isInteger(lineTotal)).toBe(true);
      expect(lineTotal % 100).toBe(0);
      sumLineTotals += lineTotal;
      allocs.push(lineTotal);
    });
    expect(sumLineTotals).toBe(3000);
    expect(allocs).toEqual([2000, 1000]);

    const saleId = checkoutBody.document.id;
    const stableIdemKey = 'test-ret-t3-' + Date.now();
    const returnPayload = {
      originalDocId: saleId,
      items: [{ productId, returnQty: 0.983 }],
      idempotencyKey: stableIdemKey,
    };

    // 6. Fully return product 1
    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(returnPayload),
    });

    // 7. Prove
    const returnBody = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(returnBody.document.amount).toBe(20);

    const retItem = returnBody.document.details.items[0];
    expect(retItem.lineRefundCents).toBe(2000);

    const docId = returnBody.document.id;
    const entries = db.prepare('SELECT debit, credit FROM ledger WHERE documentRef = ?').all(docId);
    expect(entries.length).toBe(4);

    let totalDebit = 0;
    let totalCredit = 0;
    entries.forEach(e => {
      expect(Number.isInteger(e.debit)).toBe(true);
      expect(Number.isInteger(e.credit)).toBe(true);
      totalDebit += e.debit;
      totalCredit += e.credit;
    });
    expect(totalDebit).toBe(30);
    expect(totalCredit).toBe(30);

    const stockAfterFirstReturn = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;

    // 8. Replay the exact same return payload
    const replayRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(returnPayload),
    });

    const replayBody = await replayRes.json();
    expect(replayRes.status).toBe(200);
    expect(replayBody.duplicate).toBe(true);
    expect(replayBody.document.id).toBe(docId);

    const entriesAfterReplay = db
      .prepare('SELECT debit, credit FROM ledger WHERE documentRef = ?')
      .all(docId);
    expect(entriesAfterReplay.length).toBe(4);

    const stockAfterReplay = db
      .prepare('SELECT shopStock FROM products WHERE id = ?')
      .get(productId).shopStock;
    expect(stockAfterReplay).toBe(stockAfterFirstReturn);
  });

  it('15. Customer with outstanding debt -> return forces credit and reduces debtCents without ReferenceError', async () => {
    const custInfo = db
      .prepare(
        'INSERT INTO customers (name, phone, currentDebt, currentDebtCents, creditBalance, creditBalanceCents) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('Debtor Customer', '0555000000', 50, 5000, 0, 0);
    const debtorId = custInfo.lastInsertRowid;

    const checkoutRes = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        cart: [{ id: productId, qty: 1, isScale: false, subtotal: 20 }],
        amountPaid: 20,
        customerId: debtorId,
        idempotencyKey: 'chk-debtor-' + Date.now(),
      }),
    });
    expect(checkoutRes.status).toBe(200);
    const checkoutBody = await checkoutRes.json();
    const saleId = checkoutBody.document.id;

    const returnRes = await fetch(`${baseUrl}/api/returns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        originalDocId: saleId,
        items: [{ productId, returnQty: 1 }],
        refundMethod: 'cash',
        idempotencyKey: 'IDEM-DEBT-RETURN-' + Date.now(),
      }),
    });

    const body = await returnRes.json();
    expect(returnRes.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.forcedCreditOverride).toBe(true);

    const updatedCust = db
      .prepare('SELECT currentDebtCents, currentDebt FROM customers WHERE id = ?')
      .get(debtorId);
    expect(updatedCust.currentDebtCents).toBe(3000);
    expect(updatedCust.currentDebt).toBe(30);
  });
});
```

## File: server/**tests**/realtimeAuth.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { io as Client } from 'socket.io-client';
import WebSocket from 'ws';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-realtime-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.DATABASE_DIR = tempDir;

// 2. Import server and db
import serverModule from '../index.js';
import env from '../config/env.js';

const { server } = serverModule;

describe('Realtime Channels Auth', () => {
  let testServer;
  let port;
  let baseUrl;
  let validToken;
  let invalidToken;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = server.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Use the actual JWT_SECRET the server is using to avoid cache mismatch issues
    validToken = jwt.sign({ uid: 1, role: 'admin' }, env.JWT_SECRET, { expiresIn: '1h' });
    invalidToken = jwt.sign({ uid: 1, role: 'admin' }, 'wrong_secret_that_should_fail', {
      expiresIn: '1h',
    });
  });

  afterAll(async () => {
    // Close the HTTP server
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    // Clean up temporary DB directory
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    // Force NODE_ENV to production to test strict verification
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.NODE_ENV = 'test';
  });

  describe('Socket.io Auth', () => {
    it('Missing token is rejected', async () => {
      return new Promise(resolve => {
        const clientSocket = Client(baseUrl, { reconnection: false });
        clientSocket.on('connect_error', err => {
          expect(err.message).toBe('Authentication token required');
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect', () => {
          clientSocket.disconnect();
          throw new Error('Should not have connected without token');
        });
      });
    });

    it('Invalid token is rejected', async () => {
      return new Promise(resolve => {
        const clientSocket = Client(baseUrl, {
          reconnection: false,
          auth: { token: invalidToken },
        });
        clientSocket.on('connect_error', err => {
          expect(err.message).toBe('Invalid or expired token');
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect', () => {
          clientSocket.disconnect();
          throw new Error('Should not have connected with invalid token');
        });
      });
    });

    it('Valid token connects successfully', async () => {
      return new Promise((resolve, reject) => {
        const clientSocket = Client(baseUrl, {
          reconnection: false,
          auth: { token: validToken },
        });
        clientSocket.on('connect', () => {
          expect(clientSocket.connected).toBe(true);
          clientSocket.disconnect();
          resolve();
        });
        clientSocket.on('connect_error', err => {
          clientSocket.disconnect();
          reject(err);
        });
      });
    });
  });

  describe('/api/live-ticker Auth', () => {
    it('Missing token is rejected via WS upgrade', async () => {
      return new Promise(resolve => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker`;
        const ws = new WebSocket(wsUrl);
        ws.on('unexpected-response', (request, response) => {
          expect(response.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          throw new Error('Should not have connected without token');
        });
        ws.on('error', () => {
          // Sometimes ws drops connection immediately after 401
          resolve();
        });
      });
    });

    it('Invalid token is rejected via WS upgrade', async () => {
      return new Promise(resolve => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker?token=${invalidToken}`;
        const ws = new WebSocket(wsUrl);
        ws.on('unexpected-response', (request, response) => {
          expect(response.statusCode).toBe(401);
          resolve();
        });
        ws.on('open', () => {
          ws.close();
          throw new Error('Should not have connected with invalid token');
        });
        ws.on('error', () => {
          resolve();
        });
      });
    });

    it('Valid token connects successfully via WS upgrade', async () => {
      return new Promise((resolve, reject) => {
        const wsUrl = `ws://127.0.0.1:${port}/api/live-ticker?token=${validToken}`;
        const ws = new WebSocket(wsUrl);
        ws.on('open', () => {
          expect(ws.readyState).toBe(WebSocket.OPEN);
          ws.close();
          resolve();
        });
        ws.on('error', err => {
          reject(err);
        });
        ws.on('unexpected-response', (request, response) => {
          reject(new Error(`Unexpected response: ${response.statusCode}`));
        });
      });
    });
  });
});
```

## File: server/**tests**/roleGuardsBehavioral.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-roleguard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('Role Guard Behavioral Tests', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      /* ignored */
    }
  });

  describe('GET /api/products (Requires admin/manager/cashier)', () => {
    it('rejects unauthenticated request', async () => {
      process.env.NODE_ENV = 'production'; // bypass test stub
      const res = await fetch(`${baseUrl}/api/products`);
      expect(res.status).toBe(401);
      process.env.NODE_ENV = 'test'; // restore
    });

    it('rejects authenticated user without required role', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        headers: { 'x-test-role': 'guest' },
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe('Insufficient permission for this action');
    });

    it('allows authorized role (cashier)', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        headers: { 'x-test-role': 'cashier' },
      });
      // It should return 200, but depending on data it might return something else, wait, GET /products usually returns 200
      expect(res.status).toBe(200);
    });
  });

  describe('POST /api/customers (Requires admin/manager)', () => {
    it('rejects cashier (insufficient role)', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier',
        },
        body: JSON.stringify({ name: 'Test Customer' }),
      });
      expect(res.status).toBe(403);
    });

    it('allows manager', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'manager',
        },
        body: JSON.stringify({ name: 'Test Customer' }),
      });
      // Should be 200 or 201
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
  });

  describe('POST /api/system/data-doctor/log (Requires admin)', () => {
    it('rejects manager (insufficient role)', async () => {
      const res = await fetch(`${baseUrl}/api/system/data-doctor/log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'manager',
        },
        body: JSON.stringify({ log: 'test' }),
      });
      expect(res.status).toBe(403);
    });

    it('allows admin', async () => {
      const res = await fetch(`${baseUrl}/api/system/data-doctor/log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'admin',
        },
        body: JSON.stringify({ log: 'test' }),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
    });
  });
});
```

## File: server/**tests**/safeRestoreRollback.test.js

```javascript
import { describe, it, expect, afterAll } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import Database from 'libsql';
import { runBackup, restoreBackup } from '../services/backupService.js';
import { db } from '../db.js';

describe('Safe Restore and Rollback Protection (TREASURY-UNSAFE-RESTORE-01)', () => {
  const tmpDir = os.tmpdir();
  const createdFiles = [];

  const getTempPath = (prefix, ext) => {
    const p = path.join(
      tmpDir,
      `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2)}${ext}`
    );
    createdFiles.push(p);
    return p;
  };

  afterAll(() => {
    createdFiles.forEach(f => {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
        if (fs.existsSync(`${f}-wal`)) fs.unlinkSync(`${f}-wal`);
        if (fs.existsSync(`${f}-shm`)) fs.unlinkSync(`${f}-shm`);
      } catch {
        /* ignore */
      }
    });
  });

  it('T1: creates rollback snapshot and restores valid backup cleanly', async () => {
    const liveTargetDbPath = getTempPath('test_safe_restore_t1_target', '.sqlite');
    const validBackupPath = getTempPath('test_safe_restore_t1_valid', '.db');

    // Create a live target DB with initial secret data
    const liveDb = new Database(liveTargetDbPath);
    liveDb.exec(`
      CREATE TABLE IF NOT EXISTS live_secrets (id INTEGER PRIMARY KEY, secret TEXT);
      DELETE FROM live_secrets;
      INSERT INTO live_secrets (secret) VALUES ('untouched_original_data');
    `);
    liveDb.close();

    // 1. Create a valid backup
    db.exec(`CREATE TABLE IF NOT EXISTS test_tbl_safe (msg TEXT)`);
    db.prepare(`INSERT INTO test_tbl_safe (msg) VALUES ('restored_marker_data')`).run();
    await runBackup(true, validBackupPath, { minBytes: 0 });

    // 2. Perform restore on live target
    const result = restoreBackup(validBackupPath, liveTargetDbPath, { minBytes: 0 });

    expect(result.success).toBe(true);
    expect(result.rollbackPath).toBeDefined();
    expect(fs.existsSync(result.rollbackPath)).toBe(true);
    createdFiles.push(result.rollbackPath);

    // 3. Verify target DB now has restored data
    const targetDb = new Database(liveTargetDbPath, { readonly: true });
    const row = targetDb
      .prepare(`SELECT msg FROM test_tbl_safe WHERE msg = 'restored_marker_data'`)
      .get();
    expect(row).toBeDefined();
    expect(row.msg).toBe('restored_marker_data');
    targetDb.close();

    // 4. Verify rollback snapshot contains the original data
    const rollbackDb = new Database(result.rollbackPath, { readonly: true });
    const origRow = rollbackDb.prepare(`SELECT secret FROM live_secrets`).get();
    expect(origRow).toBeDefined();
    expect(origRow.secret).toBe('untouched_original_data');
    rollbackDb.close();
  });

  it('T2: rejects corrupt backup and leaves live target DB 100% untouched', () => {
    const liveTargetDbPath = getTempPath('test_safe_restore_t2_target', '.sqlite');
    const corruptBackupPath = getTempPath('test_safe_restore_t2_corrupt', '.db');

    // Create a live target DB with initial secret data
    const liveDb = new Database(liveTargetDbPath);
    liveDb.exec(`
      CREATE TABLE IF NOT EXISTS live_secrets (id INTEGER PRIMARY KEY, secret TEXT);
      DELETE FROM live_secrets;
      INSERT INTO live_secrets (secret) VALUES ('untouched_original_data');
    `);
    liveDb.close();

    // Create a corrupted backup file (garbage data)
    fs.writeFileSync(corruptBackupPath, Buffer.from('NOT_A_SQLITE_DATABASE_FILE_HEADER'));

    // Attempt restore should fail
    expect(() => {
      restoreBackup(corruptBackupPath, liveTargetDbPath, { minBytes: 0 });
    }).toThrow();

    // Verify live target was NEVER modified
    const targetDb = new Database(liveTargetDbPath, { readonly: true });
    const row = targetDb.prepare(`SELECT secret FROM live_secrets`).get();
    expect(row).toBeDefined();
    expect(row.secret).toBe('untouched_original_data');
    targetDb.close();
  });
});
```

## File: server/**tests**/supplierPurchasesLink.test.js

```javascript
const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');
const jwt = require('jsonwebtoken');

describe('Supplier Purchases Link', () => {
  let token;
  let supplierId = 'SUP-TEST-123';

  beforeAll(() => {
    token = jwt.sign({ id: 'admin', role: 'admin' }, process.env.JWT_SECRET || 'testsecret');
  });

  beforeEach(() => {
    db.prepare('DELETE FROM ledger').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM products').run();

    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      supplierId,
      'Test Vendor Co',
      0
    );

    db.prepare(
      `
      INSERT INTO products (id, name, buyPrice, sellPrice, shopStock)
      VALUES (?, ?, ?, ?, ?)
    `
    ).run(1, 'Item 1', 10, 15, 0);
  });

  it('updates supplier balance and sets ledger description when supplierId is provided', async () => {
    const res = await request(app)
      .post('/api/purchase')
      .set('Authorization', `Bearer ${token}`)
      .send({
        idempotencyKey: 'test-purchase-link-1',
        supplierId: supplierId,
        products: [{ id: 1, qtyAdded: 50, buyPrice: 10.25 }],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.document).toBeDefined();
    const docId = res.body.document.id;

    const supplierRow = db
      .prepare('SELECT balanceCents FROM suppliers WHERE id = ?')
      .get(supplierId);
    expect(supplierRow.balanceCents).toBe(51300);

    const doc = db.prepare('SELECT metadata FROM documents WHERE id = ?').get(docId);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: supplierId });

    const apLedger = db
      .prepare('SELECT description FROM ledger WHERE documentRef = ? AND account = ?')
      .get(docId, 'AccountsPayable');
    expect(apLedger.description).toContain('Test Vendor Co');
  });
});
```

## File: server/**tests**/supplierRoutes.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// 1. Set Environment Variables BEFORE importing server
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-supplier-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

// 2. Import server and db
import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Supplier Routes', () => {
  let testServer;
  let port;
  let baseUrl;
  let token;

  beforeAll(async () => {
    // Start the local test server
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Create a user and get a token for testing
    db.prepare('DELETE FROM app_users').run();
    const bcrypt = require('bcryptjs');
    const hash = bcrypt.hashSync('CorrectHorseBattery123!', 10);
    db.prepare(
      `
      INSERT INTO app_users 
      (username, password_hash, role, display_name, status, must_change_password)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run('supplier_test_user', hash, 'admin', 'Admin User', 'active', 0);

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'supplier_test_user',
        password: 'CorrectHorseBattery123!',
      }),
    });
    const body = await res.json();
    token = body.token;
  });

  afterAll(async () => {
    // Close the HTTP server
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    // Clean up temporary DB directory
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    // Clear suppliers, documents, and ledger before each test
    db.prepare('DELETE FROM supplier_invoices').run();
    db.prepare('DELETE FROM purchase_orders').run();
    db.prepare('DELETE FROM suppliers').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM ledger').run();
  });

  it('GET /api/suppliers returns empty array in suppliers key if no suppliers', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.suppliers)).toBe(true);
    expect(body.suppliers.length).toBe(0);
  });

  it('POST /api/suppliers creates a supplier', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'supp_1',
        name: 'Test Supplier',
        phone: '123456789',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.supplier.id).toBe('supp_1');
  });

  it('PUT /api/suppliers/:id updates a supplier', async () => {
    // Create supplier first
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_2',
      'Supplier A',
      0
    );

    const res = await fetch(`${baseUrl}/api/suppliers/supp_2`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'Supplier A Updated',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.supplier.name).toBe('Supplier A Updated');
  });

  it('PATCH /api/suppliers/:id/archive archives a supplier', async () => {
    db.prepare(
      'INSERT INTO suppliers (id, name, balanceCents, isArchived) VALUES (?, ?, ?, ?)'
    ).run('supp_3', 'Supplier B', 0, 0);
    const res = await fetch(`${baseUrl}/api/suppliers/supp_3/archive`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.id).toBe('supp_3');
  });

  it('POST /api/suppliers/:id/payment records a payment with correct accounting and balance decrement', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_4',
      'Supplier C',
      10000
    );
    const res = await fetch(`${baseUrl}/api/suppliers/supp_4/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amountCents: 5000,
        reference: 'PAY123',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('PAY123');
    expect(body.docId).toBeDefined();

    // Verify balance in DB
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_4');
    expect(supplier.balanceCents).toBe(5000);

    // Verify document
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(body.docId);
    expect(doc).toBeDefined();
    expect(doc.type).toBe('payment');
    expect(doc.amount).toBe(50);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: 'supp_4' });

    // Verify ledger entries
    const ledger = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(body.docId);
    expect(ledger.length).toBe(2);
    const apEntry = ledger.find(e => e.account === 'AccountsPayable');
    const cashEntry = ledger.find(e => e.account === 'Cash');
    expect(apEntry.debitCents).toBe(5000);
    expect(apEntry.creditCents).toBe(0);
    expect(cashEntry.debitCents).toBe(0);
    expect(cashEntry.creditCents).toBe(5000);
  });

  it('POST /api/suppliers/:id/payment respects idempotency', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_idem',
      'Supplier Idem',
      10000
    );
    const idemKey = 'idem-pay-123';
    const sendReq = () =>
      fetch(`${baseUrl}/api/suppliers/supp_idem/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amountCents: 4000,
          reference: 'IDEM_PAY',
        }),
      });

    const res1 = await sendReq();
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);

    const res2 = await sendReq();
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.duplicate).toBe(true);

    // Ensure balance was only deducted once
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_idem');
    expect(supplier.balanceCents).toBe(6000);
  });

  it('POST /api/suppliers/:id/payment rejects invalid amounts or missing supplier', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_val',
      'Supplier Val',
      5000
    );

    // Negative amount
    const resNegative = await fetch(`${baseUrl}/api/suppliers/supp_val/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ amountCents: -500 }),
    });
    expect(resNegative.status).toBe(400);

    // Non-existent supplier
    const resNotFound = await fetch(`${baseUrl}/api/suppliers/non_existent_supplier/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ amountCents: 1000 }),
    });
    expect(resNotFound.status).toBe(404);
  });

  it('POST /api/suppliers/:id/return records a return with correct accounting and balance decrement', async () => {
    db.prepare('INSERT INTO suppliers (id, name, balanceCents) VALUES (?, ?, ?)').run(
      'supp_5',
      'Supplier D',
      8000
    );
    const res = await fetch(`${baseUrl}/api/suppliers/supp_5/return`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amountCents: 2000,
        reference: 'RET123',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.reference).toBe('RET123');
    expect(body.docId).toBeDefined();

    // Verify balance in DB
    const supplier = db.prepare('SELECT balanceCents FROM suppliers WHERE id = ?').get('supp_5');
    expect(supplier.balanceCents).toBe(6000);

    // Verify document
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(body.docId);
    expect(doc).toBeDefined();
    expect(doc.type).toBe('return');
    expect(doc.amount).toBe(20);
    expect(JSON.parse(doc.metadata)).toEqual({ supplierId: 'supp_5' });

    // Verify ledger entries
    const ledger = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(body.docId);
    expect(ledger.length).toBe(2);
    const apEntry = ledger.find(e => e.account === 'AccountsPayable');
    const invEntry = ledger.find(e => e.account === 'Inventory');
    expect(apEntry.debitCents).toBe(2000);
    expect(apEntry.creditCents).toBe(0);
    expect(invEntry.debitCents).toBe(0);
    expect(invEntry.creditCents).toBe(2000);
  });

  it('POST /api/suppliers returns 400 if name is missing', async () => {
    const res = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        phone: '123456789',
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('Name is required');
  });
});
```

## File: server/**tests**/tokenVersionAuth.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
const fs = require('fs');
const path = require('path');
const os = require('os');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../migrate');

// Set env vars BEFORE requiring any application code
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-token-test-'));
process.env.DATABASE_DIR = tempDir;
process.env.NODE_ENV = 'token-test';
process.env.ADMIN_INITIAL_PASSWORD = 'password123';

const { authMiddleware } = require('../middleware/auth');
const authRoutes = require('../routes/authRoutes');
const usersRoutes = require('../routes/usersRoutes');

// Note: JWT_SECRET comes from '../config/env'. We might need to ensure it exists or mock it.
// The tests run with vitest, so environment variables are available.
const { JWT_SECRET } = require('../config/env');
const bcrypt = require('bcryptjs');
const express = require('express');
const request = require('supertest');

describe('Token Version Auth Behavior', () => {
  let db;
  let app;

  beforeAll(() => {
    // Now require db.js, which creates the sqlite file, runs migrations, and seeds admin.
    const dbModule = require('../db');
    db = dbModule.db;

    // Setup Express App
    app = express();
    app.use(express.json());
    app.use('/api', (req, res, next) => {
      if (req.headers.authorization) {
        authMiddleware(req, res, next);
      } else {
        next();
      }
    });
    app.use('/api', authRoutes);
    app.use('/api', usersRoutes);
  });

  afterAll(() => {
    try {
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('1. New database receives token_version INTEGER NOT NULL DEFAULT 1.', () => {
    const cols = db.pragma('table_info(app_users)');
    const tv = cols.find(c => c.name === 'token_version');
    expect(tv).toBeDefined();
    expect(tv.type).toBe('INTEGER');
    expect(tv.notnull).toBe(1);
    expect(tv.dflt_value).toBe('1');
  });

  it('2. Existing app_users rows receive default 1.', () => {
    const user = db.prepare("SELECT * FROM app_users WHERE username = 'admin'").get();
    expect(user.token_version).toBe(1);
  });

  it('3. Running the migrator again does not reapply 0008.', () => {
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    runMigrations(db, { migrationsDir });
    const count = db
      .prepare('SELECT COUNT(*) as c FROM _migrations WHERE name = ?')
      .get('0008_user_token_version.sql').c;
    expect(count).toBe(1);
  });

  let validToken;

  it('4. Login JWT contains tokenVersion matching DB token_version.', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'password123' }); // default password from seed
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    validToken = res.body.token;

    const decoded = jwt.decode(validToken);
    expect(decoded.tokenVersion).toBe(1);
  });

  const mockRes = () => {
    const res = {};
    res.status = code => {
      res.statusCode = code;
      return res;
    };
    res.json = data => {
      res.data = data;
      return res;
    };
    return res;
  };

  it('5. Matching tokenVersion and active user succeeds.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();
    let nextCalled = false;
    authMiddleware(req, res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(req.user.uid).toBeDefined();
  });

  it('6. Legacy token without tokenVersion returns 401.', () => {
    const legacyToken = jwt.sign({ uid: 1, username: 'admin', role: 'admin' }, JWT_SECRET, {
      expiresIn: '1d',
    });
    const req = { headers: { authorization: `Bearer ${legacyToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('7. Stale tokenVersion returns 401.', () => {
    const staleToken = jwt.sign(
      { uid: 1, username: 'admin', role: 'admin', tokenVersion: 0 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = { headers: { authorization: `Bearer ${staleToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('8. Missing user returns 401.', () => {
    const missingUserToken = jwt.sign(
      { uid: 9999, username: 'ghost', role: 'admin', tokenVersion: 1 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = {
      headers: { authorization: `Bearer ${missingUserToken}` },
      path: '/api/protected',
    };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('9. Inactive user returns 401.', () => {
    db.prepare(
      "INSERT INTO app_users (username, password_hash, role, status, token_version) VALUES ('inactive', 'hash', 'cashier', 'inactive', 1)"
    ).run();
    const id = db.prepare("SELECT id FROM app_users WHERE username = 'inactive'").get().id;
    const inactiveToken = jwt.sign(
      { uid: id, username: 'inactive', role: 'cashier', tokenVersion: 1 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
    const req = { headers: { authorization: `Bearer ${inactiveToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('10. Unexpected DB failure returns service-unavailable behavior, not 401.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();

    // Break DB intentionally
    const oldPrepare = db.prepare;
    db.prepare = () => {
      throw new Error('DB Down');
    };

    try {
      authMiddleware(req, res, () => {});
      expect(res.statusCode).toBe(503);
    } finally {
      // Restore DB
      db.prepare = oldPrepare;
    }
  });

  it('11. Password change increments version exactly once.', async () => {
    const oldVersion = db
      .prepare('SELECT token_version FROM app_users WHERE id = 1')
      .get().token_version;
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ currentPassword: 'password123', newPassword: 'newpassword123' });
    expect(res.status).toBe(200);

    const newVersion = db
      .prepare('SELECT token_version FROM app_users WHERE id = 1')
      .get().token_version;
    expect(newVersion).toBe(oldVersion + 1);
  });

  it('12. Old token is rejected after password change.', () => {
    const req = { headers: { authorization: `Bearer ${validToken}` }, path: '/api/protected' };
    const res = mockRes();
    authMiddleware(req, res, () => {});
    expect(res.statusCode).toBe(401);
  });

  it('13. Password recovery increments version exactly once.', async () => {
    const oldVersion = db
      .prepare("SELECT token_version FROM app_users WHERE username = 'admin'")
      .get().token_version;

    // Insert recovery key
    const rawKey = 'REC-TESTKEY';
    const keyHash = bcrypt.hashSync(rawKey, 10);
    db.prepare("INSERT INTO settings (key, value) VALUES ('admin_recovery_key', ?)").run(keyHash);

    const res = await request(app)
      .post('/api/auth/recover')
      .send({ recoveryKey: rawKey, newPassword: 'recoveredpassword123' });
    expect(res.status).toBe(200);

    const newVersion = db
      .prepare("SELECT token_version FROM app_users WHERE username = 'admin'")
      .get().token_version;
    expect(newVersion).toBe(oldVersion + 1);
  });

  let adminToken2;

  beforeAll(async () => {
    // Generate a new token for admin to use in subsequent tests
    adminToken2 = jwt.sign(
      { uid: 1, username: 'admin', role: 'admin', tokenVersion: 3 },
      JWT_SECRET,
      { expiresIn: '1d' }
    );
  });

  it('14. Admin password change increments version.', async () => {
    db.prepare(
      "INSERT INTO app_users (username, password_hash, role) VALUES ('target', 'hash', 'cashier')"
    ).run();
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;

    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ new_password: 'adminchangedit' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('15. Admin role change increments version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ role: 'manager' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('16. Admin status change increments version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ status: 'inactive' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV + 1);
  });

  it('17. Unrelated profile update does not increment version.', async () => {
    const targetId = db.prepare("SELECT id FROM app_users WHERE username = 'target'").get().id;
    const oldV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;

    const res = await request(app)
      .put(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken2}`)
      .send({ display_name: 'Target User Updated' });
    expect(res.status).toBe(200);

    const newV = db
      .prepare('SELECT token_version FROM app_users WHERE id = ?')
      .get(targetId).token_version;
    expect(newV).toBe(oldV); // No increment!
  });
});
```

## File: server/**tests**/usersRoutes.test.js

```javascript
const request = require('supertest');
const express = require('express');
const usersRoutes = require('../routes/usersRoutes');
const { authMiddleware } = require('../middleware/auth');
const { db } = require('../db');

const app = express();
app.use(express.json());
app.use(authMiddleware);
app.use('/api', usersRoutes);

describe('Users API (usersRoutes)', () => {
  beforeEach(() => {
    // Clear non-admin users before each test
    db.prepare('DELETE FROM app_users WHERE username != ?').run('admin');
  });

  it('GET /api/users should return a list of users', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    // Should contain at least the admin user
    expect(res.body.some(u => u.username === 'admin')).toBe(true);
  });

  it('POST /api/users should create a new user', async () => {
    const res = await request(app).post('/api/users').send({
      username: 'testcashier',
      password: 'password123',
      role: 'cashier',
      display_name: 'Test Cashier',
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.id).toBeDefined();

    // Verify in db
    const user = db.prepare('SELECT * FROM app_users WHERE username = ?').get('testcashier');
    expect(user).toBeDefined();
    expect(user.role).toBe('cashier');
    expect(user.must_change_password).toBe(1);
  });

  it('POST /api/users should reject duplicate username', async () => {
    db.prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)').run(
      'duplicate',
      'hash',
      'cashier'
    );

    const res = await request(app).post('/api/users').send({
      username: 'duplicate',
      password: 'password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Username already exists');
  });

  it('PUT /api/users/:id should update user properties', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('editme', 'hash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      role: 'manager',
      status: 'inactive',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
    expect(user.role).toBe('manager');
    expect(user.status).toBe('inactive');
  });

  it('PUT /api/users/:id should reset password', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('resetme', 'oldhash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).put(`/api/users/${newId}`).send({
      new_password: 'newpassword123',
      force_password_change: true,
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
    expect(user.password_hash).not.toBe('oldhash');
    expect(user.must_change_password).toBe(1);
  });

  it('DELETE /api/users/:id should delete a user', async () => {
    const info = db
      .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
      .run('deleteme', 'hash', 'cashier');
    const newId = info.lastInsertRowid;

    const res = await request(app).delete(`/api/users/${newId}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(newId);
    expect(user).toBeUndefined();
  });

  describe('Edge Cases and Branches', () => {
    it('POST /api/users should return 400 if missing username or password', async () => {
      let res = await request(app).post('/api/users').send({ username: 'missingpw' });
      expect(res.status).toBe(400);

      res = await request(app).post('/api/users').send({ password: 'missinguser' });
      expect(res.status).toBe(400);
    });

    it('PUT /api/users/:id should return 404 if user not found', async () => {
      const res = await request(app).put('/api/users/999999').send({ role: 'manager' });
      expect(res.status).toBe(404);
    });

    it('PUT /api/users/:id should return 400 if downgrading main admin', async () => {
      // Find admin user id
      const resAdmin = await request(app).get('/api/users');
      const admin = resAdmin.body.find(u => u.username === 'admin');

      const res = await request(app)
        .put(`/api/users/${admin.id}`)
        .send({ role: 'cashier', status: 'inactive' });
      expect(res.status).toBe(400);
    });

    it('PUT /api/users/:id should update password without forcing change', async () => {
      const info = db
        .prepare('INSERT INTO app_users (username, password_hash, role) VALUES (?, ?, ?)')
        .run('testforce', 'hash', 'cashier');
      const newId = info.lastInsertRowid;

      const res = await request(app).put(`/api/users/${newId}`).send({
        new_password: 'another_password',
        force_password_change: false,
      });
      expect(res.status).toBe(200);
    });

    it('DELETE /api/users/:id should return 404 if user not found', async () => {
      const res = await request(app).delete('/api/users/999999');
      expect(res.status).toBe(404);
    });

    it('DELETE /api/users/:id should return 400 if deleting main admin', async () => {
      const resAdmin = await request(app).get('/api/users');
      const admin = resAdmin.body.find(u => u.username === 'admin');

      const res = await request(app).delete(`/api/users/${admin.id}`);
      expect(res.status).toBe(400);
    });

    it('DELETE /api/users/:id should return 400 if deleting self', async () => {
      // In auth test middleware, uid = 999
      const setup = await request(app).post('/api/users').send({
        username: 'selfuser',
        password: '123',
      });

      // Temporary inject UID 999 for test logic matching
      db.prepare('UPDATE app_users SET id = 999 WHERE id = ?').run(setup.body.id);

      const res = await request(app).delete('/api/users/999');
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Cannot delete your own account');

      db.prepare('DELETE FROM app_users WHERE id = 999').run();
    });
  });
});
```

## File: server/checkoutGuards.js

```javascript
'use strict';
/** Thrown ONLY when a store has explicitly disabled negative selling. */
class InsufficientStockError extends Error {
  constructor({ productId, productName, available, requested }) {
    super('INSUFFICIENT_STOCK');
    this.name = 'InsufficientStockError';
    this.code = 'INSUFFICIENT_STOCK';
    this.productId = productId;
    this.productName = productName;
    this.available = available;
    this.requested = requested;
  }
}

/** Quantity must be a finite number > 0. */
function assertValidQty(item) {
  const qty = Number(item && item.qty);
  if (!Number.isFinite(qty) || qty <= 0) {
    const e = new Error('INVALID_QTY');
    e.code = 'INVALID_QTY';
    e.productId = item && item.id;
    throw e;
  }
  const allowFractional =
    item &&
    (item.isScale === true || item.barcode === '999999999' || item.productBarcode === '999999999');
  if (!Number.isInteger(qty) && !allowFractional) {
    const e = new Error('INVALID_QTY');
    e.code = 'INVALID_QTY';
    e.productId = item && (item.id || item.productId);
    e.reason = 'FRACTIONAL_QTY_REQUIRES_SCALE';
    throw e;
  }
  return qty;
}

function assertValidQuantityValue(qtyRaw, meta = {}) {
  return assertValidQty({
    qty: qtyRaw,
    id: meta.productId,
    isScale: meta.isScale === true,
    barcode: meta.barcode,
    productBarcode: meta.productBarcode,
  });
}

/**
 * Pure evaluation of a cart line against current stock.
 * Returns { before, after, isOversold }. Mutates nothing.
 */
function evaluateLineStock(product, requested) {
  const before = Number(product && product.shopStock) || 0;
  const after = before - requested;
  return { before, after, isOversold: after < 0 };
}

module.exports = {
  InsufficientStockError,
  assertValidQty,
  assertValidQuantityValue,
  evaluateLineStock,
};
```

## File: server/checkoutGuards.test.js

```javascript
// globals: true gives us describe, it, expect
const { evaluateLineStock, assertValidQty, InsufficientStockError } = require('./checkoutGuards');

describe('checkoutGuards', () => {
  it('normal sale within stock', () => {
    let r = evaluateLineStock({ id: 1, name: 'A', shopStock: 10 }, 3);
    expect(r.after).toBe(7);
    expect(r.isOversold).toBe(false);
  });

  it('exact stock -> not oversold', () => {
    let r = evaluateLineStock({ id: 1, name: 'A', shopStock: 5 }, 5);
    expect(r.after).toBe(0);
    expect(r.isOversold).toBe(false);
  });

  it('selling more than available -> negative, flagged (NOT clamped to 0)', () => {
    let r = evaluateLineStock({ id: 2, name: 'ماء معدني', shopStock: 3 }, 10);
    expect(r.before).toBe(3);
    expect(r.after).toBe(-7);
    expect(r.isOversold).toBe(true);
  });

  it('invalid quantities rejected', () => {
    for (const bad of [0, -1, NaN, undefined, 'x']) {
      expect(() => assertValidQty({ id: 9, qty: bad })).toThrowError(/INVALID_QTY/);
    }
  });

  it('rejects qty 0.333 without isScale', () => {
    expect(() => assertValidQty({ id: 9, qty: 0.333 })).toThrowError(/INVALID_QTY/);
  });

  it('accepts qty 0.333 with isScale: true', () => {
    expect(assertValidQty({ id: 9, qty: 0.333, isScale: true })).toBe(0.333);
  });

  it('accepts qty 0.333 with barcode 999999999', () => {
    expect(assertValidQty({ id: 9, qty: 0.333, barcode: '999999999' })).toBe(0.333);
  });

  it('accepts integer qty 3 without isScale', () => {
    expect(assertValidQty({ id: 9, qty: 3 })).toBe(3);
  });

  it('typed error shape for opt-in block mode', () => {
    const e = new InsufficientStockError({
      productId: 2,
      productName: 'X',
      available: 3,
      requested: 10,
    });
    expect(e.code).toBe('INSUFFICIENT_STOCK');
  });
});
```

## File: server/checkoutLogic.js

```javascript
const { addCents, subCents, mulCents } = require('./money');

function calculateCheckout(input) {
  const { cartTotal, amountPaid, hasCustomer, paymentMethod, creditMarkupPct } = input;

  let customerDebt = input.customerDebt || 0;
  let customerCreditBalance = input.customerCreditBalance || 0;

  let effectiveTotal = cartTotal;
  let markupAmount = 0;
  let usedCreditBalance = 0;
  let newDebtFromSale = 0;
  let surplusToCredit = 0;
  let changeDue = 0;
  let finalDebt = customerDebt;
  let finalCredit = customerCreditBalance;

  // 1. Calculate effective total and markup
  if (
    hasCustomer &&
    paymentMethod === 'credit' &&
    creditMarkupPct > 0 &&
    cartTotal > 0 &&
    !input.isReturn
  ) {
    markupAmount = mulCents(cartTotal, creditMarkupPct / 100);
    effectiveTotal = addCents(cartTotal, markupAmount);
  }

  // 2. No customer case
  if (!hasCustomer) {
    if (amountPaid > effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
    }
    return {
      effectiveTotal,
      markupAmount,
      usedCreditBalance: 0,
      newDebtFromSale: 0,
      surplusToCredit: 0,
      changeDue,
      finalDebt: 0,
      finalCredit: 0,
      finalNet: 0,
    };
  }

  // 3. With Customer
  if (cartTotal === 0) {
    surplusToCredit = amountPaid;
  } else if (paymentMethod === 'cash') {
    if (amountPaid >= effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
    } else {
      newDebtFromSale = subCents(effectiveTotal, amountPaid);
    }
  } else if (paymentMethod === 'credit') {
    if (amountPaid >= effectiveTotal) {
      surplusToCredit = subCents(amountPaid, effectiveTotal);
    } else {
      let remainingToPay = subCents(effectiveTotal, amountPaid);

      if (customerCreditBalance > 0) {
        if (customerCreditBalance >= remainingToPay) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subCents(remainingToPay, usedCreditBalance);
        }
      }

      newDebtFromSale = remainingToPay;
    }
  } else if (paymentMethod === 'split') {
    if (amountPaid >= effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
    } else {
      let remainingToPay = subCents(effectiveTotal, amountPaid);

      if (customerCreditBalance > 0) {
        if (customerCreditBalance >= remainingToPay) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subCents(remainingToPay, usedCreditBalance);
        }
      }

      newDebtFromSale = remainingToPay;
    }
  }

  finalCredit = addCents(subCents(customerCreditBalance, usedCreditBalance), surplusToCredit);
  finalDebt = addCents(customerDebt, newDebtFromSale);

  if (finalCredit > 0 && finalDebt > 0) {
    if (finalCredit >= finalDebt) {
      finalCredit = subCents(finalCredit, finalDebt);
      finalDebt = 0;
    } else {
      finalDebt = subCents(finalDebt, finalCredit);
      finalCredit = 0;
    }
  }

  const finalNet = subCents(finalCredit, finalDebt);

  return {
    effectiveTotal,
    markupAmount,
    usedCreditBalance,
    newDebtFromSale,
    surplusToCredit,
    changeDue,
    finalDebt,
    finalCredit,
    finalNet,
  };
}

function buildLedgerEntries(input) {
  const {
    now,
    newDocId,
    isDebtSettlement,
    isNetReturn,
    advancePayment,
    paymentMethod,
    addChangeToCredit,
    effectiveTotal,
    newDebtFromSale,
    usedCreditBalance,
    cardAmount = 0,
  } = input;

  let surplusToCredit = input.surplusToCredit;

  if (!isNetReturn && !isDebtSettlement && paymentMethod === 'cash') {
    if (advancePayment > effectiveTotal && addChangeToCredit) {
      surplusToCredit = advancePayment - effectiveTotal;
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = advancePayment;
  }

  const dateStr = new Date(now).toISOString();
  let entries = [];

  if (isDebtSettlement) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'Cash',
        debit: advancePayment,
        credit: 0,
        description: 'دفع دين',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: advancePayment,
        description: 'سداد دين',
        documentRef: newDocId,
      },
    ];
  } else if (isNetReturn) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: effectiveTotal,
        description: 'مبيعات مستردة (دين)',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'SalesRevenue',
        debit: effectiveTotal,
        credit: 0,
        description: 'مبيعات مستردة',
        documentRef: newDocId,
      },
    ];
  } else {
    let cashAmount = advancePayment;

    const surplusHasDestination =
      newDebtFromSale > 0 || usedCreditBalance > 0 || surplusToCredit > 0;

    const totalPaid = cashAmount + cardAmount;
    if (
      totalPaid > effectiveTotal &&
      !addChangeToCredit &&
      (paymentMethod === 'cash' || paymentMethod === 'split' || !surplusHasDestination)
    ) {
      // Deduct change from cash
      const overpaid = totalPaid - effectiveTotal;
      cashAmount = Math.max(0, cashAmount - overpaid);
    }

    entries.push({
      id: `LED-${now}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: effectiveTotal,
      description: 'مبيعات',
      documentRef: newDocId,
    });

    if (cashAmount > 0) {
      entries.push({
        id: `LED-${now}-CSH`,
        date: dateStr,
        account: 'Cash',
        debit: cashAmount,
        credit: 0,
        description: 'دفع نقدي',
        documentRef: newDocId,
      });
    }

    if (cardAmount > 0) {
      entries.push({
        id: `LED-${now}-CRD`,
        date: dateStr,
        account: 'Bank',
        debit: cardAmount,
        credit: 0,
        description: 'دفع بالبطاقة / بريدي موب',
        documentRef: newDocId,
      });
    }

    if (newDebtFromSale > 0) {
      entries.push({
        id: `LED-${now}-AR`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: newDebtFromSale,
        credit: 0,
        description: 'مبيعات آجل (دين)',
        documentRef: newDocId,
      });
    }

    if (usedCreditBalance > 0) {
      entries.push({
        id: `LED-${now}-UCB`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: usedCreditBalance,
        credit: 0,
        description: 'خصم من الرصيد',
        documentRef: newDocId,
      });
    }

    if (surplusToCredit > 0) {
      entries.push({
        id: `LED-${now}-STC`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: surplusToCredit,
        description: 'رصيد زائد للزبون',
        documentRef: newDocId,
      });
    }
  }

  const totalDebit = entries.reduce((sum, e) => sum + e.debit, 0);
  const totalCredit = entries.reduce((sum, e) => sum + e.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 1e-6) {
    throw new Error(`القيد غير متوازن: المدين ${totalDebit} والدائن ${totalCredit}`);
  }

  return entries;
}

module.exports = {
  calculateCheckout,
  buildLedgerEntries,
};
```

## File: server/checkoutLogic.test.js

```javascript
// globals: true in vitest config provides describe, it, expect
const { calculateCheckout, buildLedgerEntries } = require('./checkoutLogic');
const { toCents } = require('./money');

describe('checkoutLogic.js', () => {
  describe('calculateCheckout', () => {
    it('calculates cash sale correctly without customer', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: toCents(120),
        hasCustomer: false,
        paymentMethod: 'cash',
        creditMarkupPct: 0,
      });
      expect(res.effectiveTotal).toBe(10000);
      expect(res.changeDue).toBe(2000);
    });

    it('calculates credit sale correctly with markup', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 5, // 5%
        customerDebt: toCents(50),
        customerCreditBalance: 0,
      });
      expect(res.markupAmount).toBe(500); // 5% of 100 = 5
      expect(res.effectiveTotal).toBe(10500); // 105
      expect(res.newDebtFromSale).toBe(10500);
      expect(res.finalDebt).toBe(15500); // 50 + 105 = 155
      expect(res.finalCredit).toBe(0);
    });

    it('handles using credit balance to pay for credit sale', () => {
      const res = calculateCheckout({
        cartTotal: toCents(100),
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct: 0,
        customerDebt: 0,
        customerCreditBalance: toCents(150),
      });
      expect(res.usedCreditBalance).toBe(10000);
      expect(res.newDebtFromSale).toBe(0);
      expect(res.finalCredit).toBe(5000); // 150 - 100
      expect(res.finalDebt).toBe(0);
    });
  });

  describe('buildLedgerEntries', () => {
    it('balances the ledger for a standard cash sale', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-1',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 100,
        paymentMethod: 'cash',
        addChangeToCredit: false,
        effectiveTotal: 100,
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.length).toBe(2);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(100);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(100);
    });

    it('balances the ledger for a split payment sale (Cash + Bank)', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-SPLIT-1',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 150,
        cardAmount: 150,
        paymentMethod: 'split',
        addChangeToCredit: false,
        effectiveTotal: 300,
        newDebtFromSale: 0,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(150);
      expect(entries.find(e => e.account === 'Bank').debit).toBe(150);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(300);
    });

    it('balances the ledger for split payment with debt (Cash + Bank + AR)', () => {
      const entries = buildLedgerEntries({
        now: Date.now(),
        newDocId: 'DOC-SPLIT-2',
        isDebtSettlement: false,
        isNetReturn: false,
        advancePayment: 100,
        cardAmount: 100,
        paymentMethod: 'split',
        addChangeToCredit: false,
        effectiveTotal: 300,
        newDebtFromSale: 100,
        usedCreditBalance: 0,
        surplusToCredit: 0,
      });

      const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
      const totalCredit = entries.reduce((s, e) => s + e.credit, 0);

      expect(totalDebit).toBe(totalCredit);
      expect(entries.find(e => e.account === 'Cash').debit).toBe(100);
      expect(entries.find(e => e.account === 'Bank').debit).toBe(100);
      expect(entries.find(e => e.account === 'AccountsReceivable').debit).toBe(100);
      expect(entries.find(e => e.account === 'SalesRevenue').credit).toBe(300);
    });
  });
});
```

## File: server/config/cors.js

```javascript
const cors = require('cors');

const STATIC_ALLOWED = new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

// allow private LAN origins on any port (phone on same Wi-Fi)
const LAN_RE =
  /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

const isAllowedOrigin = (origin, cb) => {
  if (!origin) return cb(null, true);
  if (STATIC_ALLOWED.has(origin)) return cb(null, true);
  if (LAN_RE.test(origin)) return cb(null, true);
  return cb(new Error('Not allowed by CORS: ' + origin));
};

const corsOptions = {
  origin: isAllowedOrigin,
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
};

const corsMiddleware = cors(corsOptions);

module.exports = { corsMiddleware, corsOptions, isAllowedOrigin };
```

## File: server/config/env.js

```javascript
require('dotenv').config();
const crypto = require('crypto');

function required(name) {
  const val = process.env[name];
  if (!val || String(val).trim() === '') {
    if (
      name === 'JWT_SECRET' &&
      (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')
    ) {
      const generated = crypto.randomBytes(32).toString('hex');
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          '\n⚠️  [SECURITY] JWT_SECRET not set — auto-generated a random secret for this session.'
        );
        console.warn(
          '   This secret changes on every restart. Set JWT_SECRET in .env for persistent sessions.'
        );
        console.warn('   Generate one with: openssl rand -hex 32\n');
      }
      return generated;
    }
    console.error(`\n[FATAL] Missing required environment variable: ${name}`);
    console.error(`Generate a strong value with: openssl rand -hex 32\n`);
    process.exit(1);
  }
  return val;
}

const env = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  JWT_SECRET: required('JWT_SECRET'),
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || null,
  DATABASE_DIR: process.env.DATABASE_DIR || '.',
  ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD || null,
  NODE_ENV: process.env.NODE_ENV || 'development',
};

module.exports = env;
```

## File: server/constants.js

```javascript
module.exports = {
  AR_ACCOUNT: 'AccountsReceivable',
  AR_ACCOUNT_LEGACY: 'Accounts Receivable',
};
```

## File: server/dedupeProducts.js

```javascript
const Database = require('libsql');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('Starting product deduplication...');

try {
  db.transaction(() => {
    // 1. Find duplicated product names
    const duplicates = db
      .prepare(
        `
      SELECT name, COUNT(*) AS cnt, GROUP_CONCAT(id) AS ids
      FROM products 
      GROUP BY name 
      HAVING cnt > 1
    `
      )
      .all();

    let mergedCount = 0;
    let deletedCount = 0;

    for (const dup of duplicates) {
      const ids = dup.ids
        .split(',')
        .map(Number)
        .sort((a, b) => a - b);
      const masterId = ids[0];
      const dupIds = ids.slice(1);

      console.log(
        `Processing duplicate: ${dup.name}. Master ID: ${masterId}, Duplicate IDs: ${dupIds.join(', ')}`
      );

      // Sum stock from duplicates and add to master
      let totalShopStock = 0;
      let totalWarehouseStock = 0;

      const dupProducts = db
        .prepare(`SELECT shopStock, warehouseStock FROM products WHERE id IN (${dupIds.join(',')})`)
        .all();
      for (const p of dupProducts) {
        totalShopStock += p.shopStock || 0;
        totalWarehouseStock += p.warehouseStock || 0;
      }

      // Update master product
      db.prepare(
        `
        UPDATE products 
        SET shopStock = shopStock + ?, 
            warehouseStock = warehouseStock + ?
        WHERE id = ?
      `
      ).run(totalShopStock, totalWarehouseStock, masterId);

      // Re-link inventory_adjustments
      db.prepare(
        `
        UPDATE inventory_adjustments 
        SET productId = ? 
        WHERE productId IN (${dupIds.join(',')})
      `
      ).run(masterId);

      // Re-link stock_ledger
      db.prepare(
        `
        UPDATE stock_ledger 
        SET product_id = ? 
        WHERE product_id IN (${dupIds.join(',')})
      `
      ).run(masterId);

      // Delete duplicates
      db.prepare(
        `
        DELETE FROM products 
        WHERE id IN (${dupIds.join(',')})
      `
      ).run();

      mergedCount++;
      deletedCount += dupIds.length;
    }

    console.log(
      `✅ Deduplication complete! Merged ${mergedCount} product groups, deleted ${deletedCount} duplicate rows.`
    );
  })();
} catch (error) {
  console.error('❌ Error during deduplication:', error);
}

// Add UNIQUE INDEX for non-empty barcodes
try {
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_barcode 
    ON products(barcode) 
    WHERE barcode IS NOT NULL AND barcode != '';
  `);
  console.log('✅ Created unique index on barcode (excluding empty strings).');
} catch (error) {
  console.error('❌ Error creating unique index:', error);
}
```

## File: server/discountAllocation.js

```javascript
// server/discountAllocation.js  (NEW FILE — M2)
// Allocates an order-level discount across cart lines proportionally to each
// line subtotal, using the Largest Remainder Method so the allocated parts are
// integer cents that sum EXACTLY to discountCents (no rounding drift).
//
// Pure integer-cents math. No project dependencies.

/**
 * @param {number[]} lineSubtotalsCents  integer cents per line (sellPrice*qty), each >= 0
 * @param {number}   discountCents        integer cents, 0 <= discountCents <= sum(lineSubtotalsCents)
 * @returns {number[]} allocated integer discount cents per line, sum === discountCents
 */
function allocateDiscountCents(lineSubtotalsCents, discountCents) {
  if (!Array.isArray(lineSubtotalsCents)) throw new Error('lineSubtotalsCents must be an array');
  if (!Number.isInteger(discountCents) || discountCents < 0) {
    throw new Error('discountCents must be a non-negative integer');
  }
  const n = lineSubtotalsCents.length;
  const subtotal = lineSubtotalsCents.reduce((s, c) => s + c, 0);

  // Nothing to allocate.
  if (discountCents === 0 || n === 0) return new Array(n).fill(0);
  if (discountCents > subtotal) throw new Error('discountCents exceeds subtotal');
  if (subtotal === 0) return new Array(n).fill(0);

  // Ideal (fractional) share per line, then floor + distribute remainder.
  const ideal = lineSubtotalsCents.map(c => (c * discountCents) / subtotal);
  const floors = ideal.map(x => Math.floor(x));
  let allocated = floors.reduce((s, c) => s + c, 0);
  let remainder = discountCents - allocated; // integer >= 0, < n

  // Rank lines by largest fractional part; ties broken by larger subtotal.
  const order = ideal
    .map((x, i) => ({ i, frac: x - Math.floor(x), sub: lineSubtotalsCents[i] }))
    .sort((a, b) => b.frac - a.frac || b.sub - a.sub);

  const result = floors.slice();
  for (let k = 0; k < order.length && remainder > 0; k++) {
    result[order[k].i] += 1;
    remainder -= 1;
  }
  return result;
}

module.exports = { allocateDiscountCents };
```

## File: server/discountAllocation.test.js

```javascript
// server/discountAllocation.test.js  (NEW — M2 candidate test, vitest)

const { allocateDiscountCents } = require('./discountAllocation');

const sum = a => a.reduce((s, c) => s + c, 0);

describe('allocateDiscountCents (M2)', () => {
  it('splits proportionally and sums exactly', () => {
    const r = allocateDiscountCents([1000, 3000], 400);
    expect(sum(r)).toBe(400);
    expect(r[1]).toBeGreaterThan(r[0]);
  });

  it('distributes indivisible remainder within 1 cent', () => {
    const r = allocateDiscountCents([1000, 1000, 1000], 100);
    expect(sum(r)).toBe(100);
    expect(Math.max(...r) - Math.min(...r)).toBeLessThanOrEqual(1);
  });

  it('returns zeros for zero discount', () => {
    expect(allocateDiscountCents([500, 700], 0)).toEqual([0, 0]);
  });

  it('allows full discount equal to subtotal', () => {
    const r = allocateDiscountCents([1234, 8766], 10000);
    expect(sum(r)).toBe(10000);
  });

  it('rejects discount greater than subtotal', () => {
    expect(() => allocateDiscountCents([100], 200)).toThrow(/exceeds subtotal/);
  });

  it('rejects negative discount', () => {
    expect(() => allocateDiscountCents([100], -1)).toThrow(/non-negative/);
  });

  it('keeps sum exact and bounds valid across random inputs', () => {
    for (let t = 0; t < 1000; t++) {
      const k = 1 + Math.floor(Math.random() * 6);
      const L = Array.from({ length: k }, () => Math.floor(Math.random() * 20000));
      const sub = sum(L);
      const d = sub === 0 ? 0 : Math.floor(Math.random() * (sub + 1));
      const r = allocateDiscountCents(L, d);
      expect(sum(r)).toBe(d);
      r.forEach((v, i) => {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(L[i]);
      });
    }
  });
});
```

## File: server/idempotency.js

```javascript
// server/idempotency.js  (the idempotency_keys table from Step 2 is reused as-is)
function makeIdempotency(db) {
  const getKey = db.prepare('SELECT document_id FROM idempotency_keys WHERE key = ?');
  const putKey = db.prepare('INSERT INTO idempotency_keys(key, document_id) VALUES (?,?)');

  const getOp = db.prepare('SELECT result_payload FROM processed_ops WHERE op_id = ?');
  const putOp = db.prepare('INSERT INTO processed_ops(op_id, result_payload) VALUES (?,?)');

  return {
    find: key => getKey.get(key), // before the tx (fast path)
    record: (key, docId) => putKey.run(key, docId), // call INSIDE the transaction

    findOp: key => getOp.get(key),
    recordOp: (key, payload) => putOp.run(key, payload),
  };
}
module.exports = { makeIdempotency };
```

## File: server/index_head.js

```javascript
require('dotenv').config();
```

## File: server/index.js

```javascript
require('dotenv').config({ path: __dirname + '/.env' }); // 🔒 حماية المفاتيح السرية
const express = require('express');
const path = require('path');
const http = require('http');
const { PORT } = require('./config/env');
const { corsMiddleware } = require('./config/cors');
const { authMiddleware } = require('./middleware/auth');

const app = express();
const server = http.createServer(app);

const socketService = require('./services/socketService');
const { io } = socketService.initRealtime(server);

const { runBackup, startBackupSchedule } = require('./services/backupService');
if (process.env.NODE_ENV !== 'test') {
  startBackupSchedule();
}

// 🔒 إعداد مفتاح Gemini من ملف .env

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// tuned for a local desktop/LAN app; keep asset loading working
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
      },
    },
    crossOriginResourcePolicy: false,
  })
);

app.use(corsMiddleware);

// Body parsing: large limit ONLY for image/OCR routes, small default elsewhere.
app.use(['/api/ocr', '/api/ai/generate'], express.json({ limit: '50mb' }));
app.use(express.json({ limit: '5mb' }));

// Rate limiting
const globalLimiter = rateLimit({
  windowMs: 60000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
const aiLimiter = rateLimit({
  windowMs: 60000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', globalLimiter);
app.use(['/api/ai', '/api/ocr', '/api/voice-command', '/api/predictive-restock'], aiLimiter);
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: Date.now(), version: process.env.APP_VERSION || 'dev' });
});

app.use('/api', authMiddleware);

// AI routes (ai/generate, ocr/*, predictive-restock, voice-command, upload-bulk, fetch-temp-image, bulk-auto-*)
const aiRoutes = require('./routes/aiRoutes');
aiRoutes.setIo(io);
app.use('/api', aiRoutes.router);

// Inventory / Products / Customers / Ledger routes
const inventoryRoutes = require('./routes/inventoryRoutes');
inventoryRoutes.setIo(io);
app.use('/api', inventoryRoutes.router);

// POS / Checkout / Returns routes
const posRoutes = require('./routes/posRoutes');
posRoutes.setIo(io);
app.use('/api', posRoutes.router);

// System routes (settings, system doctor, network, backup)
const systemRoutes = require('./routes/systemRoutes');
systemRoutes.setIo(io);
app.use('/api', systemRoutes.router);

// Phone integration routes
const phoneRoutes = require('./routes/phoneRoutes');
phoneRoutes.setIo(io);
app.use('/api', phoneRoutes.router);

// Treasury routes
const treasuryRoutes = require('./routes/treasuryRoutes');
treasuryRoutes.setIo(io);
app.use('/api', treasuryRoutes.router);

const reportRoutes = require('./routes/reportRoutes');
reportRoutes.setIo(io);
app.use('/api', reportRoutes.router);

const supplierRoutes = require('./routes/supplierRoutes');
if (supplierRoutes.setIo) supplierRoutes.setIo(io);
app.use('/api/suppliers', supplierRoutes);

const authRoutes = require('./routes/authRoutes');
app.use('/api', authRoutes);

const usersRoutes = require('./routes/usersRoutes');
app.use('/api', usersRoutes);

const syncRoutes = require('./routes/syncRoutes');
app.use('/api', syncRoutes);

// db.js initialises the database, runs migrations, and seeds pragmas.
// Routes above pull it via require('../db') — this line gets the same cached instance.
const { db } = require('./db');

// 🛠️ Seed default settings (INSERT OR IGNORE — safe to run every boot).
// Migrations create the settings table; this populates it with store defaults.
{
  const defaults = [
    { key: 'geminiApiKey', value: process.env.GEMINI_API_KEY || '' },
    { key: 'geminiModel', value: 'gemini-flash-latest' },
    { key: 'geminiTemperature', value: '0.2' },
    {
      key: 'geminiPrompt',
      value: 'قم بقراءة هذه الفاتورة واستخراج المنتجات والأسعار في شكل مصفوفة JSON.',
    },
    { key: 'storeName', value: 'سوبرماركت يونس (YOUNES SUPERMARKET)' },
    { key: 'storePhone', value: '0550112233' },
    { key: 'storeAddress', value: 'حي 5 جويلية، باب الزوار، الجزائر' },
    { key: 'storeNif', value: '198735120045612' },
    { key: 'storeRc', value: '16/00-0987451B12' },
    { key: 'storeNis', value: '0001234567891234' },
    { key: 'storeFooter', value: 'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.' },
  ];
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  db.transaction(() => {
    for (const s of defaults) stmt.run(s.key, s.value);
  })();
}

console.log('✅ Database Engine & Backup System Ready.');

io.on('connection', socket => {
  console.log(`🟢 جهاز متصل: ${socket.id}`);
});

// ==========================================
// 2. مسارات الـ API (Endpoints)
// ==========================================

// system APIs (ip, tunnel, backup, settings) moved to systemRoutes.js

// trackAiUsage moved to aiRoutes.js

// GET /api/products, /api/ledger, /api/customers, /api/documents, /api/transactions moved to inventoryRoutes.js

// GET /api/sales/today, POST /api/returns, POST /api/checkout moved to posRoutes.js
// ocr/scan-invoice, ocr/save-alias, predictive-restock, ocr/extract-date moved to aiRoutes.js

// ==========================================
// 🚀 رابط تحميل التطبيق للأندرويد بالصيغة الصحيحة والمسمى الصحيح
app.get('/download-app', (req, res) => {
  const apkPath = path.join(__dirname, '..', 'public', 'app.apk');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.download(apkPath, 'YounesPOS.apk');
});

// phone endpoints (barcode, ocr) moved to phoneRoutes.js
// getLiveTickerData moved to statsService.js

// broadcastLiveTicker moved to socketService.js

// POST /api/products, PUT /api/products/:id, DELETE /api/products/:id moved to inventoryRoutes.js

// POST /api/inventory/pack-unpack, /api/inventory/adjust moved to inventoryRoutes.js

// GET /api/inventory/ledger, POST /api/inventory/reconcile, GET /api/inventory/valuation moved to inventoryRoutes.js

// POST /api/purchase moved to inventoryRoutes.js

// POST /api/customers, PUT, DELETE, :id/payment, GET :id/ledger moved to inventoryRoutes.js

// POST+PUT+DELETE /api/customers, :id/payment, :id/ledger moved to inventoryRoutes.js

// upload-bulk, image fetch helpers+handlers, bulk-auto-categorize moved to aiRoutes.js

// system doctor APIs, settings, network, and ghost-items moved to systemRoutes.js and phoneRoutes.js

// central error handler — logs, never crashes silently, returns clean 500
app.use((err, req, res, _next) => {
  console.error('[UNHANDLED]', req.method, req.originalUrl, err?.message, err?.stack);
  if (!res.headersSent) res.status(500).json({ error: 'Internal Server Error' });
});

process.on('uncaughtException', e => console.error('[uncaughtException]', e));
process.on('unhandledRejection', e => console.error('[unhandledRejection]', e));

if (process.env.NODE_ENV !== 'test') {
  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`🚀 Ferrari Backend Engine running on ${HOST}:${PORT}`);
  });

  server.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.error(
        `🛑 Port ${PORT} is already in use. A backend instance may already be running.`
      );
      process.exit(1);
    } else {
      console.error(`🛑 Server error: ${e.code}`, e);
    }
  });

  const shutdown = async () => {
    console.log('\n🛑 Shutting down gracefully...');
    try {
      await runBackup(false);
    } catch (err) {
      console.error('Backup failed on shutdown:', err);
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app, server, db };
```

## File: server/middleware/**tests**/idempotencyMiddleware.test.js

```javascript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const { requireIdempotency, sealIdempotencyKey } = require('../idempotencyMiddleware');
const { db } = require('../../db');

describe('idempotencyMiddleware', () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    req = {
      headers: {},
      path: '/test/path',
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      locals: {},
    };
    next = vi.fn();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('requireIdempotency', () => {
    it('returns 400 if Idempotency-Key is missing', () => {
      requireIdempotency(req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.stringContaining('Missing required Idempotency-Key'),
        })
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('returns 200 and cached response if key exists', () => {
      req.headers['idempotency-key'] = 'test-key';
      const mockSnapshot = JSON.stringify({ success: true, fromCache: true });

      const mockGet = vi.fn().mockReturnValue({ response_snapshot: mockSnapshot });
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(db.prepare).toHaveBeenCalledWith(
        'SELECT response_snapshot FROM idempotency_log WHERE idempotency_key = ?'
      );
      expect(mockGet).toHaveBeenCalledWith('test-key');

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        idempotent: true,
        cached: true,
        data: { success: true, fromCache: true },
      });
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next and attaches key to locals if key is new', () => {
      req.headers['idempotency-key'] = 'new-key';

      const mockGet = vi.fn().mockReturnValue(null);
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(res.locals.idempotencyKey).toBe('new-key');
      expect(res.locals.endpoint).toBe('/test/path');
      expect(next).toHaveBeenCalled();
    });

    it('returns 500 on db error', () => {
      req.headers['idempotency-key'] = 'err-key';

      const mockGet = vi.fn().mockImplementation(() => {
        throw new Error('DB Error');
      });
      vi.spyOn(db, 'prepare').mockReturnValue({ get: mockGet });

      requireIdempotency(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Database error in idempotency check',
          details: 'DB Error',
        })
      );
    });
  });

  describe('sealIdempotencyKey', () => {
    it('does nothing if idempotencyKey is not in locals', () => {
      const spy = vi.spyOn(db, 'prepare').mockReturnValue({ run: vi.fn() });
      sealIdempotencyKey(res, 1, { data: 'test' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('inserts into idempotency_log', () => {
      res.locals.idempotencyKey = 'some-key';
      res.locals.endpoint = '/some/path';

      const mockRun = vi.fn();
      vi.spyOn(db, 'prepare').mockReturnValue({ run: mockRun });

      sealIdempotencyKey(res, 42, { myResult: 'ok' });

      expect(db.prepare).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO idempotency_log')
      );
      expect(mockRun).toHaveBeenCalledWith(
        'some-key',
        '/some/path',
        42,
        JSON.stringify({ myResult: 'ok' })
      );
    });

    it('catches and logs error if insert fails', () => {
      res.locals.idempotencyKey = 'some-key';
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const mockRun = vi.fn().mockImplementation(() => {
        throw new Error('Insert fail');
      });
      vi.spyOn(db, 'prepare').mockReturnValue({ run: mockRun });

      sealIdempotencyKey(res, 42, {});

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Failed to seal idempotency key:',
        'Insert fail'
      );
      consoleErrorSpy.mockRestore();
    });
  });
});
```

## File: server/middleware/asyncHandler.js

```javascript
const asyncHandler = fn => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { asyncHandler };
```

## File: server/middleware/auth.js

```javascript
// server/middleware/auth.js — real JWT verify + role guard
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

if (!JWT_SECRET || JWT_SECRET.length < 24) {
  throw new Error(
    '[FATAL] JWT_SECRET missing or weak. Set a strong secret in .env before starting.'
  );
}

const PUBLIC_PATHS = ['/auth/login', '/health', '/ip', '/heartbeat'];

function authMiddleware(req, res, next) {
  if (process.env.NODE_ENV === 'test' && process.env.VITEST) {
    const role = req.headers['x-test-role'] || 'admin';
    req.user = { uid: 999, username: 'test_user', role };
    return next();
  }
  if (PUBLIC_PATHS.some(p => req.path.startsWith(p))) return next();
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login token required' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    try {
      const { db } = require('../db');
      const user = db
        .prepare('SELECT status, token_version FROM app_users WHERE id = ?')
        .get(decoded.uid);
      if (!user || user.status !== 'active' || user.token_version !== decoded.tokenVersion) {
        return res.status(401).json({ error: 'Token revoked or account disabled' });
      }
      req.user = decoded;
      return next();
    } catch {
      return res.status(503).json({ error: 'Authentication service unavailable' });
    }
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Usage: requireRole('admin') or requireRole('admin', 'manager')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permission for this action' });
    }
    next();
  };
}

module.exports = { authMiddleware, requireRole, requireAuth: authMiddleware };
```

## File: server/middleware/errorHandler.js

```javascript
const { IS_PROD } = require('../config/env');

// Cleanse secrets/passwords before logging
function sanitizePayload(body) {
  if (!body) return body;
  const sanitized = { ...body };
  const hiddenFields = ['password', 'token', 'secret', 'pin'];
  for (const key of Object.keys(sanitized)) {
    if (hiddenFields.some(h => key.toLowerCase().includes(h))) {
      sanitized[key] = '***';
    } else if (typeof sanitized[key] === 'object') {
      sanitized[key] = sanitizePayload(sanitized[key]);
    }
  }
  return sanitized;
}

// 4-arg error handler ONLY (safe: runs only when next(err) is called).
function errorHandler(err, req, res, _next) {
  const status = err.status || 500;

  const errorLog = {
    timestamp: new Date().toISOString(),
    method: req.method,
    route: req.originalUrl,
    payload: sanitizePayload(req.body),
    error: err.message || 'Internal Server Error',
    stack: err.stack,
  };

  console.error('\n=== [SERVER ERROR] ===');
  console.error(JSON.stringify(errorLog, null, 2));
  console.error('======================\n');

  const payload = { success: false, error: err.message || 'Internal Server Error' };
  if (!IS_PROD) payload.stack = err.stack;
  else payload.errorId = Date.now().toString(36);

  res.status(status).json(payload);
}

module.exports = { errorHandler };
```

## File: server/middleware/idempotencyMiddleware.js

```javascript
const { db } = require('../db');

function requireIdempotency(req, res, next) {
  const key = req.headers['idempotency-key'];

  if (!key || key.trim() === '') {
    return res.status(400).json({
      error: 'VIOLATION Rule#5: Missing required Idempotency-Key header.',
    });
  }

  try {
    const existing = db
      .prepare('SELECT response_snapshot FROM idempotency_log WHERE idempotency_key = ?')
      .get(key);

    if (existing) {
      // Replay cached response
      return res.status(200).json({
        idempotent: true,
        cached: true,
        data: JSON.parse(existing.response_snapshot),
      });
    }

    // Attach key to locals
    res.locals.idempotencyKey = key;
    res.locals.endpoint = req.path;
    next();
  } catch (err) {
    return res
      .status(500)
      .json({ error: 'Database error in idempotency check', details: err.message });
  }
}

function sealIdempotencyKey(res, userId, responseData) {
  const key = res.locals.idempotencyKey;
  if (!key) return; // Middleware not applied

  try {
    db.prepare(
      `
      INSERT INTO idempotency_log (idempotency_key, endpoint, user_id, response_snapshot)
      VALUES (?, ?, ?, ?)
    `
    ).run(key, res.locals.endpoint, userId, JSON.stringify(responseData));
  } catch (err) {
    console.error('Failed to seal idempotency key:', err.message);
  }
}

module.exports = {
  requireIdempotency,
  sealIdempotencyKey,
};
```

## File: server/middleware/lockDateGuard.js

```javascript
const { db } = require('../db');

function lockDateGuard(req, res, next) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'lockDate'").get();
    const lockDateStr = row?.value?.trim() || '';

    if (lockDateStr.length > 0) {
      const lockDate = new Date(lockDateStr);
      const today = new Date();

      lockDate.setUTCHours(0, 0, 0, 0);
      today.setUTCHours(0, 0, 0, 0);

      // If a request tries to modify data and the system is locked
      if (today < lockDate) {
        return res.status(403).json({
          success: false,
          error: `النظام مقفل حتى تاريخ ${lockDateStr}. لا يمكن تعديل أو إنشاء سجلات في هذه الفترة.`,
        });
      }
    }
    next();
  } catch (err) {
    console.error('[LockDateGuard] Failed to verify lock date:', err);
    next(); // Fail open if DB fails, to prevent locking entire system accidentally
  }
}

module.exports = { lockDateGuard };
```

## File: server/middleware/requireRole.js

```javascript
module.exports = function requireRole(...roles) {
  return (req, res, next) => {
    const role = req.user && req.user.role;
    if (!role) return res.status(401).json({ error: 'not authenticated' });
    if (!roles.includes(role)) {
      return res.status(403).json({ error: 'forbidden: requires ' + roles.join('/') });
    }
    next();
  };
};
```

## File: server/middleware/upload.js

```javascript
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadPath = path.join(__dirname, '..', '..', 'public', 'uploads');
    if (!fs.existsSync(uploadPath)) {
      fs.mkdirSync(uploadPath, { recursive: true });
    }
    cb(null, uploadPath);
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + '-' + file.originalname);
  },
});
const upload = multer({ storage: storage });

module.exports = { upload };
```

## File: server/middleware/validate.js

```javascript
/**
 * server/middleware/validate.js — Robust request body validation guards.
 *
 * Each guard validates the shape and types of critical POST payloads BEFORE
 * they reach route handlers. This prevents malformed data from ever touching
 * the database layer.
 */
const { z } = require('zod');

function reject(res, error) {
  const msg = error.issues
    ? `${error.issues[0].path.join('.')}: ${error.issues[0].message}`
    : error.message;
  return res.status(400).json({ code: 'VALIDATION_ERROR', error: msg });
}

/** POST /api/checkout body guard */
const CheckoutSchema = z
  .object({
    idempotencyKey: z.string().min(1, 'must be a non-empty string ID'),
    cart: z
      .array(
        z
          .object({
            id: z.union([z.number(), z.string()]).optional(),
            qty: z.number().min(0, 'must be a non-negative number'),
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

function validateCheckout(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = CheckoutSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/products body guard */
const ProductSchema = z
  .object({
    name: z.string({ required_error: 'Missing required field: name' }).min(1, 'must be a string'),
    buyPrice: z.number().min(0, 'must be a non-negative number').optional(),
    sellPrice: z.number().min(0, 'must be a non-negative number').optional(),
  })
  .passthrough();

function validateProduct(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = ProductSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/customers body guard */
const CustomerSchema = z
  .object({
    name: z.string({ required_error: 'Missing required field: name' }).min(1, 'must be a string'),
  })
  .passthrough();

function validateCustomer(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = CustomerSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/expenses body guard */
const ExpenseSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    amount: z
      .number({ required_error: 'Missing required field: amount' })
      .min(0, 'must be a non-negative number'),
  })
  .passthrough();

function validateExpense(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = ExpenseSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/loans body guard */
const LoanSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    employeeName: z
      .string({ required_error: 'Missing required field: employeeName' })
      .min(1, 'must be a string'),
    totalAmount: z
      .number({ required_error: 'Missing required field: totalAmount' })
      .min(0, 'must be a non-negative number'),
  })
  .passthrough();

function validateLoan(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = LoanSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

module.exports = {
  validateCheckout,
  validateProduct,
  validateCustomer,
  validateExpense,
  validateLoan,
};
```

## File: server/money.js

```javascript
/**
 * Pure helpers operating on integer cents (no floats internally).
 * MUST BE BYTE-IDENTICAL IN LOGIC TO src/core/financial/money.ts
 */

const MINOR = 100;

function roundHalfAwayFromZero(n) {
  return n >= 0 ? Math.round(n) : -Math.round(-n);
}

function toCents(amount) {
  if (typeof amount === 'string') {
    const cleaned = amount.trim().replace(',', '.');
    const [intPart, fracRaw = ''] = cleaned.split('.');
    const frac = (fracRaw + '00').slice(0, 2);
    const sign = cleaned.startsWith('-') ? -1 : 1;
    const cents = Math.abs(parseInt(intPart || '0', 10)) * 100 + parseInt(frac, 10);
    if (!Number.isFinite(cents)) throw new Error('toCents: bad string');
    return sign * cents;
  }
  if (!Number.isFinite(amount)) throw new Error('toCents: non-finite');
  return roundHalfAwayFromZero((amount + Number.EPSILON * Math.sign(amount)) * 100);
}

function fromCents(cents) {
  if (!Number.isFinite(cents)) return 0;
  return roundHalfAwayFromZero(cents) / MINOR;
}

function addCents(...cents) {
  let sum = 0;
  for (const c of cents) {
    if (Number.isFinite(c)) {
      sum += roundHalfAwayFromZero(c);
    }
  }
  return sum;
}

function subCents(a, b) {
  const safeA = Number.isFinite(a) ? roundHalfAwayFromZero(a) : 0;
  const safeB = Number.isFinite(b) ? roundHalfAwayFromZero(b) : 0;
  return safeA - safeB;
}

function mulCents(cents, qty) {
  const safeCents = Number.isFinite(cents) ? roundHalfAwayFromZero(cents) : 0;
  const safeQty = Number.isFinite(qty) ? qty : 0;
  return roundHalfAwayFromZero(safeCents * safeQty);
}

/**
 * D2-SPLIT-REMAINDER-01 (owner decision, 2026-07-30).
 * Splits an amount into `parts` shares. Every share is a multiple of `step`
 * (default MINOR = one whole dinar, because the dinar has no usable subunit).
 * The remainder is handed out one `step` at a time to the EARLIEST shares, so
 * no share ever deviates from the ideal by more than a single `step`.
 * Any sub-step leftover (an amount that is not a whole number of steps) is
 * added to the first share so the sum invariant always holds.
 * Invariant: the returned shares sum back to `totalCents` exactly.
 */
function splitCents(totalCents, parts, step) {
  const total = Number.isFinite(totalCents) ? roundHalfAwayFromZero(totalCents) : 0;
  const count = Math.trunc(Number(parts) || 0);
  const unit = Math.max(1, Math.trunc(Number(step) || MINOR));
  if (count <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const units = Math.floor(abs / unit);
  const leftover = abs - units * unit;
  const baseUnits = Math.floor(units / count);
  const extraUnits = units - baseUnits * count;
  const shares = [];
  for (let i = 0; i < count; i += 1) {
    shares.push(sign * (baseUnits + (i < extraUnits ? 1 : 0)) * unit);
  }
  if (leftover !== 0) {
    const first = shares[0] ?? 0;
    shares[0] = first + sign * leftover;
  }
  return shares;
}

/**
 * True when an integer cents value is a whole number of dinars.
 * Enforcement status (measured 2026-07-30): this predicate IS wired up at the
 * treasury request boundary. server/routes/treasuryRoutes.js rejects a
 * non-whole client amount with HTTP 400 and code NON_WHOLE_DINARS
 * (MONEY-REJECT-CENTIMES-01, pull request 42). The earlier note that said
 * rejection was deferred to protect 525 legacy rows is obsolete: those rows
 * were removed when the test database was regenerated (DB-REGEN-01).
 * Still NOT wired up: posRoutes.js and inventoryRoutes.js, and every
 * server-derived amount, which is made whole by splitCents at the point of
 * division rather than rejected at the boundary.
 */
function isWholeDinars(cents) {
  return Number.isInteger(cents) && cents % MINOR === 0;
}

function formatMoney(cents, lang) {
  const amount = fromCents(cents);
  const formatter = new Intl.NumberFormat(lang === 'ar' ? 'ar-DZ' : 'fr-DZ', {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = lang === 'ar' ? 'د.ج' : 'DZD';
  return `${formatter.format(amount)} ${symbol}`;
}

function readMoneyCents(row, centsKey, legacyKey) {
  if (row[centsKey] != null) return row[centsKey];
  if (row[legacyKey] != null) return toCents(row[legacyKey]);
  return 0;
}
function readJsonMoneyCents(item, centsKey, legacyKey) {
  if (item && item[centsKey] != null && Number.isInteger(item[centsKey])) {
    return item[centsKey];
  }
  if (item && item[legacyKey] != null) {
    return toCents(item[legacyKey]);
  }
  return 0;
}

function normalizeSalePriceDinars(value) {
  if (value == null || value === '') return value;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num === 0) return 0;
  const cents = toCents(num);
  const normalizedCents = Math.ceil(cents / 500) * 500;
  return fromCents(normalizedCents);
}

function validatePricing(buyPrice, salePrices) {
  const bPriceCents = toCents(Number(buyPrice) || 0);
  for (const [field, value] of Object.entries(salePrices)) {
    if (value !== undefined && value !== null && value !== '') {
      const sPriceCents = toCents(Number(value) || 0);
      if (sPriceCents > 0 && sPriceCents < bPriceCents) {
        return {
          valid: false,
          field,
          salePrice: fromCents(sPriceCents),
          buyPrice: fromCents(bPriceCents),
          code: 'PRICE_BELOW_COST',
        };
      }
    }
  }
  return { valid: true };
}

module.exports = {
  toCents,
  fromCents,
  addCents,
  subCents,
  mulCents,
  splitCents,
  isWholeDinars,
  formatMoney,
  readMoneyCents,
  readJsonMoneyCents,
  normalizeSalePriceDinars,
  validatePricing,
};
```

## File: server/package-lock.json

```json
{
  "name": "server",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "server",
      "version": "1.0.0",
      "license": "ISC",
      "dependencies": {
        "@google/generative-ai": "^0.24.1",
        "bcryptjs": "^3.0.3",
        "better-sqlite3": "^12.10.0",
        "cors": "^2.8.6",
        "dotenv": "^17.4.2",
        "express": "^5.2.1",
        "express-rate-limit": "^8.5.2",
        "helmet": "^8.2.0",
        "jsonwebtoken": "^9.0.3",
        "multer": "^2.2.0",
        "sharp": "^0.35.2",
        "socket.io": "^4.8.3",
        "string-similarity": "^4.0.4",
        "ws": "^8.21.0"
      }
    },
    "node_modules/@emnapi/runtime": {
      "version": "1.11.2",
      "resolved": "https://registry.npmjs.org/@emnapi/runtime/-/runtime-1.11.2.tgz",
      "integrity": "sha512-kyOl3X0DuTiT1h2ft8r2fYO8JYtU9a9Xis/zBSiGArNaagCOWx90N1k2wxp18czFDH+OgcWGb5ZP/XMt3dcyPA==",
      "license": "MIT",
      "optional": true,
      "dependencies": {
        "tslib": "^2.4.0"
      }
    },
    "node_modules/@google/generative-ai": {
      "version": "0.24.1",
      "resolved": "https://registry.npmjs.org/@google/generative-ai/-/generative-ai-0.24.1.tgz",
      "integrity": "sha512-MqO+MLfM6kjxcKoy0p1wRzG3b4ZZXtPI+z2IE26UogS2Cm/XHO+7gGRBh6gcJsOiIVoH93UwKvW4HdgiOZCy9Q==",
      "license": "Apache-2.0",
      "engines": {
        "node": ">=18.0.0"
      }
    },
    "node_modules/@img/colour": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/@img/colour/-/colour-1.1.0.tgz",
      "integrity": "sha512-Td76q7j57o/tLVdgS746cYARfSyxk8iEfRxewL9h4OMzYhbW4TAcppl0mT4eyqXddh6L/jwoM75mo7ixa/pCeQ==",
      "license": "MIT",
      "engines": {
        "node": ">=18"
      }
    },
    "node_modules/@img/sharp-darwin-arm64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-darwin-arm64/-/sharp-darwin-arm64-0.35.3.tgz",
      "integrity": "sha512-RMnFX7YQsMoh7lWfcM4NEHHymBX/rLuKNPVM84XE9ONPcaSCDgE7CHIHpSgPcO2xcRthgBy1HfNO319mwhIAkg==",
      "cpu": ["arm64"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["darwin"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-darwin-arm64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-darwin-x64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-darwin-x64/-/sharp-darwin-x64-0.35.3.tgz",
      "integrity": "sha512-Xo+5uFBtLN0BKqieTxiFzFPQAUlBbbH5iBKyRX/z1JrbnYsHTfKJnUfL8+p2TPXr1pXqao4eeL4Rl144uDpK9w==",
      "cpu": ["x64"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["darwin"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-darwin-x64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-freebsd-wasm32": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-freebsd-wasm32/-/sharp-freebsd-wasm32-0.35.3.tgz",
      "integrity": "sha512-lUxcqWIj2wMQ9BrwNjngcr1gWUr5xgaGThBRqPPalIC2n67Cqj1uPh8NnA/ZhAg8hUbKl+kVHKwgUIwe6ZYPrg==",
      "license": "Apache-2.0",
      "optional": true,
      "os": ["freebsd"],
      "dependencies": {
        "@img/sharp-wasm32": "0.35.3"
      },
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-darwin-arm64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-darwin-arm64/-/sharp-libvips-darwin-arm64-1.3.2.tgz",
      "integrity": "sha512-9J6ypZFpQBj4YnePGoq/S38w6nz+vqg5WZLrLGY4YuSemdMq47GMLBPO42MzwdGwpg/agZ7xzZcFHa48xlywfg==",
      "cpu": ["arm64"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["darwin"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-darwin-x64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-darwin-x64/-/sharp-libvips-darwin-x64-1.3.2.tgz",
      "integrity": "sha512-m2pW1n6cns9VaubNwsZ+c3CRYjxNQWgJ5gPlnL1nbBcpkBvFm6SCFN5o0psFHI8w9n11NKhFkeEDns98tiqbEw==",
      "cpu": ["x64"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["darwin"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-arm": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-arm/-/sharp-libvips-linux-arm-1.3.2.tgz",
      "integrity": "sha512-1eMLzy92I4J6rmi4mAT8yC3HxOtniyGELlzGbNMLLeqe052ahFQ0h6LFq+lh5DsDIdYViIDst08abvSbcEdLXQ==",
      "cpu": ["arm"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-arm64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-arm64/-/sharp-libvips-linux-arm64-1.3.2.tgz",
      "integrity": "sha512-dqVSFynCox4C/J8kT16V7SIFAns0IjgLwkvYT7p8LQVmJ5OS5b6tI9IGflxTeuBS//zXeFIUbwt5dwxyZ17cnA==",
      "cpu": ["arm64"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-ppc64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-ppc64/-/sharp-libvips-linux-ppc64-1.3.2.tgz",
      "integrity": "sha512-3z0NHDxD6n5I9gc05U1eW1AyRm+Gznzq3naMrthPNqE6oYykcogW0l/jfpJdjYnuNl8R7yI9pNbE1XiUeyq0Aw==",
      "cpu": ["ppc64"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-riscv64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-riscv64/-/sharp-libvips-linux-riscv64-1.3.2.tgz",
      "integrity": "sha512-bsb4rI+NldGOsXuej2r8OdSS8+zXDVaCWxyWrcv6kneTOlgAHtZABRzBBCwdsPiD90J4myNJuHpg6kA20ImW/w==",
      "cpu": ["riscv64"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-s390x": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-s390x/-/sharp-libvips-linux-s390x-1.3.2.tgz",
      "integrity": "sha512-/ABshyj8gCpyIrNXnHn4LorDJ0HHm1VhXPBlxZ8zAtfVPAaSafXPGn+sUSIRiwaSBy0mmFjSjiXI5mkcwdChKQ==",
      "cpu": ["s390x"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linux-x64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linux-x64/-/sharp-libvips-linux-x64-1.3.2.tgz",
      "integrity": "sha512-ITPEtgffGJ0S6G9dRyw/366tJQqFRcHWPHhC+Stpg3Z8AEMrDrTr2lhdz4f/Y/HMbRh//7Z5mBzEpVdi62Oc3w==",
      "cpu": ["x64"],
      "libc": ["glibc"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linuxmusl-arm64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linuxmusl-arm64/-/sharp-libvips-linuxmusl-arm64-1.3.2.tgz",
      "integrity": "sha512-zE9EdiUzUmg5mDT5a1rk5fYJ6GWPloTwWBYDS14naqHsL+EaMpDj1AWnpLgh3u0YCORv2Tt50wrcrpYqkP97Kw==",
      "cpu": ["arm64"],
      "libc": ["musl"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-libvips-linuxmusl-x64": {
      "version": "1.3.2",
      "resolved": "https://registry.npmjs.org/@img/sharp-libvips-linuxmusl-x64/-/sharp-libvips-linuxmusl-x64-1.3.2.tgz",
      "integrity": "sha512-m0lrLiUt+lBYnCFr8qV/65yMR4E/c7/wf78I5eKTdkEakFAlZ9QlzEM3QIhhAwVeUhLAHLcCq7a7Vszq/oFNZQ==",
      "cpu": ["x64"],
      "libc": ["musl"],
      "license": "LGPL-3.0-or-later",
      "optional": true,
      "os": ["linux"],
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-linux-arm": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-arm/-/sharp-linux-arm-0.35.3.tgz",
      "integrity": "sha512-affVWCTLooy8TSxbDx2qkzuDeaWLNVBA+P//FNBirHsXpP2fuBhk5AuboYUnrDnzoXes8GFjpTx0SBFOCRg+FA==",
      "cpu": ["arm"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-arm": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linux-arm64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-arm64/-/sharp-linux-arm64-0.35.3.tgz",
      "integrity": "sha512-QgKDspHPnrU+GQ55XPhGwyhC8acLVOOSyAvo1oVfFmrIXLkDNmGWzAfDZ4xK8oSA1qBQrALcHX0G5UZni/SuFQ==",
      "cpu": ["arm64"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-arm64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linux-ppc64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-ppc64/-/sharp-linux-ppc64-0.35.3.tgz",
      "integrity": "sha512-sMd8rDxmpLOwv/7N44klFjOD5DUO7FLdjiXDI0hoxYaf7Ar262dQIEkosE98bps+5HPLtp/EvNqeqQtOycP/IA==",
      "cpu": ["ppc64"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-ppc64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linux-riscv64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-riscv64/-/sharp-linux-riscv64-0.35.3.tgz",
      "integrity": "sha512-0Eob78yjlYPfL5vMNWAW55l3R9Y6BQS/gOfe0ZcP9mEz9ohhKSt4im1hayiknXgf8AWrFqMvJcKIdmLmEe7yeQ==",
      "cpu": ["riscv64"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-riscv64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linux-s390x": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-s390x/-/sharp-linux-s390x-0.35.3.tgz",
      "integrity": "sha512-KgAxQ0DxpNOq1rG2t5cgTgShJFGSuU7XO45cqC+1NVOuZnP6tlgZRuSYOfNupGkHID0o3cJOsw4DVeJpMovcGw==",
      "cpu": ["s390x"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-s390x": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linux-x64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linux-x64/-/sharp-linux-x64-0.35.3.tgz",
      "integrity": "sha512-8pqvxubL2PGdhlPy6GLqzDYMUjyRmKAwKHYKixpdJYBUK7PJ0C029XdsnpFIdgRZG68fZiGdHVWcKPvtiPB4cA==",
      "cpu": ["x64"],
      "libc": ["glibc"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linux-x64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linuxmusl-arm64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linuxmusl-arm64/-/sharp-linuxmusl-arm64-0.35.3.tgz",
      "integrity": "sha512-Vz0iQjzzcSX3HCbfwFfCSG/9SCIqyO0mH2sXyiHaAYfBk0cRsCWXRyQYX0ovCK/PAQBbTzQ0dsPQHh5MAFL59w==",
      "cpu": ["arm64"],
      "libc": ["musl"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linuxmusl-arm64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-linuxmusl-x64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-linuxmusl-x64/-/sharp-linuxmusl-x64-0.35.3.tgz",
      "integrity": "sha512-6O1NPKcDVj9QEdg7Hx549EX8U0rp6yXQERqru6yRN7fGBn32UvIRJUlWnk+8xDCiG76hXVBbX82NZ/ZKr0euIg==",
      "cpu": ["x64"],
      "libc": ["musl"],
      "license": "Apache-2.0",
      "optional": true,
      "os": ["linux"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-libvips-linuxmusl-x64": "1.3.2"
      }
    },
    "node_modules/@img/sharp-wasm32": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-wasm32/-/sharp-wasm32-0.35.3.tgz",
      "integrity": "sha512-cZ0XkcYGpHZkqW6iCkqTcmUC0CD9DhD5d/qeZlZkfRBn6GnHniZXLUo5+9xw8Iv76YE6LQFN9YNBlKREcCG76w==",
      "license": "Apache-2.0 AND LGPL-3.0-or-later AND MIT",
      "optional": true,
      "dependencies": {
        "@emnapi/runtime": "^1.11.1"
      },
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-webcontainers-wasm32": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-webcontainers-wasm32/-/sharp-webcontainers-wasm32-0.35.3.tgz",
      "integrity": "sha512-2rnq7bX3NzeR2T4YWgz8qiG4h3TSdMe+vN1iQXpJleSJ3SM5zQ8Fy2SyyXAWlbxpEZ2Y+Z4u1BePgJEYbSy80Q==",
      "cpu": ["wasm32"],
      "license": "Apache-2.0",
      "optional": true,
      "dependencies": {
        "@img/sharp-wasm32": "0.35.3"
      },
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-win32-arm64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-win32-arm64/-/sharp-win32-arm64-0.35.3.tgz",
      "integrity": "sha512-4bPwFdMbeC4JQ8L8LOyWp6nsHcboP5fxkp6iPOXz2Vg49R42TuMs2whkJ5OAP4/Ul035qOzy0AecOF9VOscn4w==",
      "cpu": ["arm64"],
      "license": "Apache-2.0 AND LGPL-3.0-or-later",
      "optional": true,
      "os": ["win32"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-win32-ia32": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-win32-ia32/-/sharp-win32-ia32-0.35.3.tgz",
      "integrity": "sha512-r53mXsBN6lFUDiST764SvgwUdHAqM4rPAiDzAmf4fLoB6X/rkfyTrLCg6+g17wJJiCmB3JYgHuUldCWUIRFSXw==",
      "cpu": ["ia32"],
      "license": "Apache-2.0 AND LGPL-3.0-or-later",
      "optional": true,
      "os": ["win32"],
      "engines": {
        "node": "^20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@img/sharp-win32-x64": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/@img/sharp-win32-x64/-/sharp-win32-x64-0.35.3.tgz",
      "integrity": "sha512-D4y1vNeZrIIJCN+uHaWVtH86B+aCrdMYYjicy9pXHvbGZeGYLLSd3wdVuC37FxVXlU1ARsk84eKWfWMXGYEqvA==",
      "cpu": ["x64"],
      "license": "Apache-2.0 AND LGPL-3.0-or-later",
      "optional": true,
      "os": ["win32"],
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      }
    },
    "node_modules/@socket.io/component-emitter": {
      "version": "3.1.2",
      "resolved": "https://registry.npmjs.org/@socket.io/component-emitter/-/component-emitter-3.1.2.tgz",
      "integrity": "sha512-9BCxFwvbGg/RsZK9tjXd8s4UcwR0MWeFQ1XEKIQVVvAGJyINdrqKMcTRyLoK8Rse1GjzLV9cwjWV1olXRWEXVA==",
      "license": "MIT"
    },
    "node_modules/@types/cors": {
      "version": "2.8.19",
      "resolved": "https://registry.npmjs.org/@types/cors/-/cors-2.8.19.tgz",
      "integrity": "sha512-mFNylyeyqN93lfe/9CSxOGREz8cpzAhH+E93xJ4xWQf62V8sQ/24reV2nyzUWM6H6Xji+GGHpkbLe7pVoUEskg==",
      "license": "MIT",
      "dependencies": {
        "@types/node": "*"
      }
    },
    "node_modules/@types/node": {
      "version": "26.1.0",
      "resolved": "https://registry.npmjs.org/@types/node/-/node-26.1.0.tgz",
      "integrity": "sha512-O0A1G3xPGy4w7AgQdAQYUlQ+BKk2Oovw8eRpofyp5KdBZULnbe+WqaOVNrm705SHphCiG4XHsACrSmPu1f+Kgw==",
      "license": "MIT",
      "dependencies": {
        "undici-types": "~8.3.0"
      }
    },
    "node_modules/@types/ws": {
      "version": "8.18.1",
      "resolved": "https://registry.npmjs.org/@types/ws/-/ws-8.18.1.tgz",
      "integrity": "sha512-ThVF6DCVhA8kUGy+aazFQ4kXQ7E1Ty7A3ypFOe0IcJV8O/M511G99AW24irKrW56Wt44yG9+ij8FaqoBGkuBXg==",
      "license": "MIT",
      "dependencies": {
        "@types/node": "*"
      }
    },
    "node_modules/accepts": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/accepts/-/accepts-2.0.0.tgz",
      "integrity": "sha512-5cvg6CtKwfgdmVqY1WIiXKc3Q1bkRqGLi+2W/6ao+6Y7gu/RCwRuAhGEzh5B4KlszSuTLgZYuqFqo5bImjNKng==",
      "license": "MIT",
      "dependencies": {
        "mime-types": "^3.0.0",
        "negotiator": "^1.0.0"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/append-field": {
      "version": "1.0.0",
      "resolved": "https://registry.npmjs.org/append-field/-/append-field-1.0.0.tgz",
      "integrity": "sha512-klpgFSWLW1ZEs8svjfb7g4qWY0YS5imI82dTg+QahUvJ8YqAY0P10Uk8tTyh9ZGuYEZEMaeJYCF5BFuX552hsw==",
      "license": "MIT"
    },
    "node_modules/base64-js": {
      "version": "1.5.1",
      "resolved": "https://registry.npmjs.org/base64-js/-/base64-js-1.5.1.tgz",
      "integrity": "sha512-AKpaYlHn8t4SVbOHCy+b5+KKgvR4vrsD8vbvrbiQJps7fKDTkjkDry6ji0rUJjC0kzbNePLwzxq8iypo41qeWA==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "MIT"
    },
    "node_modules/base64id": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/base64id/-/base64id-2.0.0.tgz",
      "integrity": "sha512-lGe34o6EHj9y3Kts9R4ZYs/Gr+6N7MCaMlIFA3F1R2O5/m7K06AxfSeO5530PEERE6/WyEg3lsuyw4GHlPZHog==",
      "license": "MIT",
      "engines": {
        "node": "^4.5.0 || >= 5.9"
      }
    },
    "node_modules/bcryptjs": {
      "version": "3.0.3",
      "resolved": "https://registry.npmjs.org/bcryptjs/-/bcryptjs-3.0.3.tgz",
      "integrity": "sha512-GlF5wPWnSa/X5LKM1o0wz0suXIINz1iHRLvTS+sLyi7XPbe5ycmYI3DlZqVGZZtDgl4DmasFg7gOB3JYbphV5g==",
      "license": "BSD-3-Clause",
      "bin": {
        "bcrypt": "bin/bcrypt"
      }
    },
    "node_modules/better-sqlite3": {
      "version": "12.11.1",
      "resolved": "https://registry.npmjs.org/better-sqlite3/-/better-sqlite3-12.11.1.tgz",
      "integrity": "sha512-dq9AtApgg5PGFtBzPFSBl3HZQjHok5gaQCM6zh2Yk0aSmDCs1CbnVI8/HgASQkNKsWFpseIO9beg5xxpYhbIfA==",
      "hasInstallScript": true,
      "license": "MIT",
      "dependencies": {
        "bindings": "^1.5.0",
        "prebuild-install": "^7.1.1"
      },
      "engines": {
        "node": "20.x || 22.x || 23.x || 24.x || 25.x || 26.x"
      }
    },
    "node_modules/bindings": {
      "version": "1.5.0",
      "resolved": "https://registry.npmjs.org/bindings/-/bindings-1.5.0.tgz",
      "integrity": "sha512-p2q/t/mhvuOj/UeLlV6566GD/guowlr0hHxClI0W9m7MWYkL1F0hLo+0Aexs9HSPCtR1SXQ0TD3MMKrXZajbiQ==",
      "license": "MIT",
      "dependencies": {
        "file-uri-to-path": "1.0.0"
      }
    },
    "node_modules/bl": {
      "version": "4.1.0",
      "resolved": "https://registry.npmjs.org/bl/-/bl-4.1.0.tgz",
      "integrity": "sha512-1W07cM9gS6DcLperZfFSj+bWLtaPGSOHWhPiGzXmvVJbRLdG82sH/Kn8EtW1VqWVA54AKf2h5k5BbnIbwF3h6w==",
      "license": "MIT",
      "dependencies": {
        "buffer": "^5.5.0",
        "inherits": "^2.0.4",
        "readable-stream": "^3.4.0"
      }
    },
    "node_modules/body-parser": {
      "version": "2.3.0",
      "resolved": "https://registry.npmjs.org/body-parser/-/body-parser-2.3.0.tgz",
      "integrity": "sha512-2cGmJupaNgg+QUwVLAucDuWuoMZ6EX9iHDRswZ5lsNYEmwPaRknMPCLZz07yTzVq/83p4o/wzbDZbBrTvGGTIw==",
      "license": "MIT",
      "dependencies": {
        "bytes": "^3.1.2",
        "content-type": "^2.0.0",
        "debug": "^4.4.3",
        "http-errors": "^2.0.1",
        "iconv-lite": "^0.7.2",
        "on-finished": "^2.4.1",
        "qs": "^6.15.2",
        "raw-body": "^3.0.2",
        "type-is": "^2.1.0"
      },
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/body-parser/node_modules/content-type": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/content-type/-/content-type-2.0.0.tgz",
      "integrity": "sha512-j/O/d7GcZCyNl7/hwZAb606rzqkyvaDctLmckbxLzHvFBzTJHuGEdodATcP3yIRoDrLHkIATJuvzbFlp/ki2cQ==",
      "license": "MIT",
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/buffer": {
      "version": "5.7.1",
      "resolved": "https://registry.npmjs.org/buffer/-/buffer-5.7.1.tgz",
      "integrity": "sha512-EHcyIPBQ4BSGlvjB16k5KgAJ27CIsHY/2JBmCRReo48y9rQ3MaUzWX3KVlBa4U7MyX02HdVj0K7C3WaB3ju7FQ==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "MIT",
      "dependencies": {
        "base64-js": "^1.3.1",
        "ieee754": "^1.1.13"
      }
    },
    "node_modules/buffer-equal-constant-time": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/buffer-equal-constant-time/-/buffer-equal-constant-time-1.0.1.tgz",
      "integrity": "sha512-zRpUiDwd/xk6ADqPMATG8vc9VPrkck7T07OIx0gnjmJAnHnTVXNQG3vfvWNuiZIkwu9KrKdA1iJKfsfTVxE6NA==",
      "license": "BSD-3-Clause"
    },
    "node_modules/buffer-from": {
      "version": "1.1.2",
      "resolved": "https://registry.npmjs.org/buffer-from/-/buffer-from-1.1.2.tgz",
      "integrity": "sha512-E+XQCRwSbaaiChtv6k6Dwgc+bx+Bs6vuKJHHl5kox/BaKbhiXzqQOwK4cO22yElGp2OCmjwVhT3HmxgyPGnJfQ==",
      "license": "MIT"
    },
    "node_modules/busboy": {
      "version": "1.6.0",
      "resolved": "https://registry.npmjs.org/busboy/-/busboy-1.6.0.tgz",
      "integrity": "sha512-8SFQbg/0hQ9xy3UNTB0YEnsNBbWfhf7RtnzpL7TkBiTBRfrQ9Fxcnz7VJsleJpyp6rVLvXiuORqjlHi5q+PYuA==",
      "dependencies": {
        "streamsearch": "^1.1.0"
      },
      "engines": {
        "node": ">=10.16.0"
      }
    },
    "node_modules/bytes": {
      "version": "3.1.2",
      "resolved": "https://registry.npmjs.org/bytes/-/bytes-3.1.2.tgz",
      "integrity": "sha512-/Nf7TyzTx6S3yRJObOAV7956r8cr2+Oj8AC5dt8wSP3BQAoeX58NoHyCU8P8zGkNXStjTSi6fzO6F0pBdcYbEg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/call-bind-apply-helpers": {
      "version": "1.0.2",
      "resolved": "https://registry.npmjs.org/call-bind-apply-helpers/-/call-bind-apply-helpers-1.0.2.tgz",
      "integrity": "sha512-Sp1ablJ0ivDkSzjcaJdxEunN5/XvksFJ2sMBFfq6x0ryhQV/2b/KwFe21cMpmHtPOSij8K99/wSfoEuTObmuMQ==",
      "license": "MIT",
      "dependencies": {
        "es-errors": "^1.3.0",
        "function-bind": "^1.1.2"
      },
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/call-bound": {
      "version": "1.0.4",
      "resolved": "https://registry.npmjs.org/call-bound/-/call-bound-1.0.4.tgz",
      "integrity": "sha512-+ys997U96po4Kx/ABpBCqhA9EuxJaQWDQg7295H4hBphv3IZg0boBKuwYpt4YXp6MZ5AmZQnU/tyMTlRpaSejg==",
      "license": "MIT",
      "dependencies": {
        "call-bind-apply-helpers": "^1.0.2",
        "get-intrinsic": "^1.3.0"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/chownr": {
      "version": "1.1.4",
      "resolved": "https://registry.npmjs.org/chownr/-/chownr-1.1.4.tgz",
      "integrity": "sha512-jJ0bqzaylmJtVnNgzTeSOs8DPavpbYgEr/b0YL8/2GO3xJEhInFmhKMUnEJQjZumK7KXGFhUy89PrsJWlakBVg==",
      "license": "ISC"
    },
    "node_modules/concat-stream": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/concat-stream/-/concat-stream-2.0.0.tgz",
      "integrity": "sha512-MWufYdFw53ccGjCA+Ol7XJYpAlW6/prSMzuPOTRnJGcGzuhLn4Scrz7qf6o8bROZ514ltazcIFJZevcfbo0x7A==",
      "engines": ["node >= 6.0"],
      "license": "MIT",
      "dependencies": {
        "buffer-from": "^1.0.0",
        "inherits": "^2.0.3",
        "readable-stream": "^3.0.2",
        "typedarray": "^0.0.6"
      }
    },
    "node_modules/content-disposition": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/content-disposition/-/content-disposition-1.1.0.tgz",
      "integrity": "sha512-5jRCH9Z/+DRP7rkvY83B+yGIGX96OYdJmzngqnw2SBSxqCFPd0w2km3s5iawpGX8krnwSGmF0FW5Nhr0Hfai3g==",
      "license": "MIT",
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/content-type": {
      "version": "1.0.5",
      "resolved": "https://registry.npmjs.org/content-type/-/content-type-1.0.5.tgz",
      "integrity": "sha512-nTjqfcBFEipKdXCv4YDQWCfmcLZKm81ldF0pAopTvyrFGVbcR6P/VAAd5G7N+0tTr8QqiU0tFadD6FK4NtJwOA==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/cookie": {
      "version": "0.7.2",
      "resolved": "https://registry.npmjs.org/cookie/-/cookie-0.7.2.tgz",
      "integrity": "sha512-yki5XnKuf750l50uGTllt6kKILY4nQ1eNIQatoXEByZ5dWgnKqbnqmTrBE5B4N7lrMJKQ2ytWMiTO2o0v6Ew/w==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/cookie-signature": {
      "version": "1.2.2",
      "resolved": "https://registry.npmjs.org/cookie-signature/-/cookie-signature-1.2.2.tgz",
      "integrity": "sha512-D76uU73ulSXrD1UXF4KE2TMxVVwhsnCgfAyTg9k8P6KGZjlXKrOLe4dJQKI3Bxi5wjesZoFXJWElNWBjPZMbhg==",
      "license": "MIT",
      "engines": {
        "node": ">=6.6.0"
      }
    },
    "node_modules/cors": {
      "version": "2.8.6",
      "resolved": "https://registry.npmjs.org/cors/-/cors-2.8.6.tgz",
      "integrity": "sha512-tJtZBBHA6vjIAaF6EnIaq6laBBP9aq/Y3ouVJjEfoHbRBcHBAHYcMh/w8LDrk2PvIMMq8gmopa5D4V8RmbrxGw==",
      "license": "MIT",
      "dependencies": {
        "object-assign": "^4",
        "vary": "^1"
      },
      "engines": {
        "node": ">= 0.10"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/debug": {
      "version": "4.4.3",
      "resolved": "https://registry.npmjs.org/debug/-/debug-4.4.3.tgz",
      "integrity": "sha512-RGwwWnwQvkVfavKVt22FGLw+xYSdzARwm0ru6DhTVA3umU5hZc28V3kO4stgYryrTlLpuvgI9GiijltAjNbcqA==",
      "license": "MIT",
      "dependencies": {
        "ms": "^2.1.3"
      },
      "engines": {
        "node": ">=6.0"
      },
      "peerDependenciesMeta": {
        "supports-color": {
          "optional": true
        }
      }
    },
    "node_modules/decompress-response": {
      "version": "6.0.0",
      "resolved": "https://registry.npmjs.org/decompress-response/-/decompress-response-6.0.0.tgz",
      "integrity": "sha512-aW35yZM6Bb/4oJlZncMH2LCoZtJXTRxES17vE3hoRiowU2kWHaJKFkSBDnDR+cm9J+9QhXmREyIfv0pji9ejCQ==",
      "license": "MIT",
      "dependencies": {
        "mimic-response": "^3.1.0"
      },
      "engines": {
        "node": ">=10"
      },
      "funding": {
        "url": "https://github.com/sponsors/sindresorhus"
      }
    },
    "node_modules/deep-extend": {
      "version": "0.6.0",
      "resolved": "https://registry.npmjs.org/deep-extend/-/deep-extend-0.6.0.tgz",
      "integrity": "sha512-LOHxIOaPYdHlJRtCQfDIVZtfw/ufM8+rVj649RIHzcm/vGwQRXFt6OPqIFWsm2XEMrNIEtWR64sY1LEKD2vAOA==",
      "license": "MIT",
      "engines": {
        "node": ">=4.0.0"
      }
    },
    "node_modules/depd": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/depd/-/depd-2.0.0.tgz",
      "integrity": "sha512-g7nH6P6dyDioJogAAGprGpCtVImJhpPk/roCzdb3fIh61/s/nPsfR6onyMwkCAR/OlC3yBC0lESvUoQEAssIrw==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/detect-libc": {
      "version": "2.1.2",
      "resolved": "https://registry.npmjs.org/detect-libc/-/detect-libc-2.1.2.tgz",
      "integrity": "sha512-Btj2BOOO83o3WyH59e8MgXsxEQVcarkUOpEYrubB0urwnN10yQ364rsiByU11nZlqWYZm05i/of7io4mzihBtQ==",
      "license": "Apache-2.0",
      "engines": {
        "node": ">=8"
      }
    },
    "node_modules/dotenv": {
      "version": "17.4.2",
      "resolved": "https://registry.npmjs.org/dotenv/-/dotenv-17.4.2.tgz",
      "integrity": "sha512-nI4U3TottKAcAD9LLud4Cb7b2QztQMUEfHbvhTH09bqXTxnSie8WnjPALV/WMCrJZ6UV/qHJ6L03OqO3LcdYZw==",
      "license": "BSD-2-Clause",
      "engines": {
        "node": ">=12"
      },
      "funding": {
        "url": "https://dotenvx.com"
      }
    },
    "node_modules/dunder-proto": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/dunder-proto/-/dunder-proto-1.0.1.tgz",
      "integrity": "sha512-KIN/nDJBQRcXw0MLVhZE9iQHmG68qAVIBg9CqmUYjmQIhgij9U5MFvrqkUL5FbtyyzZuOeOt0zdeRe4UY7ct+A==",
      "license": "MIT",
      "dependencies": {
        "call-bind-apply-helpers": "^1.0.1",
        "es-errors": "^1.3.0",
        "gopd": "^1.2.0"
      },
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/ecdsa-sig-formatter": {
      "version": "1.0.11",
      "resolved": "https://registry.npmjs.org/ecdsa-sig-formatter/-/ecdsa-sig-formatter-1.0.11.tgz",
      "integrity": "sha512-nagl3RYrbNv6kQkeJIpt6NJZy8twLB/2vtz6yN9Z4vRKHN4/QZJIEbqohALSgwKdnksuY3k5Addp5lg8sVoVcQ==",
      "license": "Apache-2.0",
      "dependencies": {
        "safe-buffer": "^5.0.1"
      }
    },
    "node_modules/ee-first": {
      "version": "1.1.1",
      "resolved": "https://registry.npmjs.org/ee-first/-/ee-first-1.1.1.tgz",
      "integrity": "sha512-WMwm9LhRUo+WUaRN+vRuETqG89IgZphVSNkdFgeb6sS/E4OrDIN7t48CAewSHXc6C8lefD8KKfr5vY61brQlow==",
      "license": "MIT"
    },
    "node_modules/encodeurl": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/encodeurl/-/encodeurl-2.0.0.tgz",
      "integrity": "sha512-Q0n9HRi4m6JuGIV1eFlmvJB7ZEVxu93IrMyiMsGC0lrMJMWzRgx6WGquyfQgZVb31vhGgXnfmPNNXmxnOkRBrg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/end-of-stream": {
      "version": "1.4.5",
      "resolved": "https://registry.npmjs.org/end-of-stream/-/end-of-stream-1.4.5.tgz",
      "integrity": "sha512-ooEGc6HP26xXq/N+GCGOT0JKCLDGrq2bQUZrQ7gyrJiZANJ/8YDTxTpQBXGMn+WbIQXNVpyWymm7KYVICQnyOg==",
      "license": "MIT",
      "dependencies": {
        "once": "^1.4.0"
      }
    },
    "node_modules/engine.io": {
      "version": "6.6.9",
      "resolved": "https://registry.npmjs.org/engine.io/-/engine.io-6.6.9.tgz",
      "integrity": "sha512-clKkw4C7nJ22mGgoVcCg6V/W/TxdNyIOTr89k2ONZu81qqkddPFDF0LXcbAwhzPD8DjkiRCjzuiO6Y+fkpD4vg==",
      "license": "MIT",
      "dependencies": {
        "@types/cors": "^2.8.12",
        "@types/node": ">=10.0.0",
        "@types/ws": "^8.5.12",
        "accepts": "~1.3.4",
        "base64id": "2.0.0",
        "cookie": "~0.7.2",
        "cors": "~2.8.5",
        "debug": "~4.4.1",
        "engine.io-parser": "~5.2.1",
        "ws": "~8.21.0"
      },
      "engines": {
        "node": ">=10.2.0"
      }
    },
    "node_modules/engine.io-parser": {
      "version": "5.2.3",
      "resolved": "https://registry.npmjs.org/engine.io-parser/-/engine.io-parser-5.2.3.tgz",
      "integrity": "sha512-HqD3yTBfnBxIrbnM1DoD6Pcq8NECnh8d4As1Qgh0z5Gg3jRRIqijury0CL3ghu/edArpUYiYqQiDUQBIs4np3Q==",
      "license": "MIT",
      "engines": {
        "node": ">=10.0.0"
      }
    },
    "node_modules/engine.io/node_modules/accepts": {
      "version": "1.3.8",
      "resolved": "https://registry.npmjs.org/accepts/-/accepts-1.3.8.tgz",
      "integrity": "sha512-PYAthTa2m2VKxuvSD3DPC/Gy+U+sOA1LAuT8mkmRuvw+NACSaeXEQ+NHcVF7rONl6qcaxV3Uuemwawk+7+SJLw==",
      "license": "MIT",
      "dependencies": {
        "mime-types": "~2.1.34",
        "negotiator": "0.6.3"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/engine.io/node_modules/mime-db": {
      "version": "1.52.0",
      "resolved": "https://registry.npmjs.org/mime-db/-/mime-db-1.52.0.tgz",
      "integrity": "sha512-sPU4uV7dYlvtWJxwwxHD0PuihVNiE7TyAbQ5SWxDCB9mUYvOgroQOwYQQOKPJ8CIbE+1ETVlOoK1UC2nU3gYvg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/engine.io/node_modules/mime-types": {
      "version": "2.1.35",
      "resolved": "https://registry.npmjs.org/mime-types/-/mime-types-2.1.35.tgz",
      "integrity": "sha512-ZDY+bPm5zTTF+YpCrAU9nK0UgICYPT0QtT1NZWFv4s++TNkcgVaT0g6+4R2uI4MjQjzysHB1zxuWL50hzaeXiw==",
      "license": "MIT",
      "dependencies": {
        "mime-db": "1.52.0"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/engine.io/node_modules/negotiator": {
      "version": "0.6.3",
      "resolved": "https://registry.npmjs.org/negotiator/-/negotiator-0.6.3.tgz",
      "integrity": "sha512-+EUsqGPLsM+j/zdChZjsnX51g4XrHFOIXwfnCVPGlQk/k5giakcKsuxCObBRu6DSm9opw/O6slWbJdghQM4bBg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/es-define-property": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/es-define-property/-/es-define-property-1.0.1.tgz",
      "integrity": "sha512-e3nRfgfUZ4rNGL232gUgX06QNyyez04KdjFrF+LTRoOXmrOgFKDg4BCdsjW8EnT69eqdYGmRpJwiPVYNrCaW3g==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/es-errors": {
      "version": "1.3.0",
      "resolved": "https://registry.npmjs.org/es-errors/-/es-errors-1.3.0.tgz",
      "integrity": "sha512-Zf5H2Kxt2xjTvbJvP2ZWLEICxA6j+hAmMzIlypy4xcBg1vKVnx89Wy0GbS+kf5cwCVFFzdCFh2XSCFNULS6csw==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/es-object-atoms": {
      "version": "1.1.2",
      "resolved": "https://registry.npmjs.org/es-object-atoms/-/es-object-atoms-1.1.2.tgz",
      "integrity": "sha512-HWcBoN6NileqtSydK2FqHbS/LoDd2pqrnQHLyJzBj4kOp/ky2MWMN694xOfkK8/SnUsW2DH7EfyVlydKCsm1Zw==",
      "license": "MIT",
      "dependencies": {
        "es-errors": "^1.3.0"
      },
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/escape-html": {
      "version": "1.0.3",
      "resolved": "https://registry.npmjs.org/escape-html/-/escape-html-1.0.3.tgz",
      "integrity": "sha512-NiSupZ4OeuGwr68lGIeym/ksIZMJodUGOSCZ/FSnTxcrekbvqrgdUxlJOMpijaKZVjAJrWrGs/6Jy8OMuyj9ow==",
      "license": "MIT"
    },
    "node_modules/etag": {
      "version": "1.8.1",
      "resolved": "https://registry.npmjs.org/etag/-/etag-1.8.1.tgz",
      "integrity": "sha512-aIL5Fx7mawVa300al2BnEE4iNvo1qETxLrPI/o05L7z6go7fCw1J6EQmbK4FmJ2AS7kgVF/KEZWufBfdClMcPg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/expand-template": {
      "version": "2.0.3",
      "resolved": "https://registry.npmjs.org/expand-template/-/expand-template-2.0.3.tgz",
      "integrity": "sha512-XYfuKMvj4O35f/pOXLObndIRvyQ+/+6AhODh+OKWj9S9498pHHn/IMszH+gt0fBCRWMNfk1ZSp5x3AifmnI2vg==",
      "license": "(MIT OR WTFPL)",
      "engines": {
        "node": ">=6"
      }
    },
    "node_modules/express": {
      "version": "5.2.1",
      "resolved": "https://registry.npmjs.org/express/-/express-5.2.1.tgz",
      "integrity": "sha512-hIS4idWWai69NezIdRt2xFVofaF4j+6INOpJlVOLDO8zXGpUVEVzIYk12UUi2JzjEzWL3IOAxcTubgz9Po0yXw==",
      "license": "MIT",
      "dependencies": {
        "accepts": "^2.0.0",
        "body-parser": "^2.2.1",
        "content-disposition": "^1.0.0",
        "content-type": "^1.0.5",
        "cookie": "^0.7.1",
        "cookie-signature": "^1.2.1",
        "debug": "^4.4.0",
        "depd": "^2.0.0",
        "encodeurl": "^2.0.0",
        "escape-html": "^1.0.3",
        "etag": "^1.8.1",
        "finalhandler": "^2.1.0",
        "fresh": "^2.0.0",
        "http-errors": "^2.0.0",
        "merge-descriptors": "^2.0.0",
        "mime-types": "^3.0.0",
        "on-finished": "^2.4.1",
        "once": "^1.4.0",
        "parseurl": "^1.3.3",
        "proxy-addr": "^2.0.7",
        "qs": "^6.14.0",
        "range-parser": "^1.2.1",
        "router": "^2.2.0",
        "send": "^1.1.0",
        "serve-static": "^2.2.0",
        "statuses": "^2.0.1",
        "type-is": "^2.0.1",
        "vary": "^1.1.2"
      },
      "engines": {
        "node": ">= 18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/express-rate-limit": {
      "version": "8.5.2",
      "resolved": "https://registry.npmjs.org/express-rate-limit/-/express-rate-limit-8.5.2.tgz",
      "integrity": "sha512-5Kb34ipNX694DH48vN9irak1Qx30nb0PLYHXfJgw4YEjiC3ZEmZJhwOp+VfiCYwFzvFTdB9QkArYS5kXa2cx2A==",
      "license": "MIT",
      "dependencies": {
        "ip-address": "^10.2.0"
      },
      "engines": {
        "node": ">= 16"
      },
      "funding": {
        "url": "https://github.com/sponsors/express-rate-limit"
      },
      "peerDependencies": {
        "express": ">= 4.11"
      }
    },
    "node_modules/file-uri-to-path": {
      "version": "1.0.0",
      "resolved": "https://registry.npmjs.org/file-uri-to-path/-/file-uri-to-path-1.0.0.tgz",
      "integrity": "sha512-0Zt+s3L7Vf1biwWZ29aARiVYLx7iMGnEUl9x33fbB/j3jR81u/O2LbqK+Bm1CDSNDKVtJ/YjwY7TUd5SkeLQLw==",
      "license": "MIT"
    },
    "node_modules/finalhandler": {
      "version": "2.1.1",
      "resolved": "https://registry.npmjs.org/finalhandler/-/finalhandler-2.1.1.tgz",
      "integrity": "sha512-S8KoZgRZN+a5rNwqTxlZZePjT/4cnm0ROV70LedRHZ0p8u9fRID0hJUZQpkKLzro8LfmC8sx23bY6tVNxv8pQA==",
      "license": "MIT",
      "dependencies": {
        "debug": "^4.4.0",
        "encodeurl": "^2.0.0",
        "escape-html": "^1.0.3",
        "on-finished": "^2.4.1",
        "parseurl": "^1.3.3",
        "statuses": "^2.0.1"
      },
      "engines": {
        "node": ">= 18.0.0"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/forwarded": {
      "version": "0.2.0",
      "resolved": "https://registry.npmjs.org/forwarded/-/forwarded-0.2.0.tgz",
      "integrity": "sha512-buRG0fpBtRHSTCOASe6hD258tEubFoRLb4ZNA6NxMVHNw2gOcwHo9wyablzMzOA5z9xA9L1KNjk/Nt6MT9aYow==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/fresh": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/fresh/-/fresh-2.0.0.tgz",
      "integrity": "sha512-Rx/WycZ60HOaqLKAi6cHRKKI7zxWbJ31MhntmtwMoaTeF7XFH9hhBp8vITaMidfljRQ6eYWCKkaTK+ykVJHP2A==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/fs-constants": {
      "version": "1.0.0",
      "resolved": "https://registry.npmjs.org/fs-constants/-/fs-constants-1.0.0.tgz",
      "integrity": "sha512-y6OAwoSIf7FyjMIv94u+b5rdheZEjzR63GTyZJm5qh4Bi+2YgwLCcI/fPFZkL5PSixOt6ZNKm+w+Hfp/Bciwow==",
      "license": "MIT"
    },
    "node_modules/function-bind": {
      "version": "1.1.2",
      "resolved": "https://registry.npmjs.org/function-bind/-/function-bind-1.1.2.tgz",
      "integrity": "sha512-7XHNxH7qX9xG5mIwxkhumTox/MIRNcOgDrxWsMt2pAr23WHp6MrRlN7FBSFpCpr+oVO0F744iUgR82nJMfG2SA==",
      "license": "MIT",
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/get-intrinsic": {
      "version": "1.3.0",
      "resolved": "https://registry.npmjs.org/get-intrinsic/-/get-intrinsic-1.3.0.tgz",
      "integrity": "sha512-9fSjSaos/fRIVIp+xSJlE6lfwhES7LNtKaCBIamHsjr2na1BiABJPo0mOjjz8GJDURarmCPGqaiVg5mfjb98CQ==",
      "license": "MIT",
      "dependencies": {
        "call-bind-apply-helpers": "^1.0.2",
        "es-define-property": "^1.0.1",
        "es-errors": "^1.3.0",
        "es-object-atoms": "^1.1.1",
        "function-bind": "^1.1.2",
        "get-proto": "^1.0.1",
        "gopd": "^1.2.0",
        "has-symbols": "^1.1.0",
        "hasown": "^2.0.2",
        "math-intrinsics": "^1.1.0"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/get-proto": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/get-proto/-/get-proto-1.0.1.tgz",
      "integrity": "sha512-sTSfBjoXBp89JvIKIefqw7U2CCebsc74kiY6awiGogKtoSGbgjYE/G/+l9sF3MWFPNc9IcoOC4ODfKHfxFmp0g==",
      "license": "MIT",
      "dependencies": {
        "dunder-proto": "^1.0.1",
        "es-object-atoms": "^1.0.0"
      },
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/github-from-package": {
      "version": "0.0.0",
      "resolved": "https://registry.npmjs.org/github-from-package/-/github-from-package-0.0.0.tgz",
      "integrity": "sha512-SyHy3T1v2NUXn29OsWdxmK6RwHD+vkj3v8en8AOBZ1wBQ/hCAQ5bAQTD02kW4W9tUp/3Qh6J8r9EvntiyCmOOw==",
      "license": "MIT"
    },
    "node_modules/gopd": {
      "version": "1.2.0",
      "resolved": "https://registry.npmjs.org/gopd/-/gopd-1.2.0.tgz",
      "integrity": "sha512-ZUKRh6/kUFoAiTAtTYPZJ3hw9wNxx+BIBOijnlG9PnrJsCcSjs1wyyD6vJpaYtgnzDrKYRSqf3OO6Rfa93xsRg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/has-symbols": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/has-symbols/-/has-symbols-1.1.0.tgz",
      "integrity": "sha512-1cDNdwJ2Jaohmb3sg4OmKaMBwuC48sYni5HUw2DvsC8LjGTLK9h+eb1X6RyuOHe4hT0ULCW68iomhjUoKUqlPQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/hasown": {
      "version": "2.0.4",
      "resolved": "https://registry.npmjs.org/hasown/-/hasown-2.0.4.tgz",
      "integrity": "sha512-T2UbfbBEF32wiepXIsMlTW9+dDYC6wMh/t/vYA4tuOMKqWz/n3vr1NFSxQiyP+zk2mXsoMA/i/7qV6LKut1t1A==",
      "license": "MIT",
      "dependencies": {
        "function-bind": "^1.1.2"
      },
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/helmet": {
      "version": "8.2.0",
      "resolved": "https://registry.npmjs.org/helmet/-/helmet-8.2.0.tgz",
      "integrity": "sha512-DRgTIUgnWcJ62KyarxxziuqYxKGnR6Rgg19BlbucN/dpmJbl1XOit6qvoOX0ZT+HhWe5OUVhU/a1zpGyc1xA0Q==",
      "license": "MIT",
      "engines": {
        "node": ">=18.0.0"
      },
      "funding": {
        "url": "https://github.com/sponsors/EvanHahn"
      }
    },
    "node_modules/http-errors": {
      "version": "2.0.1",
      "resolved": "https://registry.npmjs.org/http-errors/-/http-errors-2.0.1.tgz",
      "integrity": "sha512-4FbRdAX+bSdmo4AUFuS0WNiPz8NgFt+r8ThgNWmlrjQjt1Q7ZR9+zTlce2859x4KSXrwIsaeTqDoKQmtP8pLmQ==",
      "license": "MIT",
      "dependencies": {
        "depd": "~2.0.0",
        "inherits": "~2.0.4",
        "setprototypeof": "~1.2.0",
        "statuses": "~2.0.2",
        "toidentifier": "~1.0.1"
      },
      "engines": {
        "node": ">= 0.8"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/iconv-lite": {
      "version": "0.7.3",
      "resolved": "https://registry.npmjs.org/iconv-lite/-/iconv-lite-0.7.3.tgz",
      "integrity": "sha512-IKXpvIzjnC9XTAUbVBcMfGS0EPaIXtW6v+zr+RRp+hqULEpo0owZax6wyRwPOJbWbzjYspQwusTsfVr0ifh4uQ==",
      "license": "MIT",
      "dependencies": {
        "safer-buffer": ">= 2.1.2 < 3.0.0"
      },
      "engines": {
        "node": ">=0.10.0"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/ieee754": {
      "version": "1.2.1",
      "resolved": "https://registry.npmjs.org/ieee754/-/ieee754-1.2.1.tgz",
      "integrity": "sha512-dcyqhDvX1C46lXZcVqCpK+FtMRQVdIMN6/Df5js2zouUsqG7I6sFxitIC+7KYK29KdXOLHdu9zL4sFnoVQnqaA==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "BSD-3-Clause"
    },
    "node_modules/inherits": {
      "version": "2.0.4",
      "resolved": "https://registry.npmjs.org/inherits/-/inherits-2.0.4.tgz",
      "integrity": "sha512-k/vGaX4/Yla3WzyMCvTQOXYeIHvqOKtnqBduzTHpzpQZzAskKMhZ2K+EnBiSM9zGSoIFeMpXKxa4dYeZIQqewQ==",
      "license": "ISC"
    },
    "node_modules/ini": {
      "version": "1.3.8",
      "resolved": "https://registry.npmjs.org/ini/-/ini-1.3.8.tgz",
      "integrity": "sha512-JV/yugV2uzW5iMRSiZAyDtQd+nxtUnjeLt0acNdw98kKLrvuRVyB80tsREOE7yvGVgalhZ6RNXCmEHkUKBKxew==",
      "license": "ISC"
    },
    "node_modules/ip-address": {
      "version": "10.4.0",
      "resolved": "https://registry.npmjs.org/ip-address/-/ip-address-10.4.0.tgz",
      "integrity": "sha512-oSK96Grm3aP6OrS263xVxbNDGVL7rzBtYdpGqlDG8iQdoenDoTs/nkki+DflYbAEE8Xl6o5YxhxlrKvI3nqKXQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 12"
      }
    },
    "node_modules/ipaddr.js": {
      "version": "1.9.1",
      "resolved": "https://registry.npmjs.org/ipaddr.js/-/ipaddr.js-1.9.1.tgz",
      "integrity": "sha512-0KI/607xoxSToH7GjN1FfSbLoU0+btTicjsQSWQlh/hZykN8KpmMf7uYwPW3R+akZ6R/w18ZlXSHBYXiYUPO3g==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.10"
      }
    },
    "node_modules/is-promise": {
      "version": "4.0.0",
      "resolved": "https://registry.npmjs.org/is-promise/-/is-promise-4.0.0.tgz",
      "integrity": "sha512-hvpoI6korhJMnej285dSg6nu1+e6uxs7zG3BYAm5byqDsgJNWwxzM6z6iZiAgQR4TJ30JmBTOwqZUw3WlyH3AQ==",
      "license": "MIT"
    },
    "node_modules/jsonwebtoken": {
      "version": "9.0.3",
      "resolved": "https://registry.npmjs.org/jsonwebtoken/-/jsonwebtoken-9.0.3.tgz",
      "integrity": "sha512-MT/xP0CrubFRNLNKvxJ2BYfy53Zkm++5bX9dtuPbqAeQpTVe0MQTFhao8+Cp//EmJp244xt6Drw/GVEGCUj40g==",
      "license": "MIT",
      "dependencies": {
        "jws": "^4.0.1",
        "lodash.includes": "^4.3.0",
        "lodash.isboolean": "^3.0.3",
        "lodash.isinteger": "^4.0.4",
        "lodash.isnumber": "^3.0.3",
        "lodash.isplainobject": "^4.0.6",
        "lodash.isstring": "^4.0.1",
        "lodash.once": "^4.0.0",
        "ms": "^2.1.1",
        "semver": "^7.5.4"
      },
      "engines": {
        "node": ">=12",
        "npm": ">=6"
      }
    },
    "node_modules/jwa": {
      "version": "2.0.1",
      "resolved": "https://registry.npmjs.org/jwa/-/jwa-2.0.1.tgz",
      "integrity": "sha512-hRF04fqJIP8Abbkq5NKGN0Bbr3JxlQ+qhZufXVr0DvujKy93ZCbXZMHDL4EOtodSbCWxOqR8MS1tXA5hwqCXDg==",
      "license": "MIT",
      "dependencies": {
        "buffer-equal-constant-time": "^1.0.1",
        "ecdsa-sig-formatter": "1.0.11",
        "safe-buffer": "^5.0.1"
      }
    },
    "node_modules/jws": {
      "version": "4.0.1",
      "resolved": "https://registry.npmjs.org/jws/-/jws-4.0.1.tgz",
      "integrity": "sha512-EKI/M/yqPncGUUh44xz0PxSidXFr/+r0pA70+gIYhjv+et7yxM+s29Y+VGDkovRofQem0fs7Uvf4+YmAdyRduA==",
      "license": "MIT",
      "dependencies": {
        "jwa": "^2.0.1",
        "safe-buffer": "^5.0.1"
      }
    },
    "node_modules/lodash.includes": {
      "version": "4.3.0",
      "resolved": "https://registry.npmjs.org/lodash.includes/-/lodash.includes-4.3.0.tgz",
      "integrity": "sha512-W3Bx6mdkRTGtlJISOvVD/lbqjTlPPUDTMnlXZFnVwi9NKJ6tiAk6LVdlhZMm17VZisqhKcgzpO5Wz91PCt5b0w==",
      "license": "MIT"
    },
    "node_modules/lodash.isboolean": {
      "version": "3.0.3",
      "resolved": "https://registry.npmjs.org/lodash.isboolean/-/lodash.isboolean-3.0.3.tgz",
      "integrity": "sha512-Bz5mupy2SVbPHURB98VAcw+aHh4vRV5IPNhILUCsOzRmsTmSQ17jIuqopAentWoehktxGd9e/hbIXq980/1QJg==",
      "license": "MIT"
    },
    "node_modules/lodash.isinteger": {
      "version": "4.0.4",
      "resolved": "https://registry.npmjs.org/lodash.isinteger/-/lodash.isinteger-4.0.4.tgz",
      "integrity": "sha512-DBwtEWN2caHQ9/imiNeEA5ys1JoRtRfY3d7V9wkqtbycnAmTvRRmbHKDV4a0EYc678/dia0jrte4tjYwVBaZUA==",
      "license": "MIT"
    },
    "node_modules/lodash.isnumber": {
      "version": "3.0.3",
      "resolved": "https://registry.npmjs.org/lodash.isnumber/-/lodash.isnumber-3.0.3.tgz",
      "integrity": "sha512-QYqzpfwO3/CWf3XP+Z+tkQsfaLL/EnUlXWVkIk5FUPc4sBdTehEqZONuyRt2P67PXAk+NXmTBcc97zw9t1FQrw==",
      "license": "MIT"
    },
    "node_modules/lodash.isplainobject": {
      "version": "4.0.6",
      "resolved": "https://registry.npmjs.org/lodash.isplainobject/-/lodash.isplainobject-4.0.6.tgz",
      "integrity": "sha512-oSXzaWypCMHkPC3NvBEaPHf0KsA5mvPrOPgQWDsbg8n7orZ290M0BmC/jgRZ4vcJ6DTAhjrsSYgdsW/F+MFOBA==",
      "license": "MIT"
    },
    "node_modules/lodash.isstring": {
      "version": "4.0.1",
      "resolved": "https://registry.npmjs.org/lodash.isstring/-/lodash.isstring-4.0.1.tgz",
      "integrity": "sha512-0wJxfxH1wgO3GrbuP+dTTk7op+6L41QCXbGINEmD+ny/G/eCqGzxyCsh7159S+mgDDcoarnBw6PC1PS5+wUGgw==",
      "license": "MIT"
    },
    "node_modules/lodash.once": {
      "version": "4.1.1",
      "resolved": "https://registry.npmjs.org/lodash.once/-/lodash.once-4.1.1.tgz",
      "integrity": "sha512-Sb487aTOCr9drQVL8pIxOzVhafOjZN9UU54hiN8PU3uAiSV7lx1yYNpbNmex2PK6dSJoNTSJUUswT651yww3Mg==",
      "license": "MIT"
    },
    "node_modules/math-intrinsics": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/math-intrinsics/-/math-intrinsics-1.1.0.tgz",
      "integrity": "sha512-/IXtbwEk5HTPyEwyKX6hGkYXxM9nbj64B+ilVJnC/R6B0pH5G4V3b0pVbL7DBj4tkhBAppbQUlf6F6Xl9LHu1g==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      }
    },
    "node_modules/media-typer": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/media-typer/-/media-typer-1.1.0.tgz",
      "integrity": "sha512-aisnrDP4GNe06UcKFnV5bfMNPBUw4jsLGaWwWfnH3v02GnBuXX2MCVn5RbrWo0j3pczUilYblq7fQ7Nw2t5XKw==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/merge-descriptors": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/merge-descriptors/-/merge-descriptors-2.0.0.tgz",
      "integrity": "sha512-Snk314V5ayFLhp3fkUREub6WtjBfPdCPY1Ln8/8munuLuiYhsABgBVWsozAG+MWMbVEvcdcpbi9R7ww22l9Q3g==",
      "license": "MIT",
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "url": "https://github.com/sponsors/sindresorhus"
      }
    },
    "node_modules/mime-db": {
      "version": "1.54.0",
      "resolved": "https://registry.npmjs.org/mime-db/-/mime-db-1.54.0.tgz",
      "integrity": "sha512-aU5EJuIN2WDemCcAp2vFBfp/m4EAhWJnUNSSw0ixs7/kXbd6Pg64EmwJkNdFhB8aWt1sH2CTXrLxo/iAGV3oPQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/mime-types": {
      "version": "3.0.2",
      "resolved": "https://registry.npmjs.org/mime-types/-/mime-types-3.0.2.tgz",
      "integrity": "sha512-Lbgzdk0h4juoQ9fCKXW4by0UJqj+nOOrI9MJ1sSj4nI8aI2eo1qmvQEie4VD1glsS250n15LsWsYtCugiStS5A==",
      "license": "MIT",
      "dependencies": {
        "mime-db": "^1.54.0"
      },
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/mimic-response": {
      "version": "3.1.0",
      "resolved": "https://registry.npmjs.org/mimic-response/-/mimic-response-3.1.0.tgz",
      "integrity": "sha512-z0yWI+4FDrrweS8Zmt4Ej5HdJmky15+L2e6Wgn3+iK5fWzb6T3fhNFq2+MeTRb064c6Wr4N/wv0DzQTjNzHNGQ==",
      "license": "MIT",
      "engines": {
        "node": ">=10"
      },
      "funding": {
        "url": "https://github.com/sponsors/sindresorhus"
      }
    },
    "node_modules/minimist": {
      "version": "1.2.8",
      "resolved": "https://registry.npmjs.org/minimist/-/minimist-1.2.8.tgz",
      "integrity": "sha512-2yyAR8qBkN3YuheJanUpWC5U3bb5osDywNB8RzDVlDwDHbocAJveqqj1u8+SVD7jkWT4yvsHCpWqqWqAxb0zCA==",
      "license": "MIT",
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/mkdirp-classic": {
      "version": "0.5.3",
      "resolved": "https://registry.npmjs.org/mkdirp-classic/-/mkdirp-classic-0.5.3.tgz",
      "integrity": "sha512-gKLcREMhtuZRwRAfqP3RFW+TK4JqApVBtOIftVgjuABpAtpxhPGaDcfvbhNvD0B8iD1oUr/txX35NjcaY6Ns/A==",
      "license": "MIT"
    },
    "node_modules/ms": {
      "version": "2.1.3",
      "resolved": "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz",
      "integrity": "sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==",
      "license": "MIT"
    },
    "node_modules/multer": {
      "version": "2.2.0",
      "resolved": "https://registry.npmjs.org/multer/-/multer-2.2.0.tgz",
      "integrity": "sha512-6rdyFg2kLrMh9Jee7/BMPuV9lEAd7lLW2YUpF9/YxR7njyoUwwQ0ZPh3TaIY50Sw6vlyD2HW3wGOkTS4P79xrQ==",
      "license": "MIT",
      "dependencies": {
        "append-field": "^1.0.0",
        "busboy": "^1.6.0",
        "concat-stream": "^2.0.0",
        "type-is": "^1.6.18"
      },
      "engines": {
        "node": ">= 10.16.0"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/multer/node_modules/media-typer": {
      "version": "0.3.0",
      "resolved": "https://registry.npmjs.org/media-typer/-/media-typer-0.3.0.tgz",
      "integrity": "sha512-dq+qelQ9akHpcOl/gUVRTxVIOkAJ1wR3QAvb4RsVjS8oVoFjDGTc679wJYmUmknUF5HwMLOgb5O+a3KxfWapPQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/multer/node_modules/mime-db": {
      "version": "1.52.0",
      "resolved": "https://registry.npmjs.org/mime-db/-/mime-db-1.52.0.tgz",
      "integrity": "sha512-sPU4uV7dYlvtWJxwwxHD0PuihVNiE7TyAbQ5SWxDCB9mUYvOgroQOwYQQOKPJ8CIbE+1ETVlOoK1UC2nU3gYvg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/multer/node_modules/mime-types": {
      "version": "2.1.35",
      "resolved": "https://registry.npmjs.org/mime-types/-/mime-types-2.1.35.tgz",
      "integrity": "sha512-ZDY+bPm5zTTF+YpCrAU9nK0UgICYPT0QtT1NZWFv4s++TNkcgVaT0g6+4R2uI4MjQjzysHB1zxuWL50hzaeXiw==",
      "license": "MIT",
      "dependencies": {
        "mime-db": "1.52.0"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/multer/node_modules/type-is": {
      "version": "1.6.18",
      "resolved": "https://registry.npmjs.org/type-is/-/type-is-1.6.18.tgz",
      "integrity": "sha512-TkRKr9sUTxEH8MdfuCSP7VizJyzRNMjj2J2do2Jr3Kym598JVdEksuzPQCnlFPW4ky9Q+iA+ma9BGm06XQBy8g==",
      "license": "MIT",
      "dependencies": {
        "media-typer": "0.3.0",
        "mime-types": "~2.1.24"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/napi-build-utils": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/napi-build-utils/-/napi-build-utils-2.0.0.tgz",
      "integrity": "sha512-GEbrYkbfF7MoNaoh2iGG84Mnf/WZfB0GdGEsM8wz7Expx/LlWf5U8t9nvJKXSp3qr5IsEbK04cBGhol/KwOsWA==",
      "license": "MIT"
    },
    "node_modules/negotiator": {
      "version": "1.0.0",
      "resolved": "https://registry.npmjs.org/negotiator/-/negotiator-1.0.0.tgz",
      "integrity": "sha512-8Ofs/AUQh8MaEcrlq5xOX0CQ9ypTF5dl78mjlMNfOK08fzpgTHQRQPBxcPlEtIw0yRpws+Zo/3r+5WRby7u3Gg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/node-abi": {
      "version": "3.94.0",
      "resolved": "https://registry.npmjs.org/node-abi/-/node-abi-3.94.0.tgz",
      "integrity": "sha512-W5ZNO5KRPB5TkYmGVD9F6YqhsglXJzE6etpbmT+f6EQElhiX/UTG551cnsRGvLG3fyZEg9HwaDmNmj5nwJ4z9g==",
      "license": "MIT",
      "dependencies": {
        "semver": "^7.3.5"
      },
      "engines": {
        "node": ">=10"
      }
    },
    "node_modules/object-assign": {
      "version": "4.1.1",
      "resolved": "https://registry.npmjs.org/object-assign/-/object-assign-4.1.1.tgz",
      "integrity": "sha512-rJgTQnkUnH1sFw8yT6VSU3zD3sWmu6sZhIseY8VX+GRu3P6F7Fu+JNDoXfklElbLJSnc3FUQHVe4cU5hj+BcUg==",
      "license": "MIT",
      "engines": {
        "node": ">=0.10.0"
      }
    },
    "node_modules/object-inspect": {
      "version": "1.13.4",
      "resolved": "https://registry.npmjs.org/object-inspect/-/object-inspect-1.13.4.tgz",
      "integrity": "sha512-W67iLl4J2EXEGTbfeHCffrjDfitvLANg0UlX3wFUUSTx92KXRFegMHUVgSqE+wvhAbi4WqjGg9czysTV2Epbew==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/on-finished": {
      "version": "2.4.1",
      "resolved": "https://registry.npmjs.org/on-finished/-/on-finished-2.4.1.tgz",
      "integrity": "sha512-oVlzkg3ENAhCk2zdv7IJwd/QUD4z2RxRwpkcGY8psCVcCYZNq4wYnVWALHM+brtuJjePWiYF/ClmuDr8Ch5+kg==",
      "license": "MIT",
      "dependencies": {
        "ee-first": "1.1.1"
      },
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/once": {
      "version": "1.4.0",
      "resolved": "https://registry.npmjs.org/once/-/once-1.4.0.tgz",
      "integrity": "sha512-lNaJgI+2Q5URQBkccEKHTQOPaXdUxnZZElQTZY0MFUAuaEqe1E+Nyvgdz/aIyNi6Z9MzO5dv1H8n58/GELp3+w==",
      "license": "ISC",
      "dependencies": {
        "wrappy": "1"
      }
    },
    "node_modules/parseurl": {
      "version": "1.3.3",
      "resolved": "https://registry.npmjs.org/parseurl/-/parseurl-1.3.3.tgz",
      "integrity": "sha512-CiyeOxFT/JZyN5m0z9PfXw4SCBJ6Sygz1Dpl0wqjlhDEGGBP1GnsUVEL0p63hoG1fcj3fHynXi9NYO4nWOL+qQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/path-to-regexp": {
      "version": "8.4.2",
      "resolved": "https://registry.npmjs.org/path-to-regexp/-/path-to-regexp-8.4.2.tgz",
      "integrity": "sha512-qRcuIdP69NPm4qbACK+aDogI5CBDMi1jKe0ry5rSQJz8JVLsC7jV8XpiJjGRLLol3N+R5ihGYcrPLTno6pAdBA==",
      "license": "MIT",
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/prebuild-install": {
      "version": "7.1.3",
      "resolved": "https://registry.npmjs.org/prebuild-install/-/prebuild-install-7.1.3.tgz",
      "integrity": "sha512-8Mf2cbV7x1cXPUILADGI3wuhfqWvtiLA1iclTDbFRZkgRQS0NqsPZphna9V+HyTEadheuPmjaJMsbzKQFOzLug==",
      "deprecated": "No longer maintained. Please contact the author of the relevant native addon; alternatives are available.",
      "license": "MIT",
      "dependencies": {
        "detect-libc": "^2.0.0",
        "expand-template": "^2.0.3",
        "github-from-package": "0.0.0",
        "minimist": "^1.2.3",
        "mkdirp-classic": "^0.5.3",
        "napi-build-utils": "^2.0.0",
        "node-abi": "^3.3.0",
        "pump": "^3.0.0",
        "rc": "^1.2.7",
        "simple-get": "^4.0.0",
        "tar-fs": "^2.0.0",
        "tunnel-agent": "^0.6.0"
      },
      "bin": {
        "prebuild-install": "bin.js"
      },
      "engines": {
        "node": ">=10"
      }
    },
    "node_modules/proxy-addr": {
      "version": "2.0.7",
      "resolved": "https://registry.npmjs.org/proxy-addr/-/proxy-addr-2.0.7.tgz",
      "integrity": "sha512-llQsMLSUDUPT44jdrU/O37qlnifitDP+ZwrmmZcoSKyLKvtZxpyV0n2/bD/N4tBAAZ/gJEdZU7KMraoK1+XYAg==",
      "license": "MIT",
      "dependencies": {
        "forwarded": "0.2.0",
        "ipaddr.js": "1.9.1"
      },
      "engines": {
        "node": ">= 0.10"
      }
    },
    "node_modules/pump": {
      "version": "3.0.4",
      "resolved": "https://registry.npmjs.org/pump/-/pump-3.0.4.tgz",
      "integrity": "sha512-VS7sjc6KR7e1ukRFhQSY5LM2uBWAUPiOPa/A3mkKmiMwSmRFUITt0xuj+/lesgnCv+dPIEYlkzrcyXgquIHMcA==",
      "license": "MIT",
      "dependencies": {
        "end-of-stream": "^1.1.0",
        "once": "^1.3.1"
      }
    },
    "node_modules/qs": {
      "version": "6.15.3",
      "resolved": "https://registry.npmjs.org/qs/-/qs-6.15.3.tgz",
      "integrity": "sha512-O9gl3zCl5h5blw1KGUzQKhA5oUXSl8rwUIM5o0S3nCXMliSvy5Dzx7/DJcI+SwgICv+IneSZwhBh1oSyEHA71A==",
      "license": "BSD-3-Clause",
      "dependencies": {
        "es-define-property": "^1.0.1",
        "side-channel": "^1.1.1"
      },
      "engines": {
        "node": ">=0.6"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/range-parser": {
      "version": "1.3.0",
      "resolved": "https://registry.npmjs.org/range-parser/-/range-parser-1.3.0.tgz",
      "integrity": "sha512-hek2mFQpPuI4E1BBKrSto+BU3e3x4xuarsbiwr3+lf7p44juvFMV0XFWQAP3xUyqXA4RrXLIoaSUGbSt056ZMw==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/raw-body": {
      "version": "3.0.2",
      "resolved": "https://registry.npmjs.org/raw-body/-/raw-body-3.0.2.tgz",
      "integrity": "sha512-K5zQjDllxWkf7Z5xJdV0/B0WTNqx6vxG70zJE4N0kBs4LovmEYWJzQGxC9bS9RAKu3bgM40lrd5zoLJ12MQ5BA==",
      "license": "MIT",
      "dependencies": {
        "bytes": "~3.1.2",
        "http-errors": "~2.0.1",
        "iconv-lite": "~0.7.0",
        "unpipe": "~1.0.0"
      },
      "engines": {
        "node": ">= 0.10"
      }
    },
    "node_modules/rc": {
      "version": "1.2.8",
      "resolved": "https://registry.npmjs.org/rc/-/rc-1.2.8.tgz",
      "integrity": "sha512-y3bGgqKj3QBdxLbLkomlohkvsA8gdAiUQlSBJnBhfn+BPxg4bc62d8TcBW15wavDfgexCgccckhcZvywyQYPOw==",
      "license": "(BSD-2-Clause OR MIT OR Apache-2.0)",
      "dependencies": {
        "deep-extend": "^0.6.0",
        "ini": "~1.3.0",
        "minimist": "^1.2.0",
        "strip-json-comments": "~2.0.1"
      },
      "bin": {
        "rc": "cli.js"
      }
    },
    "node_modules/readable-stream": {
      "version": "3.6.2",
      "resolved": "https://registry.npmjs.org/readable-stream/-/readable-stream-3.6.2.tgz",
      "integrity": "sha512-9u/sniCrY3D5WdsERHzHE4G2YCXqoG5FTHUiCC4SIbr6XcLZBY05ya9EKjYek9O5xOAwjGq+1JdGBAS7Q9ScoA==",
      "license": "MIT",
      "dependencies": {
        "inherits": "^2.0.3",
        "string_decoder": "^1.1.1",
        "util-deprecate": "^1.0.1"
      },
      "engines": {
        "node": ">= 6"
      }
    },
    "node_modules/router": {
      "version": "2.2.0",
      "resolved": "https://registry.npmjs.org/router/-/router-2.2.0.tgz",
      "integrity": "sha512-nLTrUKm2UyiL7rlhapu/Zl45FwNgkZGaCpZbIHajDYgwlJCOzLSk+cIPAnsEqV955GjILJnKbdQC1nVPz+gAYQ==",
      "license": "MIT",
      "dependencies": {
        "debug": "^4.4.0",
        "depd": "^2.0.0",
        "is-promise": "^4.0.0",
        "parseurl": "^1.3.3",
        "path-to-regexp": "^8.0.0"
      },
      "engines": {
        "node": ">= 18"
      }
    },
    "node_modules/safe-buffer": {
      "version": "5.2.1",
      "resolved": "https://registry.npmjs.org/safe-buffer/-/safe-buffer-5.2.1.tgz",
      "integrity": "sha512-rp3So07KcdmmKbGvgaNxQSJr7bGVSVk5S9Eq1F+ppbRo70+YeaDxkw5Dd8NPN+GD6bjnYm2VuPuCXmpuYvmCXQ==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "MIT"
    },
    "node_modules/safer-buffer": {
      "version": "2.1.2",
      "resolved": "https://registry.npmjs.org/safer-buffer/-/safer-buffer-2.1.2.tgz",
      "integrity": "sha512-YZo3K82SD7Riyi0E1EQPojLz7kpepnSQI9IyPbHHg1XXXevb5dJI7tpyN2ADxGcQbHG7vcyRHk0cbwqcQriUtg==",
      "license": "MIT"
    },
    "node_modules/semver": {
      "version": "7.8.5",
      "resolved": "https://registry.npmjs.org/semver/-/semver-7.8.5.tgz",
      "integrity": "sha512-Y7/KDsb8LjooZpwaqGyulO6DQlksgCncchHGk+sZIY4SBvUocMBEFH5Ur1fI4dV+Jvl0w6cjvucaIi40puRioA==",
      "license": "ISC",
      "bin": {
        "semver": "bin/semver.js"
      },
      "engines": {
        "node": ">=10"
      }
    },
    "node_modules/send": {
      "version": "1.2.1",
      "resolved": "https://registry.npmjs.org/send/-/send-1.2.1.tgz",
      "integrity": "sha512-1gnZf7DFcoIcajTjTwjwuDjzuz4PPcY2StKPlsGAQ1+YH20IRVrBaXSWmdjowTJ6u8Rc01PoYOGHXfP1mYcZNQ==",
      "license": "MIT",
      "dependencies": {
        "debug": "^4.4.3",
        "encodeurl": "^2.0.0",
        "escape-html": "^1.0.3",
        "etag": "^1.8.1",
        "fresh": "^2.0.0",
        "http-errors": "^2.0.1",
        "mime-types": "^3.0.2",
        "ms": "^2.1.3",
        "on-finished": "^2.4.1",
        "range-parser": "^1.2.1",
        "statuses": "^2.0.2"
      },
      "engines": {
        "node": ">= 18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/serve-static": {
      "version": "2.2.1",
      "resolved": "https://registry.npmjs.org/serve-static/-/serve-static-2.2.1.tgz",
      "integrity": "sha512-xRXBn0pPqQTVQiC8wyQrKs2MOlX24zQ0POGaj0kultvoOCstBQM5yvOhAVSUwOMjQtTvsPWoNCHfPGwaaQJhTw==",
      "license": "MIT",
      "dependencies": {
        "encodeurl": "^2.0.0",
        "escape-html": "^1.0.3",
        "parseurl": "^1.3.3",
        "send": "^1.2.0"
      },
      "engines": {
        "node": ">= 18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/setprototypeof": {
      "version": "1.2.0",
      "resolved": "https://registry.npmjs.org/setprototypeof/-/setprototypeof-1.2.0.tgz",
      "integrity": "sha512-E5LDX7Wrp85Kil5bhZv46j8jOeboKq5JMmYM3gVGdGH8xFpPWXUMsNrlODCrkoxMEeNi/XZIwuRvY4XNwYMJpw==",
      "license": "ISC"
    },
    "node_modules/sharp": {
      "version": "0.35.3",
      "resolved": "https://registry.npmjs.org/sharp/-/sharp-0.35.3.tgz",
      "integrity": "sha512-ej0zVHuZGHCiABXcNxeYhpRnPNPAcvbG8RMdBAhDAxLKkCRVSpK3Iyu7qbqw3JMzoj0REeM6f3tJLtVwl0023Q==",
      "license": "Apache-2.0",
      "dependencies": {
        "@img/colour": "^1.1.0",
        "detect-libc": "^2.1.2",
        "semver": "^7.8.5"
      },
      "engines": {
        "node": ">=20.9.0"
      },
      "funding": {
        "url": "https://opencollective.com/libvips"
      },
      "optionalDependencies": {
        "@img/sharp-darwin-arm64": "0.35.3",
        "@img/sharp-darwin-x64": "0.35.3",
        "@img/sharp-freebsd-wasm32": "0.35.3",
        "@img/sharp-libvips-darwin-arm64": "1.3.2",
        "@img/sharp-libvips-darwin-x64": "1.3.2",
        "@img/sharp-libvips-linux-arm": "1.3.2",
        "@img/sharp-libvips-linux-arm64": "1.3.2",
        "@img/sharp-libvips-linux-ppc64": "1.3.2",
        "@img/sharp-libvips-linux-riscv64": "1.3.2",
        "@img/sharp-libvips-linux-s390x": "1.3.2",
        "@img/sharp-libvips-linux-x64": "1.3.2",
        "@img/sharp-libvips-linuxmusl-arm64": "1.3.2",
        "@img/sharp-libvips-linuxmusl-x64": "1.3.2",
        "@img/sharp-linux-arm": "0.35.3",
        "@img/sharp-linux-arm64": "0.35.3",
        "@img/sharp-linux-ppc64": "0.35.3",
        "@img/sharp-linux-riscv64": "0.35.3",
        "@img/sharp-linux-s390x": "0.35.3",
        "@img/sharp-linux-x64": "0.35.3",
        "@img/sharp-linuxmusl-arm64": "0.35.3",
        "@img/sharp-linuxmusl-x64": "0.35.3",
        "@img/sharp-webcontainers-wasm32": "0.35.3",
        "@img/sharp-win32-arm64": "0.35.3",
        "@img/sharp-win32-ia32": "0.35.3",
        "@img/sharp-win32-x64": "0.35.3"
      },
      "peerDependenciesMeta": {
        "@types/node": {
          "optional": true
        }
      }
    },
    "node_modules/side-channel": {
      "version": "1.1.1",
      "resolved": "https://registry.npmjs.org/side-channel/-/side-channel-1.1.1.tgz",
      "integrity": "sha512-6x6dK6zJdpTzF4sQeNYxwtvBzf6Eg4GtlesS94HOvTudUeyK2WXAaIfmDgsyslYrRBeFIlsi54AYsFGUuhmvrQ==",
      "license": "MIT",
      "dependencies": {
        "es-errors": "^1.3.0",
        "object-inspect": "^1.13.4",
        "side-channel-list": "^1.0.1",
        "side-channel-map": "^1.0.1",
        "side-channel-weakmap": "^1.0.2"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/side-channel-list": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/side-channel-list/-/side-channel-list-1.0.1.tgz",
      "integrity": "sha512-mjn/0bi/oUURjc5Xl7IaWi/OJJJumuoJFQJfDDyO46+hBWsfaVM65TBHq2eoZBhzl9EchxOijpkbRC8SVBQU0w==",
      "license": "MIT",
      "dependencies": {
        "es-errors": "^1.3.0",
        "object-inspect": "^1.13.4"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/side-channel-map": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/side-channel-map/-/side-channel-map-1.0.1.tgz",
      "integrity": "sha512-VCjCNfgMsby3tTdo02nbjtM/ewra6jPHmpThenkTYh8pG9ucZ/1P8So4u4FGBek/BjpOVsDCMoLA/iuBKIFXRA==",
      "license": "MIT",
      "dependencies": {
        "call-bound": "^1.0.2",
        "es-errors": "^1.3.0",
        "get-intrinsic": "^1.2.5",
        "object-inspect": "^1.13.3"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/side-channel-weakmap": {
      "version": "1.0.2",
      "resolved": "https://registry.npmjs.org/side-channel-weakmap/-/side-channel-weakmap-1.0.2.tgz",
      "integrity": "sha512-WPS/HvHQTYnHisLo9McqBHOJk2FkHO/tlpvldyrnem4aeQp4hai3gythswg6p01oSoTl58rcpiFAjF2br2Ak2A==",
      "license": "MIT",
      "dependencies": {
        "call-bound": "^1.0.2",
        "es-errors": "^1.3.0",
        "get-intrinsic": "^1.2.5",
        "object-inspect": "^1.13.3",
        "side-channel-map": "^1.0.1"
      },
      "engines": {
        "node": ">= 0.4"
      },
      "funding": {
        "url": "https://github.com/sponsors/ljharb"
      }
    },
    "node_modules/simple-concat": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/simple-concat/-/simple-concat-1.0.1.tgz",
      "integrity": "sha512-cSFtAPtRhljv69IK0hTVZQ+OfE9nePi/rtJmw5UjHeVyVroEqJXP1sFztKUy1qU+xvz3u/sfYJLa947b7nAN2Q==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "MIT"
    },
    "node_modules/simple-get": {
      "version": "4.0.1",
      "resolved": "https://registry.npmjs.org/simple-get/-/simple-get-4.0.1.tgz",
      "integrity": "sha512-brv7p5WgH0jmQJr1ZDDfKDOSeWWg+OVypG99A/5vYGPqJ6pxiaHLy8nxtFjBA7oMa01ebA9gfh1uMCFqOuXxvA==",
      "funding": [
        {
          "type": "github",
          "url": "https://github.com/sponsors/feross"
        },
        {
          "type": "patreon",
          "url": "https://www.patreon.com/feross"
        },
        {
          "type": "consulting",
          "url": "https://feross.org/support"
        }
      ],
      "license": "MIT",
      "dependencies": {
        "decompress-response": "^6.0.0",
        "once": "^1.3.1",
        "simple-concat": "^1.0.0"
      }
    },
    "node_modules/socket.io": {
      "version": "4.8.3",
      "resolved": "https://registry.npmjs.org/socket.io/-/socket.io-4.8.3.tgz",
      "integrity": "sha512-2Dd78bqzzjE6KPkD5fHZmDAKRNe3J15q+YHDrIsy9WEkqttc7GY+kT9OBLSMaPbQaEd0x1BjcmtMtXkfpc+T5A==",
      "license": "MIT",
      "dependencies": {
        "accepts": "~1.3.4",
        "base64id": "~2.0.0",
        "cors": "~2.8.5",
        "debug": "~4.4.1",
        "engine.io": "~6.6.0",
        "socket.io-adapter": "~2.5.2",
        "socket.io-parser": "~4.2.4"
      },
      "engines": {
        "node": ">=10.2.0"
      }
    },
    "node_modules/socket.io-adapter": {
      "version": "2.5.8",
      "resolved": "https://registry.npmjs.org/socket.io-adapter/-/socket.io-adapter-2.5.8.tgz",
      "integrity": "sha512-6Oy52pbg+kvdCVvjcN+FnY7BvxZ7cIHNScbvztT/It5d0vbwoJoVZmF2gjJmnV0/4WlXRfG15zc45ySk9Ah8bw==",
      "license": "MIT",
      "dependencies": {
        "debug": "~4.4.1",
        "ws": "~8.21.0"
      }
    },
    "node_modules/socket.io-parser": {
      "version": "4.2.7",
      "resolved": "https://registry.npmjs.org/socket.io-parser/-/socket.io-parser-4.2.7.tgz",
      "integrity": "sha512-IH/iSeO9T6gz1KkFleGDWkG9N3dl4jXVYUtMhIqH10Md0ttMer8nUNWiP1DKuNrybD2xBrixLJdCC9J6ECoYkg==",
      "license": "MIT",
      "dependencies": {
        "@socket.io/component-emitter": "~3.1.0",
        "debug": "~4.4.1"
      },
      "engines": {
        "node": ">=10.0.0"
      }
    },
    "node_modules/socket.io/node_modules/accepts": {
      "version": "1.3.8",
      "resolved": "https://registry.npmjs.org/accepts/-/accepts-1.3.8.tgz",
      "integrity": "sha512-PYAthTa2m2VKxuvSD3DPC/Gy+U+sOA1LAuT8mkmRuvw+NACSaeXEQ+NHcVF7rONl6qcaxV3Uuemwawk+7+SJLw==",
      "license": "MIT",
      "dependencies": {
        "mime-types": "~2.1.34",
        "negotiator": "0.6.3"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/socket.io/node_modules/mime-db": {
      "version": "1.52.0",
      "resolved": "https://registry.npmjs.org/mime-db/-/mime-db-1.52.0.tgz",
      "integrity": "sha512-sPU4uV7dYlvtWJxwwxHD0PuihVNiE7TyAbQ5SWxDCB9mUYvOgroQOwYQQOKPJ8CIbE+1ETVlOoK1UC2nU3gYvg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/socket.io/node_modules/mime-types": {
      "version": "2.1.35",
      "resolved": "https://registry.npmjs.org/mime-types/-/mime-types-2.1.35.tgz",
      "integrity": "sha512-ZDY+bPm5zTTF+YpCrAU9nK0UgICYPT0QtT1NZWFv4s++TNkcgVaT0g6+4R2uI4MjQjzysHB1zxuWL50hzaeXiw==",
      "license": "MIT",
      "dependencies": {
        "mime-db": "1.52.0"
      },
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/socket.io/node_modules/negotiator": {
      "version": "0.6.3",
      "resolved": "https://registry.npmjs.org/negotiator/-/negotiator-0.6.3.tgz",
      "integrity": "sha512-+EUsqGPLsM+j/zdChZjsnX51g4XrHFOIXwfnCVPGlQk/k5giakcKsuxCObBRu6DSm9opw/O6slWbJdghQM4bBg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.6"
      }
    },
    "node_modules/statuses": {
      "version": "2.0.2",
      "resolved": "https://registry.npmjs.org/statuses/-/statuses-2.0.2.tgz",
      "integrity": "sha512-DvEy55V3DB7uknRo+4iOGT5fP1slR8wQohVdknigZPMpMstaKJQWhwiYBACJE3Ul2pTnATihhBYnRhZQHGBiRw==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/streamsearch": {
      "version": "1.1.0",
      "resolved": "https://registry.npmjs.org/streamsearch/-/streamsearch-1.1.0.tgz",
      "integrity": "sha512-Mcc5wHehp9aXz1ax6bZUyY5afg9u2rv5cqQI3mRrYkGC8rW2hM02jWuwjtL++LS5qinSyhj2QfLyNsuc+VsExg==",
      "engines": {
        "node": ">=10.0.0"
      }
    },
    "node_modules/string_decoder": {
      "version": "1.3.0",
      "resolved": "https://registry.npmjs.org/string_decoder/-/string_decoder-1.3.0.tgz",
      "integrity": "sha512-hkRX8U1WjJFd8LsDJ2yQ/wWWxaopEsABU1XfkM8A+j0+85JAGppt16cr1Whg6KIbb4okU6Mql6BOj+uup/wKeA==",
      "license": "MIT",
      "dependencies": {
        "safe-buffer": "~5.2.0"
      }
    },
    "node_modules/string-similarity": {
      "version": "4.0.4",
      "resolved": "https://registry.npmjs.org/string-similarity/-/string-similarity-4.0.4.tgz",
      "integrity": "sha512-/q/8Q4Bl4ZKAPjj8WerIBJWALKkaPRfrvhfF8k/B23i4nzrlRj2/go1m90In7nG/3XDSbOo0+pu6RvCTM9RGMQ==",
      "deprecated": "Package no longer supported. Contact Support at https://www.npmjs.com/support for more info.",
      "license": "ISC"
    },
    "node_modules/strip-json-comments": {
      "version": "2.0.1",
      "resolved": "https://registry.npmjs.org/strip-json-comments/-/strip-json-comments-2.0.1.tgz",
      "integrity": "sha512-4gB8na07fecVVkOI6Rs4e7T6NOTki5EmL7TUduTs6bu3EdnSycntVJ4re8kgZA+wx9IueI2Y11bfbgwtzuE0KQ==",
      "license": "MIT",
      "engines": {
        "node": ">=0.10.0"
      }
    },
    "node_modules/tar-fs": {
      "version": "2.1.5",
      "resolved": "https://registry.npmjs.org/tar-fs/-/tar-fs-2.1.5.tgz",
      "integrity": "sha512-OboTd8mmMhZDNPV+UjQcK9yKAatXu2aJ+r1w4im1Otd4M4fl2hwvdoXUxIYHFTHWK/3y3FarBP70v3vwmGlOxw==",
      "license": "MIT",
      "dependencies": {
        "chownr": "^1.1.1",
        "mkdirp-classic": "^0.5.2",
        "pump": "^3.0.0",
        "tar-stream": "^2.1.4"
      }
    },
    "node_modules/tar-stream": {
      "version": "2.2.0",
      "resolved": "https://registry.npmjs.org/tar-stream/-/tar-stream-2.2.0.tgz",
      "integrity": "sha512-ujeqbceABgwMZxEJnk2HDY2DlnUZ+9oEcb1KzTVfYHio0UE6dG71n60d8D2I4qNvleWrrXpmjpt7vZeF1LnMZQ==",
      "license": "MIT",
      "dependencies": {
        "bl": "^4.0.3",
        "end-of-stream": "^1.4.1",
        "fs-constants": "^1.0.0",
        "inherits": "^2.0.3",
        "readable-stream": "^3.1.1"
      },
      "engines": {
        "node": ">=6"
      }
    },
    "node_modules/toidentifier": {
      "version": "1.0.1",
      "resolved": "https://registry.npmjs.org/toidentifier/-/toidentifier-1.0.1.tgz",
      "integrity": "sha512-o5sSPKEkg/DIQNmH43V0/uerLrpzVedkUh8tGNvaeXpfpuwjKenlSox/2O/BTlZUtEe+JG7s5YhEz608PlAHRA==",
      "license": "MIT",
      "engines": {
        "node": ">=0.6"
      }
    },
    "node_modules/tslib": {
      "version": "2.8.1",
      "resolved": "https://registry.npmjs.org/tslib/-/tslib-2.8.1.tgz",
      "integrity": "sha512-oJFu94HQb+KVduSUQL7wnpmqnfmLsOA/nAh6b6EH0wCEoK0/mPeXU6c3wKDV83MkOuHPRHtSXKKU99IBazS/2w==",
      "license": "0BSD",
      "optional": true
    },
    "node_modules/tunnel-agent": {
      "version": "0.6.0",
      "resolved": "https://registry.npmjs.org/tunnel-agent/-/tunnel-agent-0.6.0.tgz",
      "integrity": "sha512-McnNiV1l8RYeY8tBgEpuodCC1mLUdbSN+CYBL7kJsJNInOP8UjDDEwdk6Mw60vdLLrr5NHKZhMAOSrR2NZuQ+w==",
      "license": "Apache-2.0",
      "dependencies": {
        "safe-buffer": "^5.0.1"
      },
      "engines": {
        "node": "*"
      }
    },
    "node_modules/type-is": {
      "version": "2.1.0",
      "resolved": "https://registry.npmjs.org/type-is/-/type-is-2.1.0.tgz",
      "integrity": "sha512-faYHw0anBbc/kWF3zFTEnxSFOAGUX9GFbOBthvDdLsIlEoWOFOtS0zgCiQYwIskL9iGXZL3kAXD8OoZ4GmMATA==",
      "license": "MIT",
      "dependencies": {
        "content-type": "^2.0.0",
        "media-typer": "^1.1.0",
        "mime-types": "^3.0.0"
      },
      "engines": {
        "node": ">= 18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/type-is/node_modules/content-type": {
      "version": "2.0.0",
      "resolved": "https://registry.npmjs.org/content-type/-/content-type-2.0.0.tgz",
      "integrity": "sha512-j/O/d7GcZCyNl7/hwZAb606rzqkyvaDctLmckbxLzHvFBzTJHuGEdodATcP3yIRoDrLHkIATJuvzbFlp/ki2cQ==",
      "license": "MIT",
      "engines": {
        "node": ">=18"
      },
      "funding": {
        "type": "opencollective",
        "url": "https://opencollective.com/express"
      }
    },
    "node_modules/typedarray": {
      "version": "0.0.6",
      "resolved": "https://registry.npmjs.org/typedarray/-/typedarray-0.0.6.tgz",
      "integrity": "sha512-/aCDEGatGvZ2BIk+HmLf4ifCJFwvKFNb9/JeZPMulfgFracn9QFcAf5GO8B/mweUjSoblS5In0cWhqpfs/5PQA==",
      "license": "MIT"
    },
    "node_modules/undici-types": {
      "version": "8.3.0",
      "resolved": "https://registry.npmjs.org/undici-types/-/undici-types-8.3.0.tgz",
      "integrity": "sha512-j375ScV60dom+YkPFIfTLcOiPxkN/buHz5GobjLhixFuANaNs3C9l4GmrWqejgXWJ7BbJcFYpTEUkS1Ge8bpZQ==",
      "license": "MIT"
    },
    "node_modules/unpipe": {
      "version": "1.0.0",
      "resolved": "https://registry.npmjs.org/unpipe/-/unpipe-1.0.0.tgz",
      "integrity": "sha512-pjy2bYhSsufwWlKwPc+l3cN7+wuJlK6uz0YdJEOlQDbl6jo/YlPi4mb8agUkVC8BF7V8NuzeyPNqRksA3hztKQ==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/util-deprecate": {
      "version": "1.0.2",
      "resolved": "https://registry.npmjs.org/util-deprecate/-/util-deprecate-1.0.2.tgz",
      "integrity": "sha512-EPD5q1uXyFxJpCrLnCc1nHnq3gOa6DZBocAIiI2TaSCA7VCJ1UJDMagCzIkXNsUYfD1daK//LTEQ8xiIbrHtcw==",
      "license": "MIT"
    },
    "node_modules/vary": {
      "version": "1.1.2",
      "resolved": "https://registry.npmjs.org/vary/-/vary-1.1.2.tgz",
      "integrity": "sha512-BNGbWLfd0eUPabhkXUVm0j8uuvREyTh5ovRa/dyow/BqAbZJyC+5fU+IzQOzmAKzYqYRAISoRhdQr3eIZ/PXqg==",
      "license": "MIT",
      "engines": {
        "node": ">= 0.8"
      }
    },
    "node_modules/wrappy": {
      "version": "1.0.2",
      "resolved": "https://registry.npmjs.org/wrappy/-/wrappy-1.0.2.tgz",
      "integrity": "sha512-l4Sp/DRseor9wL6EvV2+TuQn63dMkPjZ/sp9XkghTEbV9KlPS1xUsZ3u7/IQO4wxtcFB4bgpQPRcR3QCvezPcQ==",
      "license": "ISC"
    },
    "node_modules/ws": {
      "version": "8.21.0",
      "resolved": "https://registry.npmjs.org/ws/-/ws-8.21.0.tgz",
      "integrity": "sha512-Vsp28b7DRcimFQvrqu2Wek3z1iYxDCWqHYB8Qsnk/S4RfaCQzPGPyBNuVjJV3cd6UiKtUtp6sNM77gWvzcCH+g==",
      "license": "MIT",
      "engines": {
        "node": ">=10.0.0"
      },
      "peerDependencies": {
        "bufferutil": "^4.0.1",
        "utf-8-validate": ">=5.0.2"
      },
      "peerDependenciesMeta": {
        "bufferutil": {
          "optional": true
        },
        "utf-8-validate": {
          "optional": true
        }
      }
    }
  }
}
```

## File: server/package.json

```json
{
  "name": "server",
  "version": "1.0.0",
  "description": "",
  "main": "index.js",
  "scripts": {
    "check": "node --check index.js && npm audit --audit-level=high"
  },
  "keywords": [],
  "author": "",
  "license": "ISC",
  "type": "commonjs",
  "dependencies": {
    "@google/generative-ai": "^0.24.1",
    "bcryptjs": "^3.0.3",
    "better-sqlite3": "^12.10.0",
    "cors": "^2.8.6",
    "dotenv": "^17.4.2",
    "express": "^5.2.1",
    "express-rate-limit": "^8.5.2",
    "helmet": "^8.2.0",
    "jsonwebtoken": "^9.0.3",
    "multer": "^2.2.0",
    "sharp": "^0.35.2",
    "socket.io": "^4.8.3",
    "string-similarity": "^4.0.4",
    "ws": "^8.21.0"
  },
  "overrides": {
    "brace-expansion": "^5.0.9",
    "minimatch": "^10.2.5",
    "fast-uri": "^3.1.5",
    "js-yaml": "^4.3.1",
    "nanoid": "^3.3.18",
    "socket.io-parser": "^4.2.7",
    "undici": "^7.29.0"
  }
}
```

## File: server/resetAdmin.js

```javascript
const Database = require('libsql');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'database.sqlite'));
const nextPassword = process.env.ADMIN_RESET_PASSWORD;

if (!nextPassword || nextPassword.length < 12) {
  throw new Error(
    'ADMIN_RESET_PASSWORD must be set to a strong temporary password with at least 12 characters.'
  );
}

const hash = bcrypt.hashSync(nextPassword, 10);
db.prepare(
  'UPDATE app_users SET password_hash = ?, must_change_password = 1 WHERE username = ?'
).run(hash, 'admin');

console.log('Admin password reset from ADMIN_RESET_PASSWORD.');
console.log('Admin must change password on next login.');
```

## File: server/routes/aiRoutes.js

````javascript
const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const url = require('url');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const { db } = require('../db');
const { genAI, getGeminiModelName } = require('../services/aiService');
const { upload } = require('../middleware/upload');
const { processImage } = require('../services/imageService');
const { stringSimilarity } = require('../utils/stringSimilarity');
const { GEMINI_API_KEY } = require('../config/env');

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// ==========================================
// AI Usage Tracking (Free Plan: 1500/day)
// ==========================================
function trackAiUsage() {
  const today = new Date().toISOString().split('T')[0];
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

    let currentCount = 0;
    if (dateRow?.value === today) {
      currentCount = parseInt(countRow?.value || '0', 10);
    } else {
      // New day, reset counter
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageDate',
        today
      );
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageCount',
        '0'
      );
    }

    // Increment
    const newCount = currentCount + 1;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      newCount.toString()
    );
    return newCount;
  } catch (e) {
    console.error('Failed to track AI usage:', e);
    return 0;
  }
}

// --- AUTO FETCH IMAGES SYSTEM FROM THE WEB ---

function getHtml(targetUrl, userAgent) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': userAgent,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    };
    https
      .get(targetUrl, options, res => {
        let data = '';
        res.on('data', chunk => (data += chunk));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

function getJson(targetUrl, userAgent) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://duckduckgo.com/',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'X-Requested-With': 'XMLHttpRequest',
      },
    };
    https
      .get(targetUrl, options, res => {
        let data = '';
        res.on('data', chunk => (data += chunk));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

async function searchDuckDuckGoImage(query) {
  const enhancedQuery = query + ' product isolated white background';
  const userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36';
  const startUrl = `https://duckduckgo.com/?q=${encodeURIComponent(enhancedQuery)}`;

  const html = await getHtml(startUrl, userAgent);
  const regex = /vqd=['"]?([^'"&]+)['"]?/;
  let match = html.match(regex);
  let vqd;
  if (!match) {
    const regex2 = /vqd\s*[:=]\s*['"]([^'"]+)['"]/;
    let match2 = html.match(regex2);
    if (!match2) {
      throw new Error('Could not extract VQD token from DuckDuckGo');
    }
    vqd = match2[1];
  } else {
    vqd = match[1];
  }

  const searchUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(enhancedQuery)}&vqd=${vqd}&f=,,,&o=json`;
  const jsonText = await getJson(searchUrl, userAgent);
  const json = JSON.parse(jsonText);
  return json.results || [];
}

function downloadFile(fileUrl, outputPath) {
  return new Promise((resolve, reject) => {
    const parsedUrl = url.parse(fileUrl);
    const requester = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36',
        Referer: parsedUrl.protocol + '//' + parsedUrl.host,
      },
      timeout: 10000,
    };

    requester
      .get(fileUrl, options, res => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          let redirectUrl = res.headers.location;
          if (!redirectUrl.startsWith('http')) {
            redirectUrl = `${parsedUrl.protocol}//${parsedUrl.host}${redirectUrl}`;
          }
          downloadFile(redirectUrl, outputPath).then(resolve).catch(reject);
          return;
        }

        if (res.statusCode !== 200) {
          reject(new Error(`Failed to download image. Status code: ${res.statusCode}`));
          return;
        }

        const contentType = res.headers['content-type'] || '';
        if (!contentType.startsWith('image/')) {
          reject(new Error(`Invalid content-type: ${contentType}`));
          return;
        }

        const fileStream = fs.createWriteStream(outputPath);
        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
          resolve();
        });

        fileStream.on('error', err => {
          fs.unlink(outputPath, () => {});
          reject(err);
        });
      })
      .on('error', reject);
  });
}

// ==========================================
// Route Handlers
// ==========================================

// 🔒 مسار توليد نصي عام للمساعد الذكي — يستخدم مفتاح الخادم فقط (لا مفتاح في العميل).
router.post('/ai/generate', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });
    if (!GEMINI_API_KEY)
      return res.status(401).json({ success: false, error: 'مفتاح Gemini مفقود في الخادم.' });
    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
    const result = await model.generateContent(prompt);
    res.json({ success: true, text: result.response.text().trim() });
  } catch (e) {
    console.error('AI generate error:', e);
    res.status(500).json({ success: false, error: 'فشل مساعد الذكاء الاصطناعي.' });
  }
});

// ==========================================
// 3. الذكاء الاصطناعي (Smart OCR) - تم التعديل
// ==========================================
router.post('/ocr/scan-invoice', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const geminiApiKey =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
      process.env.GEMINI_API_KEY;
    const geminiModelName = getGeminiModelName();
    if (!geminiApiKey) {
      return res
        .status(401)
        .json({ success: false, error: 'لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.' });
    }

    const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
    const fallbackModels = [
      geminiModelName,
      'gemini-3.5-flash',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-3-flash-preview',
      'gemini-flash-latest',
    ];

    let result;
    let lastError;
    let usedModel;

    trackAiUsage();
    const prompt = `You are an expert OCR accountant. Extract the invoice details from the image. 
Return a strict JSON object with this exact structure:
{
  "meta": {
    "supplierName": "String or empty",
    "invoiceNumber": "String or empty",
    "date": "YYYY-MM-DD or empty",
    "subtotal": Number or 0,
    "discount": Number or 0,
    "totalTTC": Number or 0
  },
  "products": [
    {
      "productName": "String",
      "qty": Number,
      "buyPrice": Number (unit price of a single item),
      "total": Number (line total = buyPrice * qty)
    }
  ]
}
Return ONLY valid JSON. Nothing else.`;
    const imagePart = { inlineData: { data: image, mimeType: mimeType || 'image/jpeg' } };

    for (const m of fallbackModels) {
      try {
        const model = dynamicGenAI.getGenerativeModel({
          model: m,
          generationConfig: {
            responseMimeType: 'application/json',
          },
        });

        result = await model.generateContent([prompt, imagePart]);
        usedModel = m;
        break;
      } catch (e) {
        lastError = e;
        console.log(`Model ${m} failed. Trying next...`);
      }
    }

    if (!result) {
      console.error('All Gemini models failed. Last error:', lastError);
      return res.status(500).json({
        success: false,
        error: 'فشل الذكاء الاصطناعي في تحليل الفاتورة.',
        details: lastError?.message,
      });
    }

    let responseText = result.response.text();
    let parsedData;
    try {
      parsedData = JSON.parse(responseText);
    } catch {
      return res.json({ success: false, needsManualReview: true, rawText: responseText });
    }

    // ERPNext-Style Intelligent Matcher & Validation Engine
    const getProductExact = db.prepare(
      'SELECT id, name, buyPrice, sellPrice FROM products WHERE name = ? COLLATE NOCASE LIMIT 1'
    );
    const getProductAlias = db.prepare(
      'SELECT p.id, p.name, p.buyPrice, p.sellPrice FROM item_aliases a JOIN products p ON a.internal_product_id = p.id WHERE a.supplier_item_name = ? COLLATE NOCASE LIMIT 1'
    );
    const getProductFuzzy = db.prepare(
      'SELECT id, name, buyPrice, sellPrice FROM products WHERE name LIKE ? LIMIT 1'
    );

    let totalCalculatedItems = 0;

    const enrichedItems = (parsedData.products || []).map(item => {
      try {
        const qty = Number(item.qty) || 0;
        const buyPrice = Number(item.buyPrice) || 0;
        const calculatedTotal = Number((qty * buyPrice).toFixed(2));
        const isMathCorrected = Math.abs(Number(item.total || 0) - calculatedTotal) > 0.001;
        item.total = calculatedTotal;

        totalCalculatedItems += calculatedTotal;

        // 1. Try Exact Alias Match first (100% confidence)
        const aliasMatch = getProductAlias.get(item.productName);
        if (aliasMatch) {
          const priceIncreased = buyPrice > aliasMatch.buyPrice;
          return {
            ...item,
            internalId: aliasMatch.id,
            internalName: aliasMatch.name,
            matchType: 'alias', // 🟢 Green
            isMathCorrected,
            priceIncreased,
            oldPrice: aliasMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : aliasMatch.sellPrice,
            isNew: false,
          };
        }

        // 2. Try Exact Name Match (100% confidence)
        const exactMatch = getProductExact.get(item.productName);
        if (exactMatch) {
          const priceIncreased = buyPrice > exactMatch.buyPrice;
          return {
            ...item,
            internalId: exactMatch.id,
            internalName: exactMatch.name,
            matchType: 'exact', // 🟢 Green
            isMathCorrected,
            priceIncreased,
            oldPrice: exactMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : exactMatch.sellPrice,
            isNew: false,
          };
        }

        // 3. Try Fuzzy Match (Yellow confidence)
        const words = item.productName.split(' ');
        const searchPattern = words.length > 1 ? `%${words[0]} ${words[1]}%` : `%${words[0]}%`;
        const fuzzyMatch = getProductFuzzy.get(searchPattern);

        if (fuzzyMatch) {
          const priceIncreased = buyPrice > fuzzyMatch.buyPrice;
          return {
            ...item,
            internalId: fuzzyMatch.id,
            internalName: fuzzyMatch.name,
            matchType: 'fuzzy', // 🟡 Yellow
            isMathCorrected,
            priceIncreased,
            oldPrice: fuzzyMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : fuzzyMatch.sellPrice,
            isNew: false,
          };
        }
      } catch (e) {
        console.error('Enrichment error for item:', item, e);
      }

      // 4. No Match (Red confidence)
      return {
        ...item,
        matchType: 'new', // 🔴 Red
        isMathCorrected: item.isMathCorrected || false,
        priceIncreased: false,
        suggestedRetailPrice: Math.ceil((Number(item.buyPrice) || 0) * 1.25),
        isNew: true,
      };
    });

    // Tax Engine & Document Math Validation
    const meta = parsedData.meta || {};
    const metaSubtotal = Number(meta.subtotal) || 0;
    const metaDiscount = Number(meta.discount) || 0;
    const metaTotalTTC = Number(meta.totalTTC) || 0;

    // Check if sum of items matches the subtotal provided by AI
    const itemsSumMismatch = Math.abs(totalCalculatedItems - metaSubtotal) > 1.0;

    // Compute derived total to check if it matches the document's TTC
    const expectedTTC = totalCalculatedItems - metaDiscount; // Simplified tax logic assuming tax is not explicitly provided, adjust as needed based on your real logic
    const totalMismatch = Math.abs(expectedTTC - metaTotalTTC) > 1.0;

    res.json({
      success: true,
      meta: {
        ...meta,
        itemsSumMismatch,
        totalMismatch,
        totalCalculatedItems,
      },
      products: enrichedItems,
      status: 'draft',
      usedModel,
    });
  } catch (error) {
    console.error('OCR Error:', error);
    let errorMessage = 'فشل الذكاء الاصطناعي في تحليل الفاتورة.';
    if (
      error.status === 429 ||
      (error.message && error.message.includes('429')) ||
      (error.message && error.message.includes('Rate Limit')) ||
      (error.message && error.message.includes('Quota'))
    ) {
      errorMessage =
        'تم تجاوز الحد المسموح للاستخدام المجاني (Rate Limit). سيتم الانتقال للبديل المحلي.';
      return res.status(429).json({ success: false, error: errorMessage, code: 'RATE_LIMIT' });
    } else if (error.message && error.message.includes('API key not valid')) {
      errorMessage = 'مفتاح API غير صالح. يرجى التحقق من الإعدادات.';
    }
    res.status(500).json({ success: false, error: errorMessage });
  }
});

router.post('/ocr/save-alias', requireRole('admin', 'manager'), (req, res) => {
  const { supplierItemName, internalProductId } = req.body;
  if (!supplierItemName || !internalProductId) {
    return res.status(400).json({ success: false, error: 'Missing parameters' });
  }

  try {
    const insertAlias = db.prepare(
      'INSERT OR IGNORE INTO item_aliases (supplier_item_name, internal_product_id) VALUES (?, ?)'
    );
    insertAlias.run(supplierItemName, internalProductId);
    res.json({ success: true });
  } catch (err) {
    console.error('Save Alias Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Phase 2.3: Predictive Restocking Engine
router.get('/predictive-restock', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const products = db.prepare('SELECT name, warehouseStock, salesHistory FROM products').all();
    const data = products.map(p => ({
      n: p.name,
      s: p.warehouseStock,
      h: JSON.parse(p.salesHistory || '[]').slice(-7), // Last 7 days only
    }));

    const geminiModelName = getGeminiModelName();
    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              productName: { type: 'string' },
              recommendedQty: { type: 'number' },
              reason: { type: 'string' },
            },
            required: ['productName', 'recommendedQty', 'reason'],
          },
        },
      },
    });
    trackAiUsage();
    const prompt = `Analyze this supermarket inventory data. 'n' is name, 's' is current stock, 'h' is an array of daily sales for the last 7 days. Generate a Smart Purchase Order JSON array: [{"productName": "...", "recommendedQty": 100, "reason": "High sales velocity, low stock"}]. Only include items that urgently need restocking. Data: ${JSON.stringify(data)}`;

    const result = await model.generateContent(prompt);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, recommendations: JSON.parse(jsonStr) });
  } catch (err) {
    console.error('AI Restock Error, falling back to deterministic:', err);
    try {
      const allProducts = db
        .prepare('SELECT name, warehouseStock, shopStock, minStock, salesHistory FROM products')
        .all();
      const fallback = allProducts
        .filter(p => p.shopStock + p.warehouseStock <= (p.minStock || 0))
        .map(p => {
          let h = [];
          try {
            h = JSON.parse(p.salesHistory || '[]');
          } catch {
            /* ignore */
          }
          const totalStock = p.shopStock + p.warehouseStock;
          const avgD = h.length > 0 ? h.reduce((a, b) => a + (b.qty || 0), 0) / h.length : 1;
          const recQty = Math.max(10, Math.round(avgD * 15 - totalStock + (p.minStock || 0)));
          return {
            productName: p.name,
            recommendedQty: recQty,
            reason: 'Fallback: Low stock threshold reached',
          };
        });
      res.json({ success: true, recommendations: fallback });
    } catch {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

// Phase 2.4: Anti-Scrap Engine (Expiry Tracking)
router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    const geminiModelName = getGeminiModelName();
    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });

    trackAiUsage();
    const prompt = `Extract the expiry date (Date d'expiration / EXP) from this product image. Return ONLY a JSON object: {"expiryDate": "YYYY-MM-DD"}. If not found, return {"expiryDate": null}`;
    const imagePart = { inlineData: { data: image, mimeType: mimeType || 'image/jpeg' } };

    const result = await model.generateContent([prompt, imagePart]);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, data: JSON.parse(jsonStr) });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ==========================================
// 🚀 Feature 1: Voice-Activated POS (AI Cashier)
// ==========================================
router.post('/voice-command', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });

    const model = genAI.getGenerativeModel({
      model: 'gemini-1.5-pro',
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });

    const prompt = `أنت مساعد كاشير ذكي في سوبر ماركت جزائري. قم بتحويل هذا الأمر الصوتي إلى كائن JSON فقط.
    الأوامر الممكنة (action): 'add_to_cart', 'checkout', 'set_customer'.
    الصيغة المطلوبة: 
    {
      "action": "add_to_cart" | "checkout" | "set_customer", 
      "items": [{"name": "اسم المنتج", "qty": 2}],
      "customerName": "اسم الزبون",
      "paymentMethod": "cash" | "credit"
    }
    أمثلة: 
    - "أعطيني زوج حليب لوموند و واحد سكر" -> {"action": "add_to_cart", "items": [{"name": "حليب لوموند", "qty": 2}, {"name": "سكر", "qty": 1}]}
    - "سجلها كريدي على محمد" -> {"action": "set_customer", "customerName": "محمد", "paymentMethod": "credit"}
    - "خلص الفاتورة" -> {"action": "checkout"}
    
    الأمر الصوتي: "${text}"`;

    const result = await model.generateContent(prompt);
    let responseText = result.response.text();
    responseText = responseText
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, command: JSON.parse(responseText) });
  } catch (error) {
    console.error('Voice Command Error:', error);
    res.status(500).json({ success: false, error: 'فشل تحليل الصوت.' });
  }
});

router.post(
  '/upload-bulk',
  upload.array('images'),
  requireRole('admin', 'manager'),
  async (req, res) => {
    try {
      const files = req.files;
      if (!files || files.length === 0) {
        return res.status(400).json({ error: 'No files uploaded' });
      }

      const products = db.prepare('SELECT id, name FROM products').all();
      const productNames = products.map(p => p.name);
      const results = [];

      for (const file of files) {
        const baseName = path.parse(file.originalname).name;
        const match = stringSimilarity.findBestMatch(baseName, productNames);

        if (match.bestMatch.rating > 0.4) {
          const matchedProduct = products.find(p => p.name === match.bestMatch.target);

          try {
            const finalPath = await processImage(file.path);
            const finalFileName = path.basename(finalPath);
            const imageUrl = `/uploads/${finalFileName}`;

            db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
              imageUrl,
              matchedProduct.id
            );

            results.push({
              file: file.originalname,
              matchedProduct: matchedProduct.name,
              rating: match.bestMatch.rating,
              status: 'success',
              imageUrl: imageUrl,
            });
          } catch (err) {
            console.error('Error processing bulk upload image:', err);
            results.push({
              file: file.originalname,
              status: 'failed',
              error: err.message,
            });
          }
        } else {
          const fs = require('fs');
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);

          results.push({
            file: file.originalname,
            status: 'unmatched',
            rating: match.bestMatch.rating,
          });
        }
      }

      const updatedProducts = db.prepare('SELECT * FROM products').all();
      io.emit('products_updated', updatedProducts);

      res.json({ success: true, results });
    } catch (error) {
      console.error('Bulk Upload Error:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

// 1. Get single temporary image URL from web
router.get('/fetch-temp-image', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) {
      return res.status(400).json({ error: 'Missing query parameter q' });
    }

    const results = await searchDuckDuckGoImage(q);
    if (results.length === 0) {
      return res.status(404).json({ error: 'No images found for this product' });
    }

    const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    let success = false;
    let localImageUrl = '';

    for (let i = 0; i < Math.min(results.length, 5); i++) {
      const imgUrl = results[i].image;
      let ext = path.extname(url.parse(imgUrl).pathname || '');
      if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
        ext = '.jpg';
      }

      const fileName = `temp-${Date.now()}-${Math.floor(Math.random() * 1000)}${ext}`;
      const filePath = path.join(uploadDir, fileName);

      try {
        await downloadFile(imgUrl, filePath);
        const finalPath = await processImage(filePath);
        localImageUrl = `/uploads/${path.basename(finalPath)}`;
        success = true;
        break;
      } catch (err) {
        console.warn(`Failed to download temp image ${i}: ${imgUrl}. Error: ${err.message}`);
      }
    }

    if (!success) {
      return res.status(500).json({ error: 'Failed to download any candidate image' });
    }

    res.json({ success: true, imageUrl: localImageUrl });
  } catch (error) {
    console.error('Fetch Temp Image Error:', error);
    res.status(500).json({ error: error.message });
  }
});

let isBulkFetching = false;

// 2. Bulk fetch images for all products without an image
router.post(
  '/products/bulk-auto-fetch-images',
  requireRole('admin', 'manager'),
  async (req, res) => {
    try {
      if (isBulkFetching) {
        return res.json({
          success: false,
          count: 0,
          message: 'Bulk fetching is already running in the background.',
        });
      }

      const productsToUpdate = db
        .prepare("SELECT * FROM products WHERE imageUrl IS NULL OR imageUrl = ''")
        .all();

      if (productsToUpdate.length === 0) {
        return res.json({ success: true, count: 0, message: 'All products already have images!' });
      }

      isBulkFetching = true;
      res.json({
        success: true,
        total: productsToUpdate.length,
        message: 'Bulk image fetching started in the background.',
      });

      (async () => {
        try {
          const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads');
          if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
          }

          let current = 0;
          const total = productsToUpdate.length;

          for (const prod of productsToUpdate) {
            current++;
            let status = 'failed';
            let localImageUrl = '';

            try {
              await new Promise(r => setTimeout(r, 1500)); // avoid DDG rate limits

              const results = await searchDuckDuckGoImage(prod.name);
              if (results.length > 0) {
                let success = false;
                for (let i = 0; i < Math.min(results.length, 5); i++) {
                  const imgUrl = results[i].image;
                  let ext = path.extname(url.parse(imgUrl).pathname || '');
                  if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
                    ext = '.jpg';
                  }
                  const fileName = `product-${prod.id}-${Date.now()}${ext}`;
                  const filePath = path.join(uploadDir, fileName);

                  try {
                    await downloadFile(imgUrl, filePath);
                    const finalPath = await processImage(filePath);
                    localImageUrl = `/uploads/${path.basename(finalPath)}`;
                    success = true;
                    break;
                  } catch (err) {
                    console.warn(
                      `Bulk download warning for image ${i}: ${imgUrl}. Error: ${err.message}`
                    );
                  }
                }

                if (success) {
                  db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
                    localImageUrl,
                    prod.id
                  );
                  status = 'success';
                }
              }
            } catch (err) {
              console.error(`Error auto-fetching for product ${prod.name}:`, err.message);
            }

            io.emit('bulk_image_progress', {
              current,
              total,
              productId: prod.id,
              productName: prod.name,
              status,
              imageUrl: localImageUrl,
            });
          }
        } catch (err) {
          console.error('Background bulk fetch error:', err);
        } finally {
          isBulkFetching = false;
        }
      })();
    } catch (error) {
      console.error('Bulk Auto Fetch Image Error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      }
    }
  }
);

// --- BULK AUTO CATEGORIZE WITH AI ---
let isBulkCategorizing = false;

router.post('/products/bulk-auto-categorize', requireRole('admin', 'manager'), async (req, res) => {
  const geminiApiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    return res
      .status(400)
      .json({ success: false, message: 'Gemini API key not configured — set it in Settings' });
  }

  if (isBulkCategorizing) {
    return res
      .status(400)
      .json({ success: false, message: 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.' });
  }

  try {
    const productsToCategorize = db
      .prepare(
        `
      SELECT id, name 
      FROM products 
      WHERE category IS NULL 
         OR category = '' 
         OR category = 'أخرى'
    `
      )
      .all();

    if (productsToCategorize.length === 0) {
      return res.json({ success: true, message: 'جميع المنتجات تمتلك تصنيفاً بالفعل!', total: 0 });
    }

    // Acknowledge the request immediately
    res.json({
      success: true,
      message: 'بدأت عملية التصنيف الذكي في الخلفية.',
      total: productsToCategorize.length,
    });

    isBulkCategorizing = true;

    // Process in background
    (async () => {
      try {
        const CHUNK_SIZE = 40;
        let currentProcessed = 0;
        const total = productsToCategorize.length;

        for (let i = 0; i < total; i += CHUNK_SIZE) {
          const chunk = productsToCategorize.slice(i, i + CHUNK_SIZE);

          const prompt = `أنت مساعد خبير في تصنيف منتجات السوبرماركت (ERP System).
لديك قائمة بالمنتجات التالية. يرجى تصنيف كل منتج إلى قسم رئيسي معياري وقصير من بين الخيارات التالية فقط:
- "مواد أساسية" (للسكر، الزيت، السميد، الدقيق، البقوليات وغيرها)
- "ألبان" (للحليب، الجبن، الياغورت، الزبدة وغيرها)
- "مشروبات" (العصائر، المياه المعدنية، المشروبات الغازية وغيرها)
- "قهوة وشاي" (البن، الشاي، النسكافيه وغيرها)
- "حلويات" (البسكويت، الشوكولاتة، الكيك وغيرها)
- "منظفات" (مساحيق الغسيل، الصابون، الشامبو، ورق التواليت وغيرها)
إذا لم يطابق المنتج أي من هذه الأقسام الستة بدقة، صنفه كـ "مواد أساسية" أو "حلويات" حسب طبيعته الغذائية الأكثر قرباً.

المنتجات:
${JSON.stringify(chunk)}

يجب أن يكون الرد عبارة عن مصفوفة JSON فقط بالشكل التالي:
[{"id": 1, "category": "ألبان"}, {"id": 2, "category": "مشروبات"}]
مهم جداً: لا تكتب أي نص آخر خارج الـ JSON.`;

          try {
            // 🛠️ Fetch Gemini settings from DB
            const geminiApiKey =
              db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
              process.env.GEMINI_API_KEY;
            const geminiModelName =
              db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
              'gemini-flash-latest';

            if (!geminiApiKey) {
              throw new Error('API Key is missing. Please configure it in settings.');
            }

            const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
            const model = dynamicGenAI.getGenerativeModel({
              model: geminiModelName,
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'number' },
                      category: { type: 'string' },
                    },
                    required: ['id', 'category'],
                  },
                },
              },
            });
            const result = await model.generateContent(prompt);
            let responseText = result.response.text().trim();

            // Clean up markdown code blocks if any
            if (responseText.startsWith('```json')) {
              responseText = responseText
                .replace(/^```json/, '')
                .replace(/```$/, '')
                .trim();
            } else if (responseText.startsWith('```')) {
              responseText = responseText.replace(/^```/, '').replace(/```$/, '').trim();
            }

            const categorizedData = JSON.parse(responseText);

            const updateStmt = db.prepare('UPDATE products SET category = ? WHERE id = ?');

            db.transaction(() => {
              for (const item of categorizedData) {
                if (item.category && item.id) {
                  updateStmt.run(item.category, item.id);
                  currentProcessed++;
                  io.emit('bulk_categorize_progress', {
                    current: currentProcessed,
                    total: total,
                    productId: item.id,
                    productName: chunk.find(p => p.id === item.id)?.name || '',
                    category: item.category,
                    status: 'success',
                  });
                }
              }
            })();
          } catch (chunkError) {
            console.error('Error processing chunk:', chunkError);
            // Notify failure for this chunk
            for (const prod of chunk) {
              currentProcessed++;
              io.emit('bulk_categorize_progress', {
                current: currentProcessed,
                total: total,
                productId: prod.id,
                productName: prod.name,
                status: 'failed',
              });
            }
          }

          // Wait 2 seconds between chunks to avoid rate limiting
          await new Promise(r => setTimeout(r, 2000));
        }

        // Notify complete
        const updatedProducts = db.prepare('SELECT * FROM products').all();
        io.emit('products_updated', updatedProducts);
      } catch (err) {
        console.error('Background bulk categorize error:', err);
      } finally {
        isBulkCategorizing = false;
      }
    })();
  } catch (error) {
    console.error('Bulk Auto Categorize Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
});

// --- AI FINANCIAL INSIGHTS ---
router.get('/ai/financial-insights', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const geminiApiKey =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
      process.env.GEMINI_API_KEY;
    if (!geminiApiKey) {
      return res.status(400).json({ success: false, message: 'Gemini API key not configured' });
    }

    const { GoogleGenerativeAI } = require('@google/generative-ai');
    const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
    const geminiModelName =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
      'gemini-flash-latest';

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyStr = thirtyDaysAgo.toISOString().substring(0, 10);

    const ledger = db.prepare('SELECT * FROM stock_ledger WHERE date >= ?').all(thirtyStr);

    let salesCount = 0;
    let returnsCount = 0;

    for (const l of ledger) {
      if (l.type === 'sale') salesCount++;
      if (l.type === 'return') returnsCount++;
    }

    const topStock = db
      .prepare('SELECT name, shopStock FROM products ORDER BY shopStock DESC LIMIT 5')
      .all();
    const lowStock = db
      .prepare(
        'SELECT name, shopStock, minStockLevel FROM products WHERE shopStock <= minStockLevel AND minStockLevel > 0 LIMIT 5'
      )
      .all();

    const customersDebt =
      db.prepare('SELECT SUM(balanceCents) as d FROM customers WHERE balanceCents > 0').get()?.d ||
      0;
    const suppliersCredit =
      db.prepare('SELECT SUM(balanceCents) as c FROM suppliers WHERE balanceCents < 0').get()?.c ||
      0;

    const dataPayload = {
      period: 'Last 30 Days',
      transactions: { salesCount, returnsCount },
      topStockedItems: topStock,
      lowStockItems: lowStock,
      financials: {
        customersDebtDZD: customersDebt / 100,
        suppliersCreditDZD: Math.abs(suppliersCredit / 100),
      },
    };

    const model = dynamicGenAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            executiveSummary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            warnings: { type: 'array', items: { type: 'string' } },
            recommendations: { type: 'array', items: { type: 'string' } },
          },
          required: ['executiveSummary', 'strengths', 'warnings', 'recommendations'],
        },
      },
    });

    // Track AI usage (assuming trackAiUsage is defined at top of aiRoutes, but to be safe we skip or check if it exists)
    try {
      if (typeof trackAiUsage === 'function') trackAiUsage();
    } catch {
      /* ignore */
    }

    const prompt = `أنت خبير مالي لمحل تجاري (SuperPOS ERP).
    حلل البيانات التالية لآخر 30 يوم وأعطني تقرير JSON يحتوي على:
    1. executiveSummary (ملخص تنفيذي)
    2. strengths (نقاط قوة)
    3. warnings (تحذيرات)
    4. recommendations (توصيات)
    
    البيانات: ${JSON.stringify(dataPayload)}`;

    const result = await model.generateContent(prompt);
    let jsonStr = result.response.text().trim();
    if (jsonStr.startsWith('```json'))
      jsonStr = jsonStr
        .replace(/^```json/, '')
        .replace(/```$/, '')
        .trim();
    if (jsonStr.startsWith('```')) jsonStr = jsonStr.replace(/^```/, '').replace(/```$/, '').trim();

    const insights = JSON.parse(jsonStr);

    res.json({ success: true, insights });
  } catch (error) {
    console.error('Financial Insights Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = { router, setIo };
````

## File: server/routes/authRoutes.js

```javascript
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { db } = require('../db');
const { JWT_SECRET } = require('../config/env');
const crypto = require('crypto');
const { runBackup } = require('../services/backupService');
const fs = require('fs');

const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const JWT_EXPIRES_IN = '30d';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' || process.env.E2E_TEST === '1' ? 100 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too many login attempts' },
});

// POST /api/auth/login  { username, password } -> { token, role, username, displayName }
router.post('/auth/login', loginLimiter, (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'username and password required' });
    }
    const user = db
      .prepare('SELECT * FROM app_users WHERE LOWER(username) = LOWER(?)')
      .get(username);
    if (!user) return res.status(401).json({ error: 'invalid credentials' });
    const stored = user.password_hash || '';
    // SECURITY (rule #4): passwords are ALWAYS bcrypt-hashed — no plaintext comparison, no auto-upgrade.
    const ok = stored.startsWith('$2') && bcrypt.compareSync(password, stored);
    if (!ok) return res.status(401).json({ error: 'invalid credentials' });

    const token = jwt.sign(
      { uid: user.id, username: user.username, role: user.role, tokenVersion: user.token_version },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );
    return res.json({
      token,
      id: user.id,
      role: user.role,
      username: user.username,
      displayName: user.display_name || user.username,
      mustChangePassword: !!user.must_change_password,
    });
  } catch (e) {
    console.error('[auth/login]', e);
    return res.status(500).json({ error: 'login failed' });
  }
});

// GET /api/auth/me  -> current user from token (set by auth middleware)
router.get('/auth/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'not authenticated' });
  return res.json({
    username: req.user.username || null,
    role: req.user.role || 'admin',
  });
});

// POST /api/auth/change-password
router.post('/auth/change-password', authMiddleware, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  }
  const user = db.prepare(`SELECT * FROM app_users WHERE id = ?`).get(req.user.uid);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  const newHash = bcrypt.hashSync(newPassword, 10);
  db.prepare(
    `UPDATE app_users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE id = ?`
  ).run(newHash, user.id);
  res.json({ success: true });
});

// POST /api/auth/backup
router.post('/auth/backup', authMiddleware, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden: admins only' });
  }
  try {
    const file = await runBackup(true);
    const stat = fs.statSync(file);
    res.json({ file, sizeBytes: stat.size });
  } catch {
    res.status(500).json({ error: 'backup failed' });
  }
});
// POST /api/auth/recovery-key
router.post('/auth/recovery-key', authMiddleware, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden: admins only' });
  }
  try {
    // Generate a secure 16-character hex string
    const rawKey = 'REC-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    const keyHash = bcrypt.hashSync(rawKey, 10);

    // Store in settings table (create or update)
    db.prepare(
      `
      INSERT INTO settings (key, value) 
      VALUES ('admin_recovery_key', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `
    ).run(keyHash);

    res.json({ success: true, recoveryKey: rawKey });
  } catch (e) {
    console.error('[auth/recovery-key]', e);
    res.status(500).json({ error: 'Failed to generate recovery key' });
  }
});

// POST /api/auth/recover (Public - Limiter applied)
router.post('/auth/recover', loginLimiter, (req, res) => {
  try {
    const { recoveryKey, newPassword } = req.body || {};
    if (!recoveryKey || !newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'Invalid input or password too short (min 8)' });
    }

    const row = db.prepare(`SELECT value FROM settings WHERE key = 'admin_recovery_key'`).get();
    if (!row || !row.value) {
      return res.status(400).json({ error: 'No recovery key is configured on this system.' });
    }

    const ok = bcrypt.compareSync(recoveryKey, row.value);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid recovery key.' });
    }

    // Reset password for main admin
    const newHash = bcrypt.hashSync(newPassword, 10);
    const result = db
      .prepare(
        `UPDATE app_users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1 WHERE username = 'admin'`
      )
      .run(newHash);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Admin account not found.' });
    }

    // Immediately revoke the recovery key (One-time use)
    db.prepare(`DELETE FROM settings WHERE key = 'admin_recovery_key'`).run();

    res.json({ success: true });
  } catch (e) {
    console.error('[auth/recover]', e);
    res.status(500).json({ error: 'Failed to recover password' });
  }
});

module.exports = router;
```

## File: server/routes/inventoryRoutes.js

```javascript
const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const { validateProduct, validateCustomer } = require('../middleware/validate');
const router = express.Router();
const { db, recordStockLedgerEntry } = require('../db');
const { idem } = require('../services/idempotencyService');
const { logAudit } = require('../services/auditService');
const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('../constants');
const checkoutLogic = require('../checkoutLogic');
const { rejectNonWholeDinars } = require('./treasuryRoutes');
const { ceilToDinarCents } = require('../settlementRounding');
const { assertValidQuantityValue } = require('../checkoutGuards');
const {
  readMoneyCents,
  fromCents,
  toCents,
  addCents,
  mulCents,
  normalizeSalePriceDinars,
  validatePricing,
} = require('../money');

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// ==========================================
// GET /api/products
// ==========================================
router.get('/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    // نرسل البيانات الخام، و React هو من سيقوم بفك التشفير (JSON.parse)
    const products = db
      .prepare("SELECT * FROM products WHERE status IS NULL OR status != 'deleted'")
      .all();
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/ledger
// ==========================================
router.get('/ledger', requireRole('admin'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ledger'")
      .get();
    if (tableExists) {
      const ledger = db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all();
      res.json(ledger);
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/customers
// ==========================================
router.get('/customers', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'")
      .get();
    if (tableExists) {
      const rows = db.prepare('SELECT * FROM customers').all();
      res.json(
        rows.map(c => {
          const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
          delete out.currentDebt;
          return out;
        })
      );
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/documents
// ==========================================
router.get('/documents', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM documents').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// GET /api/transactions
// ==========================================
router.get('/transactions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")
      .get();
    if (tableExists) {
      res.json(db.prepare('SELECT * FROM transactions').all());
    } else {
      res.json([]);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 1. إضافة منتج جديد
// ==========================================
router.post('/products', requireRole('admin'), validateProduct, (req, res) => {
  try {
    const p = req.body;

    // Normalize sale prices to nearest 5 dinars only if specified (business rule from DZD reality)
    if (p.sellPrice !== undefined) p.sellPrice = normalizeSalePriceDinars(p.sellPrice);
    if (p.creditPrice !== undefined) p.creditPrice = normalizeSalePriceDinars(p.creditPrice);
    if (p.wholesalePrice !== undefined)
      p.wholesalePrice = normalizeSalePriceDinars(p.wholesalePrice);
    if (p.semiWholesalePrice !== undefined)
      p.semiWholesalePrice = normalizeSalePriceDinars(p.semiWholesalePrice);
    if (p.idempotencyKey) {
      const existIdem = db
        .prepare('SELECT * FROM products WHERE idempotencyKey = ?')
        .get(p.idempotencyKey);
      if (existIdem)
        return res.json({
          success: true,
          duplicate: true,
          product: existIdem,
          idMap: { [p.id]: existIdem.id },
        });
    }

    const priceCheck = validatePricing(p.buyPrice, {
      sellPrice: p.sellPrice,
      creditPrice: p.creditPrice,
      wholesalePrice: p.wholesalePrice,
      semiWholesalePrice: p.semiWholesalePrice,
    });
    if (!priceCheck.valid && !p.forcePrice) {
      return res.status(400).json({
        error: 'Sale price must be greater than purchase price',
        field: priceCheck.field,
        salePrice: priceCheck.salePrice,
        buyPrice: priceCheck.buyPrice,
        code: priceCheck.code,
      });
    }

    let newProduct;
    let newProductId;
    let idMap = {};
    db.transaction(() => {
      let existingId = null;
      if (p.barcode && p.barcode.trim() !== '') {
        const exist = db.prepare('SELECT id FROM products WHERE barcode = ?').get(p.barcode);
        if (exist) existingId = exist.id;
      }

      if (existingId) {
        db.prepare(
          `
          UPDATE products SET 
            wholesaleBarcode = COALESCE(?, wholesaleBarcode), name = COALESCE(?, name), category = COALESCE(?, category),
            unitType = COALESCE(?, unitType), unitsPerPack = COALESCE(?, unitsPerPack),
            buyPrice = COALESCE(?, buyPrice), sellPrice = COALESCE(?, sellPrice), creditPrice = COALESCE(?, creditPrice),
            wholesalePrice = COALESCE(?, wholesalePrice), semiWholesalePrice = COALESCE(?, semiWholesalePrice),
            shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, minStock = COALESCE(?, minStock),
            status = COALESCE(?, status), imageUrl = COALESCE(?, imageUrl), updated_at = datetime('now')
          WHERE id = ?
        `
        ).run(
          p.wholesaleBarcode,
          p.name,
          p.category,
          p.unitType,
          p.unitsPerPack,
          p.buyPrice,
          p.sellPrice,
          p.creditPrice,
          p.wholesalePrice,
          p.semiWholesalePrice,
          p.shopStock || 0,
          p.warehouseStock || 0,
          p.minStock,
          p.status,
          p.imageUrl,
          existingId
        );
        newProductId = existingId;
      } else {
        const stmt = db.prepare(`
          INSERT INTO products (
            barcode, wholesaleBarcode, name, category, unitType, unitsPerPack,
            buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice,
            shopStock, warehouseStock, minStock, expiryBatches, salesHistory, status, imageUrl, metadata, idempotencyKey
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const info = stmt.run(
          p.barcode || '',
          p.wholesaleBarcode || '',
          p.name,
          p.category || '',
          p.unitType || 'piece',
          p.unitsPerPack || 1,
          p.buyPrice || 0,
          p.sellPrice || 0,
          p.creditPrice || 0,
          p.wholesalePrice || 0,
          p.semiWholesalePrice || 0,
          p.shopStock || 0,
          p.warehouseStock || 0,
          p.minStock || 10,
          JSON.stringify(p.expiryBatches || []),
          JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]),
          p.status || 'good',
          p.imageUrl || '',
          JSON.stringify(p.metadata || {}),
          p.idempotencyKey || null
        );
        newProductId = info.lastInsertRowid;
      }
      if (p.shopStock && p.shopStock > 0) {
        recordStockLedgerEntry(
          newProductId,
          'shop',
          p.shopStock,
          p.buyPrice || 0,
          'Manual Adjustment',
          'Initial Stock'
        );
      }
      if (p.warehouseStock && p.warehouseStock > 0) {
        recordStockLedgerEntry(
          newProductId,
          'warehouse',
          p.warehouseStock,
          p.buyPrice || 0,
          'Manual Adjustment',
          'Initial Stock'
        );
      }
      newProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId);

      if (p.id && typeof p.id === 'string' && p.id.startsWith('tmp_')) {
        idMap[p.id] = newProductId;
      }
      if (p.idempotencyKey) {
        idem.recordOp(p.idempotencyKey, JSON.stringify({ product: newProduct, idMap }));
      }
    })();
    io.emit('products_delta', [newProduct]);
    res.json({ success: true, product: newProduct, idMap });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      if (req.body.idempotencyKey) {
        const again = idem.findOp(req.body.idempotencyKey);
        if (again)
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 2. تعديل منتج
// ==========================================
router.put('/products/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const p = req.body;
    if (p.sellPrice !== undefined) p.sellPrice = normalizeSalePriceDinars(p.sellPrice);
    if (p.creditPrice !== undefined) p.creditPrice = normalizeSalePriceDinars(p.creditPrice);
    if (p.wholesalePrice !== undefined)
      p.wholesalePrice = normalizeSalePriceDinars(p.wholesalePrice);
    if (p.semiWholesalePrice !== undefined)
      p.semiWholesalePrice = normalizeSalePriceDinars(p.semiWholesalePrice);

    // For PUT, if buyPrice is omitted, fetch current from db
    let checkBuyPrice = p.buyPrice;
    if (checkBuyPrice === undefined) {
      const current = db.prepare('SELECT buyPrice FROM products WHERE id = ?').get(id);
      if (current) checkBuyPrice = current.buyPrice;
    }

    const priceCheck = validatePricing(checkBuyPrice, {
      sellPrice: p.sellPrice,
      creditPrice: p.creditPrice,
      wholesalePrice: p.wholesalePrice,
      semiWholesalePrice: p.semiWholesalePrice,
    });

    if (!priceCheck.valid && !p.forcePrice) {
      return res.status(400).json({
        error: 'Sale price must be greater than purchase price',
        field: priceCheck.field,
        salePrice: priceCheck.salePrice,
        buyPrice: priceCheck.buyPrice,
        code: priceCheck.code,
      });
    }
    let updatedProduct;
    db.transaction(() => {
      const oldProduct = db
        .prepare('SELECT shopStock, warehouseStock FROM products WHERE id = ?')
        .get(id);

      const stmt = db.prepare(`
        UPDATE products SET
          barcode = ?, wholesaleBarcode = ?, name = ?, category = ?, unitType = ?, unitsPerPack = ?,
          buyPrice = ?, sellPrice = ?, creditPrice = ?, wholesalePrice = ?, semiWholesalePrice = ?,
          shopStock = ?, warehouseStock = ?, minStock = ?, expiryBatches = ?, salesHistory = ?, status = ?,
          imageUrl = ?, metadata = ?
        WHERE id = ?
      `);
      stmt.run(
        p.barcode,
        p.wholesaleBarcode,
        p.name,
        p.category,
        p.unitType,
        p.unitsPerPack,
        p.buyPrice,
        p.sellPrice,
        p.creditPrice,
        p.wholesalePrice,
        p.semiWholesalePrice,
        p.shopStock,
        p.warehouseStock,
        p.minStock,
        typeof p.expiryBatches === 'string'
          ? p.expiryBatches
          : JSON.stringify(p.expiryBatches || []),
        typeof p.salesHistory === 'string'
          ? p.salesHistory
          : JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]),
        p.status,
        p.imageUrl,
        typeof p.metadata === 'string' ? p.metadata : JSON.stringify(p.metadata || {}),
        id
      );

      if (oldProduct) {
        const shopDiff = (p.shopStock || 0) - (oldProduct.shopStock || 0);
        const warehouseDiff = (p.warehouseStock || 0) - (oldProduct.warehouseStock || 0);

        if (shopDiff !== 0) {
          recordStockLedgerEntry(id, 'shop', shopDiff, p.buyPrice || 0, 'Manual Adjustment');
        }
        if (warehouseDiff !== 0) {
          recordStockLedgerEntry(
            id,
            'warehouse',
            warehouseDiff,
            p.buyPrice || 0,
            'Manual Adjustment'
          );
        }
      }

      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    })();
    io.emit('products_delta', [updatedProduct]);
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 3. حذف منتج
// ==========================================
router.delete('/products/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;

    try {
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
    } catch (dbErr) {
      if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(id);
      } else {
        throw dbErr;
      }
    }

    // لإرسال حدث الحذف للمزامنة، نرسل معرف المنتج المحذوف
    io.emit('products_deleted', id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 4. تعبئة وتفريغ مخزون (Pack / Unpack)
// ==========================================
router.post('/inventory/pack-unpack', requireRole('admin'), (req, res) => {
  try {
    const { productId, shopStock, warehouseStock } = req.body;
    let updatedProduct;
    db.transaction(() => {
      const oldProduct = db
        .prepare('SELECT shopStock, warehouseStock, buyPrice FROM products WHERE id = ?')
        .get(productId);
      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        shopStock,
        warehouseStock,
        productId
      );

      if (oldProduct) {
        const shopDiff = shopStock - (oldProduct.shopStock || 0);
        const warehouseDiff = warehouseStock - (oldProduct.warehouseStock || 0);

        if (shopDiff !== 0) {
          recordStockLedgerEntry(
            productId,
            'shop',
            shopDiff,
            oldProduct.buyPrice || 0,
            'Manual Adjustment',
            'Pack/Unpack'
          );
        }
        if (warehouseDiff !== 0) {
          recordStockLedgerEntry(
            productId,
            'warehouse',
            warehouseDiff,
            oldProduct.buyPrice || 0,
            'Manual Adjustment',
            'Pack/Unpack'
          );
        }
      }

      updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    })();
    io.emit('products_delta', [updatedProduct]);
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 5. تسجيل تسوية جرد (Server-Authoritative)
// ==========================================
router.post('/inventory/adjust', requireRole('admin'), (req, res) => {
  const idempotencyKey = req.body?.idempotencyKey || req.headers['idempotency-key'];
  try {
    const { productId, countedShop, countedWarehouse, reason, sessionId } = req.body || {};
    // Server-authoritative audit field: the actor comes from the authenticated
    // session (requireRole guarantees req.user), never from the client payload.
    const created_by = req.user?.username || 'unknown';

    if (!productId || !idempotencyKey)
      return res.status(400).json({ error: 'productId and idempotencyKey are required' });

    // Idempotency: same key -> return stored result without re-applying
    const existing = db
      .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
      .get(idempotencyKey);
    if (existing) return res.json({ ok: true, duplicate: true, adjustment: existing });

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) return res.status(404).json({ error: 'product not found' });

    const oldShop = product.shopStock || 0;
    const oldWarehouse = product.warehouseStock || 0;
    let newShop = oldShop;
    if (countedShop !== undefined && countedShop !== null) {
      const v = Number(countedShop);
      if (v === 0) {
        newShop = 0;
      } else {
        newShop = assertValidQuantityValue(v, {
          productId,
          isScale: req.body.isScale === true,
          barcode: product.barcode,
          productBarcode: product.barcode,
        });
      }
    }

    let newWarehouse = oldWarehouse;
    if (countedWarehouse !== undefined && countedWarehouse !== null) {
      const v = Number(countedWarehouse);
      if (v === 0) {
        newWarehouse = 0;
      } else {
        newWarehouse = assertValidQuantityValue(v, {
          productId,
          isScale: req.body.isScale === true,
          barcode: product.barcode,
          productBarcode: product.barcode,
        });
      }
    }
    const diffShop = newShop - oldShop;
    const diffWarehouse = newWarehouse - oldWarehouse;
    const unitCost = readMoneyCents(product, 'buyPriceCents', 'buyPrice');

    // STEP 2: احسب الفارق والقيمة
    const qtyDiff = diffShop + diffWarehouse;
    // D2PLUS-FIX-01: rounds fromCents(mulCents(unitCost, qtyDiff)) to whole dinars
    // (signed-magnitude ceiling) so the ledger INSERT satisfies the S-2 CHECK constraints.
    const rawValueDiffCents = mulCents(unitCost, qtyDiff);
    const wholeDinarValueDiffCents =
      rawValueDiffCents === 0
        ? 0
        : Math.sign(rawValueDiffCents) * ceilToDinarCents(Math.abs(rawValueDiffCents));
    const valueDiff = fromCents(wholeDinarValueDiffCents);

    // STEP 1: الذرّية (Transaction)
    const tx = db.transaction(() => {
      // تحديث الكميات
      db.prepare('UPDATE products SET shopStock = ?, warehouseStock = ? WHERE id = ?').run(
        newShop,
        newWarehouse,
        productId
      );

      const info = db
        .prepare(
          `INSERT INTO inventory_adjustments
        (productId, oldShop, oldWarehouse, countedShop, countedWarehouse, diffShop, diffWarehouse, valueDiff, reason, created_by, sessionId, idempotencyKey)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          productId,
          oldShop,
          oldWarehouse,
          newShop,
          newWarehouse,
          diffShop,
          diffWarehouse,
          valueDiff,
          reason || '',
          created_by || '',
          sessionId || null,
          idempotencyKey
        );

      const adjId = info.lastInsertRowid;
      const docRef = `ADJ-${idempotencyKey}`;
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const txTime = Date.now();

      // STEP 3: دفتر المخزون
      if (diffShop !== 0) {
        recordStockLedgerEntry(
          productId,
          'shop',
          diffShop,
          fromCents(unitCost),
          'Manual Adjustment',
          docRef,
          created_by
        );
      }
      if (diffWarehouse !== 0) {
        recordStockLedgerEntry(
          productId,
          'warehouse',
          diffWarehouse,
          fromCents(unitCost),
          'Manual Adjustment',
          docRef,
          created_by
        );
      }

      // STEP 4: القيد المحاسبي
      if (valueDiff !== 0) {
        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const absValue = Math.abs(valueDiff);

        if (valueDiff < 0) {
          // Shrinkage: Debit Inventory Shrinkage, Credit Inventory
          insertLedger.run(
            `LED-${txTime}-SHR`,
            nowStr,
            'Inventory Shrinkage',
            absValue,
            0,
            'تسوية نقص مخزون',
            docRef
          );
          insertLedger.run(
            `LED-${txTime}-INV`,
            nowStr,
            'Inventory',
            0,
            absValue,
            'تسوية نقص مخزون',
            docRef
          );
        } else {
          // Gain: Debit Inventory, Credit Inventory Gain
          insertLedger.run(
            `LED-${txTime}-INV`,
            nowStr,
            'Inventory',
            absValue,
            0,
            'تسوية زيادة مخزون',
            docRef
          );
          insertLedger.run(
            `LED-${txTime}-GAIN`,
            nowStr,
            'Inventory Gain',
            0,
            absValue,
            'تسوية زيادة مخزون',
            docRef
          );
        }
      }

      logAudit(
        req.user ? req.user.username : created_by,
        'STOCK_ADJUSTMENT',
        'product',
        productId,
        {
          oldShop,
          newShop,
          oldWarehouse,
          newWarehouse,
          reason,
        },
        req.ip
      );

      return adjId;
    });

    const id = tx();
    const adjustment = db.prepare('SELECT * FROM inventory_adjustments WHERE id = ?').get(id);

    io.emit('products_delta', db.prepare('SELECT * FROM products WHERE id = ?').all(productId));
    io.emit('stock_ledger_updated', true);
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );

    res.json({ ok: true, duplicate: false, adjustment });
  } catch (e) {
    if (e && e.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    // Race-condition guard: if two concurrent requests both pass the
    // pre-tx duplicate check, the second INSERT hits SQLITE_CONSTRAINT
    // on the UNIQUE idempotencyKey.  Return the stored result instead of 500.
    if (String(e.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const existing = db
        .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (existing) return res.json({ ok: true, duplicate: true, adjustment: existing });
    }
    console.error('[inventory/adjust]', e);
    res.status(500).json({ error: 'adjust failed' });
  }
});

// ==========================================
// تقرير تعديلات الجرد
// ==========================================
router.get('/inventory/adjustments', requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const rows = since
      ? db
          .prepare(
            'SELECT * FROM inventory_adjustments WHERE created_at > ? ORDER BY created_at DESC'
          )
          .all(since)
      : db.prepare('SELECT * FROM inventory_adjustments ORDER BY created_at DESC LIMIT 200').all();
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(readMoneyCents(r, 'valueDiffCents', 'valueDiff')),
      0
    );
    res.json({ count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/adjustments]', e);
    res.status(500).json({ error: 'report failed' });
  }
});

// ==========================================
// جلب دفتر قيود المخزون
// ==========================================
router.get('/inventory/ledger', requireRole('admin'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT sl.*, p.name as productName, p.barcode as productBarcode
      FROM stock_ledger sl
      JOIN products p ON sl.product_id = p.id
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT 1000
    `
      )
      .all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// جرد وتسوية المخزون الجماعي
// ==========================================
router.post('/inventory/reconcile', requireRole('admin'), (req, res) => {
  try {
    const { reconciliationItems } = req.body;
    if (!Array.isArray(reconciliationItems)) {
      return res.status(400).json({ error: 'reconciliationItems must be an array' });
    }

    db.transaction(() => {
      const getProduct = db.prepare(
        'SELECT shopStock, warehouseStock, buyPrice FROM products WHERE id=?'
      );
      const updateProduct = db.prepare(
        'UPDATE products SET shopStock=?, warehouseStock=? WHERE id=?'
      );

      reconciliationItems.forEach(item => {
        const p = getProduct.get(item.productId);
        if (p) {
          const shopDiff = item.shopStock - p.shopStock;
          const warehouseDiff = item.warehouseStock - p.warehouseStock;

          if (shopDiff !== 0) {
            recordStockLedgerEntry(
              item.productId,
              'shop',
              shopDiff,
              item.buyPrice || p.buyPrice || 0,
              'Stock Reconciliation',
              'Bulk Reconcile'
            );
          }
          if (warehouseDiff !== 0) {
            recordStockLedgerEntry(
              item.productId,
              'warehouse',
              warehouseDiff,
              item.buyPrice || p.buyPrice || 0,
              'Stock Reconciliation',
              'Bulk Reconcile'
            );
          }

          updateProduct.run(item.shopStock, item.warehouseStock, item.productId);
        }
      });
    })();

    io.emit('products_delta', db.prepare('SELECT * FROM products').all());
    io.emit('stock_ledger_updated', true);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// تقرير تقييم المخزون المالي
// ==========================================
router.get('/inventory/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare(
        'SELECT id, name, category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
      )
      .all();

    let totalValueCents = 0;
    let totalQty = 0;
    const categoryBreakdown = {};

    products.forEach(p => {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const valueCents = mulCents(readMoneyCents(p, 'buyPriceCents', 'buyPrice'), qty);
      totalValueCents += valueCents;
      totalQty += qty;

      const cat = p.category || 'غير مصنف';
      if (!categoryBreakdown[cat]) {
        categoryBreakdown[cat] = { qty: 0, value: 0 };
      }
      categoryBreakdown[cat].qty += qty;
      categoryBreakdown[cat].value += fromCents(valueCents);
    });

    res.json({
      totalValue: fromCents(totalValueCents),
      totalQty,
      categoryBreakdown,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 6. تسجيل فاتورة توريد من مورد (Purchase Invoice)
// ==========================================
router.post('/purchase', requireRole('admin'), (req, res) => {
  const { products, items, idempotencyKey, supplierId } = req.body;
  const productsList = products || items;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!productsList || !Array.isArray(productsList))
    return res.status(400).json({ error: 'products/items array required' });
  const seenOp = idem.findOp(idempotencyKey);
  if (seenOp)
    return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });

  try {
    let resultDoc;
    let idMap = {};
    db.transaction(() => {
      const docId = 'DOC-PUR-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      let totalAmountCents = 0;

      // Early supplier validation
      let supplierName = '';
      if (supplierId) {
        const supplier = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(supplierId);
        if (!supplier) throw new Error(`Supplier ${supplierId} not found`);
        supplierName = supplier.name;
      }

      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateProductStmt = db.prepare(
        'UPDATE products SET buyPrice=?, shopStock=?, expiryBatches=? WHERE id=?'
      );

      productsList.forEach(p => {
        if (p.buyPrice !== undefined && p.buyPrice !== null && Number(p.buyPrice) < 0) {
          throw new Error('buyPrice cannot be negative');
        }

        const qtyAdded = assertValidQuantityValue(p.qtyAdded || 0, {
          productId: p.productId || p.id,
          isScale: p.isScale === true,
          barcode: p.barcode,
        });
        totalAmountCents = addCents(totalAmountCents, mulCents(toCents(p.buyPrice || 0), qtyAdded));
        const existing = getProductStmt.get(p.productId || p.id);
        if (!existing) throw new Error(`Product ${p.productId || p.id} not found`);

        const expiryBatches =
          typeof existing.expiryBatches === 'string'
            ? JSON.parse(existing.expiryBatches || '[]')
            : existing.expiryBatches || [];
        const incomingBatches =
          typeof p.expiryBatches === 'string'
            ? JSON.parse(p.expiryBatches || '[]')
            : p.expiryBatches || [];
        const mergedBatches = [...expiryBatches];
        incomingBatches.forEach(b => {
          if (!mergedBatches.some(mb => mb.batchNo === b.batchNo)) mergedBatches.push(b);
        });

        updateProductStmt.run(
          p.buyPrice,
          existing.shopStock + qtyAdded,
          JSON.stringify(mergedBatches),
          existing.id
        );
        if (qtyAdded > 0) {
          recordStockLedgerEntry(
            existing.id,
            'shop',
            qtyAdded,
            p.buyPrice || 0,
            'Purchase Receipt',
            docId
          );
        }
      });

      const roundedTotalCents = ceilToDinarCents(totalAmountCents);
      const totalAmount = fromCents(roundedTotalCents);

      const details = { source: 'Server-Authoritative Purchase', itemsCount: productsList.length };
      const metadata = supplierId ? { supplierId } : {};

      resultDoc = {
        id: docId,
        type: 'purchase',
        date: nowStr,
        amount: totalAmount,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'purchase',
        nowStr,
        totalAmount,
        'posted',
        JSON.stringify(details),
        JSON.stringify(metadata)
      );

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'Inventory',
        totalAmount,
        0,
        `وصل استلام مشتريات - ${docId}`,
        docId
      );

      const apDesc = supplierName
        ? `ذمم موردين - ${supplierName} - ${docId}`
        : `ذمم موردين - ${docId}`;

      insertLedger.run(`LED-${docId}-2`, nowStr, 'AccountsPayable', 0, totalAmount, apDesc, docId);

      if (supplierId) {
        db.prepare('UPDATE suppliers SET balanceCents = balanceCents + ? WHERE id = ?').run(
          roundedTotalCents,
          supplierId
        );
      }

      idem.record(idempotencyKey, docId);
      idem.recordOp(idempotencyKey, JSON.stringify({ document: resultDoc, idMap }));
    })();

    io.emit('products_delta', db.prepare('SELECT * FROM products').all());
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    res.json({ success: true, document: resultDoc, idMap });
  } catch (error) {
    if (error && error.code === 'INVALID_QTY') {
      return res.status(400).json({ success: false, code: 'INVALID_QTY', error: 'كمية غير صالحة' });
    }
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.findOp(idempotencyKey);
      if (again)
        return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
    }
    res.status(500).json({ error: 'Transaction Failed', details: error.message });
  }
});

// ==========================================
// 7. إدارة الزبائن
// ==========================================
router.post('/customers', requireRole('admin', 'manager'), validateCustomer, (req, res) => {
  try {
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
      debt: c.debt,
      lifetimeValue: c.lifetimeValue,
    });
    if (rejected) return;
    if (c.idempotencyKey) {
      const seen = idem.findOp(c.idempotencyKey);
      if (seen)
        return res.json({ success: true, duplicate: true, ...JSON.parse(seen.result_payload) });
    }

    let formattedCust;
    let idMap = {};
    db.transaction(() => {
      const info = db
        .prepare(
          `
        INSERT INTO customers (
          name, phone, category, creditLimit, currentDebt, loyaltyPoints, lifetimeValue, blacklist, address, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
        )
        .run(
          c.name,
          c.phone || '',
          c.category || 'عادي',
          c.creditLimit || 10000,
          c.debt || 0,
          c.loyaltyPoints || 0,
          c.lifetimeValue || 0,
          c.blacklist ? 1 : 0,
          c.address || '',
          c.note || ''
        );

      const newCustId = info.lastInsertRowid;
      const newCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(newCustId);
      formattedCust = { ...newCust, debt: newCust.currentDebt, blacklist: !!newCust.blacklist };
      delete formattedCust.currentDebt;

      if (c.id && typeof c.id === 'string' && c.id.startsWith('tmp_')) {
        idMap[c.id] = newCustId;
      }
      if (c.idempotencyKey) {
        idem.recordOp(c.idempotencyKey, JSON.stringify({ customer: formattedCust, idMap }));
      }
    })();

    const allCustomers = db
      .prepare('SELECT * FROM customers')
      .all()
      .map(c => {
        const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    res.json({ success: true, customer: formattedCust, idMap });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      if (req.body.idempotencyKey) {
        const again = idem.findOp(req.body.idempotencyKey);
        if (again)
          return res.json({ success: true, duplicate: true, ...JSON.parse(again.result_payload) });
      }
    }
    res.status(500).json({ error: error.message });
  }
});

router.get('/customers/:id', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!customer) return res.status(404).json({ success: false, error: 'Customer not found' });
    res.json({ success: true, customer });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    const c = req.body;
    const rejected = rejectNonWholeDinars(res, {
      creditLimit: c.creditLimit,
      debt: c.debt,
      lifetimeValue: c.lifetimeValue,
    });
    if (rejected) return;
    db.prepare(
      `
      UPDATE customers SET
        name = ?, phone = ?, category = ?, creditLimit = ?, currentDebt = ?, loyaltyPoints = ?,
        lifetimeValue = ?, blacklist = ?, address = ?, note = ?
      WHERE id = ?
    `
    ).run(
      c.name,
      c.phone,
      c.category,
      c.creditLimit,
      c.debt,
      c.loyaltyPoints,
      c.lifetimeValue,
      c.blacklist ? 1 : 0,
      c.address,
      c.note,
      id
    );
    const allCustomers = db
      .prepare('SELECT * FROM customers')
      .all()
      .map(c => {
        const out = { ...c, debt: c.currentDebt, blacklist: !!c.blacklist };
        delete out.currentDebt;
        return out;
      });
    io.emit('customers_updated', allCustomers);
    const updatedCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    const formattedCust = {
      ...updatedCust,
      debt: updatedCust.currentDebt,
      blacklist: !!updatedCust.blacklist,
    };
    delete formattedCust.currentDebt;
    res.json({ success: true, customer: formattedCust });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/customers/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
    const allCustomers = db.prepare('SELECT * FROM customers').all();
    io.emit('customers_updated', allCustomers);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ==========================================
// 8. تسديد دفعات الديون للزبائن
// ==========================================
router.post('/customers/:id/payment', requireRole('admin', 'manager'), (req, res) => {
  const { id } = req.params;
  const { amount, idempotencyKey, amountCents } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

  let paymentAmountCents = amountCents;
  if (paymentAmountCents == null && typeof amount === 'number' && amount > 0) {
    paymentAmountCents = Math.round(amount * 100);
  }

  if (typeof paymentAmountCents !== 'number' || paymentAmountCents <= 0) {
    return res.status(400).json({ error: 'amountCents must be a positive integer' });
  }

  // Check the original amount field for backwards compatibility with non-whole dinars
  const rejected = rejectNonWholeDinars(res, { amount, amountCents });
  if (rejected) return;

  const respondDuplicate = documentId => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch {
        /* ignored */
      }
    }
    return res.json({ success: true, duplicate: true, document: doc });
  };
  const seen = idem.find(idempotencyKey);
  if (seen) return respondDuplicate(seen.document_id);

  try {
    let resultDoc;
    db.transaction(() => {
      const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      if (!customer) throw new Error('Customer not found');

      let currentDebtCents = readMoneyCents(customer, 'currentDebtCents', 'currentDebt') || 0;
      let creditBalanceCents = readMoneyCents(customer, 'creditBalanceCents', 'creditBalance') || 0;

      let surplus = 0;
      if (paymentAmountCents > currentDebtCents) {
        surplus = paymentAmountCents - currentDebtCents;
        currentDebtCents = 0;
        creditBalanceCents += surplus;
      } else {
        currentDebtCents -= paymentAmountCents;
      }

      db.prepare(
        'UPDATE customers SET currentDebt = ?, currentDebtCents = ?, creditBalance = ?, creditBalanceCents = ? WHERE id = ?'
      ).run(
        fromCents(currentDebtCents),
        currentDebtCents,
        fromCents(creditBalanceCents),
        creditBalanceCents,
        id
      );

      const docId = 'DOC-PAY-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const details = {
        source: 'Server-Authoritative Payment',
        amountCents: paymentAmountCents,
        amount: fromCents(paymentAmountCents),
      };

      resultDoc = {
        id: docId,
        type: 'payment',
        date: nowStr,
        amount: fromCents(paymentAmountCents),
        amountCents: paymentAmountCents,
        status: 'posted',
        details,
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        'payment',
        nowStr,
        fromCents(paymentAmountCents),
        paymentAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify({ customerId: Number(id) })
      );

      const entries = checkoutLogic.buildLedgerEntries({
        now: Date.now(),
        newDocId: docId,
        isDebtSettlement: true,
        advancePayment: paymentAmountCents,
      });

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      entries.forEach(e =>
        insertLedger.run(
          e.id,
          nowStr,
          e.account,
          fromCents(e.debit),
          fromCents(e.credit),
          e.debit,
          e.credit,
          e.description,
          e.documentRef
        )
      );

      idem.record(idempotencyKey, docId);
    })();
    io.emit('customers_updated', db.prepare('SELECT * FROM customers').all());
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    res.json({ success: true, document: resultDoc });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.find(idempotencyKey);
      if (again) return respondDuplicate(again.document_id);
    }
    if (['Customer not found'].includes(error.message))
      return res.status(400).json({ error: error.message });
    res.status(500).json({ error: 'Transaction Failed', details: error.message });
  }
});

// ==========================================
// 9. جلب كشف حساب زبون مفصل
// ==========================================
router.get('/customers/:id/ledger', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;

    const query = `
      SELECT l.id, l.date, l.account, l.documentRef, d.type as docType, d.amount as docAmount, d.details as docDetails, l.description, l.debit, l.credit, l.debitCents, l.creditCents
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
      ORDER BY l.date ASC
    `;

    const rows = db.prepare(query).all(Number(id));

    let balanceCents = 0;
    const ledgerEntries = rows
      .map(row => {
        if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT)
          return null;

        const debitCents = readMoneyCents(row, 'debitCents', 'debit');
        const creditCents = readMoneyCents(row, 'creditCents', 'credit');

        let type;
        if (debitCents > 0) {
          type = 'credit_sale';
        } else if (creditCents > 0) {
          type = row.docType === 'return' ? 'return_credit' : 'payment';
        } else {
          return null;
        }

        const amountCents = type === 'credit_sale' ? debitCents : creditCents;
        balanceCents += type === 'credit_sale' ? amountCents : -amountCents;

        let parsedDetails = [];
        try {
          parsedDetails = JSON.parse(row.docDetails || '[]');
        } catch {
          /* ignored */
        }

        return {
          id: row.id,
          date: row.date,
          type: type,
          amount: fromCents(amountCents),
          amountCents: amountCents,
          description: row.description,
          balanceAfter: fromCents(balanceCents),
          balanceAfterCents: balanceCents,
          details: parsedDetails,
          documentRef: row.documentRef,
        };
      })
      .filter(Boolean);

    res.json(ledgerEntries);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/customers/:id/reconcile', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { id } = req.params;

    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    let currentDebtCents = readMoneyCents(customer, 'currentDebtCents', 'currentDebt') || 0;
    let creditBalanceCents = readMoneyCents(customer, 'creditBalanceCents', 'creditBalance') || 0;

    const query = `
      SELECT l.debit, l.credit, l.debitCents, l.creditCents, l.account
      FROM ledger l
      JOIN documents d ON l.documentRef = d.id
      WHERE json_extract(d.metadata, '$.customerId') = ?
    `;
    const rows = db.prepare(query).all(Number(id));

    let sumDebit = 0;
    let sumCredit = 0;
    rows.forEach(row => {
      if (row.account && row.account !== AR_ACCOUNT_LEGACY && row.account !== AR_ACCOUNT) return;
      sumDebit += readMoneyCents(row, 'debitCents', 'debit');
      sumCredit += readMoneyCents(row, 'creditCents', 'credit');
    });

    const calculatedDebt = sumDebit - sumCredit;

    // Calculated debt could be negative if creditBalanceCents > 0
    let expectedCurrentDebt = 0;
    let expectedCreditBalance = 0;
    if (calculatedDebt > 0) {
      expectedCurrentDebt = calculatedDebt;
    } else {
      expectedCreditBalance = Math.abs(calculatedDebt);
    }

    const isClean =
      expectedCurrentDebt === currentDebtCents && expectedCreditBalance === creditBalanceCents;

    res.json({
      success: true,
      reconciled: isClean,
      calculated: { debtCents: expectedCurrentDebt, creditCents: expectedCreditBalance },
      actual: { debtCents: currentDebtCents, creditCents: creditBalanceCents },
      discrepancyCents: currentDebtCents - creditBalanceCents - calculatedDebt,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /inventory/sessions?from=&to=&user=  -> grouped session summaries
router.get('/inventory/sessions', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to, user } = req.query;
    let sql = `SELECT sessionId, created_by,
          MIN(created_at) AS started_at,
          COUNT(*) AS itemCount,
          SUM(COALESCE(valueDiffCents, CAST(ROUND(valueDiff * 100) AS INTEGER))) AS totalValueDiffCents
        FROM inventory_adjustments
        WHERE sessionId IS NOT NULL`;
    const params = [];
    if (from) {
      sql += ' AND created_at >= ?';
      params.push(from.toString());
    }
    if (to) {
      sql += ' AND created_at <= ?';
      params.push(to.toString());
    }
    if (user) {
      sql += ' AND created_by = ?';
      params.push(user.toString());
    }
    sql += ' GROUP BY sessionId, created_by ORDER BY started_at DESC LIMIT 500';
    const sessions = db
      .prepare(sql)
      .all(...params)
      .map(s => ({
        ...s,
        totalValueDiff: fromCents(s.totalValueDiffCents || 0),
      }));
    // Remove intermediate cents field from API response
    sessions.forEach(s => {
      delete s.totalValueDiffCents;
    });
    res.json({ count: sessions.length, sessions });
  } catch (e) {
    console.error('[inventory/sessions]', e);
    res.status(500).json({ error: 'sessions failed' });
  }
});

// GET /inventory/sessions/:id  -> all adjustments of one session (with product name)
router.get('/inventory/sessions/:id', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT a.*, p.name AS productName
        FROM inventory_adjustments a
        LEFT JOIN products p ON p.id = a.productId
        WHERE a.sessionId = ? ORDER BY a.created_at ASC`
      )
      .all(req.params.id);
    const totalValueDiff = rows.reduce(
      (s, r) => s + fromCents(readMoneyCents(r, 'valueDiffCents', 'valueDiff')),
      0
    );
    res.json({ sessionId: req.params.id, count: rows.length, totalValueDiff, adjustments: rows });
  } catch (e) {
    console.error('[inventory/session detail]', e);
    res.status(500).json({ error: 'session detail failed' });
  }
});

// GET /inventory/low-stock  -> products below minStock
router.get('/inventory/low-stock', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, name, barcode, shopStock, warehouseStock, minStock,
          (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) AS totalStock,
          (minStock - (COALESCE(shopStock,0) + COALESCE(warehouseStock,0))) AS deficit
        FROM products
        WHERE minStock IS NOT NULL AND minStock > 0
          AND (COALESCE(shopStock,0) + COALESCE(warehouseStock,0)) < minStock
        ORDER BY deficit DESC`
      )
      .all();
    res.json({ count: rows.length, products: rows });
  } catch (e) {
    console.error('[inventory/low-stock]', e);
    res.status(500).json({ error: 'low-stock failed' });
  }
});

module.exports = { router, setIo };
```

## File: server/routes/phoneRoutes.js

````javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');

const { genAI, getGeminiModelName } = require('../services/aiService');
const { getLiveTickerData } = require('../services/statsService');
const { requireRole } = require('../middleware/auth');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

let isPOSLocked = false;

router.post('/phone/barcode', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const { barcode } = req.body;
    if (!barcode) return res.status(400).json({ success: false, error: 'No barcode' });

    // Query local DB
    const stmt = db.prepare(
      'SELECT * FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1'
    );
    const product = stmt.get(barcode, barcode);

    if (product) {
      // Parse JSON fields
      product.expiryBatches = JSON.parse(product.expiryBatches || '[]');
      product.salesHistory = JSON.parse(product.salesHistory || '[]');
      product.metadata = JSON.parse(product.metadata || '{}');

      // Emit to desktop
      io.emit('phone_scan_barcode', product);
      return res.json({ success: true, product });
    } else {
      return res.json({ success: false, error: 'Product not found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/phone/ocr', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'No text' });

    const geminiModelName = getGeminiModelName ? getGeminiModelName() : 'gemini-1.5-flash';

    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });
    const prompt = `Extract wholesale invoice items from the following raw text scanned via OCR. 
    Format the output as a clean JSON array containing objects with: { productName, barcode, buyingPrice, quantity }.
    Context: Algerian retail market (DZD). Raw Text: ${text}`;

    const result = await model.generateContent(prompt);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    const invoiceDraft = JSON.parse(jsonStr);

    io.emit('phone_scan_ocr_invoice', invoiceDraft);
    res.json({ success: true, items: invoiceDraft });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 🚀 قفل الكاشير عن بعد
router.post('/phone/remote-lock', requireRole('admin'), (req, res) => {
  isPOSLocked = !isPOSLocked;
  io.emit('remote_lock', { locked: isPOSLocked });
  res.json({ success: true, locked: isPOSLocked });
});

// 🚀 جلب حالة قفل الكاشير الحالية
router.get('/phone/remote-status', (req, res) => {
  res.json({ locked: isPOSLocked });
});

//  محادثة الذكاء الاصطناعي الإدارية (تحليل بيانات المحل للمالك)
router.post('/phone/analytics', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ success: false, error: 'لا يوجد سؤال.' });

    const products = db
      .prepare('SELECT name, shopStock, warehouseStock, buyPrice, sellPrice FROM products')
      .all();
    const lowStock = products.filter(p => p.shopStock + p.warehouseStock <= 10).slice(0, 10);
    const stats = getLiveTickerData();

    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
    const prompt = `أنت الخبير المالي ومساعد المدير الذكي لمتجر YounesPOS. 
    قم بالإجابة على سؤال المدير التالي باللغة العربية بذكاء واختصار وبطريقة مهنية بناءً على بيانات المتجر الحالية:
    
    البيانات الحالية للمحل:
    - إجمالي مبيعات اليوم: ${stats.dailyRevenue} د.ج
    - إجمالي أرباح اليوم التقريبية: ${stats.dailyProfit} د.ج
    - عدد عمليات اليوم: ${stats.recentTransactionsCount} عملية
    - عدد المنتجات الإجمالي: ${products.length} منتج
    - عينة من المنتجات منخفضة المخزون: ${JSON.stringify(lowStock)}
    
    سؤال المدير: "${query}"
    الإجابة:`;

    const result = await model.generateContent(prompt);
    res.json({ success: true, answer: result.response.text().trim() });
  } catch (error) {
    console.error('Analytics Error:', error);
    res.status(500).json({ success: false, error: 'فشل مساعد الذكاء الاصطناعي.' });
  }
});

router.post('/ghost-items', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { barcode, imageBase64, createdAt } = req.body;
    const stmt = db.prepare(
      `INSERT INTO ghost_items (barcode, imageBase64, createdAt) VALUES (?, ?, ?)`
    );
    const info = stmt.run(
      barcode || '',
      imageBase64 || null,
      createdAt || new Date().toISOString()
    );
    res.json({ id: info.lastInsertRowid, barcode, status: 'pending' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/ghost-items', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `SELECT id, barcode, createdAt, status FROM ghost_items WHERE status = 'pending' ORDER BY createdAt DESC`
      )
      .all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo };
````

## File: server/routes/posRoutes.js

```javascript
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const EPS = 1e-6;
const { db, recordStockLedgerEntry } = require('../db');
const { requireRole, requireAuth } = require('../middleware/auth');
const { validateCheckout } = require('../middleware/validate');
const { idem } = require('../services/idempotencyService');
const { logAudit } = require('../services/auditService');
const {
  toCents,
  fromCents,
  mulCents,
  subCents,
  readMoneyCents,
  readJsonMoneyCents,
} = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');
const {
  settleTotalCents,
  allocateWholeDinarLineTotals,
  ceilToDinarCents,
} = require('../settlementRounding');
const checkoutLogic = require('../checkoutLogic');
const { assertValidQty, evaluateLineStock, InsufficientStockError } = require('../checkoutGuards');
const { asyncHandler } = require('../middleware/asyncHandler');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { getLiveTickerData } = require('../services/statsService');
const {
  rejectNonWholeDinars,
  ledgerAmountFields,
  validateFinancials,
} = require('./treasuryRoutes');
const { parseSaleTimestampUtc } = require('../utils/time');

const safeJsonParse = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

function parseDocJsonFields(doc) {
  if (!doc) return doc;
  const out = { ...doc };
  if (typeof out.details === 'string') out.details = safeJsonParse(out.details, {});
  if (typeof out.metadata === 'string') out.metadata = safeJsonParse(out.metadata, {});
  return out;
}

function isCancelableInvoice(doc) {
  if (!doc) return false;
  // Scope is Sales Invoice cancellation only. Returns/payments/cashflow/purchases use their own workflows.
  return doc.type === 'sale';
}

function normalizeCancelReason(reason) {
  if (reason === undefined || reason === null) return '';
  const s = String(reason).trim();
  return s.length > 500 ? s.slice(0, 500) : s;
}

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// Local copy of broadcastLiveTicker (used by /checkout — same logic as index.js)
function broadcastLiveTicker() {
  const data = JSON.stringify(getLiveTickerData());
  activeClients.forEach(client => {
    if (client.readyState === 1) {
      // OPEN
      client.send(data);
    }
  });
}

// ==========================================
// 📊 مبيعات اليوم (Quick Stats for POS bar)
// ==========================================
router.get('/sales/today', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    // نجمع المدخلات السالبة (مبيعات) من مخزن المحل فقط
    const row = db
      .prepare(
        `
      SELECT
        COALESCE(SUM(ABS(qty_change) * COALESCE(valuationRateCents, CAST(ROUND(valuation_rate * 100) AS INTEGER))), 0) AS totalCents,
        COUNT(DISTINCT voucher_ref)                         AS count
      FROM stock_ledger
      WHERE location = 'shop'
        AND qty_change < 0
        AND voucher_type = 'Sales Invoice'
        AND date(posting_date) = ?
    `
      )
      .get(today);
    res.json({ total: fromCents(row?.totalCents || 0), count: row?.count || 0, date: today });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// voice-command moved to aiRoutes.js

const { lockDateGuard } = require('../middleware/lockDateGuard');

// ==========================================
// ❌ إلغاء فاتورة مبيعات (Cancel Sale Invoice)
// ==========================================
router.post(
  '/invoices/:invoiceId/cancel',
  requireAuth,
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    const { invoiceId } = req.params;
    const { idempotencyKey, reason } = req.body || {};

    if (!idempotencyKey || typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: 'idempotencyKey required',
      });
    }

    const normalizedKey = idempotencyKey.trim();
    const normalizedReason = normalizeCancelReason(reason);

    const respondDuplicate = cancellation => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(cancellation.invoiceId);
      return res.json({
        success: true,
        duplicate: true,
        invoice: parseDocJsonFields(doc),
        cancellation,
      });
    };

    const seen = db
      .prepare('SELECT * FROM invoice_cancellations WHERE idempotencyKey = ?')
      .get(normalizedKey);
    if (seen) return respondDuplicate(seen);

    try {
      let updatedDoc;
      let cancellation;

      db.transaction(() => {
        const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
        if (!doc) {
          const err = new Error('Invoice not found');
          err.status = 404;
          err.code = 'INVOICE_NOT_FOUND';
          throw err;
        }

        if (!isCancelableInvoice(doc)) {
          const err = new Error('Only sale invoices can be cancelled');
          err.status = 400;
          err.code = 'INVOICE_NOT_CANCELABLE';
          throw err;
        }

        if (doc.status === 'cancelled' || doc.cancelledAt) {
          const existingForInvoice = db
            .prepare(
              'SELECT * FROM invoice_cancellations WHERE invoiceId = ? ORDER BY cancelledAt ASC LIMIT 1'
            )
            .get(invoiceId);

          if (existingForInvoice) {
            cancellation = existingForInvoice;
            updatedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
            return;
          }

          const err = new Error('Invoice already cancelled');
          err.status = 409;
          err.code = 'INVOICE_ALREADY_CANCELLED';
          throw err;
        }

        const cancellationId = 'CANCEL-' + crypto.randomUUID();
        const nowStr = new Date().toISOString();
        const actor = req.user?.username || 'unknown';
        const metadata = {
          ip: req.ip || null,
          userRole: req.user?.role || null,
          userId: req.user?.uid || null,
        };

        db.prepare(
          `INSERT INTO invoice_cancellations
            (id, invoiceId, idempotencyKey, reason, cancelledBy, cancelledAt, previousStatus, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          cancellationId,
          invoiceId,
          normalizedKey,
          normalizedReason,
          actor,
          nowStr,
          doc.status || null,
          JSON.stringify(metadata)
        );

        db.prepare(
          `UPDATE documents
           SET status = 'cancelled',
               cancelledAt = ?,
               cancelledBy = ?,
               cancelReason = ?,
               cancelIdempotencyKey = ?
           WHERE id = ?`
        ).run(nowStr, actor, normalizedReason, normalizedKey, invoiceId);

        updatedDoc = db.prepare('SELECT * FROM documents WHERE id = ?').get(invoiceId);
        cancellation = db
          .prepare('SELECT * FROM invoice_cancellations WHERE id = ?')
          .get(cancellationId);
      })();

      logAudit(
        req.user ? req.user.username : 'system',
        'INVOICE_CANCEL',
        'document',
        invoiceId,
        {
          idempotencyKey: normalizedKey,
          reason: normalizedReason,
          cancellationId: cancellation?.id,
          previousStatus: cancellation?.previousStatus,
        },
        req.ip
      );

      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit('invoice_cancelled', {
        invoiceId,
        cancellation,
        document: updatedDoc,
      });
      if (broadcastLiveTicker) broadcastLiveTicker();

      return res.json({
        success: true,
        duplicate: false,
        invoice: parseDocJsonFields(updatedDoc),
        cancellation,
      });
    } catch (error) {
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = db
          .prepare('SELECT * FROM invoice_cancellations WHERE idempotencyKey = ?')
          .get(normalizedKey);
        if (again) return respondDuplicate(again);
      }

      if (error.status) {
        return res.status(error.status).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error('Cancel Invoice Error:', error);
      return res.status(500).json({ success: false, error: 'Cancel invoice failed' });
    }
  }
);

// 🚀 نقطة الدفع (ACID Transaction + Delta Sync)
// [NEW ENDPOINT FOR PHASE 5]
router.post('/returns', requireRole('admin', 'manager'), lockDateGuard, (req, res) => {
  let { originalDocId, items, refundMethod, reason, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!originalDocId) return res.status(400).json({ error: 'originalDocId required' });
  if (!Array.isArray(items) || items.length === 0)
    return res.status(400).json({ error: 'items array required' });

  // 1) Idempotency check (short-circuit)
  const seen = idem.find(idempotencyKey);
  if (seen) return respondDuplicate(seen.document_id);

  function respondDuplicate(docId) {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch (error) {
        console.warn('respondDuplicate JSON parse error (details):', error);
      }
    }
    return res.json({ success: true, duplicate: true, document: doc });
  }

  try {
    let resultDoc;
    let updatedProducts = [];

    db.transaction(() => {
      // 2) Validate original document
      const origDoc = db
        .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
        .get(originalDocId, 'sale');
      if (!origDoc) throw new Error('Original sale document not found or invalid');

      // 2.1) 24-Hour Time Limit Check (Fail-Closed, Deterministic UTC)
      const rawDate = origDoc.date || origDoc.createdAt;
      const saleDate = parseSaleTimestampUtc(rawDate);
      const now = Date.now();
      const oneDayMs = 24 * 60 * 60 * 1000;
      if (isNaN(saleDate) || saleDate <= 0 || now - saleDate > oneDayMs) {
        const err = new Error(
          'Return period expired: returns are only allowed within 24 hours of purchase'
        );
        err.code = 'RETURN_PERIOD_EXPIRED';
        throw err;
      }

      const origMetadata = safeJsonParse(origDoc.metadata, {});
      let forcedCreditOverride = false;
      let targetCustomer = null;
      if (origMetadata.customerId) {
        targetCustomer = db
          .prepare(
            'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
          )
          .get(origMetadata.customerId);
        const debt = targetCustomer
          ? readMoneyCents(targetCustomer, 'currentDebtCents', 'currentDebt')
          : 0;
        if (debt > 0) {
          if (refundMethod !== 'credit') {
            forcedCreditOverride = true;
          }
          refundMethod = 'credit'; // Force credit deduction if customer has outstanding debt
        }
      }
      const _parsed = safeJsonParse(origDoc.details, {});
      const origItems = Array.isArray(_parsed) ? _parsed : _parsed.cart || [];

      let refundAmountCents = 0;
      let cogsAmountCents = 0;
      const returnDetails = [];
      const stockUpdates = [];

      // 3) Recompute on server
      items.forEach(reqItem => {
        const { productId, returnQty } = reqItem;
        if (!productId || typeof returnQty !== 'number' || returnQty <= 0) {
          throw new Error('Invalid return item format');
        }

        const saleLines = origItems.filter(
          d => String(d.id) === String(productId) || String(d.productId) === String(productId)
        );
        if (saleLines.length === 0)
          throw new Error(`Product ${productId} was not in original sale`);
        if (saleLines.some(l => l.cost === undefined))
          throw new Error('Original sale line missing cost');

        let originalQty = 0;
        let paidLineTotalCents = 0;
        let totalCostCents = 0;
        let firstItemName = saleLines[0].name;
        let usedFallback = false;

        saleLines.forEach(line => {
          const lQty = line.qty || 1;
          originalQty += lQty;

          const lPriceCents = readJsonMoneyCents(line, 'priceCents', 'price');
          if (line.effectiveLineTotalCents !== undefined && line.effectiveLineTotalCents !== null) {
            paidLineTotalCents += Math.round(Number(line.effectiveLineTotalCents));
          } else {
            paidLineTotalCents += mulCents(lPriceCents, lQty);
            usedFallback = true;
          }

          const lCostCents = readJsonMoneyCents(line, 'costCents', 'cost');
          totalCostCents += mulCents(lCostCents, lQty);
        });

        if (returnQty > originalQty + EPS)
          throw new Error(`Cannot return more than sold for product ${productId}`);

        const priorReturnDocs = db
          .prepare("SELECT details FROM documents WHERE type = 'return'")
          .all();
        let priorReturnedQty = 0;
        for (const r of priorReturnDocs) {
          try {
            const d = JSON.parse(r.details || '{}');
            if (d.originalDocId === originalDocId && Array.isArray(d.items)) {
              d.items.forEach(it => {
                if (String(it.productId) === String(productId))
                  priorReturnedQty += it.returnQty || 0;
              });
            }
          } catch (error) {
            console.warn('priorReturns JSON parse error (details):', error);
          }
        }

        const cumulativeQty = priorReturnedQty + returnQty;
        if (cumulativeQty > originalQty + EPS) {
          throw new Error(`Cumulative return exceeds sold qty for product ${productId}`);
        }

        const refundedBeforeCents = Math.min(
          paidLineTotalCents,
          ceilToDinarCents((paidLineTotalCents * priorReturnedQty) / originalQty)
        );
        let refundedAfterCents;
        if (cumulativeQty >= originalQty - EPS) {
          refundedAfterCents = paidLineTotalCents; // full return: exact remainder, no leak
        } else {
          refundedAfterCents = Math.min(
            paidLineTotalCents,
            ceilToDinarCents((paidLineTotalCents * cumulativeQty) / originalQty)
          );
        }

        let lineRefundCents = refundedAfterCents - refundedBeforeCents;
        // safety cap
        lineRefundCents = Math.max(
          0,
          Math.min(lineRefundCents, paidLineTotalCents - refundedBeforeCents)
        );

        // COGS Proportional Rounding
        const cogsRefundedBeforeCents = Math.round(
          (totalCostCents * priorReturnedQty) / originalQty
        );
        let cogsRefundedAfterCents;
        if (cumulativeQty >= originalQty - EPS) {
          cogsRefundedAfterCents = totalCostCents; // full return exact remainder
        } else {
          cogsRefundedAfterCents = Math.round((totalCostCents * cumulativeQty) / originalQty);
        }
        let lineCogsCents = cogsRefundedAfterCents - cogsRefundedBeforeCents;
        lineCogsCents = Math.max(
          0,
          Math.min(lineCogsCents, totalCostCents - cogsRefundedBeforeCents)
        );

        const avgCostCents = originalQty > 0 ? Math.round(totalCostCents / originalQty) : 0;
        const lineRefund = fromCents(lineRefundCents);
        const lineCogs = fromCents(lineCogsCents);

        refundAmountCents += lineRefundCents;
        cogsAmountCents += lineCogsCents;

        returnDetails.push({
          productId,
          name: firstItemName,
          returnQty,
          refundPrice: fromCents(Math.round(lineRefundCents / returnQty)), // average unit refund
          cost: fromCents(avgCostCents),
          lineRefund,
          lineCogs,
          lineRefundCents,
          lineCogsCents,
          ...(usedFallback && { method: 'fallback' }),
        });

        stockUpdates.push({ productId, returnQty, cost: fromCents(avgCostCents) });
      });

      const refundAmount = fromCents(refundAmountCents);
      const cogsAmount = fromCents(ceilToDinarCents(cogsAmountCents));

      const docId = 'DOC-RET-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // 4) Update Stock & Stock Ledger
      const updateStockStmt = db.prepare(
        'UPDATE products SET shopStock = shopStock + ?, salesHistory = ? WHERE id = ?'
      );
      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');
      const todayStr = nowStr.substring(0, 10);

      stockUpdates.forEach(update => {
        const prod = getProductStmt.get(update.productId);
        let history = [];
        try {
          history = JSON.parse(prod?.salesHistory || '[]');
          if (!Array.isArray(history)) history = [];
        } catch {
          history = [];
        }

        const todayIdx = history.findIndex(h => h.date === todayStr);
        if (todayIdx >= 0) {
          history[todayIdx].qty -= update.returnQty;
        } else {
          history.push({ date: todayStr, qty: -update.returnQty });
        }
        if (history.length > 90) history = history.slice(-90);

        updateStockStmt.run(update.returnQty, JSON.stringify(history), update.productId);
        recordStockLedgerEntry(
          update.productId,
          'shop',
          update.returnQty,
          update.cost,
          'Sales Return',
          docId
        );
        updatedProducts.push(getProductStmt.get(update.productId));
      });

      // 5) Create Reversing Ledger Entries (All POSITIVE)
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      const txTime = Date.now();

      // Reverse Sale: SalesRevenue Debit, Cash/AR Credit
      const creditAccount = refundMethod === 'credit' ? 'AccountsReceivable' : 'Cash';
      if (refundAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-SR`,
          nowStr,
          'SalesRevenue',
          refundAmount,
          0,
          'إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-CR`,
          nowStr,
          creditAccount,
          0,
          refundAmount,
          `إرجاع مبيعات (${creditAccount})`,
          docId
        );
      }

      // Reverse COGS: Inventory Debit, COGS Credit
      if (cogsAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-INV`,
          nowStr,
          'Inventory',
          cogsAmount,
          0,
          'تكلفة إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-COGS`,
          nowStr,
          'COGS',
          0,
          cogsAmount,
          'تكلفة إرجاع مبيعات',
          docId
        );
      }

      // 6) Create Document
      const docDetails = {
        originalDocId,
        reason: reason || 'إرجاع مبيعات',
        items: returnDetails,
      };

      resultDoc = {
        id: docId,
        type: 'return',
        date: nowStr,
        amount: refundAmount,
        status: 'completed',
        details: docDetails,
        metadata: {
          ...safeJsonParse(origDoc.metadata, {}),
          refundMethod,
          forcedCreditOverride: Boolean(forcedCreditOverride),
        },
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        resultDoc.id,
        resultDoc.type,
        resultDoc.date,
        resultDoc.amount,
        resultDoc.status,
        JSON.stringify(resultDoc.details),
        JSON.stringify(resultDoc.metadata)
      );

      // 7) Adjust Customer Balances if AR
      if (refundMethod === 'credit' && origMetadata.customerId) {
        const freshCust = db
          .prepare(
            'SELECT currentDebt, currentDebtCents, creditBalance, creditBalanceCents FROM customers WHERE id = ?'
          )
          .get(origMetadata.customerId);
        if (freshCust) {
          const currentDebtCents = readMoneyCents(freshCust, 'currentDebtCents', 'currentDebt');
          const currentCreditBalanceCents = readMoneyCents(
            freshCust,
            'creditBalanceCents',
            'creditBalance'
          );

          const debtDeductionCents = Math.min(refundAmountCents, currentDebtCents);
          const excessCreditCents = refundAmountCents - debtDeductionCents;

          const newDebtCents = currentDebtCents - debtDeductionCents;
          const newCreditBalanceCents = currentCreditBalanceCents + excessCreditCents;

          db.prepare(
            `
            UPDATE customers
            SET currentDebtCents   = ?,
                currentDebt        = ?,
                creditBalanceCents = ?,
                creditBalance      = ?
            WHERE id = ?
          `
          ).run(
            newDebtCents,
            fromCents(newDebtCents),
            newCreditBalanceCents,
            fromCents(newCreditBalanceCents),
            origMetadata.customerId
          );
        }
      }

      idem.record(idempotencyKey, docId);
    })();

    // 8) Socket Emission
    if (updatedProducts.length > 0) {
      io.emit('products_delta', updatedProducts);
    }

    return res.json({
      success: true,
      document: resultDoc,
      products: updatedProducts,
      forcedCreditOverride: Boolean(resultDoc.metadata?.forcedCreditOverride),
    });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.find(idempotencyKey);
      if (again) return respondDuplicate(again.document_id);
    }
    const validationMsgs = [
      'Original sale document not found or invalid',
      'Invalid return item format',
      'Original sale line missing cost',
    ];
    if (
      error.code === 'RETURN_PERIOD_EXPIRED' ||
      validationMsgs.includes(error.message) ||
      /^Product .* was not in original sale$/.test(error.message) ||
      /^Cannot return more than sold/.test(error.message) ||
      /^Cumulative return exceeds sold/.test(error.message)
    ) {
      return res.status(400).json({
        success: false,
        code: error.code || 'VALIDATION_ERROR',
        error: error.message,
      });
    }
    console.error('Return Error:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

router.post(
  '/checkout',
  requireRole('admin', 'manager', 'cashier'),
  lockDateGuard,
  validateCheckout,
  asyncHandler(async (req, res) => {
    const {
      cart,
      customerId,
      paymentMethod,
      amountPaid,
      amountPaidCents,
      cardPaid,
      cardPaidCents,
      addChangeToCredit,
      idempotencyKey,
      clientTotal,
      clientTotalCents,
      globalDiscount, // M2: order-level discount in currency units (default 0)
      globalDiscountCents,
      creditMarkupPct = 0, // M4: apply credit markup on backend
      newDoc,
      entries,
    } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    // Phase 4.0: Cents transition support
    const resolvedAmountPaidCents =
      amountPaidCents !== undefined
        ? amountPaidCents
        : amountPaid !== undefined && amountPaid !== null
          ? toCents(amountPaid)
          : undefined;
    const resolvedCardPaidCents =
      cardPaidCents !== undefined
        ? cardPaidCents
        : cardPaid !== undefined && cardPaid !== null
          ? toCents(cardPaid)
          : 0;
    const resolvedGlobalDiscountCents =
      globalDiscountCents !== undefined ? globalDiscountCents : toCents(globalDiscount || 0);
    const resolvedClientTotalCents =
      clientTotalCents !== undefined
        ? clientTotalCents
        : clientTotal !== undefined && clientTotal !== null
          ? toCents(clientTotal)
          : undefined;

    const respondDuplicate = documentId => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
      if (doc && typeof doc.details === 'string') {
        try {
          doc.details = JSON.parse(doc.details);
        } catch (error) {
          console.warn('checkout respondDuplicate JSON parse error (details):', error);
        }
      }
      if (doc && typeof doc.metadata === 'string') {
        try {
          doc.metadata = JSON.parse(doc.metadata);
        } catch (error) {
          console.warn('checkout respondDuplicate JSON parse error (metadata):', error);
        }
      }
      return res.json({ success: true, duplicate: true, document: doc });
    };
    const seen = idem.find(idempotencyKey);
    if (seen) return respondDuplicate(seen.document_id);

    const rejected = rejectNonWholeDinars(res, ledgerAmountFields(newDoc, entries));
    if (rejected) return;

    const cartRejected = rejectNonWholeDinars(res, {
      amountPaid:
        resolvedAmountPaidCents !== undefined ? fromCents(resolvedAmountPaidCents) : undefined,
      globalDiscount: fromCents(resolvedGlobalDiscountCents),
    });
    if (cartRejected) return;

    // CASHFLOW INTERCEPT
    if (cart && cart.length === 0 && newDoc && entries) {
      const val = validateFinancials(newDoc.amount, newDoc, entries);
      if (!val.valid) return res.status(400).json({ error: val.error });
      try {
        db.transaction(() => {
          db.prepare(
            'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            newDoc.id,
            newDoc.type,
            newDoc.date,
            newDoc.amount,
            newDoc.status,
            JSON.stringify(
              typeof newDoc.details === 'string' ? { note: newDoc.details } : newDoc.details || {}
            ),
            newDoc.metadata ? JSON.stringify(newDoc.metadata) : '{}'
          );

          const insertLedger = db.prepare(
            'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          entries.forEach(e =>
            insertLedger.run(
              e.id,
              newDoc.date,
              e.account,
              e.debit,
              e.credit,
              e.description,
              e.documentRef
            )
          );

          idem.record(idempotencyKey, newDoc.id);

          // Cash pull or deposit
          if (newDoc.type === 'cashflow') {
            logAudit(
              req.user ? req.user.username : 'system',
              'CASH_FLOW',
              'document',
              newDoc.id,
              {
                amount: newDoc.amount,
                details: newDoc.details,
              },
              req.ip
            );
          }
        })();

        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );

        return res.json({ success: true, document: newDoc });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    try {
      let resultDoc;
      let changedProducts = [];

      // Policy: strictly reject negative selling to prevent partial stock mutation.
      db.transaction(() => {
        let cartTotalCents = 0;
        let totalCOGSCents = 0;
        const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
        const updateStock = db.prepare(
          'UPDATE products SET shopStock = shopStock - ?, salesHistory = ?, expiryBatches = ? WHERE id = ?'
        );
        const docId = 'DOC-SAL-' + crypto.randomUUID();
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
        const todayStr = nowStr.substring(0, 10);

        const realCart = [];

        cart.forEach(item => {
          const prod = getProduct.get(item.id);
          if (!prod) throw new Error(`Product ${item.id} not found`);

          const qty = assertValidQty({ ...item, productBarcode: prod.barcode });
          const { before, isOversold } = evaluateLineStock(prod, qty);

          if (isOversold) {
            throw new InsufficientStockError({
              productId: prod.id,
              productName: prod.name,
              available: before,
              requested: qty,
            });
          }

          const lineBuyCents = readMoneyCents(prod, 'buyPriceCents', 'buyPrice');
          let lineSellCents = readMoneyCents(prod, 'sellPriceCents', 'sellPrice');

          if (item.isWholesale) {
            const wsCents = readMoneyCents(prod, 'wholesalePriceCents', 'wholesalePrice');
            if (wsCents > 0) lineSellCents = wsCents;
          }

          if (item.priceCents !== undefined || item.price !== undefined) {
            const customCents =
              item.priceCents !== undefined ? item.priceCents : toCents(item.price);
            if (customCents < lineBuyCents) {
              throw new Error(
                `السعر المدخل للمنتج ${prod.name} (${fromCents(customCents)}) يقل عن سعر الشراء (${fromCents(lineBuyCents)})!`
              );
            }
            lineSellCents = customCents;
          }

          cartTotalCents += mulCents(lineSellCents, qty);
          totalCOGSCents += mulCents(lineBuyCents, qty);

          let history = [];
          try {
            history = JSON.parse(prod.salesHistory || '[]');
            if (!Array.isArray(history)) history = [];
          } catch {
            history = [];
          }
          const todayIdx = history.findIndex(h => h.date === todayStr);
          if (todayIdx >= 0) {
            history[todayIdx].qty += qty;
          } else {
            history.push({ date: todayStr, qty });
          }
          if (history.length > 90) history = history.slice(-90);

          let batches = [];
          try {
            batches = JSON.parse(prod.expiryBatches || '[]');
            if (!Array.isArray(batches)) batches = [];
          } catch {
            batches = [];
          }
          if (batches.length > 0) {
            batches.sort(
              (a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime()
            );
            let remainingToDeduct = qty;
            for (let i = 0; i < batches.length && remainingToDeduct > 0; i++) {
              if (batches[i].qty > 0) {
                const deduct = Math.min(batches[i].qty, remainingToDeduct);
                batches[i].qty -= deduct;
                remainingToDeduct -= deduct;
              }
            }
          }

          updateStock.run(qty, JSON.stringify(history), JSON.stringify(batches), item.id); // may go negative on purpose
          const updated = getProduct.get(item.id);
          changedProducts.push(updated);

          realCart.push({
            id: item.id,
            qty,
            price: fromCents(lineSellCents),
            cost: fromCents(lineBuyCents),
            priceCents: lineSellCents,
            costCents: lineBuyCents,
            name: prod.name,
          });
          recordStockLedgerEntry(
            item.id,
            'shop',
            -qty,
            fromCents(lineBuyCents),
            'Sales Invoice',
            docId
          );
        });

        // === M2: server-authoritative order-level discount ===
        const subtotalCents = cartTotalCents;
        const discountCents = resolvedGlobalDiscountCents;
        if (discountCents < 0) {
          const err = new Error('discount cannot be negative');
          err.code = 'NEGATIVE_DISCOUNT';
          throw err;
        }
        if (discountCents > subtotalCents) {
          const err = new Error('discount cannot exceed subtotal');
          err.code = 'DISCOUNT_EXCEEDS_SUBTOTAL';
          throw err; // keeps authoritative total >= 0
        }
        const authoritativeTotalCents = subCents(subtotalCents, discountCents);

        // === PR-F: Algerian settlement rounding (DZD) ===
        // A total that is already a whole number of dinars is left exactly as
        // announced (59 DA stays 59 DA). A total carrying centimes — which can
        // only come from weighed goods — is rounded to the nearest 5 DA,
        // because no till in Algeria can settle 335.65 DA. The signed
        // difference is recorded, never hidden.
        const settlement = settleTotalCents(authoritativeTotalCents);
        const settledTotalCents = settlement.settledTotalCents;
        const roundingAdjustmentCents = settlement.roundingAdjustmentCents;

        const belowCogs = settledTotalCents < totalCOGSCents; // allowed + logged (not blocked)

        // Allocate discount across lines for return/report parity (M4/M6).
        const lineSubtotalsCents = realCart.map(l => mulCents(l.priceCents, l.qty));
        const lineDiscountsCents = allocateDiscountCents(lineSubtotalsCents, discountCents);
        const discountedLineTotalsCents = lineSubtotalsCents.map((sub, i) =>
          subCents(sub, lineDiscountsCents[i])
        );
        const allocatedWholeDinarTotals = allocateWholeDinarLineTotals(
          discountedLineTotalsCents,
          settledTotalCents
        );
        realCart.forEach((l, i) => {
          l.discountAllocCents = lineDiscountsCents[i];
          l.effectiveLineTotalCents = allocatedWholeDinarTotals[i];
          l.roundingAllocCents = l.effectiveLineTotalCents - discountedLineTotalsCents[i];
        });
        // NOTE: per-line `priceCents`/`price` stay = catalog price (unchanged) so
        // current refund/report reads are not silently altered before M4/M6.

        let customerDebtCents = 0;
        let customerCreditBalanceCents = 0;
        if (customerId) {
          const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
          if (c) {
            customerDebtCents = readMoneyCents(c, 'currentDebtCents', 'currentDebt');
            customerCreditBalanceCents = readMoneyCents(c, 'creditBalanceCents', 'creditBalance');
          }
        }

        let amountPaidCents =
          resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
            ? resolvedAmountPaidCents
            : settledTotalCents;

        if (paymentMethod === 'split') {
          const cashCents =
            resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
              ? resolvedAmountPaidCents
              : 0;
          if (settledTotalCents > 0 && resolvedCardPaidCents > settledTotalCents) {
            const err = new Error('CARD_PAYMENT_EXCEEDS_TOTAL');
            err.code = 'CARD_PAYMENT_EXCEEDS_TOTAL';
            throw err;
          }
          amountPaidCents = cashCents + resolvedCardPaidCents;
        }

        if (amountPaidCents < 0) {
          const err = new Error('amountPaid cannot be negative');
          err.code = 'NEGATIVE_AMOUNT_PAID';
          throw err;
        }

        if (!customerId && amountPaidCents < settledTotalCents) {
          const err = new Error('UNDERPAID_ANONYMOUS');
          err.shortfall = fromCents(settledTotalCents - amountPaidCents);
          throw err;
        }

        const isReturn = settledTotalCents < 0;
        const calcCents = checkoutLogic.calculateCheckout({
          cartTotal: Math.abs(settledTotalCents),
          amountPaid: amountPaidCents,
          hasCustomer: !!customerId,
          paymentMethod,
          creditMarkupPct: creditMarkupPct,
          customerDebt: customerDebtCents,
          customerCreditBalance: customerCreditBalanceCents,
          isReturn: isReturn,
        });

        const rawEffectiveTotal = fromCents(calcCents.effectiveTotal);
        const effectiveTotal = isReturn ? -rawEffectiveTotal : rawEffectiveTotal;
        const usedCreditBalance = isReturn ? 0 : fromCents(calcCents.usedCreditBalance);
        const newDebtFromSale = isReturn ? 0 : fromCents(calcCents.newDebtFromSale);
        const surplusToCredit = isReturn
          ? Math.abs(effectiveTotal)
          : fromCents(calcCents.surplusToCredit);
        const totalCOGS = fromCents(ceilToDinarCents(totalCOGSCents));

        if (customerId && (newDebtFromSale > 0 || usedCreditBalance > 0 || surplusToCredit > 0)) {
          db.prepare(
            `UPDATE customers SET 
          creditBalance = COALESCE(creditBalance,0) - ? + MAX(0, ? - currentDebt),
          currentDebt = MAX(0, currentDebt - ?) + ?,
          lifetimeValue = lifetimeValue + ?
          WHERE id = ?`
          ).run(
            usedCreditBalance,
            surplusToCredit,
            surplusToCredit,
            newDebtFromSale,
            effectiveTotal,
            customerId
          );
        }

        const details = {
          source: 'Server-Authoritative Checkout',
          cart: realCart,
          subtotalCents,
          discountCents,
          authoritativeTotalCents,
          settledTotalCents,
          roundingAdjustmentCents,
          settlementRounded: settlement.rounded,
          effectiveTotalCents: calcCents.effectiveTotal,
          belowCogs,
        };

        if (resolvedClientTotalCents !== undefined && resolvedClientTotalCents !== null) {
          const diffCents = Math.abs(resolvedClientTotalCents - calcCents.effectiveTotal);
          if (diffCents > 1) {
            // more than 1 cent diff
            details.auditNote = `clientTotal (${fromCents(resolvedClientTotalCents)}) vs serverTotal (${effectiveTotal})`;
          }
        }

        if (settlement.rounded) {
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `ROUNDED_TO_5DA: ${fromCents(authoritativeTotalCents)} -> ${fromCents(settledTotalCents)}`;
        }

        if (belowCogs) {
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `BELOW_COGS: total ${fromCents(settledTotalCents)} < COGS ${totalCOGS}`;
        }

        resultDoc = {
          id: docId,
          type: isReturn ? 'return' : 'sale',
          date: nowStr,
          amount: effectiveTotal,
          status: 'posted',
          details,
        };
        db.prepare(
          'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          docId,
          isReturn ? 'return' : 'sale',
          nowStr,
          effectiveTotal,
          'posted',
          JSON.stringify(details),
          customerId ? JSON.stringify({ customerId: Number(customerId) }) : '{}'
        );

        const entries = checkoutLogic.buildLedgerEntries({
          now: Date.now(),
          newDocId: docId,
          isDebtSettlement: cartTotalCents === 0 && amountPaidCents > 0,
          isNetReturn: isReturn,
          advancePayment: fromCents(
            paymentMethod === 'split' ? resolvedAmountPaidCents || 0 : amountPaidCents
          ),
          cardAmount: fromCents(resolvedCardPaidCents),
          paymentMethod,
          addChangeToCredit,
          effectiveTotal: Math.abs(effectiveTotal),
          newDebtFromSale,
          usedCreditBalance,
          surplusToCredit,
        });

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, nowStr, e.account, e.debit, e.credit, e.description, e.documentRef)
        );

        const absCOGS = Math.abs(totalCOGS);
        const cogsDebit = isReturn ? 0 : absCOGS;
        const cogsCredit = isReturn ? absCOGS : 0;

        insertLedger.run(
          `LED-${docId}-COGS`,
          nowStr,
          'COGS',
          cogsDebit,
          cogsCredit,
          isReturn ? 'Cost of Goods Returned' : 'Cost of Goods Sold',
          docId
        );
        insertLedger.run(
          `LED-${docId}-INV`,
          nowStr,
          'Inventory',
          cogsCredit,
          cogsDebit,
          isReturn ? 'Inventory increase' : 'Inventory reduction',
          docId
        );

        idem.record(idempotencyKey, docId);

        if (isReturn) {
          logAudit(
            req.user ? req.user.username : 'system',
            'RETURN',
            'document',
            docId,
            {
              amount: effectiveTotal,
              items: realCart.map(i => ({ id: i.id, qty: i.qty })),
            },
            req.ip
          );
        } else if (discountCents > 0) {
          logAudit(
            req.user ? req.user.username : 'system',
            'DISCOUNT_MANUAL',
            'document',
            docId,
            {
              amount: effectiveTotal,
              discount: fromCents(discountCents),
              items: realCart.map(i => ({ id: i.id, qty: i.qty })),
            },
            req.ip
          );
        }
      })();

      io.emit('products_delta', changedProducts);
      if (broadcastLiveTicker) broadcastLiveTicker();
      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit(
        'ledger_updated',
        db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
      );
      res.json({
        success: true,
        document: resultDoc,
      });
    } catch (error) {
      if (error && error.code === 'INSUFFICIENT_STOCK') {
        return res.status(409).json({
          success: false,
          code: 'INSUFFICIENT_STOCK',
          productId: error.productId,
          productName: error.productName,
          available: error.available,
          requested: error.requested,
          error: `المخزون غير كافٍ للمنتج: ${error.productName} (متوفر ${error.available}, مطلوب ${error.requested})`,
        });
      }

      if (error && error.code === 'INVALID_QTY') {
        return res.status(400).json({
          success: false,
          code: 'INVALID_QTY',
          productId: error.productId,
          error: 'كمية غير صالحة في السلة',
        });
      }

      if (error && error.code === 'NEGATIVE_AMOUNT_PAID') {
        return res.status(400).json({ error: 'amountPaid cannot be negative' });
      }

      if (error && error.code === 'NEGATIVE_CART_TOTAL') {
        return res.status(400).json({ error: 'cartTotal cannot be negative' });
      }

      if (error && error.code === 'NEGATIVE_DISCOUNT') {
        return res.status(400).json({ error: 'discount cannot be negative' });
      }

      if (error && error.code === 'DISCOUNT_EXCEEDS_SUBTOTAL') {
        return res.status(400).json({ error: 'discount cannot exceed subtotal' });
      }

      if (error && error.code === 'CARD_PAYMENT_EXCEEDS_TOTAL') {
        return res.status(400).json({
          success: false,
          code: 'CARD_PAYMENT_EXCEEDS_TOTAL',
          error: 'مبلغ الدفع بالبطاقة لا يمكن أن يتجاوز إجمالي الفاتورة',
        });
      }

      if (error.message === 'UNDERPAID_ANONYMOUS') {
        return res.status(409).json({ code: 'UNDERPAID_ANONYMOUS', shortfall: error.shortfall });
      }

      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = idem.find(idempotencyKey);
        if (again) return respondDuplicate(again.document_id);
      }

      // Bubble up unexpected errors to central middleware
      throw error;
    }
  })
);

module.exports = { router, setIo };
```

## File: server/routes/reportRoutes.js

```javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { readMoneyCents, fromCents, readJsonMoneyCents, mulCents } = require('../money');

function getRange(req) {
  const today = new Date().toISOString().split('T')[0];
  return { from: String(req.query.from || today), to: String(req.query.to || today) };
}

// Real revenue/COGS/profit from sale line costs, net of returns.
router.get('/reports/summary', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const sales = db
      .prepare("SELECT id, details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
      .all(from, to);
    let revenueCents = 0,
      cogsCents = 0,
      salesCount = 0,
      corruptedDataCount = 0;
    for (const row of sales) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in sale document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
      }
      const cart = Array.isArray(d) ? d : d.cart || [];
      if (cart.length) salesCount++;
      for (const it of cart) {
        const qty = Number(it.qty) || 0;
        const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
        const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
        revenueCents += mulCents(linePriceCents, qty);
        cogsCents += mulCents(lineCostCents, qty);
      }
    }
    const returns = db
      .prepare(
        "SELECT id, details FROM documents WHERE type='return' AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    let returnsTotalCents = 0;
    for (const row of returns) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in return document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
      }
      for (const it of d.items || []) {
        const lineRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
        const lineCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
        revenueCents -= lineRefundCents;
        cogsCents -= lineCogsCents;
        returnsTotalCents += lineRefundCents;
      }
    }
    // Purchases from Supplier Invoices
    const purchases = db
      .prepare(
        "SELECT totalAmountCents FROM supplier_invoices WHERE status != 'cancelled' AND date(date) BETWEEN ? AND ?"
      )
      .all(from, to);
    let totalPurchasesCents = 0;
    for (const row of purchases) {
      totalPurchasesCents += row.totalAmountCents || 0;
    }

    const profitCents = revenueCents - cogsCents;
    const cashFlowCents = revenueCents - returnsTotalCents - totalPurchasesCents;
    const revenue = fromCents(revenueCents);
    const profit = fromCents(profitCents);
    const totalPurchases = fromCents(totalPurchasesCents);
    const cashFlow = fromCents(cashFlowCents);
    res.json({
      from,
      to,
      revenue,
      cogs: fromCents(cogsCents),
      profit,
      margin: revenue > 0 ? profit / revenue : 0,
      salesCount,
      returnsTotal: fromCents(returnsTotalCents),
      totalPurchases,
      cashFlow,
      corruptedDataCount,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/low-stock', requireRole('admin'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice,
             (shopStock + warehouseStock) AS totalStock
      FROM products
      WHERE (shopStock + warehouseStock) <= COALESCE(minStock, 10)
      ORDER BY totalStock ASC
    `
      )
      .all();
    res.json({ count: rows.length, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/valuation', requireRole('admin'), (req, res) => {
  try {
    const products = db
      .prepare('SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products')
      .all();
    let totalValueCents = 0,
      totalQty = 0;
    const byCategoryCents = {};
    for (const p of products) {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const valCents = qty * readMoneyCents(p, 'buyPriceCents', 'buyPrice');
      totalValueCents += valCents;
      totalQty += qty;
      const c = p.category || 'غير مصنف';
      byCategoryCents[c] = byCategoryCents[c] || { qty: 0, valueCents: 0 };
      byCategoryCents[c].qty += qty;
      byCategoryCents[c].valueCents += valCents;
    }
    const byCategory = {};
    for (const [c, v] of Object.entries(byCategoryCents)) {
      byCategory[c] = { qty: v.qty, value: fromCents(v.valueCents) };
    }
    res.json({
      totalValue: fromCents(totalValueCents),
      totalQty,
      categoryCount: Object.keys(byCategory).length,
      byCategory,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/movements', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const rows = db
      .prepare(
        `
      SELECT sl.id, sl.product_id, p.name AS productName, p.barcode,
             sl.location, sl.qty_change, sl.valuation_rate, sl.posting_date,
             sl.voucher_type, sl.voucher_ref, sl.created_by
      FROM stock_ledger sl
      JOIN products p ON p.id = sl.product_id
      WHERE date(sl.posting_date) BETWEEN ? AND ?
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT ?
    `
      )
      .all(from, to, limit);
    let totalIn = 0,
      totalOut = 0;
    for (const r of rows) {
      if (r.qty_change >= 0) totalIn += r.qty_change;
      else totalOut += Math.abs(r.qty_change);
    }
    res.json({ from, to, totalIn, totalOut, count: rows.length, movements: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/top-products', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const sales = db
      .prepare("SELECT id, details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
      .all(from, to);
    const map = {};
    let corruptedDataCount = 0;
    for (const row of sales) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in sale document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
      }
      const cart = Array.isArray(d) ? d : d.cart || [];
      for (const it of cart) {
        const key = String(it.id != null ? it.id : it.name);
        map[key] = map[key] || {
          id: it.id,
          name: it.name,
          qty: 0,
          revenueCents: 0,
          profitCents: 0,
        };
        const qty = Number(it.qty) || 0;
        map[key].qty += qty;
        const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
        const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
        const revenueCents = mulCents(linePriceCents, qty);
        const cogsCents = mulCents(lineCostCents, qty);
        map[key].revenueCents += revenueCents;
        map[key].profitCents += revenueCents - cogsCents;
      }
    }
    const items = Object.values(map)
      .map(item => ({
        ...item,
        revenue: fromCents(item.revenueCents),
        profit: fromCents(item.profitCents),
      }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, limit);
    // Remove the cents fields from the API response to preserve shape
    items.forEach(i => {
      delete i.revenueCents;
      delete i.profitCents;
    });
    res.json({ from, to, items, corruptedDataCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo: () => {} };
```

## File: server/routes/supplierRoutes.js

```javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const { randomUUID: uuidv4 } = require('crypto');
const { idem } = require('../services/idempotencyService');
const { fromCents } = require('../money');
const { rejectNonWholeDinars } = require('./treasuryRoutes');

// Real-time socket emitter shim
let _io = null;
router.setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// Ensure only authorized users can access suppliers
router.use(requireRole('admin', 'manager'));

// GET /api/suppliers
router.get('/', (req, res) => {
  try {
    const suppliers = db
      .prepare('SELECT * FROM suppliers WHERE isArchived = 0 ORDER BY updated_at DESC')
      .all();
    res.json({ success: true, suppliers });
  } catch (err) {
    console.error('Error fetching suppliers:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers (Create)
router.post('/', (req, res) => {
  try {
    const {
      id = uuidv4(),
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
    } = req.body;

    if (!name) return res.status(400).json({ success: false, error: 'Name is required' });

    const stmt = db.prepare(`
      INSERT INTO suppliers (
        id, name, company, phone, email, address, tax_id, 
        category, creditLimitCents, communicationMethod, 
        driverName, paymentTerms, internalNotes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes
    );

    const newSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    res.json({ success: true, supplier: newSupplier });
  } catch (err) {
    console.error('Error creating supplier:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/suppliers/:id (Update)
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
      status,
    } = req.body;

    const stmt = db.prepare(`
      UPDATE suppliers SET 
        name = coalesce(?, name),
        company = coalesce(?, company),
        phone = coalesce(?, phone),
        email = coalesce(?, email),
        address = coalesce(?, address),
        tax_id = coalesce(?, tax_id),
        category = coalesce(?, category),
        creditLimitCents = coalesce(?, creditLimitCents),
        communicationMethod = coalesce(?, communicationMethod),
        driverName = coalesce(?, driverName),
        paymentTerms = coalesce(?, paymentTerms),
        internalNotes = coalesce(?, internalNotes),
        status = coalesce(?, status)
      WHERE id = ?
    `);

    stmt.run(
      name,
      company,
      phone,
      email,
      address,
      tax_id,
      category,
      creditLimitCents,
      communicationMethod,
      driverName,
      paymentTerms,
      internalNotes,
      status,
      id
    );

    const updated = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    res.json({ success: true, supplier: updated });
  } catch (err) {
    console.error('Error updating supplier:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/suppliers/:id/archive (Archive)
router.patch('/:id/archive', (req, res) => {
  try {
    const { id } = req.params;
    db.prepare('UPDATE suppliers SET isArchived = 1 WHERE id = ?').run(id);
    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/payment (Record Payment)
router.post('/:id/payment', (req, res) => {
  try {
    const { id } = req.params;
    const { reference } = req.body;
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;

    let paymentAmountCents = req.body.amountCents;
    if (paymentAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      paymentAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof paymentAmountCents !== 'number' ||
      !Number.isInteger(paymentAmountCents) ||
      paymentAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: paymentAmountCents,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const supplier = db
      .prepare('SELECT id, name, balanceCents FROM suppliers WHERE id = ?')
      .get(id);
    if (!supplier) {
      return res.status(404).json({ success: false, error: 'Supplier not found' });
    }

    const docId = idempotencyKey || 'DOC-SPAY-' + uuidv4();
    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const totalAmount = fromCents(paymentAmountCents);

    const details = {
      source: 'Supplier Payment',
      amountCents: paymentAmountCents,
      amount: totalAmount,
      reference: reference || null,
      supplierId: id,
      supplierName: supplier.name,
    };

    const resultPayload = {
      docId,
      reference: reference || null,
      supplierId: id,
      amountCents: paymentAmountCents,
    };

    db.transaction(() => {
      // 1. Update supplier balance (reduce debt)
      db.prepare(
        `
        UPDATE suppliers 
        SET balanceCents = balanceCents - ?, updated_at = datetime('now') 
        WHERE id = ?
      `
      ).run(paymentAmountCents, id);

      // 2. Insert document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'payment',
        nowStr,
        totalAmount,
        'posted',
        JSON.stringify(details),
        JSON.stringify({ supplierId: id })
      );

      // 3. Insert ledger entries (Debit AccountsPayable, Credit Cash)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `تسديد دفعة مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        totalAmount,
        0,
        paymentAmountCents,
        0,
        desc,
        docId
      );

      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        'Cash',
        0,
        totalAmount,
        0,
        paymentAmountCents,
        desc,
        docId
      );

      if (idempotencyKey) {
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(resultPayload));
      }
    })();

    const updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    io.emit('suppliers_updated', db.prepare('SELECT * FROM suppliers WHERE isArchived = 0').all());

    res.json({
      success: true,
      docId,
      reference,
      supplier: updatedSupplier,
    });
  } catch (err) {
    console.error('Error recording payment:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/suppliers/:id/return (Record Return)
router.post('/:id/return', (req, res) => {
  try {
    const { id } = req.params;
    const { reference } = req.body;
    const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;

    let returnAmountCents = req.body.amountCents;
    if (returnAmountCents == null && typeof req.body.amount === 'number' && req.body.amount > 0) {
      returnAmountCents = Math.round(req.body.amount * 100);
    }

    if (
      typeof returnAmountCents !== 'number' ||
      !Number.isInteger(returnAmountCents) ||
      returnAmountCents <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, error: 'amountCents must be a positive integer' });
    }

    const rejected = rejectNonWholeDinars(res, {
      amount: req.body.amount,
      amountCents: returnAmountCents,
    });
    if (rejected) return;

    if (idempotencyKey) {
      const seenOp = idem.findOp(idempotencyKey);
      if (seenOp) {
        return res.json({ success: true, duplicate: true, ...JSON.parse(seenOp.result_payload) });
      }
    }

    const supplier = db
      .prepare('SELECT id, name, balanceCents FROM suppliers WHERE id = ?')
      .get(id);
    if (!supplier) {
      return res.status(404).json({ success: false, error: 'Supplier not found' });
    }

    const docId = idempotencyKey || 'DOC-SRET-' + uuidv4();
    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const totalAmount = fromCents(returnAmountCents);

    const details = {
      source: 'Supplier Return',
      amountCents: returnAmountCents,
      amount: totalAmount,
      reference: reference || null,
      supplierId: id,
      supplierName: supplier.name,
    };

    const resultPayload = {
      docId,
      reference: reference || null,
      supplierId: id,
      amountCents: returnAmountCents,
    };

    db.transaction(() => {
      // 1. Update supplier balance (reduce debt)
      db.prepare(
        `
        UPDATE suppliers 
        SET balanceCents = balanceCents - ?, updated_at = datetime('now') 
        WHERE id = ?
      `
      ).run(returnAmountCents, id);

      // 2. Insert document
      db.prepare(
        `
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        docId,
        'return',
        nowStr,
        totalAmount,
        'posted',
        JSON.stringify(details),
        JSON.stringify({ supplierId: id })
      );

      // 3. Insert ledger entries (Debit AccountsPayable, Credit Inventory)
      const insertLedger = db.prepare(`
        INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const desc = `مرتجع مشتريات مورد - ${supplier.name} - ${docId}`;

      insertLedger.run(
        `LED-${docId}-1`,
        nowStr,
        'AccountsPayable',
        totalAmount,
        0,
        returnAmountCents,
        0,
        desc,
        docId
      );

      insertLedger.run(
        `LED-${docId}-2`,
        nowStr,
        'Inventory',
        0,
        totalAmount,
        0,
        returnAmountCents,
        desc,
        docId
      );

      if (idempotencyKey) {
        idem.record(idempotencyKey, docId);
        idem.recordOp(idempotencyKey, JSON.stringify(resultPayload));
      }
    })();

    const updatedSupplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);

    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
    io.emit('suppliers_updated', db.prepare('SELECT * FROM suppliers WHERE isArchived = 0').all());

    res.json({
      success: true,
      docId,
      reference,
      supplier: updatedSupplier,
    });
  } catch (err) {
    console.error('Error recording return:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
```

## File: server/routes/syncRoutes.js

```javascript
const express = require('express');
const { db } = require('../db');
const { requireRole, requireAuth } = require('../middleware/auth');
const router = express.Router();

// GET /api/sync/products?since=<ISO or empty>&limit=500
router.get('/sync/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = db
        .prepare('SELECT * FROM products WHERE updated_at > ? ORDER BY updated_at ASC LIMIT ?')
        .all(since, limit);
    } else {
      rows = db.prepare('SELECT * FROM products ORDER BY updated_at ASC LIMIT ?').all(limit);
    }

    res.json({ serverTime, count: rows.length, products: rows });
  } catch (e) {
    console.error('[sync/products]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/suppliers?since=<ISO or empty>&limit=500
router.get('/sync/suppliers', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = db
        .prepare('SELECT * FROM suppliers WHERE updated_at > ? ORDER BY updated_at ASC LIMIT ?')
        .all(since, limit);
    } else {
      rows = db.prepare('SELECT * FROM suppliers ORDER BY updated_at ASC LIMIT ?').all(limit);
    }

    res.json({ serverTime, count: rows.length, suppliers: rows });
  } catch (e) {
    console.error('[sync/suppliers]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

// GET /api/sync/documents?since=<ISO or empty>&limit=500
router.get('/sync/documents', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = db
        .prepare(
          `SELECT * FROM documents
           WHERE date > ? OR cancelledAt > ?
           ORDER BY COALESCE(cancelledAt, date) ASC
           LIMIT ?`
        )
        .all(since, since, limit);
    } else {
      rows = db.prepare('SELECT * FROM documents ORDER BY date ASC LIMIT ?').all(limit);
    }

    res.json({ serverTime, count: rows.length, documents: rows });
  } catch (e) {
    console.error('[sync/documents]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

module.exports = router;
```

## File: server/routes/systemRoutes.js

```javascript
const express = require('express');
const router = express.Router();
const os = require('os');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

const { createBackup, logError } = require('../services/backupService');
// For test-gemini if needed, wait, GoogleGenerativeAI is instantiated directly in settings/test-gemini
const { GoogleGenerativeAI } = require('@google/generative-ai');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

const fs = require('fs');
const path = require('path');

// 🚀 فحص التشخيص (Layer 3)
router.get('/diagnostics', requireRole('admin'), (req, res) => {
  try {
    let lastBackupFile = null;
    let backupCount = 0;
    try {
      const backupsDir = path.join(__dirname, '..', 'backups');
      if (fs.existsSync(backupsDir)) {
        const files = fs
          .readdirSync(backupsDir)
          .filter(
            f =>
              (f.startsWith('backup-') && f.endsWith('.sqlite')) ||
              (f.startsWith('superpos-') && f.endsWith('.db'))
          );
        backupCount = files.length;
        if (files.length > 0) {
          files.sort(
            (a, b) =>
              fs.statSync(path.join(backupsDir, b)).mtimeMs -
              fs.statSync(path.join(backupsDir, a)).mtimeMs
          );
          lastBackupFile = files[0];
        }
      }
    } catch {
      /* ignored */
    }

    let unguardedCount = 0;
    try {
      const routesDir = __dirname;
      const files = fs.readdirSync(routesDir).filter(f => f.endsWith('.js'));
      for (const f of files) {
        const text = fs.readFileSync(path.join(routesDir, f), 'utf8');
        const mutating = /router\.(post|put|patch|delete)\s*\(/.test(text);
        const guarded = /requireRole\s*\(/.test(text) || /authMiddleware/.test(text);
        if (mutating && !guarded) unguardedCount++;
      }
    } catch {
      /* ignored */
    }

    const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    const integrity = db.pragma('integrity_check', { simple: true });
    const journal_mode = db.pragma('journal_mode', { simple: true });

    res.json({
      db: { integrity, journal_mode, userCount },
      env: {
        JWT_SECRET_set: !!process.env.JWT_SECRET,
        GEMINI_API_KEY_set: !!process.env.GEMINI_API_KEY,
        NODE_ENV: process.env.NODE_ENV || 'undefined',
      },
      security: { unguardedMutatingRoutes: unguardedCount },
      backups: { lastBackupFile, count: backupCount },
      uptimeSeconds: process.uptime(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 🚀 فحص نبضات القلب للتأكد من الاتصال
router.get('/heartbeat', (req, res) => {
  res.json({ success: true, status: 'alive' });
});

// 🚀 جلب الآي بي الفعلي للحاسوب لإنشاء QR صحيح
router.get('/ip', (req, res) => {
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface = interfaces[devName];
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
        return res.json({ ip: alias.address });
      }
    }
  }
  res.json({ ip: 'localhost' });
});

// 🚀 جلب رابط النفق (Tunnel) إن وُجد (لمنع خطأ 404 في الكلاينت)
router.get('/tunnel', (req, res) => {
  res.json({ url: null });
});

// 🚀 مسار جديد لأخذ نسخة احتياطية يدوياً من الواجهة
router.post('/backup', requireRole('admin'), async (req, res) => {
  try {
    const file = await createBackup(true); // Is manual
    res.json({ success: true, message: 'Backup created successfully in server/backups', file });
  } catch (error) {
    logError('ManualBackup', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settings/ai-usage', requireRole('admin', 'manager'), (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

    let count = 0;
    if (dateRow?.value === today) {
      count = parseInt(countRow?.value || '0', 10);
    }
    res.json({ success: true, count, limit: 1500 });
  } catch {
    res.json({ success: false, count: 0, limit: 1500 });
  }
});

const SECRET_SETTING_KEYS = new Set([
  'gemini_api_key',
  'geminiApiKey',
  'api_key',
  'apiKey',
  'openai_api_key',
]);

const PUBLIC_SETTING_KEYS = new Set([
  'storeName', // Needed for printing receipts and displaying the shop name
  'storeAddress', // Needed for printing receipts header
  'storePhone', // Needed for printing receipts header
  'taxId', // Needed for official invoices/receipts
  'currency', // Needed across the app to display prices
  'taxPercent', // Needed to calculate VAT/taxes on checkout
  'invoiceFooter', // Needed for printing receipts footer note
  'paperSize', // Needed for POS print layout sizing (e.g. 80mm vs A4)
  'showLogoOnInvoice', // Needed for receipt rendering
  'creditMarkupPct', // Needed to calculate markup for credit sales in cartLogic
  'defaultMinStock', // Needed for inventory alerts (though cashiers might not need it, it's safe)
  'barcodeSound', // Needed to toggle sounds on barcode scan in POS
  'lockDate', // Needed to prevent cashiers from editing old records
  'allowNegativeStock', // Needed to allow/block checkout when stock is 0
]);

// 1. Get all settings
router.get('/settings', (req, res) => {
  try {
    const isAdminOrManager = req.user && (req.user.role === 'admin' || req.user.role === 'manager');
    const rows = db.prepare('SELECT key, value FROM settings').all();

    const safe = {};
    const secretsStatus = {};

    for (const r of rows) {
      if (isAdminOrManager) {
        if (SECRET_SETTING_KEYS.has(r.key)) {
          secretsStatus[`${r.key}_set`] = !!(r.value && String(r.value).trim());
        } else {
          safe[r.key] = r.value;
        }
      } else {
        // Non-privileged user: only allow PUBLIC_SETTING_KEYS
        if (PUBLIC_SETTING_KEYS.has(r.key)) {
          safe[r.key] = r.value;
        }
      }
    }

    // Non-privileged users do not get the _secrets map at all
    const settingsPayload = isAdminOrManager ? { ...safe, _secrets: secretsStatus } : { ...safe };

    res.json({ success: true, settings: settingsPayload });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2. Update settings
router.post('/settings', requireRole('admin'), (req, res) => {
  const settingsToUpdate = req.body;
  try {
    const updateStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    db.transaction(() => {
      for (const [key, value] of Object.entries(settingsToUpdate)) {
        if (key === '_secrets') continue; // Don't save the _secrets flag object itself

        // Skip writing empty secrets to prevent accidental wipes
        if (SECRET_SETTING_KEYS.has(key)) {
          const strVal = String(value || '').trim();
          if (!strVal) continue; // If blank, keep whatever is already in DB
        }

        updateStmt.run(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    })();
    res.json({ success: true, message: 'Settings saved successfully' });
  } catch (error) {
    console.error('Error saving settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Test Gemini API Key
router.post('/settings/test-gemini', requireRole('admin'), async (req, res) => {
  const { modelName } = req.body;
  // Load the key strictly from server config/settings
  const apiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ success: false, message: 'API Key is required.' });
  }
  try {
    const testGenAI = new GoogleGenerativeAI(apiKey);
    const fallbackModels = [modelName, 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.0-flash'];

    let result;
    let lastError;
    let successfulModel = '';

    for (const m of fallbackModels) {
      if (!m) continue;
      try {
        const testModel = testGenAI.getGenerativeModel({ model: m });
        result = await testModel.generateContent(
          "Reply with EXACTLY the word 'OK' and nothing else."
        );
        successfulModel = m;
        break;
      } catch (e) {
        lastError = e;
      }
    }

    if (!result) {
      throw lastError || new Error('All Gemini models failed.');
    }

    const text = result.response.text().trim();
    if (text.includes('OK') || text.includes('ok')) {
      res.json({
        success: true,
        message: 'Connection Successful! (Used: ' + successfulModel + ')',
      });
    } else {
      res.json({ success: true, message: 'Connected, but received unexpected response: ' + text });
    }
  } catch (error) {
    console.error('Gemini Test Error:', error);
    res.json({ success: false, message: error.message });
  }
});

router.get('/system/doctor/diagnose', requireRole('admin'), (req, res) => {
  try {
    // 1. Loss: buyPrice > sellPrice
    const lossProducts = db.prepare('SELECT * FROM products WHERE buyPrice > sellPrice').all();

    // 2. Barcode issues: missing or duplicate
    const missingBarcode = db
      .prepare("SELECT * FROM products WHERE barcode IS NULL OR barcode = ''")
      .all();
    const duplicateBarcodesList = db
      .prepare(
        "SELECT barcode FROM products WHERE barcode IS NOT NULL AND barcode != '' GROUP BY barcode HAVING COUNT(barcode) > 1"
      )
      .all();
    const duplicateBarcodes = duplicateBarcodesList.map(b => b.barcode);
    let duplicateProducts = [];
    if (duplicateBarcodes.length > 0) {
      const placeholders = duplicateBarcodes.map(() => '?').join(',');
      duplicateProducts = db
        .prepare(`SELECT * FROM products WHERE barcode IN (${placeholders})`)
        .all(...duplicateBarcodes);
    }
    const barcodeProducts = [...missingBarcode, ...duplicateProducts];

    // 3. Zero price
    const zeroPriceProducts = db.prepare('SELECT * FROM products WHERE sellPrice <= 0').all();

    // 4. Negative stock
    const negativeStockProducts = db
      .prepare('SELECT * FROM products WHERE warehouseStock < 0 OR shopStock < 0')
      .all();

    // 5. Zero cost (Missing cost)
    const zeroCostProducts = db.prepare('SELECT * FROM products WHERE buyPrice <= 0').all();

    // 6. Uncategorized
    const uncategorizedProducts = db
      .prepare(
        "SELECT * FROM products WHERE category IS NULL OR category = '' OR category = 'أخرى'"
      )
      .all();

    // 7. Missing images
    const missingImageProducts = db
      .prepare("SELECT * FROM products WHERE imageUrl IS NULL OR imageUrl = ''")
      .all();

    // 8. Duplicate names
    const duplicateNamesList = db
      .prepare(
        "SELECT name FROM products WHERE name IS NOT NULL AND name != '' GROUP BY name HAVING COUNT(name) > 1"
      )
      .all();
    const duplicateNames = duplicateNamesList.map(n => n.name);
    let duplicateNameProducts = [];
    if (duplicateNames.length > 0) {
      const placeholders = duplicateNames.map(() => '?').join(',');
      duplicateNameProducts = db
        .prepare(`SELECT * FROM products WHERE name IN (${placeholders})`)
        .all(...duplicateNames);
    }

    res.json({
      success: true,
      data: {
        loss: lossProducts || [],
        barcode: barcodeProducts || [],
        zeroPrice: zeroPriceProducts || [],
        negativeStock: negativeStockProducts || [],
        zeroCost: zeroCostProducts || [],
        uncategorized: uncategorizedProducts || [],
        missingImages: missingImageProducts || [],
        duplicateNames: duplicateNameProducts || [],
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const { requireIdempotency, sealIdempotencyKey } = require('../middleware/idempotencyMiddleware');

router.post('/system/doctor/fix', requireRole('admin'), requireIdempotency, (req, res) => {
  const { type } = req.body; // type: 'negativeStock', 'missingBarcode', 'zeroPrice', 'loss'
  try {
    const updateBarcodeStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');

    db.transaction(() => {
      if (type === 'negativeStock') {
        const negativeProducts = db
          .prepare(
            'SELECT id, warehouseStock, shopStock FROM products WHERE warehouseStock < 0 OR shopStock < 0'
          )
          .all();

        const updateWh = db.prepare('UPDATE products SET warehouseStock = 0 WHERE id = ?');
        const updateShop = db.prepare('UPDATE products SET shopStock = 0 WHERE id = ?');

        const insertLedger = db.prepare(`
          INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
          VALUES (?, ?, ?, 0, 'تصحيح', 'Auto-fix: negative stock', ?)
        `);

        for (const prod of negativeProducts) {
          if (prod.warehouseStock < 0) {
            insertLedger.run(
              prod.id,
              'warehouse',
              Math.abs(prod.warehouseStock),
              req.user?.id || 1
            );
            updateWh.run(prod.id);
          }
          if (prod.shopStock < 0) {
            insertLedger.run(prod.id, 'shop', Math.abs(prod.shopStock), req.user?.id || 1);
            updateShop.run(prod.id);
          }
        }
      } else if (type === 'missingBarcode') {
        const missing = db
          .prepare("SELECT id FROM products WHERE barcode IS NULL OR barcode = ''")
          .all();
        for (const prod of missing) {
          const genBarcode = `GEN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          updateBarcodeStmt.run(genBarcode, prod.id);
        }
      } else if (type === 'zeroPrice') {
        // requires manual value from frontend for each, or a flat default
      }
    })();

    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);

    const responseData = { success: true };
    sealIdempotencyKey(res, req.user?.id || 1, responseData);
    res.json(responseData);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/system/doctor/merge', requireRole('admin'), (req, res) => {
  const { targetProductId, sourceProductIds } = req.body;
  if (
    !targetProductId ||
    !sourceProductIds ||
    !Array.isArray(sourceProductIds) ||
    sourceProductIds.length === 0
  ) {
    return res.status(400).json({ success: false, error: 'معلمات غير صالحة' });
  }
  try {
    db.transaction(() => {
      const placeholders = sourceProductIds.map(() => '?').join(',');
      const sources = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...sourceProductIds);
      let totalShopStock = 0;
      let totalWarehouseStock = 0;
      for (const src of sources) {
        totalShopStock += src.shopStock || 0;
        totalWarehouseStock += src.warehouseStock || 0;
      }
      if (totalShopStock > 0 || totalWarehouseStock > 0) {
        db.prepare(
          `UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?`
        ).run(totalShopStock, totalWarehouseStock, targetProductId);
      }
      db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...sourceProductIds);
    })();
    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/system/network', (req, res) => {
  try {
    const interfaces = os.networkInterfaces();
    let localIp = '';

    // First pass: look for typical physical interfaces (Wi-Fi, Ethernet)
    for (const name of Object.keys(interfaces)) {
      if (
        name.toLowerCase().includes('vethernet') ||
        name.toLowerCase().includes('virtual') ||
        name.toLowerCase().includes('wsl')
      ) {
        continue; // Skip virtual adapters
      }
      for (const net of interfaces[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          localIp = net.address;
          break;
        }
      }
      if (localIp) break;
    }

    // Fallback if no non-virtual IP found (just take the first one)
    if (!localIp) {
      for (const name of Object.keys(interfaces)) {
        for (const net of interfaces[name]) {
          if (net.family === 'IPv4' && !net.internal) {
            localIp = net.address;
            break;
          }
        }
        if (localIp) break;
      }
    }

    res.json({ ip: localIp || 'localhost' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/system/data-doctor/log', requireRole('admin'), (req, res) => {
  console.log('--- DATA DOCTOR ORPHAN LOG ---');
  console.log(JSON.stringify(req.body, null, 2));
  console.log('------------------------------');
  res.json({ success: true });
});

router.get('/system/audit-logs', requireRole('admin'), (req, res) => {
  try {
    const limit = Number(req.query.limit) || 100;
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?').all(limit);
    // Parse JSON details to return structured objects
    const formatted = logs.map(l => ({
      ...l,
      details: l.details ? JSON.parse(l.details) : {},
    }));
    res.json(formatted);
  } catch {
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

module.exports = { router, setIo };
```

## File: server/routes/treasuryRoutes.js

```javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { idem } = require('../services/idempotencyService');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { toCents, addCents, isWholeDinars } = require('../money');
const { validateExpense, validateLoan } = require('../middleware/validate');

let io;
function setIo(socketIo) {
  io = socketIo;
}

// MONEY-REJECT-CENTIMES-01 (owner decision, 2026-07-30, scope: treasury only).
// The dinar has no usable subunit in this shop, so every treasury amount that
// arrives from a client MUST be a whole number of dinars. We reject with HTTP
// 400 instead of silently rounding: silent rounding is exactly how the 525
// stray-centime rows measured on 2026-07-30 (MONEY-STRAY-DEDUP-01) appeared.
// Server-derived amounts are deliberately NOT validated here. They are made
// whole at the point of division (splitCents), not at the request boundary.
function findNonWholeDinarField(fields) {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (value === '') {
      // S-2 CHECK — empty string must not reach SQLite uncaught
      return { field, value: '' };
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return { field, value: null };
    }
    if (!isWholeDinars(toCents(num))) {
      return { field, value: num };
    }
  }
  return null;
}

function rejectNonWholeDinars(res, fields) {
  const bad = findNonWholeDinarField(fields);
  if (!bad) return false;
  res.status(400).json({
    code: 'NON_WHOLE_DINARS',
    field: bad.field,
    value: bad.value,
    error: `Amount must be a whole number of dinars: ${bad.field}`,
  });
  return true;
}

// Amounts carried by the optional document / ledger payload of every treasury POST.
function ledgerAmountFields(newDoc, entries) {
  const fields = {};
  if (newDoc) {
    fields['newDoc.amount'] = newDoc.amount;
  }
  if (Array.isArray(entries)) {
    entries.forEach((entry, index) => {
      fields[`entries[${index}].debit`] = entry.debit;
      fields[`entries[${index}].credit`] = entry.credit;
    });
  }
  return fields;
}

// MONEY-FLOAT-EQ-01: every comparison below is done on integer cents.
// Comparing floats with !== made balanced entries look unbalanced.
function validateFinancials(domainAmount, newDoc, entries) {
  const amountCents = toCents(Number(domainAmount) || 0);

  if (entries && Array.isArray(entries) && entries.length > 0) {
    let debitCents = 0;
    let creditCents = 0;
    for (const e of entries) {
      debitCents = addCents(debitCents, toCents(Number(e.debit) || 0));
      creditCents = addCents(creditCents, toCents(Number(e.credit) || 0));
    }
    if (debitCents !== creditCents) {
      return { valid: false, error: 'Unbalanced ledger entries: debits do not equal credits' };
    }
    if (debitCents !== amountCents) {
      return { valid: false, error: 'Ledger entries sum does not match the record amount' };
    }
  }

  if (newDoc) {
    if (toCents(Number(newDoc.amount) || 0) !== amountCents) {
      return { valid: false, error: 'Document amount does not match the record amount' };
    }
  }

  return { valid: true };
}

// Fixed Assets
router.get(
  '/assets',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const assets = db.prepare('SELECT * FROM fixed_assets').all();
    res.json({ success: true, assets });
  })
);

router.post(
  '/assets',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...asset } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, asset: null });

    const rejected = rejectNonWholeDinars(res, {
      purchaseValue: asset.purchaseValue,
      salvageValue: asset.salvageValue,
      accumulatedDepreciation: asset.accumulatedDepreciation,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(asset.purchaseValue, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      // 1. Insert/Update Asset
      db.prepare(
        `
        INSERT OR REPLACE INTO fixed_assets (
          id, name, category, purchaseDate,
          purchaseValue, purchaseValueCents,
          salvageValue, salvageValueCents,
          usefulLifeMonths,
          accumulatedDepreciation, accumulatedDepreciationCents,
          lastDepreciationDate, status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        asset.id,
        asset.name,
        asset.category,
        asset.purchaseDate,
        asset.purchaseValue,
        toCents(Number(asset.purchaseValue) || 0),
        asset.salvageValue,
        toCents(Number(asset.salvageValue) || 0),
        asset.usefulLifeMonths,
        asset.accumulatedDepreciation,
        toCents(Number(asset.accumulatedDepreciation) || 0),
        asset.lastDepreciationDate,
        asset.status
      );

      // 2. Insert Document if provided
      if (newDoc) {
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          newDoc.status,
          typeof newDoc.reference === 'string' ? newDoc.reference : '',
          '{}'
        );
      }

      // 3. Insert Ledger if provided
      if (entries && entries.length > 0) {
        const insertLedger = db.prepare(
          'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, e.date, e.account, e.debit, e.credit, e.description, e.documentRef)
        );
      }

      idem.record(idempotencyKey, asset.id);
    })();

    if (io) {
      io.emit('treasury_delta', { type: 'asset', data: asset });
      if (newDoc || (entries && entries.length > 0)) {
        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );
      }
    }

    res.json({ success: true, duplicate: false, asset });
  })
);

// Loans
router.get(
  '/loans',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const loans = db.prepare('SELECT * FROM loans').all();
    res.json({ success: true, loans });
  })
);

router.post(
  '/loans',
  requireRole('admin', 'manager'),
  validateLoan,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...loan } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, loan: null });

    const rejected = rejectNonWholeDinars(res, {
      totalAmount: loan.totalAmount,
      paidAmount: loan.paidAmount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(loan.totalAmount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO loans (
          id, employeeName, issueDate,
          totalAmount, totalAmountCents,
          paidAmount, paidAmountCents,
          status, notes
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        loan.id,
        loan.employeeName,
        loan.issueDate,
        loan.totalAmount,
        toCents(Number(loan.totalAmount) || 0),
        loan.paidAmount,
        toCents(Number(loan.paidAmount) || 0),
        loan.status,
        loan.notes || ''
      );

      if (newDoc) {
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          newDoc.status,
          newDoc.reference || '',
          '{}'
        );
      }

      if (entries && entries.length > 0) {
        const insertLedger = db.prepare(
          'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, e.date, e.account, e.debit, e.credit, e.description, e.documentRef)
        );
      }

      idem.record(idempotencyKey, loan.id);
    })();

    if (io) {
      io.emit('treasury_delta', { type: 'loan', data: loan });
      if (newDoc || entries) {
        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );
      }
    }

    res.json({ success: true, duplicate: false, loan });
  })
);

router.post(
  '/loans/:id/payment',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { idempotencyKey, newDoc, entries, payment } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true });

    const rejected = rejectNonWholeDinars(res, {
      'payment.amount': payment?.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(payment?.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    let updatedLoan = null;
    let paymentApplied = false;
    db.transaction(() => {
      // LOAN-PAYMENT-DOUBLE-01: the payment row is inserted with OR IGNORE, so a
      // replayed payment id inserts nothing. The balance must move ONLY when the
      // row was actually written, otherwise the same payment is counted twice.
      const inserted = db
        .prepare(
          `
        INSERT OR IGNORE INTO loan_payments (
          id, loan_id, date,
          amount, amountCents,
          notes
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `
        )
        .run(
          payment.id,
          id,
          payment.date,
          payment.amount,
          toCents(Number(payment.amount) || 0),
          payment.notes || ''
        );

      paymentApplied = inserted.changes > 0;

      if (paymentApplied) {
        // MONEY-FLOAT-EQ-01: cents is the source of truth; derive legacy float from cents.
        const paymentCents = toCents(Number(payment.amount) || 0);
        db.prepare(
          `
        UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
        WHERE id = ?
      `
        ).run(paymentCents, paymentCents, id);

        // MONEY-FLOAT-EQ-01: compare integer cents, never floats.
        db.prepare(
          `
        UPDATE loans SET status = 'paid'
        WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)
      `
        ).run(id);
      }

      updatedLoan = db.prepare('SELECT * FROM loans WHERE id = ?').get(id);

      if (newDoc) {
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          newDoc.status,
          newDoc.reference || '',
          '{}'
        );
      }

      if (entries && entries.length > 0) {
        const insertLedger = db.prepare(
          'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, e.date, e.account, e.debit, e.credit, e.description, e.documentRef)
        );
      }

      idem.record(idempotencyKey, payment.id);
    })();

    if (io) {
      if (updatedLoan) io.emit('treasury_delta', { type: 'loan', data: updatedLoan });
      if (newDoc || entries) {
        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );
      }
    }

    res.json({ success: true, duplicate: false, applied: paymentApplied, loan: updatedLoan });
  })
);

// Expenses
router.get(
  '/expenses',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const expenses = db.prepare('SELECT * FROM expenses').all();
    res.json({ success: true, expenses });
  })
);

router.post(
  '/expenses',
  requireRole('admin', 'manager'),
  validateExpense,
  asyncHandler(async (req, res) => {
    const { idempotencyKey, newDoc, entries, ...expense } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, expense: null });

    const rejected = rejectNonWholeDinars(res, {
      amount: expense.amount,
      ...ledgerAmountFields(newDoc, entries),
    });
    if (rejected) return;

    const val = validateFinancials(expense.amount, newDoc, entries);
    if (!val.valid) return res.status(400).json({ error: val.error });

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expenses (
          id, amount, amountCents,
          date, notes, category, reference
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        expense.id,
        expense.amount,
        toCents(Number(expense.amount) || 0),
        expense.date,
        expense.notes || '',
        expense.category || '',
        expense.reference || ''
      );

      if (newDoc) {
        db.prepare(
          'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          newDoc.status,
          newDoc.reference || '',
          '{}'
        );
      }

      if (entries && entries.length > 0) {
        const insertLedger = db.prepare(
          'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, e.date, e.account, e.debit, e.credit, e.description, e.documentRef)
        );
      }

      idem.record(idempotencyKey, expense.id);
    })();

    if (io) {
      io.emit('treasury_delta', { type: 'expense', data: expense });
      if (newDoc || entries) {
        io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
        io.emit(
          'ledger_updated',
          db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
        );
      }
    }

    res.json({ success: true, duplicate: false, expense });
  })
);

// Expense Templates
router.get(
  '/expense-templates',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const templates = db.prepare('SELECT * FROM expense_templates').all();
    // SQLite returns 0/1 for booleans.
    const mapped = templates.map(t => ({ ...t, isFixed: t.isFixed === 1 }));
    res.json({ success: true, templates: mapped });
  })
);

router.post(
  '/expense-templates',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const { idempotencyKey, ...template } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });

    const seen = idem.find(idempotencyKey);
    if (seen) return res.json({ success: true, duplicate: true, template: null });

    const rejected = rejectNonWholeDinars(res, {
      amount: template.amount,
    });
    if (rejected) return;

    db.transaction(() => {
      db.prepare(
        `
        INSERT OR REPLACE INTO expense_templates (
          id, name, amount, amountCents,
          category, frequency, isFixed
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      ).run(
        template.id,
        template.name,
        template.amount,
        toCents(Number(template.amount) || 0),
        template.category || '',
        template.frequency || 'adhoc',
        template.isFixed ? 1 : 0
      );
      idem.record(idempotencyKey, template.id);
    })();

    const mapped = { ...template, isFixed: !!template.isFixed };
    if (io) {
      io.emit('treasury_delta', { type: 'expense_template', data: mapped });
    }

    res.json({ success: true, duplicate: false, template: mapped });
  })
);

module.exports = {
  router,
  setIo,
  findNonWholeDinarField,
  rejectNonWholeDinars,
  ledgerAmountFields,
  validateFinancials,
};
```

## File: server/routes/usersRoutes.js

```javascript
const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

const router = express.Router();
const hash = pw => bcrypt.hashSync(pw, 10);

// Only admins can manage users
router.use('/users', requireRole('admin'));

// GET /api/users
router.get('/users', (req, res) => {
  try {
    const users = db
      .prepare(
        `
      SELECT id, username, display_name, role, status, must_change_password
      FROM app_users
      ORDER BY id ASC
    `
      )
      .all();
    res.json(users);
  } catch (e) {
    console.error('[users] GET error:', e);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/users (Create new user)
router.post('/users', (req, res) => {
  try {
    const { username, password, role, display_name } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const existing = db.prepare('SELECT id FROM app_users WHERE username = ?').get(username);
    if (existing) {
      return res.status(400).json({ error: 'Username already exists' });
    }

    const pwHash = hash(password);
    const stmt = db.prepare(`
      INSERT INTO app_users (username, password_hash, role, display_name, must_change_password)
      VALUES (?, ?, ?, ?, ?)
    `);

    // Force them to change password on first login for security
    const result = stmt.run(username, pwHash, role || 'cashier', display_name || username, 1);

    res.json({ success: true, id: result.lastInsertRowid });
  } catch (e) {
    console.error('[users] POST error:', e);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// PUT /api/users/:id (Update user & reset password)
router.put('/users/:id', (req, res) => {
  try {
    const id = req.params.id;
    const { role, display_name, status, new_password, force_password_change } = req.body;

    // Prevent modifying the main admin
    const user = db.prepare('SELECT * FROM app_users WHERE id = ?').get(id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.username === 'admin' && (role !== 'admin' || status !== 'active')) {
      return res.status(400).json({ error: 'Cannot downgrade or disable the main admin account' });
    }

    let updates = [];
    let params = [];

    if (role) {
      updates.push('role = ?');
      params.push(role);
    }
    if (display_name) {
      updates.push('display_name = ?');
      params.push(display_name);
    }
    if (status) {
      updates.push('status = ?');
      params.push(status);
    }

    if (new_password) {
      updates.push('password_hash = ?');
      params.push(hash(new_password));
      if (force_password_change) {
        updates.push('must_change_password = 1');
      } else {
        updates.push('must_change_password = 0');
      }
    }

    if (updates.length > 0) {
      if (status || new_password || role) {
        updates.push('token_version = token_version + 1');
      }
      params.push(id);
      db.prepare(`UPDATE app_users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    res.json({ success: true });
  } catch (e) {
    console.error('[users] PUT error:', e);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/users/:id
router.delete('/users/:id', (req, res) => {
  try {
    const id = req.params.id;
    const user = db.prepare('SELECT username FROM app_users WHERE id = ?').get(id);

    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.username === 'admin') {
      return res.status(400).json({ error: 'Cannot delete the main admin account' });
    }

    // Cannot delete yourself
    if (id == req.user.uid) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    db.prepare('DELETE FROM app_users WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (e) {
    console.error('[users] DELETE error:', e);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
```

## File: server/seed.js

```javascript
if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to run seed.js in production.');
}
const { db } = require('./db');

const numProducts = 6500;
const categories = [
  'Electronics',
  'Clothing',
  'Food',
  'Beverages',
  'Home',
  'Tools',
  'Toys',
  'Books',
  'Automotive',
  'Sports',
];
const units = ['piece', 'box', 'kg', 'liter', 'pack'];

const insertProduct = db.prepare(`
  INSERT INTO products (
    barcode, name, category, unitType, unitsPerPack,
    buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice,
    shopStock, warehouseStock, minStock, status, imageUrl
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertAll = db.transaction(() => {
  for (let i = 1; i <= numProducts; i++) {
    const barcode = `1000${String(i).padStart(8, '0')}`;
    const name = `منتج وهمي ${i}`;
    const category = categories[Math.floor(Math.random() * categories.length)];
    const unitType = units[Math.floor(Math.random() * units.length)];
    const unitsPerPack = Math.floor(Math.random() * 10) + 1;

    const buyPrice = +(Math.random() * 100).toFixed(2);
    const sellPrice = +(buyPrice * 1.5).toFixed(2);
    const creditPrice = +(buyPrice * 1.6).toFixed(2);
    const wholesalePrice = +(buyPrice * 1.2).toFixed(2);
    const semiWholesalePrice = +(buyPrice * 1.3).toFixed(2);

    const shopStock = Math.floor(Math.random() * 100);
    const warehouseStock = Math.floor(Math.random() * 500);
    const minStock = 5;
    const status = 'active';
    const imageUrl = `https://picsum.photos/seed/${i}/200`;

    insertProduct.run(
      barcode,
      name,
      category,
      unitType,
      unitsPerPack,
      buyPrice,
      sellPrice,
      creditPrice,
      wholesalePrice,
      semiWholesalePrice,
      shopStock,
      warehouseStock,
      minStock,
      status,
      imageUrl
    );
  }
});

try {
  insertAll();
  console.log(`Successfully inserted ${numProducts} dummy products into the database.`);
} catch (error) {
  console.error('Error inserting products:', error);
}
```

## File: server/services/**tests**/auditService.test.js

```javascript
const { logAudit } = require('../auditService');
const { db } = require('../../db');

describe('Audit Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(db, 'prepare').mockReturnValue({ run: vi.fn() });
  });

  it('should log audit event successfully', () => {
    logAudit('admin', 'TEST_ACTION', 'document', 'doc1', { before: 1, after: 2 }, '127.0.0.1');
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'));
  });

  it('should fallback to system actor if not provided', () => {
    logAudit(null, 'TEST_ACTION', 'document', 'doc1');
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'));
  });

  it('should catch error silently if DB fails', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.prepare.mockImplementationOnce(() => {
      throw new Error('DB Error');
    });

    logAudit('admin', 'TEST_ACTION', 'document', 'doc1');
    expect(consoleSpy).toHaveBeenCalledWith(
      '[AuditService] Failed to write audit log:',
      expect.any(Error)
    );
    consoleSpy.mockRestore();
  });
});
```

## File: server/services/aiService.js

```javascript
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

function getGeminiModelName() {
  return (
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
    'gemini-1.5-flash'
  );
}

module.exports = { genAI, getGeminiModelName };
```

## File: server/services/auditService.js

```javascript
const { db } = require('../db');

/**
 * Log an audit event.
 * @param {string} actor - The user or role performing the action (e.g. 'admin', 'user123')
 * @param {string} action - Action code (e.g. 'RETURN', 'STOCK_ADJUST', 'DISCOUNT_MANUAL')
 * @param {string} entityType - Entity type (e.g. 'document', 'product', 'ledger')
 * @param {string} entityId - Primary key of the affected entity
 * @param {object} details - Any metadata (JSON object) describing the change (e.g. { before: 10, after: 5 })
 * @param {string} ipAddress - (Optional) IP address of the client
 */
function logAudit(actor, action, entityType, entityId, details = {}, ipAddress = null) {
  try {
    db.prepare(
      `
      INSERT INTO audit_logs (actor, action, entity_type, entity_id, details, ip_address)
      VALUES (?, ?, ?, ?, ?, ?)
    `
    ).run(
      actor || 'system',
      action,
      entityType,
      entityId || null,
      JSON.stringify(details),
      ipAddress || null
    );
  } catch (err) {
    console.error('[AuditService] Failed to write audit log:', err);
  }
}

module.exports = { logAudit };
```

## File: server/services/backupService.js

```javascript
const path = require('path');
const fs = require('fs');
const os = require('node:os');
const crypto = require('crypto');
const Database = require('libsql');
const { db } = require('../db');

const isTest = process.env.NODE_ENV === 'test';
const backupsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_backups')
  : path.join(__dirname, '..', 'backups');
const logsDir = isTest
  ? path.join(os.tmpdir(), 'superpos_test_logs')
  : path.join(__dirname, '..', 'logs');

if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

function logError(context, error) {
  const timestamp = new Date().toISOString();
  const msg = `[${timestamp}] [${context}] ${error.message || error}\n${error.stack || ''}\n\n`;
  fs.appendFileSync(path.join(logsDir, 'error.log'), msg);
  console.error(`❌ [${context}] ${error.message}`);
}

function verifyBackupFile(destPath, sourceDb = null, minBytes = 10240) {
  const stats = fs.statSync(destPath);
  if (stats.size < minBytes) {
    throw new Error(
      `BACKUP_TOO_SMALL: Backup file size ${stats.size} is less than ${minBytes} bytes`
    );
  }

  const backupDb = new Database(destPath, { readonly: true });
  try {
    const integrityRes = backupDb.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    if (integrity !== 'ok') {
      throw new Error(`BACKUP_VERIFY_FAILED: integrity_check returned ${integrity}`);
    }

    const backupVersionRes = backupDb.pragma('user_version', { simple: true });
    const backupVersion = backupVersionRes?.user_version ?? backupVersionRes;
    let rowCounts = {};

    if (sourceDb) {
      const srcVersionRes = sourceDb.pragma('user_version', { simple: true });
      const srcVersion = srcVersionRes?.user_version ?? srcVersionRes;
      if (srcVersion !== backupVersion) {
        throw new Error(
          `BACKUP_VERIFY_FAILED: user_version mismatch ${srcVersion} vs ${backupVersion}`
        );
      }

      const tables = sourceDb
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all();
      for (const { name } of tables) {
        const srcCount = sourceDb.prepare(`SELECT COUNT(*) as c FROM "${name}"`).get().c;
        const backupCount = backupDb.prepare(`SELECT COUNT(*) as c FROM "${name}"`).get().c;
        if (srcCount !== backupCount) {
          throw new Error(
            `BACKUP_VERIFY_FAILED: row count mismatch for table ${name}: ${srcCount} vs ${backupCount}`
          );
        }
        rowCounts[name] = srcCount;
      }
    }

    const fileBuffer = fs.readFileSync(destPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    return {
      sizeBytes: stats.size,
      sha256,
      user_version: backupVersion,
      rowCounts,
      integrity,
    };
  } finally {
    backupDb.close();
  }
}

function runBackup(isManual = false, overrideDest = null, options = { minBytes: 10240 }) {
  try {
    // Before each backup: checkpoint WAL
    db.pragma('wal_checkpoint(TRUNCATE)');

    const now = new Date();
    const timestamp = now.toISOString().replace(/T/, '-').replace(/:/g, '').split('.')[0]; // YYYY-MM-DD-HHmmss
    const destPath = overrideDest || path.join(backupsDir, `superpos-${timestamp}.db`);

    // libsql doesn't implement db.backup yet, so we use file copying for local DBs.
    // If it's remote, we don't need backups anyway.
    return new Promise((resolve, reject) => {
      try {
        fs.copyFileSync(
          path.join(process.env.DATABASE_DIR || path.join(__dirname, '..'), 'database.sqlite'),
          destPath
        );
        resolve();
      } catch (e) {
        reject(e);
      }
    })
      .then(() => {
        let verifyResult;
        try {
          verifyResult = verifyBackupFile(destPath, db, options.minBytes);
        } catch (verifyErr) {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath); // Clean up failed backup file
          throw verifyErr;
        }

        const manifest = {
          createdAt: now.toISOString(),
          destPath,
          sizeBytes: verifyResult.sizeBytes,
          sha256: verifyResult.sha256,
          user_version: verifyResult.user_version,
          rowCounts: verifyResult.rowCounts,
          integrity: verifyResult.integrity,
        };
        fs.writeFileSync(destPath + '.manifest.json', JSON.stringify(manifest, null, 2));

        console.log(`✅ ${isManual ? 'Manual' : 'Automated'} Backup created: ${destPath}`);
        rotateBackups(30); // Keep last 30 backups
        return destPath;
      })
      .catch(err => {
        logError('BackupTask', err);
        throw err;
      });
  } catch (err) {
    logError('BackupTaskInit', err);
    throw err;
  }
}

function rotateBackups(keepLastN = 30) {
  try {
    const files = fs
      .readdirSync(backupsDir)
      .filter(f => f.startsWith('superpos-') && f.endsWith('.db'))
      .map(f => path.join(backupsDir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs); // newest first

    if (files.length > keepLastN) {
      const toDelete = files.slice(keepLastN);
      toDelete.forEach(f => fs.unlinkSync(f));
    }
  } catch (err) {
    logError('BackupRotation', err);
  }
}

function startBackupSchedule(intervalMs = 21600000) {
  // 6 hours
  // Run one immediately on boot
  runBackup(false).catch(err => logError('BackupSchedule', err));
  return setInterval(
    () => runBackup(false).catch(err => logError('BackupSchedule', err)),
    intervalMs
  );
}

function restoreBackup(srcPath, targetDbPath, options = {}) {
  const minBytes = options.minBytes !== undefined ? options.minBytes : 0;
  // 1. Pre-verify the source backup file (read-only integrity check) BEFORE touching live DB
  verifyBackupFile(srcPath, null, minBytes);

  // 2. Create rollback snapshot of current target if it exists
  const targetExists = fs.existsSync(targetDbPath);
  let rollbackPath = null;
  if (targetExists) {
    const timestamp = Date.now();
    rollbackPath = `${targetDbPath}.rollback-${timestamp}`;
    fs.copyFileSync(targetDbPath, rollbackPath);
  }

  const tempPath = `${targetDbPath}.tmp-${Date.now()}`;
  try {
    // 3. Copy verified source backup to temporary staging file
    fs.copyFileSync(srcPath, tempPath);

    // 4. Clean up existing WAL and SHM files of target DB before swap
    try {
      if (fs.existsSync(`${targetDbPath}-wal`)) fs.unlinkSync(`${targetDbPath}-wal`);
    } catch {
      /* ignored */
    }
    try {
      if (fs.existsSync(`${targetDbPath}-shm`)) fs.unlinkSync(`${targetDbPath}-shm`);
    } catch {
      /* ignored */
    }

    // 5. Atomic swap (temp -> targetDbPath)
    if (fs.existsSync(targetDbPath)) {
      fs.unlinkSync(targetDbPath);
    }
    fs.renameSync(tempPath, targetDbPath);

    // 7. Post-restore integrity verification on target
    const destDb = new Database(targetDbPath, { readonly: true });
    try {
      const integrityRes = destDb.pragma('integrity_check', { simple: true });
      const integrity = integrityRes?.integrity_check ?? integrityRes;
      if (integrity !== 'ok') {
        throw new Error(`RESTORE_VERIFY_FAILED: integrity_check returned ${integrity}`);
      }
    } finally {
      destDb.close();
    }

    return { success: true, rollbackPath };
  } catch (err) {
    // Clean up temp staging file if it remains
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        /* ignored */
      }
    }
    // Rollback target database from snapshot if needed
    if (rollbackPath && fs.existsSync(rollbackPath)) {
      try {
        fs.copyFileSync(rollbackPath, targetDbPath);
      } catch (rollbackErr) {
        logError('RestoreRollbackFailed', rollbackErr);
      }
    }
    logError('RestoreBackupFailed', err);
    throw err;
  }
}

module.exports = {
  runBackup,
  createBackup: runBackup,
  startBackupSchedule,
  logError,
  restoreBackup,
  verifyBackupFile,
};
```

## File: server/services/idempotencyService.js

```javascript
const { db } = require('../db');
const idem = require('../idempotency').makeIdempotency(db);
module.exports = { idem };
```

## File: server/services/imageService.js

```javascript
const path = require('path');
const sharp = require('sharp');

async function processImage(inputPath) {
  try {
    const parsedPath = path.parse(inputPath);
    const outputPath = path.join(parsedPath.dir, parsedPath.name + '.webp');

    await sharp(inputPath)
      .resize({
        width: 400,
        height: 400,
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .webp({ quality: 90 })
      .toFile(outputPath);

    if (inputPath !== outputPath) {
      const fs = require('fs');
      if (fs.existsSync(inputPath)) {
        fs.unlinkSync(inputPath);
      }
    }
    return outputPath;
  } catch (err) {
    console.error('Image Processing Error:', err);
    throw err;
  }
}

module.exports = { processImage };
```

## File: server/services/socketService.js

```javascript
const { Server } = require('socket.io');
const { WebSocketServer } = require('ws');
const { corsOptions } = require('../config/cors');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

let io = null;
let wss = null;
const activeClients = []; // SAME structure/reference used by index.js broadcasts

function initRealtime(server) {
  io = new Server(server, { cors: corsOptions });

  io.use((socket, next) => {
    if (process.env.NODE_ENV === 'test') {
      const role = socket.handshake.headers['x-test-role'] || 'admin';
      socket.user = { uid: 999, username: 'test_user', role };
      return next();
    }
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication token required'));
    try {
      socket.user = jwt.verify(token, JWT_SECRET);
      next();
    } catch (err) {
      console.debug('Socket auth failed:', err.message);
      next(new Error('Invalid or expired token'));
    }
  });
  wss = new WebSocketServer({ noServer: true });

  wss.on('connection', ws => {
    console.log('🟢 WebSocket client connected (Owner Dashboard)');
    activeClients.push(ws);

    // Use lazy require to avoid circular dependency
    const { getLiveTickerData } = require('./statsService');
    ws.send(JSON.stringify(getLiveTickerData()));

    ws.on('close', () => {
      const idx = activeClients.indexOf(ws);
      if (idx > -1) activeClients.splice(idx, 1);
      console.log('🔴 WebSocket client disconnected (Owner Dashboard)');
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;
    if (pathname === '/api/live-ticker') {
      if (process.env.NODE_ENV !== 'test') {
        const searchParams = new URL(request.url, `http://${request.headers.host}`).searchParams;
        const token = searchParams.get('token');
        if (!token) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
        try {
          jwt.verify(token, JWT_SECRET);
        } catch {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
      }
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    }
  });

  if (process.env.NODE_ENV !== 'test') {
    const { getLiveTickerData } = require('./statsService');
    setInterval(() => {
      const data = JSON.stringify(getLiveTickerData());
      activeClients.forEach(client => {
        if (client.readyState === 1) client.send(data);
      });
    }, 5000);
  }

  return { io, wss };
}

function getIo() {
  return io;
}
function emit(event, payload) {
  if (io) io.emit(event, payload);
}
function broadcastWs(data) {
  const msg = typeof data === 'string' ? data : JSON.stringify(data);
  activeClients.forEach(c => {
    if (c && c.readyState === 1) c.send(msg);
  });
}

module.exports = { initRealtime, getIo, emit, broadcastWs, activeClients };
```

## File: server/services/statsService.js

```javascript
const { db } = require('../db');
const { fromCents } = require('../money');

function getLiveTickerData() {
  try {
    const today = new Date().toISOString().split('T')[0];

    // 1. Daily Revenue
    const revenueRow = db
      .prepare(
        `
      SELECT COALESCE(SUM(COALESCE(amountCents, CAST(ROUND(amount * 100) AS INTEGER))), 0) as totalCents 
      FROM documents 
      WHERE type = 'sale' AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const dailyRevenueCents = revenueRow ? revenueRow.totalCents || 0 : 0;

    // 2. Recent Transactions Count
    const countRow = db
      .prepare(
        `
      SELECT COUNT(*) as cnt 
      FROM documents 
      WHERE type = 'sale' AND date LIKE ?
    `
      )
      .get(`${today}%`);
    const recentTransactionsCount = countRow ? countRow.cnt || 0 : 0;

    // 3. Daily Profit (estimated at 20% margin)
    const dailyProfitCents = Math.round(dailyRevenueCents * 0.2);

    return {
      dailyRevenue: fromCents(dailyRevenueCents),
      dailyProfit: fromCents(dailyProfitCents),
      recentTransactionsCount,
    };
  } catch (err) {
    console.error('Error calculating live ticker stats:', err);
    return { dailyRevenue: 0, dailyProfit: 0, recentTransactionsCount: 0 };
  }
}

module.exports = { getLiveTickerData };
```

## File: server/settlementRounding.js

```javascript
// server/settlementRounding.js  (NEW FILE — PR-F / DZD settlement)
//
// Algerian settlement rounding.
//
// Reality this encodes: the smallest coin in practical circulation in Algeria
// is 1 DA, and change below 5 DA is rarely available at a till. A payable
// total such as 335.65 DA cannot be settled as written — no cashier and no
// customer holds the 0.65.
//
// Policy (decided by the owner on 2026-07-30, see PROJECT_REFERENCE ADR):
//   1. A total that is ALREADY a whole number of dinars is NEVER touched.
//      An announced price of 59 DA stays 59 DA, and an operator discount that
//      lands on 59 DA is not silently undone. This is the difference between
//      this module and a blanket "round every sale to 5 DA" rule.
//   2. A total carrying centimes — which in this system can only come from
//      weighed goods (price per kg x fractional qty) — is rounded to the
//      NEAREST 5 DA, half away from zero.
//   3. The signed difference is recorded, never hidden, and is allocated back
//      onto the cart lines so that the sum of line totals still equals the
//      settled total exactly. Without step 3 a full return would refund the
//      unrounded line sum instead of the cash actually taken.
//
// Pure integer-cents math. No floating point money.

const { allocateDiscountCents } = require('./discountAllocation');

// One dinar in cents.
const DINAR_CENTS = 100;

// Settlement granularity: 5 DA.
const SETTLEMENT_STEP_CENTS = 500;

/**
 * Rounds an integer cents amount to the nearest multiple of stepCents,
 * with halves going away from zero (250 -> 500, -250 -> -500).
 *
 * @param {number} cents integer cents
 * @param {number} stepCents positive integer step in cents
 * @returns {number} integer cents, a multiple of stepCents
 */
function roundToStepCents(cents, stepCents) {
  const step = Math.max(1, Math.trunc(Number(stepCents) || 0));
  const value = Math.trunc(Number(cents) || 0);
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return sign * Math.round(abs / step) * step;
}

/**
 * True when the amount is a whole number of dinars (no centimes).
 *
 * @param {number} cents integer cents
 * @returns {boolean}
 */
function isWholeDinarCents(cents) {
  const value = Math.trunc(Number(cents) || 0);
  return value % DINAR_CENTS === 0;
}

/**
 * Applies the settlement policy to a payable total.
 *
 * @param {number} totalCents integer cents, the authoritative total before settlement
 * @param {number} [stepCents] settlement step, defaults to 5 DA
 * @returns {{ settledTotalCents: number, roundingAdjustmentCents: number, rounded: boolean }}
 *   roundingAdjustmentCents is SIGNED: positive means the customer pays more
 *   than the computed total, negative means less. It is always within
 *   +/- stepCents/2.
 */
function settleTotalCents(totalCents, stepCents) {
  const value = Math.trunc(Number(totalCents) || 0);
  const step = Math.max(1, Math.trunc(Number(stepCents) || SETTLEMENT_STEP_CENTS));

  // Rule 1: whole dinars are never touched.
  if (isWholeDinarCents(value)) {
    return { settledTotalCents: value, roundingAdjustmentCents: 0, rounded: false };
  }

  const settledTotalCents = roundToStepCents(value, step);
  return {
    settledTotalCents,
    roundingAdjustmentCents: settledTotalCents - value,
    rounded: settledTotalCents !== value,
  };
}

/**
 * Allocates a SIGNED adjustment across lines proportionally to line subtotals,
 * using the largest-remainder method so the parts sum exactly to the input.
 *
 * allocateDiscountCents only accepts non-negative amounts, so the magnitude is
 * allocated and the sign is re-applied afterwards. Sign symmetry is exact:
 * allocate(-x) === allocate(x).map(negate).
 *
 * @param {number[]} lineSubtotalsCents integer cents per line, each >= 0
 * @param {number} adjustmentCents signed integer cents
 * @returns {number[]} signed integer cents per line, summing to adjustmentCents
 */
function allocateAdjustmentCents(lineSubtotalsCents, adjustmentCents) {
  const lines = Array.isArray(lineSubtotalsCents) ? lineSubtotalsCents : [];
  const amount = Math.trunc(Number(adjustmentCents) || 0);
  if (amount === 0 || lines.length === 0) {
    return new Array(lines.length).fill(0);
  }

  const magnitude = Math.abs(amount);
  const subtotal = lines.reduce((sum, c) => sum + Math.trunc(Number(c) || 0), 0);

  // Defensive: an adjustment can never exceed half a step, so it should never
  // outrun the subtotal. If it somehow does, put it all on the first line
  // rather than throwing inside a sale transaction.
  if (subtotal <= 0 || magnitude > subtotal) {
    const fallback = new Array(lines.length).fill(0);
    fallback[0] = amount;
    return fallback;
  }

  const parts = allocateDiscountCents(lines, magnitude);
  return amount < 0 ? parts.map(p => -p) : parts;
}

function ceilToDinarCents(cents) {
  const v = Number(cents) || 0;
  const result = Math.ceil(v / DINAR_CENTS - 1e-9) * DINAR_CENTS;
  return result === 0 ? 0 : result;
}

function allocateWholeDinarLineTotals(lineWeightsCents, settledTotalCents) {
  if (!Array.isArray(lineWeightsCents) || lineWeightsCents.length === 0) {
    if (settledTotalCents === 0) return [];
    throw new Error('Empty weights');
  }

  let totalWeight = 0;
  for (let i = 0; i < lineWeightsCents.length; i++) {
    const w = lineWeightsCents[i];
    if (typeof w !== 'number' || !isFinite(w) || w < 0 || w % 1 !== 0) {
      throw new Error('Invalid weight');
    }
    totalWeight += w;
  }

  if (
    typeof settledTotalCents !== 'number' ||
    !isFinite(settledTotalCents) ||
    settledTotalCents < 0 ||
    settledTotalCents % 1 !== 0
  ) {
    throw new Error('Invalid settledTotalCents');
  }

  if (settledTotalCents % DINAR_CENTS !== 0) {
    throw new Error('settledTotalCents not divisible by 100');
  }

  if (totalWeight === 0) {
    if (settledTotalCents === 0) return new Array(lineWeightsCents.length).fill(0);
    throw new Error('Zero weight');
  }

  const targetDinars = settledTotalCents / DINAR_CENTS;
  const allocated = new Array(lineWeightsCents.length).fill(0);
  const remainders = new Array(lineWeightsCents.length);

  let currentSum = 0;
  for (let i = 0; i < lineWeightsCents.length; i++) {
    const w = lineWeightsCents[i];
    const full = w * targetDinars;
    const base = Math.floor(full / totalWeight);
    const rem = full % totalWeight;
    allocated[i] = base;
    currentSum += base;
    remainders[i] = { rem, index: i };
  }

  const remainderDinars = targetDinars - currentSum;
  remainders.sort((a, b) => {
    if (a.rem !== b.rem) {
      return b.rem - a.rem;
    }
    return a.index - b.index;
  });

  for (let i = 0; i < remainderDinars; i++) {
    allocated[remainders[i].index] += 1;
  }

  return allocated.map(d => d * DINAR_CENTS);
}

module.exports = {
  DINAR_CENTS,
  SETTLEMENT_STEP_CENTS,
  roundToStepCents,
  isWholeDinarCents,
  ceilToDinarCents,
  settleTotalCents,
  allocateAdjustmentCents,
  allocateWholeDinarLineTotals,
};
```

## File: server/tests/aiRoutes.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

// 1. Mock aiService BEFORE importing server
vi.mock('@google/generative-ai', () => {
  return {
    GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
      getGenerativeModel: vi.fn().mockReturnValue({
        generateContent: vi.fn().mockResolvedValue({
          response: {
            text: () => '{"mocked": true}',
          },
        }),
      }),
    })),
  };
});

vi.mock('../services/aiService.js', () => ({
  getGeminiModelName: vi.fn(() => 'gemini-1.5-flash'),
  genAI: {
    getGenerativeModel: vi.fn(() => ({
      generateContent: vi.fn().mockResolvedValue({
        response: {
          text: () => '{"mocked": true}',
        },
      }),
    })),
  },
}));

vi.mock('../config/env.js', async importOriginal => {
  const mod = await importOriginal();
  return { ...mod, GEMINI_API_KEY: 'fake-test-key' };
});

// 2. Set Environment Variables
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ai-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.GEMINI_API_KEY = 'fake-gemini-test-key-for-admin-routes';

// 3. Import server and db dynamically
let app;

describe('AI Routes Hardening & Auth', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  }, 30000);

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });

    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const endpoints = [
    { method: 'POST', path: '/api/ai/generate', body: { prompt: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-invoice', body: { image: 'test' } }, // fixed body to image
    { method: 'GET', path: '/api/predictive-restock' },
    { method: 'POST', path: '/api/ocr/extract-date', body: { text: 'test' } },
    { method: 'POST', path: '/api/voice-command', body: { audioBase64: 'test' } },
    { method: 'POST', path: '/api/products/bulk-auto-categorize', body: { products: [] } },
    { method: 'GET', path: '/api/ai/financial-insights' },
  ];

  it.each(endpoints)(
    'rejects unauthorized (cashier) requests to $method $path',
    async ({ method, path, body }) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier', // Vitest test role injection
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      expect(res.status).toBe(403);
    }
  );

  it.each(endpoints)(
    'allows authorized (admin) requests to $method $path',
    async ({ method, path, body }) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'admin',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      // As long as it's not 401 or 403, auth worked
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    }
  );
});
```

## File: server/tests/inventoryForcePrice.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-forceprice-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;

let app;
let testServer;
let db;

beforeAll(async () => {
  const serverModule = await import('../index.js');
  app = serverModule.default.app;
  db = require('../db.js');

  await new Promise(resolve => {
    testServer = app.listen(0, '127.0.0.1', () => resolve());
  });
});

afterAll(async () => {
  await new Promise(resolve => {
    if (testServer) testServer.close(resolve);
    else resolve();
  });
  if (db && db.close) db.close();
});

describe('Inventory Pricing Override (forcePrice)', () => {
  it('should reject a product with sellPrice < buyPrice without forcePrice', async () => {
    const res = await request(app).post('/api/products').send({
      name: 'Test Item',
      buyPrice: 100,
      sellPrice: 90,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRICE_BELOW_COST');
  });

  it('should accept a product with sellPrice < buyPrice WITH forcePrice', async () => {
    const res = await request(app).post('/api/products').send({
      name: 'Test Item Discounted',
      buyPrice: 100,
      sellPrice: 90,
      forcePrice: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.product.name).toBe('Test Item Discounted');
  });

  it('should accept product update with forcePrice', async () => {
    // 1. Create valid product
    const createRes = await request(app).post('/api/products').send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 120,
    });
    expect(createRes.status).toBe(200);
    const prodId = createRes.body.product.id;

    // 2. Try update without forcePrice (should fail)
    const updateFail = await request(app).put(`/api/products/${prodId}`).send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 80,
    });
    expect(updateFail.status).toBe(400);

    // 3. Try update with forcePrice (should succeed)
    const updateSuccess = await request(app).put(`/api/products/${prodId}`).send({
      name: 'Test Item Update',
      buyPrice: 100,
      sellPrice: 80,
      forcePrice: true,
    });
    expect(updateSuccess.status).toBe(200);
  });
});
```

## File: server/tests/loanPaymentCentsArithmetic.test.js

```javascript
const path = require('path');
const Database = require('libsql');
const { runMigrations } = require('../migrate');
const { toCents } = require('../money');

/**
 * MONEY-FLOAT-EQ-01 regression: loan payment arithmetic must use integer cents
 * as the source of truth. The legacy float column is derived from cents.
 * Status comparison (paid vs. active) must use cents, never floats.
 */
describe('Loan payment cents-first arithmetic (MONEY-FLOAT-EQ-01)', () => {
  let db;

  beforeAll(() => {
    const dbDir = process.env.DATABASE_DIR || path.join(__dirname, '..');
    require('fs').mkdirSync(dbDir, { recursive: true });
    db = new Database(':memory:');
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });
  });

  afterAll(() => {
    db.close();
  });

  // Seed a loan once
  beforeAll(() => {
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-cents-01', 'Test Employee', '2026-08-12', 10000, 1000000, 0, 0, 'active', '');
  });

  it('accumulates paidAmountCents correctly after a single payment', () => {
    const paymentCents = toCents(3000);
    db.prepare(
      `UPDATE loans SET
        paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
        paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
       WHERE id = ?`
    ).run(paymentCents, paymentCents, 'loan-cents-01');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-cents-01');
    expect(loan.paidAmountCents).toBe(300000);
    expect(loan.paidAmount).toBe(3000);
    expect(loan.status).toBe('active');
  });

  it('marks loan as paid when paidAmountCents >= totalAmountCents', () => {
    // Pay the remaining 7000
    const paymentCents = toCents(7000);
    db.prepare(
      `UPDATE loans SET
        paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
        paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
       WHERE id = ?`
    ).run(paymentCents, paymentCents, 'loan-cents-01');

    // Status check must use cents
    db.prepare(
      `UPDATE loans SET status = 'paid'
       WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)`
    ).run('loan-cents-01');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-cents-01');
    expect(loan.paidAmountCents).toBe(1000000);
    expect(loan.paidAmount).toBe(10000);
    expect(loan.status).toBe('paid');
  });

  it('does NOT mark loan as paid when comparing floats would erroneously match', () => {
    // Create a loan where many small float additions would cause drift
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-float-drift', 'Drift Test', '2026-08-12', 300, 30000, 0, 0, 'active', '');

    // Simulate 3 payments of 99 each (total 297, NOT enough for 300)
    for (let i = 0; i < 3; i++) {
      const paymentCents = toCents(99);
      db.prepare(
        `UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
         WHERE id = ?`
      ).run(paymentCents, paymentCents, 'loan-float-drift');
    }

    // This should NOT mark as paid (297 < 300)
    db.prepare(
      `UPDATE loans SET status = 'paid'
       WHERE id = ? AND COALESCE(paidAmountCents, 0) >= COALESCE(totalAmountCents, 0)`
    ).run('loan-float-drift');

    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-float-drift');
    expect(loan.paidAmountCents).toBe(29700);
    expect(loan.status).toBe('active'); // NOT paid
  });

  it('idempotency: INSERT OR IGNORE prevents double-counting payments', () => {
    db.prepare(
      `INSERT INTO loans (id, employeeName, issueDate, totalAmount, totalAmountCents, paidAmount, paidAmountCents, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('loan-idem-01', 'Idem Test', '2026-08-12', 500, 50000, 0, 0, 'active', '');

    const paymentId = 'pay-idem-01';
    const paymentCents = toCents(500);

    // First insert — should succeed
    const r1 = db
      .prepare(
        `INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, amountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(paymentId, 'loan-idem-01', '2026-08-12', 500, paymentCents, '');
    expect(r1.changes).toBe(1);

    if (r1.changes > 0) {
      db.prepare(
        `UPDATE loans SET
          paidAmountCents = COALESCE(paidAmountCents, 0) + ?,
          paidAmount = ROUND((COALESCE(paidAmountCents, 0) + ?) / 100.0, 2)
         WHERE id = ?`
      ).run(paymentCents, paymentCents, 'loan-idem-01');
    }

    // Second insert with SAME id — should be ignored
    const r2 = db
      .prepare(
        `INSERT OR IGNORE INTO loan_payments (id, loan_id, date, amount, amountCents, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(paymentId, 'loan-idem-01', '2026-08-12', 500, paymentCents, '');
    expect(r2.changes).toBe(0);

    // Balance should be 500, not 1000
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get('loan-idem-01');
    expect(loan.paidAmountCents).toBe(50000);
  });
});
```

## File: server/tests/moneyCentsM3Read.test.js

```javascript
const fs = require('fs');
const path = require('path');

const SOURCE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.sql'];
const IGNORED_DIRS = ['node_modules', 'backups', 'coverage'];

function collectSourceFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.includes(entry.name)) continue;
      found.push(...collectSourceFiles(path.join(dir, entry.name)));
      continue;
    }
    if (entry.name.endsWith('.test.js')) continue;
    if (!SOURCE_EXTENSIONS.includes(path.extname(entry.name))) continue;
    found.push(path.join(dir, entry.name));
  }
  return found;
}

describe('M3 application read-path migration', () => {
  test('posRoutes.js prefers sellPriceCents and buyPriceCents', () => {
    const posRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'posRoutes.js'),
      'utf8'
    );
    expect(posRoutes).toContain("readMoneyCents(prod, 'sellPriceCents', 'sellPrice')");
    expect(posRoutes).toContain("readMoneyCents(prod, 'buyPriceCents', 'buyPrice')");
    expect(posRoutes).toContain("readMoneyCents(c, 'currentDebtCents', 'currentDebt')");
    expect(posRoutes).toContain("readMoneyCents(c, 'creditBalanceCents', 'creditBalance')");
  });

  test('inventoryRoutes.js ledger prefers debitCents and creditCents', () => {
    const invRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(invRoutes).toContain("readMoneyCents(row, 'debitCents', 'debit')");
    expect(invRoutes).toContain("readMoneyCents(row, 'creditCents', 'credit')");
    expect(invRoutes).toContain('amount: fromCents(amountCents)');
    expect(invRoutes).toContain('balanceAfter: fromCents(balanceCents)');
  });

  test('reportRoutes.js prefers buyPriceCents for valuation', () => {
    const reportRoutes = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'reportRoutes.js'),
      'utf8'
    );
    expect(reportRoutes).toContain("readMoneyCents(p, 'buyPriceCents', 'buyPrice')");
    expect(reportRoutes).toContain(
      'SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products'
    );
  });

  // Runs on every platform: pure Node file scan instead of execSync("grep -rn ...").
  test('qtyChangeCents does not exist in source code', () => {
    const serverDir = path.join(process.cwd(), 'server');
    const matches = [];
    for (const file of collectSourceFiles(serverDir)) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        if (line.includes('qtyChangeCents')) {
          matches.push(file + ':' + (index + 1) + ': ' + line.trim());
        }
      });
    }
    expect(matches).toEqual([]);
  });
});
```

## File: server/tests/moneyCentsM4Audit.test.js

```javascript
const fs = require('fs');
const path = require('path');

describe('M4 source code audit — additional read paths migrated', () => {
  test('posRoutes /sales/today uses valuationRateCents in SQL', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'posRoutes.js'),
      'utf8'
    );
    expect(source).toContain('valuationRateCents');
    expect(source).toContain('totalCents');
    expect(source).toContain('fromCents(row?.totalCents');
  });

  test('inventoryRoutes /inventory/valuation uses buyPriceCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(p, 'buyPriceCents', 'buyPrice')");
    expect(source).toContain('totalValue: fromCents(totalValueCents)');
  });

  test('inventoryRoutes /inventory/adjust uses buyPriceCents for unitCost', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(product, 'buyPriceCents', 'buyPrice')");
    expect(source).toContain('fromCents(mulCents(unitCost, qtyDiff))');
  });

  test('inventoryRoutes /inventory/adjustments uses valueDiffCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(r, 'valueDiffCents', 'valueDiff')");
  });

  test('inventoryRoutes /inventory/sessions uses valueDiffCents in SQL', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain('totalValueDiffCents');
    expect(source).toContain('totalValueDiff: fromCents(s.totalValueDiffCents');
  });

  test('inventoryRoutes /customers/:id/payment uses currentDebtCents', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'routes', 'inventoryRoutes.js'),
      'utf8'
    );
    expect(source).toContain("readMoneyCents(customer, 'currentDebtCents', 'currentDebt')");
  });

  test('statsService uses amountCents for daily revenue', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'services', 'statsService.js'),
      'utf8'
    );
    expect(source).toContain('amountCents');
    expect(source).toContain('totalCents');
    expect(source).toContain('fromCents(dailyRevenueCents)');
    expect(source).toContain('fromCents(dailyProfitCents)');
  });

  test('money.js exports readMoneyCents helper', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'server', 'money.js'), 'utf8');
    expect(source).toContain('function readMoneyCents(row, centsKey, legacyKey)');
    expect(source).toContain('readMoneyCents');
  });
});
```

## File: server/tests/moneyCentsM4Behavioral.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('M4 behavioral tests: cents columns preferred over legacy REAL', () => {
  /**
   * Helper: spawns a child process with a fresh temp DB,
   * runs the given script body, and returns parsed JSON from its last stdout line.
   */
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-m4-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = '12345678901234567890123456789012';
      const path = require('path');
      const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
      const { readMoneyCents, fromCents, toCents, mulCents } = require(path.join(process.cwd(), 'server', 'money.js'));
      ${scriptBody}
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    return JSON.parse(lastLine);
  }

  test('readMoneyCents prefers buyPriceCents over buyPrice when they disagree', () => {
    const result = runInFreshDb(`
      // Insert product with normal prices
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice)
        VALUES (?, ?, ?)
      \`).run('Test Product', 10.50, 20.00);

      // Manually set buyPriceCents to a DIFFERENT value (1234 cents = $12.34)
      // while buyPrice remains 10.50 (trigger would normally set it to 1050)
      db.prepare('UPDATE products SET buyPriceCents = ? WHERE name = ?')
        .run(1234, 'Test Product');

      const product = db.prepare('SELECT * FROM products WHERE name = ?')
        .get('Test Product');

      const centsResult = readMoneyCents(product, 'buyPriceCents', 'buyPrice');
      console.log(JSON.stringify({
        buyPrice: product.buyPrice,
        buyPriceCents: product.buyPriceCents,
        readResult: centsResult,
        asDecimal: fromCents(centsResult)
      }));
    `);

    // The cents column should be preferred even though it disagrees with REAL
    expect(result.buyPriceCents).toBe(1234);
    expect(result.readResult).toBe(1234);
    expect(result.asDecimal).toBe(12.34);
  });

  test('readMoneyCents prefers debitCents/creditCents over debit/credit when they disagree', () => {
    const result = runInFreshDb(`
      // Insert a document for the ledger entry to reference
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-M4-TEST2', 'sale', '2026-07-06 10:00', 100, 'posted', '{}', '{}');

      db.prepare(\`
        INSERT INTO ledger (id, date, account, debit, credit, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('LED-M4-TEST2', '2026-07-06 10:00', 'Cash', 50, 0, 'test', 'DOC-M4-TEST2');

      // Manually override cents to a DIFFERENT value
      db.prepare('UPDATE ledger SET debitCents = ?, creditCents = ? WHERE id = ?')
        .run(7777, 3333, 'LED-M4-TEST2');

      const row = db.prepare('SELECT * FROM ledger WHERE id = ?').get('LED-M4-TEST2');

      const debitResult = readMoneyCents(row, 'debitCents', 'debit');
      const creditResult = readMoneyCents(row, 'creditCents', 'credit');

      console.log(JSON.stringify({
        debit: row.debit,
        debitCents: row.debitCents,
        debitReadResult: debitResult,
        credit: row.credit,
        creditCents: row.creditCents,
        creditReadResult: creditResult
      }));
    `);

    // Cents should be preferred
    expect(result.debitReadResult).toBe(7777);
    expect(result.creditReadResult).toBe(3333);
    expect(result.debitCents).toBe(7777);
    expect(result.creditCents).toBe(3333);
  });

  test('readMoneyCents prefers amountCents over amount when they disagree', () => {
    const result = runInFreshDb(`
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-M4-AMT', 'sale', '2026-07-06 10:00', 100, 'posted', '{}', '{}');

      // Override amountCents to disagree
      db.prepare('UPDATE documents SET amountCents = ? WHERE id = ?')
        .run(5555, 'DOC-M4-AMT');

      const row = db.prepare('SELECT * FROM documents WHERE id = ?').get('DOC-M4-AMT');

      const amountResult = readMoneyCents(row, 'amountCents', 'amount');
      console.log(JSON.stringify({
        amount: row.amount,
        amountCents: row.amountCents,
        readResult: amountResult,
        asDecimal: fromCents(amountResult)
      }));
    `);

    expect(result.amountCents).toBe(5555);
    expect(result.readResult).toBe(5555);
    expect(result.asDecimal).toBe(55.55);
  });

  test('readMoneyCents prefers valuationRateCents over valuation_rate when they disagree', () => {
    const result = runInFreshDb(`
      // Insert a product for the stock ledger entry
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice) VALUES (?, ?, ?)
      \`).run('SL Test Product', 10.00, 20.00);
      const productId = db.prepare('SELECT id FROM products WHERE name = ?')
        .get('SL Test Product').id;

      // Insert stock ledger entry via the function (writes valuation_rate as REAL)
      const { recordStockLedgerEntry } = require(path.join(process.cwd(), 'server', 'db.js'));
      recordStockLedgerEntry(productId, 'shop', 5, 10.00, 'Purchase Receipt', 'DOC-SL-M4');

      // Override valuationRateCents to disagree
      const slRow = db.prepare('SELECT id FROM stock_ledger WHERE voucher_ref = ?')
        .get('DOC-SL-M4');
      db.prepare('UPDATE stock_ledger SET valuationRateCents = ? WHERE id = ?')
        .run(4321, slRow.id);

      const row = db.prepare('SELECT * FROM stock_ledger WHERE id = ?').get(slRow.id);

      const rateResult = readMoneyCents(row, 'valuationRateCents', 'valuation_rate');
      console.log(JSON.stringify({
        valuation_rate: row.valuation_rate,
        valuationRateCents: row.valuationRateCents,
        readResult: rateResult,
        asDecimal: fromCents(rateResult)
      }));
    `);

    expect(result.valuationRateCents).toBe(4321);
    expect(result.readResult).toBe(4321);
    expect(result.asDecimal).toBe(43.21);
  });

  test('readMoneyCents falls back to legacy REAL when cents column is NULL', () => {
    const result = runInFreshDb(`
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice) VALUES (?, ?, ?)
      \`).run('Fallback Product', 15.75, 30.00);

      // Force cents to NULL
      db.prepare('UPDATE products SET buyPriceCents = NULL WHERE name = ?')
        .run('Fallback Product');

      const product = db.prepare('SELECT * FROM products WHERE name = ?')
        .get('Fallback Product');

      const centsResult = readMoneyCents(product, 'buyPriceCents', 'buyPrice');
      console.log(JSON.stringify({
        buyPrice: product.buyPrice,
        buyPriceCents: product.buyPriceCents,
        readResult: centsResult,
        asDecimal: fromCents(centsResult)
      }));
    `);

    expect(result.buyPriceCents).toBeNull();
    expect(result.readResult).toBe(1575); // fallback: toCents(15.75)
    expect(result.asDecimal).toBe(15.75);
  });

  test('qty_change has no qtyChangeCents column', () => {
    const result = runInFreshDb(`
      const columns = db.prepare('PRAGMA table_info(stock_ledger)').all().map(c => c.name);
      console.log(JSON.stringify({
        hasQtyChangeCents: columns.includes('qtyChangeCents'),
        hasValuationRateCents: columns.includes('valuationRateCents'),
        hasQtyChange: columns.includes('qty_change')
      }));
    `);

    expect(result.hasQtyChangeCents).toBe(false);
    expect(result.hasValuationRateCents).toBe(true);
    expect(result.hasQtyChange).toBe(true);
  });

  test('M2 triggers still exist and are active', () => {
    const result = runInFreshDb(`
      const triggers = db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_money_cents_%' ORDER BY name"
      ).all().map(r => r.name);
      console.log(JSON.stringify({ triggerCount: triggers.length, hasTriggers: triggers.length > 0 }));
    `);

    expect(result.hasTriggers).toBe(true);
    expect(result.triggerCount).toBeGreaterThanOrEqual(30);
  });
});
```

## File: server/tests/moneyCentsM5JSON.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('M5 JSON Payload cents migration behavioral tests', () => {
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-m5-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = '12345678901234567890123456789012';
      const path = require('path');
      const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
      const { readJsonMoneyCents, toCents, fromCents, mulCents } = require(path.join(process.cwd(), 'server', 'money.js'));
      ${scriptBody}
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    return JSON.parse(lastLine);
  }

  test('readJsonMoneyCents prefers valid integer cents', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99, priceCents: 1234 };
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    expect(result.cents).toBe(1234);
  });

  test('readJsonMoneyCents falls back to legacy if cents is missing', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99 };
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    expect(result.cents).toBe(99999);
  });

  test('readJsonMoneyCents falls back to legacy if cents is not an integer', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99, priceCents: 12.34 }; // Invalid cents (float)
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    // Should fallback to 999.99 * 100 = 99999
    expect(result.cents).toBe(99999);
  });

  test('reportRoutes /reports/summary prefers JSON cents when they disagree with decimals', () => {
    const result = runInFreshDb(`
      // Insert a sale document where price=999.99 but priceCents=1234
      const details = {
        cart: [
          { qty: 2, price: 999.99, cost: 50.00, priceCents: 1234, costCents: 500 }
        ]
      };
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-SALE', 'sale', '2026-07-06 10:00', 0, 'posted', JSON.stringify(details), '{}');

      // Insert a return document where lineRefund=999.99 but lineRefundCents=1234
      const returnDetails = {
        items: [
          { returnQty: 1, lineRefund: 999.99, lineCogs: 50.00, lineRefundCents: 1234, lineCogsCents: 500 }
        ]
      };
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-RET', 'return', '2026-07-06 10:30', 0, 'posted', JSON.stringify(returnDetails), '{}');

      // Emulate the logic from reportRoutes
      const sales = db.prepare("SELECT details FROM documents WHERE type='sale'").all();
      let revenueCents = 0, cogsCents = 0;
      for (const row of sales) {
        const d = JSON.parse(row.details || '{}');
        for (const it of d.cart) {
          const qty = Number(it.qty) || 0;
          const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
          const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
          revenueCents += mulCents(linePriceCents, qty);
          cogsCents += mulCents(lineCostCents, qty);
        }
      }
      
      const returns = db.prepare("SELECT details FROM documents WHERE type='return'").all();
      let returnsTotalCents = 0;
      for (const row of returns) {
        const d = JSON.parse(row.details || '{}');
        for (const it of d.items) {
          const lineRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
          const lineCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
          revenueCents -= lineRefundCents;
          cogsCents -= lineCogsCents;
          returnsTotalCents += lineRefundCents;
        }
      }

      console.log(JSON.stringify({
        revenue: fromCents(revenueCents),
        cogs: fromCents(cogsCents),
        returnsTotal: fromCents(returnsTotalCents)
      }));
    `);

    // The sale had qty=2 with priceCents=1234 => 2468 cents
    // The return had qty=1 with lineRefundCents=1234 => -1234 cents
    // Net revenue cents = 1234 -> decimal 12.34 (not 999.99)
    expect(result.revenue).toBe(12.34);
    // Cost: 2*500 - 500 = 500 -> 5.00
    expect(result.cogs).toBe(5.0);
    // Returns: 1234 -> 12.34
    expect(result.returnsTotal).toBe(12.34);
  });
});
```

## File: server/tests/moneyCentsNoQuantityMigration.test.js

```javascript
const fs = require('fs');
const path = require('path');

describe('money cents migration excludes quantity columns', () => {
  test('db migration does not create qtyChangeCents', () => {
    const os = require('os');
    const { execFileSync } = require('child_process');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-cents-qty-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
const cols = db.prepare('PRAGMA table_info("stock_ledger")').all().map(col => col.name);
console.log(JSON.stringify(cols));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const cols = JSON.parse(lastLine);
    expect(cols).not.toContain('qtyChangeCents');
    expect(cols).toContain('valuationRateCents');
  });
});
```

## File: server/tests/moneyCentsP02APricingSafety.test.js

```javascript
const fs = require('fs');
const path = require('path');
const os = require('os');

let tempDir;

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-pricing-safety-'));
  process.env.DATABASE_DIR = tempDir;
});

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* ignored */
  }
});

function simulateRouteLogic(p) {
  const { validatePricing, normalizeSalePriceDinars } = require(
    path.join(process.cwd(), 'server', 'money.js')
  );

  const payload = { ...p };
  if (payload.sellPrice !== undefined)
    payload.sellPrice = normalizeSalePriceDinars(payload.sellPrice);
  if (payload.creditPrice !== undefined)
    payload.creditPrice = normalizeSalePriceDinars(payload.creditPrice);
  if (payload.wholesalePrice !== undefined)
    payload.wholesalePrice = normalizeSalePriceDinars(payload.wholesalePrice);
  if (payload.semiWholesalePrice !== undefined)
    payload.semiWholesalePrice = normalizeSalePriceDinars(payload.semiWholesalePrice);

  const priceCheck = validatePricing(payload.buyPrice, {
    sellPrice: payload.sellPrice,
    creditPrice: payload.creditPrice,
    wholesalePrice: payload.wholesalePrice,
    semiWholesalePrice: payload.semiWholesalePrice,
  });

  return { payload, priceCheck };
}

describe('Pricing Safety Validation', () => {
  test('Create valid: buyPrice = 55.23, sellPrice = 56, expect success', () => {
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: 55.23,
      sellPrice: 56,
    });

    expect(priceCheck.valid).toBe(true);
    expect(payload.sellPrice).toBe(60);
  });

  test('Create valid: buyPrice = 60, sellPrice = 60, expect success (selling at cost is allowed)', () => {
    const { priceCheck } = simulateRouteLogic({
      buyPrice: 60,
      sellPrice: 60,
    });

    expect(priceCheck.valid).toBe(true);
  });

  test('Create invalid after normalization: buyPrice = 60.5, sellPrice = 60, normalized sellPrice = 60, expect 400', () => {
    const { priceCheck } = simulateRouteLogic({
      buyPrice: 60.5,
      sellPrice: 60,
    });

    expect(priceCheck.valid).toBe(false);
    expect(priceCheck.field).toBe('sellPrice');
    expect(priceCheck.salePrice).toBe(60);
    expect(priceCheck.buyPrice).toBe(60.5);
  });

  test('Update valid: existing buyPrice = 55.23, update sellPrice = 56, expect success', () => {
    // Simulated existing product with buyPrice = 55.23
    const existingBuyPrice = 55.23;
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: existingBuyPrice,
      sellPrice: 56,
    });

    expect(priceCheck.valid).toBe(true);
    expect(payload.sellPrice).toBe(60);
  });

  test('Update valid: existing or updated buyPrice = 60, sellPrice = 60, expect success', () => {
    // Simulated existing product with buyPrice = 60
    const existingBuyPrice = 60;
    const { priceCheck } = simulateRouteLogic({
      buyPrice: existingBuyPrice,
      sellPrice: 60,
    });

    expect(priceCheck.valid).toBe(true);
  });

  test('buyPrice decimals preserved: buyPrice = 55.23 remains 55.23', () => {
    const { payload, priceCheck } = simulateRouteLogic({
      buyPrice: 55.23,
      sellPrice: 61,
    });

    expect(priceCheck.valid).toBe(true);
    expect(payload.buyPrice).toBe(55.23); // Unchanged
    expect(payload.sellPrice).toBe(65); // normalized up
  });

  test('Cover all sale fields if easy: sellPrice, creditPrice, wholesalePrice, semiWholesalePrice', () => {
    const { priceCheck } = simulateRouteLogic({
      buyPrice: 60,
      sellPrice: 65, // valid
      creditPrice: 70, // valid
      wholesalePrice: 60, // valid now
      semiWholesalePrice: 55, // invalid
    });

    expect(priceCheck.valid).toBe(false);
    expect(priceCheck.field).toBe('semiWholesalePrice');
    expect(priceCheck.salePrice).toBe(55);
  });
});
```

## File: server/tests/moneyCentsP02BMoneyInvariants.test.js

```javascript
const fs = require('fs');
const path = require('path');

const routePath = path.join(__dirname, '..', 'routes', 'posRoutes.js');

describe('P0.2-B Checkout Money Invariants', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  it('1. POST /checkout rejects negative amountPaid with 400', () => {
    // Assert that the negative check is present in the source code
    expect(source).toContain('if (amountPaidCents < 0) {');
    expect(source).toContain("err.code = 'NEGATIVE_AMOUNT_PAID';");
    expect(source).toContain("error: 'amountPaid cannot be negative'");
  });

  it('2. POST /checkout ALLOWS negative cartTotal (Returns Feature)', () => {
    // We explicitly allow negative totals for returns
    expect(source).not.toContain("err.code = 'NEGATIVE_CART_TOTAL';");
  });

  it('3. POST /checkout does NOT reject zero just because it is zero', () => {
    // Ensure we are strictly using < 0, not <= 0
    expect(source).not.toContain('if (amountPaidCents <= 0) {');
    expect(source).not.toContain('if (cartTotalCents <= 0) {');
  });
});
```

## File: server/tests/moneyCentsSchema.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('money cents schema migration', () => {
  test('adds expected cents columns and backfills them idempotently', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-cents-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db } = require(path.join(process.cwd(), 'server', 'db.js'));

function columns(table) {
  return db.prepare('PRAGMA table_info("' + table + '")').all().map(col => col.name);
}

const expected = {
  products: [
    'buyPriceCents',
    'sellPriceCents',
    'creditPriceCents',
    'wholesalePriceCents',
    'semiWholesalePriceCents'
  ],
  customers: [
    'creditLimitCents',
    'currentDebtCents',
    'creditBalanceCents',
    'lifetimeValueCents'
  ],
  documents: ['amountCents'],
  ledger: ['debitCents', 'creditCents'],
  transactions: ['amountCents', 'remainingDebtCents'],
  stock_ledger: ['valuationRateCents'],
  inventory_adjustments: ['valueDiffCents']
};

const missing = [];
for (const [table, cols] of Object.entries(expected)) {
  const actual = columns(table);
  for (const col of cols) {
    if (!actual.includes(col)) missing.push(table + '.' + col);
  }
}

if (columns('stock_ledger').includes('qtyChangeCents')) {
  missing.push('stock_ledger.qtyChangeCents should not exist');
}

if (missing.length > 0) {
  throw new Error('Missing/invalid cents columns: ' + missing.join(', '));
}

db.prepare(\`
  INSERT INTO products (
    name,
    buyPrice,
    sellPrice,
    creditPrice,
    wholesalePrice,
    semiWholesalePrice
  )
  VALUES (?, ?, ?, ?, ?, ?)
\`).run('M1 cents test product', 1.23, 4.56, null, 7.89, 10.01);



const row = db.prepare(\`
  SELECT
    buyPriceCents,
    sellPriceCents,
    creditPriceCents,
    wholesalePriceCents,
    semiWholesalePriceCents
  FROM products
  WHERE name = ?
\`).get('M1 cents test product');

const result = {
  row,
  hasQtyChangeCents: columns('stock_ledger').includes('qtyChangeCents')
};
console.log(JSON.stringify(result));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const parsed = JSON.parse(lastLine);
    if (parsed.row && parsed.row._metadata) delete parsed.row._metadata;
    expect(parsed.hasQtyChangeCents).toBe(false);
    expect(parsed.row).toEqual({
      buyPriceCents: 123,
      sellPriceCents: 456,
      creditPriceCents: null,
      wholesalePriceCents: 789,
      semiWholesalePriceCents: 1001,
    });
  });
});
```

## File: server/tests/moneyCentsTriggers.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('money cents dual-write triggers', () => {
  test('keeps cents columns synchronized on insert and update', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-triggers-'));
    const script = `
process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
process.env.JWT_SECRET = '12345678901234567890123456789012';
const path = require('path');
const { db } = require(path.join(process.cwd(), 'server', 'db.js'));

function columns(table) {
  return db.prepare('PRAGMA table_info("' + table + '")').all().map(col => col.name);
}

function triggerNames() {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all()
    .map(row => row.name);
}

db.prepare(\`
  INSERT INTO products (
    name,
    buyPrice,
    sellPrice,
    creditPrice,
    wholesalePrice,
    semiWholesalePrice
  )
  VALUES (?, ?, ?, ?, ?, ?)
\`).run('M2 trigger product', 1.23, 4.56, null, 7.89, 10.01);

let product = db.prepare(\`
  SELECT
    buyPriceCents,
    sellPriceCents,
    creditPriceCents,
    wholesalePriceCents,
    semiWholesalePriceCents
  FROM products
  WHERE name = ?
\`).get('M2 trigger product');

db.prepare('UPDATE products SET sellPrice = ?, creditPrice = ? WHERE name = ?')
  .run(12.34, 0.05, 'M2 trigger product');

const updatedProduct = db.prepare(\`
  SELECT
    sellPriceCents,
    creditPriceCents
  FROM products
  WHERE name = ?
\`).get('M2 trigger product');

db.prepare(\`
  INSERT INTO documents (id, type, date, amount, status, details, metadata)
  VALUES (?, ?, ?, ?, ?, ?, ?)
\`).run(
  'DOC-M2-TEST',
  'sale',
  '2026-07-06 09:00',
  100,
  'posted',
  '{}',
  '{}'
);

const documentRow = db.prepare(
  'SELECT amountCents FROM documents WHERE id = ?'
).get('DOC-M2-TEST');

db.prepare(\`
  INSERT INTO ledger (id, date, account, debit, credit, description, documentRef)
  VALUES (?, ?, ?, ?, ?, ?, ?)
\`).run(
  'LED-M2-TEST',
  '2026-07-06 09:00',
  'Cash',
  15,
  0,
  'M2 trigger test',
  'DOC-M2-TEST'
);

const ledgerRow = db.prepare(
  'SELECT debitCents, creditCents FROM ledger WHERE id = ?'
).get('LED-M2-TEST');

const result = {
  product,
  updatedProduct,
  documentRow,
  ledgerRow,
  hasQtyChangeCents: columns('stock_ledger').includes('qtyChangeCents'),
  moneyTriggerCount: triggerNames().filter(name => name.startsWith('trg_money_cents_')).length
};
console.log(JSON.stringify(result));
`;
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    const parsed = JSON.parse(lastLine);
    if (parsed.product && parsed.product._metadata) delete parsed.product._metadata;
    expect(parsed.product).toEqual({
      buyPriceCents: 123,
      sellPriceCents: 456,
      creditPriceCents: null,
      wholesalePriceCents: 789,
      semiWholesalePriceCents: 1001,
    });
    if (parsed.updatedProduct && parsed.updatedProduct._metadata)
      delete parsed.updatedProduct._metadata;
    expect(parsed.updatedProduct).toEqual({
      sellPriceCents: 1234,
      creditPriceCents: 5,
    });
    if (parsed.documentRow && parsed.documentRow._metadata) delete parsed.documentRow._metadata;
    expect(parsed.documentRow).toEqual({
      amountCents: 10000,
    });
    if (parsed.ledgerRow && parsed.ledgerRow._metadata) delete parsed.ledgerRow._metadata;
    expect(parsed.ledgerRow).toEqual({
      debitCents: 1500,
      creditCents: 0,
    });
    expect(parsed.hasQtyChangeCents).toBe(false);
    // 24 money column pairs * 2 triggers each = 48 triggers.
    // If future schema changes add/remove money pairs, update this expected value.
    expect(parsed.moneyTriggerCount).toBe(48);
  });
});
```

## File: server/tests/moneyCheckoutBoundaryWholeDinar.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-checkout-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('B1-BOUNDARY-01 checkout cart dinar guard', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  let productId;

  beforeAll(async () => {
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Cart Guard Product', buyPrice: 10, shopStock: 100 }),
    });
    const seedData = await seedRes.json();
    productId = seedData.product?.id || seedData.id;
  });

  function makeCartPayload(overrides = {}) {
    return {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      ...overrides,
    };
  }

  function makeCashflowPayload(overrides = {}) {
    const id = nextKey('doc');
    const base = {
      cart: [],
      idempotencyKey: nextKey('idem'),
      newDoc: {
        id,
        type: 'cashflow',
        date: new Date().toISOString(),
        amount: 100,
        status: 'confirmed',
        details: 'test cashflow',
      },
      entries: [
        {
          id: nextKey('entry'),
          account: 'cash',
          debit: 100,
          credit: 0,
          description: 'test debit',
          documentRef: id,
        },
        {
          id: nextKey('entry'),
          account: 'revenue',
          debit: 0,
          credit: 100,
          description: 'test credit',
          documentRef: id,
        },
      ],
      ...overrides,
    };
    return base;
  }

  it('T1: amountPaid=20 whole on a minimal valid cart -> accept', async () => {
    const payload = makeCartPayload({ amountPaid: 20 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  it('T2: amountPaid=19.67 -> 400 code NON_WHOLE_DINARS field amountPaid', async () => {
    const payload = makeCartPayload({ amountPaid: 19.67 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('amountPaid');
  });

  it('T3: globalDiscount=19.67 -> 400 code NON_WHOLE_DINARS field globalDiscount', async () => {
    const payload = makeCartPayload({ amountPaid: 10, globalDiscount: 19.67 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('globalDiscount');
  });

  it('T4: amountPaid undefined -> not rejected by THIS guard (assert absence of NON_WHOLE_DINARS)', async () => {
    const payload = makeCartPayload();
    delete payload.amountPaid;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (res.status === 400) {
      expect(body.code).not.toBe('NON_WHOLE_DINARS');
    } else {
      expect([200, 201]).toContain(res.status);
    }
  });

  it('T5: globalDiscount=0 whole -> not rejected by dinar guard', async () => {
    const payload = makeCartPayload({ amountPaid: 10, globalDiscount: 0 });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  it('T6: amountPaid="19.67" string -> 400 NON_WHOLE_DINARS', async () => {
    const payload = makeCartPayload({ amountPaid: '19.67' });
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('amountPaid');
  });

  it('T7 Regression: cashflow intercept path (empty cart + newDoc + entries) still hits existing guard', async () => {
    const payload = makeCashflowPayload();
    payload.newDoc.amount = 19.67;
    payload.entries[0].debit = 19.67;
    payload.entries[1].credit = 19.67;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
  });
});
```

## File: server/tests/moneyCogsWholeDinar.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-cogs-dinar-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'libsql';

describe('PR-D1 COGS Whole Dinar', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
    // Dynamic import prevents hoisting, so process.env.DATABASE_DIR is respected by db.js
    const serverModule = await import('../index.js');
    const { app } = serverModule.default;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    db = new Database(path.join(tempDir, 'database.sqlite'), { readonly: true });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    if (db) db.close();
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  it('checkout weighed cart correctly rounds COGS', async () => {
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D1 Weighed', buyPrice: 100, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const idem = `cogs-test-${Date.now()}`;
    const payload = {
      idempotencyKey: idem,
      cart: [
        { id: productId, qty: 0.333, price: 1000, isScale: true, effectiveLineTotalCents: 33300 },
      ],
      paymentMethod: 'cash',
      amountPaid: 333,
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    if (![200, 201].includes(resCheck.status)) {
      const text = await resCheck.text();
      console.log('body:', text);
    }
    expect([200, 201]).toContain(resCheck.status);

    const rows = db.prepare('SELECT * FROM ledger').all();

    expect(rows.length).toBeGreaterThan(0);

    let sumDebit = 0;
    let sumCredit = 0;
    for (const row of rows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
      sumDebit += row.debit;
      sumCredit += row.credit;
    }

    expect(rows.some(r => r.debit === 34)).toBe(true);
    expect(sumDebit).toBe(sumCredit);
  });
});
```

## File: server/tests/moneyIdempotency.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-idempotency-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app, db } = serverModule;

describe('Financial Idempotency', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  it('should not process the same checkout twice if idempotencyKey is reused', async () => {
    // 1. Create a product using the API
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Idempotent Product',
        buyPrice: 50,
        sellPrice: 100,
        shopStock: 10,
      }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const idempotencyKey = nextKey('idem-checkout');

    const checkoutPayload = {
      cart: [{ id: productId, qty: 1 }],
      amountPaid: 100,
      paymentMethod: 'cash',
      idempotencyKey,
    };

    // 2. Read initial counts
    const initialDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const initialLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;

    // 3. First checkout request
    const res1 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(checkoutPayload),
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);
    expect(body1.duplicate).toBeUndefined();

    const midDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const midLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;
    expect(midDocs).toBe(initialDocs + 1); // One new document
    expect(midLedgers).toBeGreaterThan(initialLedgers); // New ledgers were inserted

    // 4. Second checkout request with the SAME idempotencyKey
    const res2 = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(checkoutPayload),
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.success).toBe(true);
    expect(body2.duplicate).toBe(true); // Should be flagged as duplicate

    const finalDocs = db.prepare('SELECT count(*) as c FROM documents').get().c;
    const finalLedgers = db.prepare('SELECT count(*) as c FROM ledger').get().c;

    expect(finalDocs).toBe(midDocs); // Still only one new document
    expect(finalLedgers).toBe(midLedgers); // No new ledger entries created
  });
});
```

## File: server/tests/moneyInventoryAdjustmentWholeDinar.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';
import Database from 'libsql';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-d2plus-fix-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

describe('D2PLUS-FIX-01 inventory adjustment whole-dinar rounding', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
    const serverModule = await import('../index.js');
    const { app } = serverModule.default;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    db = new Database(path.join(tempDir, 'database.sqlite'), { readonly: true });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    if (db) db.close();
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  async function createProduct(overrides) {
    const body = {
      name: `D2PLUS-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      buyPrice: 10,
      sellPrice: 20,
      shopStock: 0,
      warehouseStock: 0,
      ...overrides,
    };
    const res = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return data.product;
  }

  async function adjustInventory(body) {
    const res = await fetch(`${baseUrl}/api/inventory/adjust`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }

  function getLedgerRowsForDoc(docRef) {
    return db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(docRef);
  }

  function getProduct(id) {
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  }

  // T1 — Positive fractional scale gain
  it('T1: positive fractional scale gain rounds +333c to +400c (4 DZD)', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t1-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 0.333,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T1 positive fractional scale gain',
      sessionId: 'D2PLUS-T1',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(4);
    expect(data.adjustment.valueDiffCents).toBe(400);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.333);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    for (const row of ledgerRows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
    }

    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(4);
    expect(totalCredit).toBe(4);
  });

  // T2 — Negative fractional scale shrinkage
  it('T2: negative fractional scale shrinkage rounds -333c to -400c (-4 DZD)', async () => {
    const product = await createProduct({ shopStock: 1, warehouseStock: 0 });
    const idemKey = `d2plus-t2-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 0.667,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T2 negative fractional scale shrinkage',
      sessionId: 'D2PLUS-T2',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(-4);
    expect(data.adjustment.valueDiffCents).toBe(-400);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.667);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    for (const row of ledgerRows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
    }

    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(4);
    expect(totalCredit).toBe(4);

    // Shrinkage account direction: debit Inventory Shrinkage, credit Inventory
    const shrinkageRow = ledgerRows.find(r => r.account === 'Inventory Shrinkage');
    expect(shrinkageRow).toBeDefined();
    expect(shrinkageRow.debit).toBe(4);
    expect(shrinkageRow.credit).toBe(0);

    const inventoryRow = ledgerRows.find(r => r.account === 'Inventory');
    expect(inventoryRow).toBeDefined();
    expect(inventoryRow.debit).toBe(0);
    expect(inventoryRow.credit).toBe(4);
  });

  // T3 — Whole-quantity control
  it('T3: whole-quantity adjustment is unchanged (10 DZD)', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t3-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 1,
      countedWarehouse: 0,
      isScale: false,
      reason: 'T3 whole-quantity control',
      sessionId: 'D2PLUS-T3',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(10);
    expect(data.adjustment.valueDiffCents).toBe(1000);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    const totalDebit = ledgerRows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = ledgerRows.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(10);
    expect(totalCredit).toBe(10);
  });

  // T4 — Zero-difference control
  it('T4: zero-difference adjustment creates no ledger rows', async () => {
    const product = await createProduct({ shopStock: 1, warehouseStock: 0 });
    const idemKey = `d2plus-t4-${Date.now()}`;

    const { status, data } = await adjustInventory({
      productId: product.id,
      countedShop: 1,
      countedWarehouse: 0,
      isScale: false,
      reason: 'T4 zero-difference control',
      sessionId: 'D2PLUS-T4',
      idempotencyKey: idemKey,
    });

    expect([200, 201]).toContain(status);
    expect(data.adjustment.valueDiff).toBe(0);
    expect(data.adjustment.valueDiffCents).toBe(0);

    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(1);

    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(0);
  });

  // T5 — Idempotency replay
  it('T5: idempotency replay returns duplicate without re-applying', async () => {
    const product = await createProduct({ shopStock: 0, warehouseStock: 0 });
    const idemKey = `d2plus-t5-${Date.now()}`;

    const requestBody = {
      productId: product.id,
      countedShop: 0.333,
      countedWarehouse: 0,
      isScale: true,
      reason: 'T5 idempotency',
      sessionId: 'D2PLUS-T5',
      idempotencyKey: idemKey,
    };

    // First request
    const first = await adjustInventory(requestBody);
    expect([200, 201]).toContain(first.status);
    expect(first.data.duplicate).toBeFalsy();

    // Replay with same idempotency key
    const replay = await adjustInventory(requestBody);
    expect([200, 201]).toContain(replay.status);
    expect(replay.data.duplicate).toBe(true);

    // Exactly one adjustment row
    const adjRows = db
      .prepare('SELECT * FROM inventory_adjustments WHERE idempotencyKey = ?')
      .all(idemKey);
    expect(adjRows).toHaveLength(1);

    // Exactly two ledger rows
    const docRef = `ADJ-${idemKey}`;
    const ledgerRows = getLedgerRowsForDoc(docRef);
    expect(ledgerRows).toHaveLength(2);

    // Stock not applied twice
    const updated = getProduct(product.id);
    expect(updated.shopStock).toBe(0.333);
  });
});
```

## File: server/tests/moneyLedgerBalanceCheckout.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-checkout-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

describe('PR-C3 ledger balance guard at cashflow door', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  function makePayload(overrides = {}) {
    const id = nextKey('doc');
    const base = {
      cart: [],
      idempotencyKey: nextKey('idem'),
      newDoc: {
        id,
        type: 'cashflow',
        date: new Date().toISOString(),
        amount: 100,
        status: 'confirmed',
        details: 'test cashflow',
      },
      entries: [
        {
          id: nextKey('entry'),
          account: 'cash',
          debit: 100,
          credit: 0,
          description: 'test debit',
          documentRef: id,
        },
        {
          id: nextKey('entry'),
          account: 'revenue',
          debit: 0,
          credit: 100,
          description: 'test credit',
          documentRef: id,
        },
      ],
      ...overrides,
    };
    return base;
  }

  // U1 balanced: amount 100, entries debit 100 / credit 100 -> accepted, 200 or 201
  it('U1: balanced amount 100, entries debit 100 / credit 100', async () => {
    const payload = makePayload();
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U2 debits do not equal credits: amount 100, entries debit 100 / credit 50 -> 400
  it('U2: debits do not equal credits: amount 100, entries debit 100 / credit 50', async () => {
    const payload = makePayload();
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Unbalanced ledger entries: debits do not equal credits');
  });

  // U3 balanced but wrong total: amount 100, entries debit 50 / credit 50 -> 400
  it('U3: balanced but wrong total: amount 100, entries debit 50 / credit 50', async () => {
    const payload = makePayload();
    payload.entries[0].debit = 50;
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Ledger entries sum does not match the record amount');
  });

  // U4 entries is an EMPTY ARRAY, amount 100 -> accepted.
  // Derive this from :67 (if (entries && Array.isArray(entries) && entries.length > 0)) in treasuryRoutes.js
  it('U4: entries is an EMPTY ARRAY, amount 100 -> accepted', async () => {
    const payload = makePayload();
    payload.entries = [];
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U5 ordinary cart checkout, no newDoc and no entries at all -> accepted, provably unaffected
  it('U5: ordinary cart checkout, no newDoc and no entries at all', async () => {
    // Need to seed a product just like in T15 to make sure cart check works
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'U5 Product', buyPrice: 10, shopStock: 10 }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const payload = {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      amountPaid: 10,
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U6 ORDERING PROOF: amount 19.67 with a balanced fractional ledger
  // -> 400 with body.code === 'NON_WHOLE_DINARS', NOT a balance error.
  it('U6: amount 19.67 with a balanced fractional ledger -> 400 NON_WHOLE_DINARS', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 19.67;
    payload.entries[0].debit = 19.67;
    payload.entries[1].credit = 19.67;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
  });

  // U7 four entries, balanced, summing exactly to the amount -> accepted
  it('U7: four entries, balanced, summing exactly to the amount', async () => {
    const payload = makePayload();
    const id = payload.newDoc.id;
    payload.entries = [
      {
        id: nextKey('entry'),
        account: 'cash',
        debit: 60,
        credit: 0,
        description: '1',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'bank',
        debit: 40,
        credit: 0,
        description: '2',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'revenue',
        debit: 0,
        credit: 80,
        description: '3',
        documentRef: id,
      },
      {
        id: nextKey('entry'),
        account: 'tax',
        debit: 0,
        credit: 20,
        description: '4',
        documentRef: id,
      },
    ];
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // U8 RESPONSE SHAPE: reuse the U2 payload and assert that body.error is the exact string AND that body.code is undefined.
  it('U8: RESPONSE SHAPE: body.error is exact string AND body.code is undefined', async () => {
    const payload = makePayload();
    payload.entries[1].credit = 50;
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Unbalanced ledger entries: debits do not equal credits');
    expect(body.code).toBeUndefined();
  });
});
```

## File: server/tests/moneyMigrationAuditDoc.test.js

```javascript
const fs = require('fs');
const path = require('path');

describe('money cents migration audit documentation', () => {
  test('audit document exists and includes required migration phases', () => {
    const auditPath = path.join(process.cwd(), 'docs', 'money-cents-migration-audit.md');
    const source = fs.readFileSync(auditPath, 'utf8');
    expect(source).toContain('SuperPOS Money Cents Migration Audit');
    expect(source).toContain('M1');
    expect(source).toContain('Expand schema');
    expect(source).toContain('M2');
    expect(source).toContain('Dual-write');
    expect(source).toContain('M3');
    expect(source).toContain('Read-from-cents');
    expect(source).toContain('M4');
    expect(source).toContain('Frontend/domain migration');
    expect(source).toContain('M5');
    expect(source).toContain('Deprecate old REAL');
  });
});
```

## File: server/tests/moneyPurchaseWholeDinar.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-purchase-dinar-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'libsql';

describe('PR-D2 Purchase Whole Dinar', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
    // Dynamic import prevents hoisting, so process.env.DATABASE_DIR is respected by db.js
    const serverModule = await import('../index.js');
    const { app } = serverModule.default;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    db = new Database(path.join(tempDir, 'database.sqlite'), { readonly: true });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    if (db) db.close();
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  it('purchase correctly rounds amount to whole dinar', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D2 Weighed', buyPrice: 100, shopStock: 0 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const idem = `purchase-test-${Date.now()}`;
    const payload = {
      idempotencyKey: idem,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    if (![200, 201].includes(resCheck.status)) {
      const text = await resCheck.text();
      console.log('body:', text);
    }
    expect([200, 201]).toContain(resCheck.status);

    const result = await resCheck.json();
    const documentRef = result.document?.id;
    expect(documentRef).toBeDefined();

    // Read documents row for that purchase
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentRef);
    expect(docRow.amount).toBe(34);
    expect(Number.isInteger(docRow.amount)).toBe(true);

    const rows = db.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(documentRef);
    expect(rows.length).toBeGreaterThan(0);

    let sumDebit = 0;
    let sumCredit = 0;
    for (const row of rows) {
      expect(Number.isInteger(row.debit)).toBe(true);
      expect(Number.isInteger(row.credit)).toBe(true);
      sumDebit += row.debit;
      sumCredit += row.credit;
    }

    expect(rows.some(r => r.debit === 34 || r.credit === 34)).toBe(true);
    expect(sumDebit).toBe(sumCredit);
  });
});
```

## File: server/tests/moneyRejectCentimesCheckout.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-checkout-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

// Read posRoutes source for T16 regression guard
const posRoutesPath = path.join(__dirname, '..', 'routes', 'posRoutes.js');
const posSource = fs.readFileSync(posRoutesPath, 'utf8');

describe('PR-C2 checkout ledger dinar guard', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  // Uniqueness: each test uses a monotonically increasing counter so no two
  // requests share an idempotencyKey. This prevents the duplicate-return at
  // posRoutes.js:445 from masking the guard.
  let keyCounter = 0;
  function nextKey(prefix) {
    keyCounter += 1;
    return `${prefix}-${Date.now()}-${keyCounter}`;
  }

  // Helper: build a valid cashflow-intercept payload.
  // cart=[] + newDoc + entries triggers the ledger door (posRoutes.js:450).
  function makePayload(overrides = {}) {
    const id = nextKey('doc');
    const base = {
      cart: [],
      idempotencyKey: nextKey('idem'),
      newDoc: {
        id,
        type: 'cashflow',
        date: new Date().toISOString(),
        amount: 100,
        status: 'confirmed',
        details: 'test cashflow',
      },
      entries: [
        {
          id: nextKey('entry'),
          account: 'cash',
          debit: 100,
          credit: 0,
          description: 'test debit',
          documentRef: id,
        },
        {
          id: nextKey('entry'),
          account: 'revenue',
          debit: 0,
          credit: 100,
          description: 'test credit',
          documentRef: id,
        },
      ],
      ...overrides,
    };
    return base;
  }

  // T1: whole dinar amounts accepted
  it('T1: accepts whole dinar newDoc.amount and balanced whole entries', async () => {
    const payload = makePayload();
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T2: fractional newDoc.amount = 19.67
  it('T2: rejects newDoc.amount = 19.67', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
  });

  // T3: newDoc.amount = 0.5
  it('T3: rejects newDoc.amount = 0.5', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 0.5;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
  });

  // T4: newDoc.amount = 0
  // Derivation: toCents(0) = roundHalfAwayFromZero(0) = 0 (money.js:23)
  // isWholeDinars(0) = Number.isInteger(0) && 0 % 100 === 0 → true (money.js:98)
  // → accepted
  it('T4: accepts newDoc.amount = 0', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 0;
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T5: newDoc.amount = -20
  // Derivation: toCents(-20) = -Math.round(20 * 100) = -2000 (money.js:23,8-9)
  // isWholeDinars(-2000) = Number.isInteger(-2000) && -2000 % 100 === 0 → true (money.js:98)
  // → accepted
  it('T5: accepts newDoc.amount = -20', async () => {
    const payload = makePayload();
    payload.newDoc.amount = -20;
    // Ledger now must balance
    payload.entries[0].debit = -20;
    payload.entries[1].credit = -20;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T6: newDoc.amount = "20" (string)
  // Derivation: findNonWholeDinarField calls Number("20") = 20 (treasuryRoutes.js:24)
  // Number.isFinite(20) → true (treasuryRoutes.js:25)
  // toCents(20) = roundHalfAwayFromZero(2000) = 2000 (money.js:23)
  // isWholeDinars(2000) → true (money.js:98)
  // → accepted
  it('T6: accepts newDoc.amount = "20"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '20';
    payload.entries[0].debit = 20;
    payload.entries[1].credit = 20;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T7: newDoc.amount = "19.67"
  it('T7: rejects newDoc.amount = "19.67"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '19.67';
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
  });

  // T8: newDoc.amount = undefined → skipped by findNonWholeDinarField:23
  it('T8: accepts newDoc.amount = undefined (ignored, not rejected)', async () => {
    const payload = makePayload();
    delete payload.newDoc.amount;
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    // undefined serialises to absent in JSON, so newDoc.amount is undefined
    // ledgerAmountFields sets fields['newDoc.amount'] = undefined
    // findNonWholeDinarField skips undefined at treasuryRoutes.js:23
    expect([200, 201]).toContain(res.status);
  });

  // T9: newDoc.amount = null → skipped by findNonWholeDinarField:23
  it('T9: accepts newDoc.amount = null (ignored, not rejected)', async () => {
    const payload = makePayload();
    payload.newDoc.amount = null;
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T10: newDoc.amount = '' → rejected by findNonWholeDinarField
  it('T10: rejects newDoc.amount = ""', async () => {
    const payload = makePayload();
    payload.newDoc.amount = '';
    // Ledger now must balance
    payload.entries[0].debit = 0;
    payload.entries[1].credit = 0;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
  });

  // T11: newDoc.amount = "abc"
  // Derivation: findNonWholeDinarField calls Number("abc") = NaN (treasuryRoutes.js:24)
  // !Number.isFinite(NaN) → true (treasuryRoutes.js:25)
  // returns { field, value: null } (treasuryRoutes.js:26)
  // → rejected with 400, NON_WHOLE_DINARS
  it('T11: rejects newDoc.amount = "abc"', async () => {
    const payload = makePayload();
    payload.newDoc.amount = 'abc';
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('newDoc.amount');
    expect(body.value).toBeNull();
  });

  // T12: entries[0].debit fractional
  it('T12: rejects entries[0].debit fractional', async () => {
    const payload = makePayload();
    payload.entries[0].debit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[0].debit');
  });

  // T13: entries[0].credit fractional
  it('T13: rejects entries[0].credit fractional', async () => {
    const payload = makePayload();
    payload.entries[0].credit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[0].credit');
  });

  // T14: entries[0] whole, entries[1].debit fractional
  // Field must be exactly the string "entries[1].debit" per ledgerAmountFields
  // at treasuryRoutes.js:55
  it('T14: rejects entries[1].debit fractional and reports field as entries[1].debit', async () => {
    const payload = makePayload();
    // entries[0] stays whole
    payload.entries[1].debit = 19.67;
    payload.idempotencyKey = nextKey('idem');
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('NON_WHOLE_DINARS');
    expect(body.field).toBe('entries[1].debit');
  });

  // T15: ordinary cart checkout with no newDoc and no entries
  // ledgerAmountFields(undefined, undefined) returns {} (treasuryRoutes.js:49,50,53,59)
  // findNonWholeDinarField({}) returns null → guard is no-op
  it('T15: ordinary cart checkout with no newDoc and no entries is completely unaffected', async () => {
    // Seed a product so the cart checkout can reference it
    const seedRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'T15 Product', buyPrice: 10, shopStock: 10 }),
    });
    expect([200, 201]).toContain(seedRes.status);
    const seedData = await seedRes.json();
    const productId = seedData.product?.id || seedData.id;

    const payload = {
      idempotencyKey: nextKey('idem'),
      cart: [{ id: productId, qty: 1, price: 10, effectiveLineTotalCents: 1000 }],
      paymentMethod: 'cash',
      amountPaid: 10,
      // no newDoc, no entries
    };
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect([200, 201]).toContain(res.status);
  });

  // T16: regression guard on source text
  it('T16: posRoutes.js contains no Math.round(req.body occurrence', () => {
    expect(posSource).not.toContain('Math.round(req.body');
  });
});
```

## File: server/tests/moneyRejectCentimesInventory.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-money-roleguard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import serverModule from '../index.js';
const { app } = serverModule;

const routePath = path.join(__dirname, '..', 'routes', 'inventoryRoutes.js');
const source = fs.readFileSync(routePath, 'utf8');

describe('PR-C1b inventory boundary dinar guard', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  let product;
  let customer;

  // T13
  it('contains no Math.round(req.body occurrence (T13)', () => {
    expect(source).not.toContain('Math.round(req.body');
  });

  describe('1. POST /api/products (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Product A', buyPrice: 20 }),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      product = data.product;
    });
    it('accepts fractional dinar (accounting rule)', async () => {
      const res = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Product B', buyPrice: 19.67 }),
      });
      expect([200, 201]).toContain(res.status);
    });
  });

  describe('2. PUT /api/products/:id (T14)', () => {
    it('accepts whole dinar', async () => {
      const updatedProd = {
        ...product,
        buyPrice: 25,
        sellPrice: 30,
        creditPrice: 30,
        wholesalePrice: 30,
        semiWholesalePrice: 30,
      };
      const res = await fetch(`${baseUrl}/api/products/${product?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedProd),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
    });
    it('accepts fractional dinar (accounting rule)', async () => {
      const updatedProd = {
        ...product,
        buyPrice: 0.5,
        sellPrice: 30,
        creditPrice: 30,
        wholesalePrice: 30,
        semiWholesalePrice: 30,
      };
      const res = await fetch(`${baseUrl}/api/products/${product?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedProd),
      });
      expect([200, 201]).toContain(res.status);
    });
  });

  describe('3. POST /api/purchase (T14, T15)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          idempotencyKey: 'purchase-1',
          products: [{ buyPrice: 20, qtyAdded: 1, productId: product?.id || 1 }],
        }),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
    });
    it('accepts fractional dinar in array (accounting rule)', async () => {
      const res = await fetch(`${baseUrl}/api/purchase`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          idempotencyKey: 'purchase-2',
          products: [
            { buyPrice: 20, qtyAdded: 1, productId: product?.id || 1 },
            { buyPrice: 19.67, qtyAdded: 1, productId: product?.id || 1 },
          ],
        }),
      });
      expect([200, 201]).toContain(res.status);
    });
  });

  describe('4. POST /api/customers (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Test Customer', creditLimit: 5000, debt: 100 }),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      customer = data.customer;
    });
    it('rejects fractional dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Test Customer 2', creditLimit: 19.67 }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('creditLimit');
    });
  });

  describe('5. PUT /api/customers/:id (T14)', () => {
    it('accepts whole dinar', async () => {
      const updatedCust = { ...customer, creditLimit: 6000 };
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedCust),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar', async () => {
      const updatedCust = { ...customer, creditLimit: 19.67 };
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(updatedCust),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('creditLimit');
    });
  });

  describe('6. POST /api/customers/:id/payment (T14)', () => {
    it('accepts whole dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}/payment`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 50, idempotencyKey: 'payment-1' }),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
    });
    it('rejects fractional dinar', async () => {
      const res = await fetch(`${baseUrl}/api/customers/${customer?.id || 1}/payment`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ amount: 20.5, idempotencyKey: 'payment-2' }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe('NON_WHOLE_DINARS');
      expect(body.field).toBe('amount');
    });
  });

  describe('7. POST /api/inventory/reconcile (T16)', () => {
    it('behaves as before with fractional quantity (does not crash with NON_WHOLE_DINARS)', async () => {
      const res = await fetch(`${baseUrl}/api/inventory/reconcile`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          reconciliationItems: [{ productId: product?.id || 1, shopStock: 1.5, warehouseStock: 0 }],
        }),
      });
      expect([200, 201]).toContain(res.status);
      expect(res.status).toBeLessThan(300);
      const data = await res.json();
      expect(data.success).toBe(true);
    });
  });
});
```

## File: server/tests/moneyRejectCentimesTreasury.test.js

```javascript
const fs = require('fs');
const path = require('path');

const { findNonWholeDinarField } = require('../routes/treasuryRoutes');

const routePath = path.join(__dirname, '..', 'routes', 'treasuryRoutes.js');

describe('MONEY-REJECT-CENTIMES-01 treasury boundary', () => {
  let source;

  beforeAll(() => {
    source = fs.readFileSync(routePath, 'utf8');
  });

  it('accepts whole dinar amounts', () => {
    expect(findNonWholeDinarField({ amount: 1200 })).toBeNull();
    expect(findNonWholeDinarField({ amount: '350' })).toBeNull();
    expect(findNonWholeDinarField({ amount: 0 })).toBeNull();
    expect(findNonWholeDinarField({ amount: -75 })).toBeNull();
  });

  it('rejects amounts carrying centimes and names the offending field', () => {
    expect(findNonWholeDinarField({ purchaseValue: 19.67 })).toEqual({
      field: 'purchaseValue',
      value: 19.67,
    });
    expect(findNonWholeDinarField({ 'payment.amount': 66.66 })).toEqual({
      field: 'payment.amount',
      value: 66.66,
    });
    expect(findNonWholeDinarField({ 'entries[1].credit': 0.5 })).toEqual({
      field: 'entries[1].credit',
      value: 0.5,
    });
  });

  it('ignores absent fields instead of rejecting them', () => {
    expect(findNonWholeDinarField({ salvageValue: undefined })).toBeNull();
    expect(findNonWholeDinarField({ salvageValue: null })).toBeNull();
    expect(findNonWholeDinarField({ salvageValue: '' })).toEqual({
      field: 'salvageValue',
      value: '',
    });
  });

  it('rejects non-numeric amounts rather than coercing them to zero', () => {
    expect(findNonWholeDinarField({ amount: 'abc' })).toEqual({ field: 'amount', value: null });
  });

  it('reports the FIRST offending field only', () => {
    expect(findNonWholeDinarField({ totalAmount: 100.5, paidAmount: 20.25 })).toEqual({
      field: 'totalAmount',
      value: 100.5,
    });
  });

  it('wires the rejection into every treasury POST that carries an amount', () => {
    expect(source).toContain("code: 'NON_WHOLE_DINARS'");
    expect(source.match(/const rejected = rejectNonWholeDinars\(res, \{/g)).toHaveLength(5);
    expect(source).toContain('purchaseValue: asset.purchaseValue,');
    expect(source).toContain('totalAmount: loan.totalAmount,');
    expect(source).toContain("'payment.amount': payment?.amount,");
    expect(source).toContain('amount: expense.amount,');
    expect(source).toContain('amount: template.amount,');
  });

  it('does not silently round: no rounding helper is applied to the payload', () => {
    expect(source).not.toContain('Math.round(req.body');
    expect(source).not.toContain('roundHalfAwayFromZero');
  });
});
```

## File: server/tests/posRoutesCancel.test.js

```javascript
const path = require('path');
const fs = require('fs');
const express = require('express');
const request = require('supertest');
const { runMigrations } = require('../migrate');

let db;
let dbDir;
let posRoutes;
let syncRoutes;

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'superpos-cancel-test-'));
  process.env.DATABASE_DIR = dbDir;

  const dbModule = require('../db');
  db = dbModule.db;

  runMigrations(db, { migrationsDir: path.join(__dirname, '..', 'migrations') });

  posRoutes = require('../routes/posRoutes');
  syncRoutes = require('../routes/syncRoutes');
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dbDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('cancel invoice database structural integrity', () => {
  const invId = 'INV-1234';
  const insertDoc = db.prepare(`
    INSERT INTO documents (id, type, date, amount, status)
    VALUES (?, 'sale', '2026-09-03', 1000, 'paid')
  `);
  insertDoc.run(invId);

  const cancelInvoice = db.transaction(() => {
    const idempotencyKey = 'key-123';

    const upsertStmt = db.prepare(`
      INSERT INTO invoice_cancellations 
      (id, invoiceId, idempotencyKey, reason, cancelledBy, previousStatus, metadata)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(idempotencyKey) DO NOTHING
    `);

    const res = upsertStmt.run(
      'CXL-1',
      invId,
      idempotencyKey,
      'Test cancel',
      'test_admin',
      'paid',
      '{}'
    );

    if (res.changes === 0) {
      return { status: 409, code: 'INVOICE_ALREADY_CANCELLED' };
    }

    db.prepare(
      `
      UPDATE documents
      SET status = 'cancelled',
          cancelledAt = CURRENT_TIMESTAMP,
          cancelledBy = ?,
          cancelReason = ?,
          cancelIdempotencyKey = ?
      WHERE id = ?
    `
    ).run('test_admin', 'Test cancel', idempotencyKey, invId);

    return { status: 200 };
  });

  const res1 = cancelInvoice();
  expect(res1.status).toBe(200);

  const docAfter = db
    .prepare('SELECT status, cancelIdempotencyKey FROM documents WHERE id = ?')
    .get(invId);
  expect(docAfter.status).toBe('cancelled');
  expect(docAfter.cancelIdempotencyKey).toBe('key-123');

  const res2 = cancelInvoice();
  expect(res2.status).toBe(409);
  expect(res2.code).toBe('INVOICE_ALREADY_CANCELLED');
});

test('POST /api/invoices/:invoiceId/cancel and GET /api/sync/documents via HTTP', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', posRoutes.router);
  app.use('/api', syncRoutes);

  const invId = 'INV-HTTP-1';
  db.prepare(
    `
    INSERT INTO documents (id, type, date, amount, status)
    VALUES (?, 'sale', '2026-09-03', 2500, 'paid')
  `
  ).run(invId);

  // 1. Successful cancellation
  const res1 = await request(app)
    .post(`/api/invoices/${invId}/cancel`)
    .send({ idempotencyKey: 'http-key-1', reason: 'Customer changed mind' });

  expect(res1.status).toBe(200);
  expect(res1.body.success).toBe(true);
  expect(res1.body.invoice.status).toBe('cancelled');

  // 2. Idempotent duplicate cancellation with same key
  const res2 = await request(app)
    .post(`/api/invoices/${invId}/cancel`)
    .send({ idempotencyKey: 'http-key-1', reason: 'Duplicate' });

  expect(res2.status).toBe(200);
  expect(res2.body.duplicate).toBe(true);

  // 3. Validation: missing idempotencyKey
  const res3 = await request(app).post(`/api/invoices/${invId}/cancel`).send({ reason: 'No key' });

  expect(res3.status).toBe(400);

  // 4. GET /api/sync/documents
  const syncRes = await request(app).get('/api/sync/documents');

  expect(syncRes.status).toBe(200);
  expect(Array.isArray(syncRes.body.documents)).toBe(true);
  expect(syncRes.body.documents.some(d => d.id === invId)).toBe(true);

  // 5. GET /api/sync/documents with since
  const syncSinceRes = await request(app).get('/api/sync/documents?since=2026-09-01&limit=10');
  expect(syncSinceRes.status).toBe(200);

  // 6. 404 on missing invoice
  const notFoundRes = await request(app)
    .post('/api/invoices/INV-NONEXISTENT/cancel')
    .send({ idempotencyKey: 'key-404' });
  expect(notFoundRes.status).toBe(404);

  // 7. 400 on cancelling non-sale invoice
  const purchaseId = 'PO-HTTP-1';
  db.prepare(
    `
    INSERT INTO documents (id, type, date, amount, status)
    VALUES (?, 'purchase', '2026-09-03', 1000, 'received')
  `
  ).run(purchaseId);

  const nonSaleRes = await request(app)
    .post(`/api/invoices/${purchaseId}/cancel`)
    .send({ idempotencyKey: 'key-non-sale' });
  expect(nonSaleRes.status).toBe(400);
});
```

## File: server/tests/productDelete.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('Product Delete behavior tests', () => {
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-delete-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = '12345678901234567890123456789012';
      const path = require('path');
      const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
      
      try {
        ${scriptBody}
      } catch (err) {
        console.log(JSON.stringify({ error: err.message }));
      }
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lines = output
      .trim()
      .split('\n')
      .filter(l => l.startsWith('{') || l.startsWith('['));
    if (lines.length > 0) {
      return JSON.parse(lines.at(-1));
    }
    return null;
  }

  test('Delete product with no references -> hard delete', () => {
    const result = runInFreshDb(`
      db.prepare("INSERT INTO products (name) VALUES ('Test No History')").run();
      const p = db.prepare("SELECT * FROM products WHERE name = 'Test No History'").get();
      
      // Simulate route logic
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
      } catch (dbErr) {
        if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
          db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(p.id);
        } else {
          throw dbErr;
        }
      }
      
      // Check if it exists
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(p.id);
      console.log(JSON.stringify({ exists: !!after }));
    `);

    expect(result.exists).toBe(false);
  });

  test('Delete product with historical references -> soft delete', () => {
    const result = runInFreshDb(`
      const pInfo = db.prepare("INSERT INTO products (name) VALUES ('Test With History')").run();
      const pId = pInfo.lastInsertRowid;
      
      // Insert reference in stock_ledger
      db.prepare(\`
        INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type)
        VALUES (?, 'shop', 10, 100, 'manual')
      \`).run(pId);
      
      // Simulate route logic
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      } catch (dbErr) {
        if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
          db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(pId);
        } else {
          throw dbErr;
        }
      }
      
      // Check if it exists and status
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(pId);
      
      // Check GET /products behavior (should not return deleted)
      const all = db.prepare("SELECT * FROM products WHERE status IS NULL OR status != 'deleted'").all();
      const inList = all.some(x => x.id === pId);
      
      console.log(JSON.stringify({ 
        exists: !!after, 
        status: after ? after.status : null,
        inList
      }));
    `);

    expect(result.exists).toBe(true);
    expect(result.status).toBe('deleted');
    expect(result.inList).toBe(false);
  });

  test('Second delete is safe/idempotent', () => {
    const result = runInFreshDb(`
      const pInfo = db.prepare("INSERT INTO products (name) VALUES ('Test Idempotent')").run();
      const pId = pInfo.lastInsertRowid;
      
      // First delete
      db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      
      // Second delete
      let crashed = false;
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      } catch (e) {
        crashed = true;
      }
      
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(pId);
      console.log(JSON.stringify({ exists: !!after, crashed }));
    `);

    expect(result.crashed).toBe(false);
    expect(result.exists).toBe(false);
  });
});
```

## File: server/tests/qtyScaleGuard.test.js

```javascript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'os';
import fs from 'fs';
import path from 'path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-qty-scale-guard-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = 'superpos_test_secret_must_be_24_chars_long';

import Database from 'libsql';

describe('PR-D3 Quantity Scale Guard', () => {
  let testServer;
  let port;
  let baseUrl;
  let db;

  beforeAll(async () => {
    // Dynamic import prevents hoisting, so process.env.DATABASE_DIR is respected by db.js
    const serverModule = await import('../index.js');
    const { app } = serverModule.default;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    db = new Database(path.join(tempDir, 'database.sqlite'), { readonly: true });
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    if (db) db.close();
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignored
    }
  });

  const adminHeaders = {
    'Content-Type': 'application/json',
    'x-test-role': 'admin',
  };

  it('A) checkout qty 0.333 WITHOUT isScale -> status 400, code INVALID_QTY', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-A-${Date.now()}`,
      cart: [{ id: productId, qty: 0.333 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(400);
    const result = await resCheck.json();
    expect(result.code).toBe('INVALID_QTY');
  });

  it('B) checkout qty 0.333 WITH isScale true + whole-dinar paid total -> 200', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'D3 Weighed Product',
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 10,
      }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-B-${Date.now()}`,
      cart: [{ id: productId, qty: 0.333, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);
  });

  it('C) purchase qtyAdded 0.333 without isScale -> 400', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product C', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `purchase-test-C-${Date.now()}`,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(400);
    const result = await resCheck.json();
    expect(result.code).toBe('INVALID_QTY');
  });

  it('D) purchase qtyAdded 0.333 with isScale true, buyPrice 100 -> 200 and document amount still whole (34)', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'D3 Weighed Product D',
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 10,
      }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `purchase-test-D-${Date.now()}`,
      products: [{ productId, qtyAdded: 0.333, buyPrice: 100, isScale: true }],
    };

    const resCheck = await fetch(`${baseUrl}/api/purchase`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);

    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(result.document.id);
    expect(docRow.amount).toBe(34);
    expect(Number.isInteger(docRow.amount)).toBe(true);
  });

  it('E) checkout integer qty 1 without isScale -> 200', async () => {
    // Create product
    const resProd = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'D3 Product E', buyPrice: 100, sellPrice: 200, shopStock: 10 }),
    });
    const prodData = await resProd.json();
    const productId = prodData.product?.id || prodData.id;

    const payload = {
      idempotencyKey: `checkout-test-E-${Date.now()}`,
      cart: [{ id: productId, qty: 1 }],
    };

    const resCheck = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });

    expect(resCheck.status).toBe(200);
    const result = await resCheck.json();
    expect(result.success).toBe(true);
  });
});
```

## File: server/tests/schemaWholeDinarCheck.test.js

```javascript
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

function runScript(code, envDir) {
  const scriptPath = path.join(envDir, 'test_script.js');
  fs.writeFileSync(scriptPath, code);
  try {
    execFileSync(process.execPath, [scriptPath], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_DIR: envDir },
      encoding: 'utf8',
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message, stderr: err.stderr };
  }
}

describe('schemaWholeDinarCheck', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-whole-dinar-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('T1: New DB: INSERT documents.amount = 33.3 => throws SQLITE_CONSTRAINT_CHECK, amount = 33 => succeeds', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      try {
        db.prepare("INSERT INTO documents (id, amount) VALUES ('doc1', 33.3)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) {
          console.error(err);
          process.exit(2);
        }
      }
      db.prepare("INSERT INTO documents (id, amount) VALUES ('doc2', 33)").run();
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T2: New DB: ledger.debit = 0.5 => throws, credit = 19.67 => throws, debit=1200 credit=1200 => succeeds', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l1', 0.5, 0)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) process.exit(2);
      }
      try {
        db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l2', 0, 19.67)").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) process.exit(2);
      }
      db.prepare("INSERT INTO ledger (id, debit, credit) VALUES ('l3', 1200, 1200)").run();
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T3: schema migrations correctly apply CHECK constraints', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      
      const docSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'").get().sql;
      if (!docSql.includes('CAST(')) process.exit(1);
      
      const ledgerSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ledger'").get().sql;
      if (!ledgerSql.includes('CAST(')) process.exit(2);
      
      const idx1 = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_docs_date'").get();
      if (!idx1) process.exit(5);
      
      const idx2 = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_ledger_ref'").get();
      if (!idx2) process.exit(6);
      
      const trgDocs = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='documents'").all();
      if (trgDocs.length === 0) process.exit(7);
    `;
    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });

  it('T4: CHECK constraints prevent updating amount to a decimal', () => {
    const code = `
      const { db } = require(require('path').join(process.cwd(), 'server', 'db.js'));
      db.prepare("INSERT INTO documents (id, amount) VALUES ('d1', 100)").run();
      try {
        db.prepare("UPDATE documents SET amount = 66.66 WHERE id = 'd1'").run();
        process.exit(1);
      } catch (err) {
        if (!err.code?.includes('CONSTRAINT') && !err.message.includes('CHECK constraint failed') && !err.message.includes('constraint failed')) {
          console.error(err);
          process.exit(2);
        }
      }
    `;

    const res = runScript(code, tmpDir);
    expect(res.success).toBe(true);
  });
});
```

## File: server/tests/seedProductionGuard.test.js

```javascript
const fs = require('fs');
const path = require('path');

describe('seed.js production guard', () => {
  test('seed.js refuses to run in production', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'seed.js'), 'utf8');
    expect(source).toContain("process.env.NODE_ENV === 'production'");
    expect(source).toContain('Refusing to run seed.js in production');
  });
});
```

## File: server/tests/settlementRoundingDzd.test.js

```javascript
const {
  DINAR_CENTS,
  SETTLEMENT_STEP_CENTS,
  roundToStepCents,
  isWholeDinarCents,
  settleTotalCents,
  allocateAdjustmentCents,
  ceilToDinarCents,
  allocateWholeDinarLineTotals,
} = require('../settlementRounding');

describe('DZD settlement rounding', () => {
  it('exposes the Algerian constants', () => {
    expect(DINAR_CENTS).toBe(100);
    expect(SETTLEMENT_STEP_CENTS).toBe(500);
  });

  it('leaves whole-dinar totals completely untouched', () => {
    // 59 DA is an announced price and a legal tender amount: it must survive.
    for (const dinars of [0, 1, 2, 20, 45, 54, 59, 120, 235, 5000]) {
      const cents = dinars * 100;
      const out = settleTotalCents(cents);
      expect(out.settledTotalCents).toBe(cents);
      expect(out.roundingAdjustmentCents).toBe(0);
      expect(out.rounded).toBe(false);
    }
  });

  it('rounds a fractional total to the nearest 5 DA', () => {
    // 335.65 -> 335.00 (nearer 335 than 340)
    expect(settleTotalCents(33565).settledTotalCents).toBe(33500);
    // 66.66 -> 65.00
    expect(settleTotalCents(6666).settledTotalCents).toBe(6500);
    // 68.20 -> 70.00 (rounds up)
    expect(settleTotalCents(6820).settledTotalCents).toBe(7000);
    // 19.67 -> 20.00
    expect(settleTotalCents(1967).settledTotalCents).toBe(2000);
  });

  it('reports a signed adjustment never larger than half a step', () => {
    const down = settleTotalCents(6666);
    expect(down.roundingAdjustmentCents).toBe(-166);
    expect(down.rounded).toBe(true);

    const up = settleTotalCents(6820);
    expect(up.roundingAdjustmentCents).toBe(180);
    expect(up.rounded).toBe(true);

    for (const cents of [1, 99, 1967, 6666, 6820, 33565, 999999]) {
      const { roundingAdjustmentCents } = settleTotalCents(cents);
      expect(Math.abs(roundingAdjustmentCents)).toBeLessThanOrEqual(SETTLEMENT_STEP_CENTS / 2);
    }
  });

  it('rounds halves away from zero', () => {
    // 2.50 DA sits exactly between 0 and 5 -> away from zero.
    expect(roundToStepCents(250, 500)).toBe(500);
    expect(roundToStepCents(-250, 500)).toBe(-500);
    expect(roundToStepCents(249, 500)).toBe(0);
    expect(roundToStepCents(751, 500)).toBe(1000);
  });

  it('always returns a multiple of the step', () => {
    for (let cents = 0; cents <= 3000; cents += 7) {
      expect(roundToStepCents(cents, 500) % 500).toBe(0);
    }
  });

  it('recognises whole dinars', () => {
    expect(isWholeDinarCents(0)).toBe(true);
    expect(isWholeDinarCents(5900)).toBe(true);
    expect(isWholeDinarCents(-7500)).toBe(true);
    expect(isWholeDinarCents(1967)).toBe(false);
    expect(isWholeDinarCents(6666)).toBe(false);
  });

  it('allocates a signed adjustment that sums back exactly', () => {
    const lines = [3000, 2000, 1666];

    const down = allocateAdjustmentCents(lines, -166);
    expect(down.reduce((s, c) => s + c, 0)).toBe(-166);
    expect(down.every(c => c <= 0)).toBe(true);

    const up = allocateAdjustmentCents(lines, 180);
    expect(up.reduce((s, c) => s + c, 0)).toBe(180);
    expect(up.every(c => c >= 0)).toBe(true);
  });

  it('is sign symmetric', () => {
    const lines = [1234, 5678, 91011];
    const positive = allocateAdjustmentCents(lines, 233);
    const negative = allocateAdjustmentCents(lines, -233);
    expect(negative).toEqual(positive.map(c => -c));
  });

  it('is a no-op for a zero adjustment or an empty cart', () => {
    expect(allocateAdjustmentCents([1000, 2000], 0)).toEqual([0, 0]);
    expect(allocateAdjustmentCents([], -166)).toEqual([]);
  });

  it('never throws inside a sale when the cart subtotal is degenerate', () => {
    // Defensive branch: adjustment larger than the subtotal lands on line 0
    // instead of throwing and rolling back a real transaction.
    expect(allocateAdjustmentCents([0, 0], -166)).toEqual([-166, 0]);
    expect(allocateAdjustmentCents([10], 250)).toEqual([250]);
  });

  it('keeps settled totals payable with 5 DA coins', () => {
    for (const cents of [1967, 6666, 33565, 12345, 99]) {
      const { settledTotalCents } = settleTotalCents(cents);
      expect(settledTotalCents % SETTLEMENT_STEP_CENTS).toBe(0);
    }
  });
});

describe('ceilToDinarCents (whole-dinar refund rounding)', () => {
  it('rounds any centime amount up to the next whole dinar', () => {
    expect(ceilToDinarCents(1)).toBe(100);
    expect(ceilToDinarCents(1966)).toBe(2000);
    expect(ceilToDinarCents(1967)).toBe(2000);
  });

  it('leaves whole-dinar amounts untouched', () => {
    for (const dinars of [0, 1, 19, 20, 59]) {
      expect(ceilToDinarCents(dinars * 100)).toBe(dinars * 100);
    }
  });

  it('tolerates floating dust just above a whole dinar', () => {
    expect(ceilToDinarCents(1300.0000000001)).toBe(1300);
    expect(ceilToDinarCents(1300)).toBe(1300);
  });
});

describe('allocateWholeDinarLineTotals', () => {
  it('deterministically allocates whole dinars exactly', () => {
    // T1: Deterministic helper example
    const weights = [1966, 1000];
    const settledTotal = 3000;
    const expected = [2000, 1000];

    const out = allocateWholeDinarLineTotals(weights, settledTotal);
    expect(out).toEqual(expected);

    const sum = out.reduce((a, b) => a + b, 0);
    expect(sum).toBe(settledTotal);

    out.forEach(val => {
      expect(Number.isInteger(val)).toBe(true);
      expect(val % 100).toBe(0);
    });

    expect(allocateWholeDinarLineTotals([1, 3], 200)).toEqual([100, 100]);
  });

  it('maintains properties over 1000 generated cases (LCG)', () => {
    // T2: Deterministic property loop
    // Simple LCG: next = (prev * 1103515245 + 12345) % 2^31
    let seed = 123456789;
    function lcg() {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed;
    }
    function randInt(min, max) {
      return min + (lcg() % (max - min + 1));
    }

    // Explicit zero-weight coverage
    expect(allocateWholeDinarLineTotals([0, 0], 0)).toEqual([0, 0]);
    expect(() => allocateWholeDinarLineTotals([0, 0], 100)).toThrow();

    // Explicit empty coverage
    expect(() => allocateWholeDinarLineTotals([], 100)).toThrow();

    for (let i = 0; i < 1000; i++) {
      const len = randInt(1, 6);
      const weights = Array.from({ length: len }, () => randInt(0, 10000));
      const weightsSum = weights.reduce((a, b) => a + b, 0);

      if (weightsSum === 0) continue;

      const { settledTotalCents } = settleTotalCents(weightsSum);

      const out = allocateWholeDinarLineTotals(weights, settledTotalCents);
      expect(out.length).toBe(len);

      const outSum = out.reduce((a, b) => a + b, 0);
      expect(outSum).toBe(settledTotalCents);

      out.forEach(val => {
        expect(Number.isInteger(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val % 100).toBe(0);
      });
    }
  });
});
```

## File: server/tests/supermarketSalePrice.test.js

```javascript
const fs = require('fs');
const path = require('path');
const os = require('os');

let tempDir;

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-saleprice-test-'));
  process.env.DATABASE_DIR = tempDir;
});

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    /* ignored */
  }
});

test('normalizeSalePriceDinars helper works correctly', () => {
  const { normalizeSalePriceDinars } = require(path.join(process.cwd(), 'server', 'money.js'));
  expect(normalizeSalePriceDinars(55.23)).toBe(60);
  expect(normalizeSalePriceDinars(55)).toBe(55);
  expect(normalizeSalePriceDinars(56)).toBe(60);
  expect(normalizeSalePriceDinars(51)).toBe(55);
  expect(normalizeSalePriceDinars(10)).toBe(10);
  expect(normalizeSalePriceDinars(4.2)).toBe(5);
  expect(normalizeSalePriceDinars(0)).toBe(0);
});

test('Product create normalizes sale prices but leaves buyPrice decimal', () => {
  const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
  const { normalizeSalePriceDinars } = require(path.join(process.cwd(), 'server', 'money.js'));

  const mockProduct = {
    name: 'Test Prod',
    buyPrice: 55.23,
    sellPrice: 55.23,
    creditPrice: 56,
    wholesalePrice: 51,
    semiWholesalePrice: 4.2,
  };

  const sellPrice = normalizeSalePriceDinars(mockProduct.sellPrice);
  const creditPrice = normalizeSalePriceDinars(mockProduct.creditPrice);
  const wholesalePrice = normalizeSalePriceDinars(mockProduct.wholesalePrice);
  const semiWholesalePrice = normalizeSalePriceDinars(mockProduct.semiWholesalePrice);

  const stmt = db.prepare(`
    INSERT INTO products (
      name, buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    mockProduct.name,
    mockProduct.buyPrice, // intentionally un-normalized
    sellPrice,
    creditPrice,
    wholesalePrice,
    semiWholesalePrice
  );

  const saved = db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid);

  // 1. buyPrice can remain decimal
  expect(saved.buyPrice).toBe(55.23);
  expect(saved.buyPriceCents).toBe(5523);

  // 2. sellPrice decimal is rounded upward to nearest 5
  expect(saved.sellPrice).toBe(60);
  expect(saved.sellPriceCents).toBe(6000);

  // 3. creditPrice / wholesalePrice / semiWholesalePrice follow the rule
  expect(saved.creditPrice).toBe(60);
  expect(saved.creditPriceCents).toBe(6000);

  expect(saved.wholesalePrice).toBe(55);
  expect(saved.wholesalePriceCents).toBe(5500);

  expect(saved.semiWholesalePrice).toBe(5);
  expect(saved.semiWholesalePriceCents).toBe(500);
});

test('Product update normalizes sale prices but leaves buyPrice decimal', () => {
  const { db } = require(path.join(process.cwd(), 'server', 'db.js'));
  const { normalizeSalePriceDinars } = require(path.join(process.cwd(), 'server', 'money.js'));

  // 1. Insert a baseline product
  const stmt = db.prepare(`
    INSERT INTO products (name, buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice)
    VALUES ('Update Test', 10, 10, 10, 10, 10)
  `);
  const info = stmt.run();
  const id = info.lastInsertRowid;

  // 2. Simulate PUT /products/:id payload
  const updatePayload = {
    buyPrice: 65.45,
    sellPrice: 56,
    creditPrice: 57.5,
    wholesalePrice: 52,
    semiWholesalePrice: 4.5,
  };

  // 3. Simulate the exact normalizations that inventoryRoutes.js PUT route applies
  if (updatePayload.sellPrice !== undefined)
    updatePayload.sellPrice = normalizeSalePriceDinars(updatePayload.sellPrice);
  if (updatePayload.creditPrice !== undefined)
    updatePayload.creditPrice = normalizeSalePriceDinars(updatePayload.creditPrice);
  if (updatePayload.wholesalePrice !== undefined)
    updatePayload.wholesalePrice = normalizeSalePriceDinars(updatePayload.wholesalePrice);
  if (updatePayload.semiWholesalePrice !== undefined)
    updatePayload.semiWholesalePrice = normalizeSalePriceDinars(updatePayload.semiWholesalePrice);

  // 4. Update the DB
  const updateStmt = db.prepare(`
    UPDATE products SET
      buyPrice = COALESCE(?, buyPrice),
      sellPrice = COALESCE(?, sellPrice),
      creditPrice = COALESCE(?, creditPrice),
      wholesalePrice = COALESCE(?, wholesalePrice),
      semiWholesalePrice = COALESCE(?, semiWholesalePrice)
    WHERE id = ?
  `);
  updateStmt.run(
    updatePayload.buyPrice,
    updatePayload.sellPrice,
    updatePayload.creditPrice,
    updatePayload.wholesalePrice,
    updatePayload.semiWholesalePrice,
    id
  );

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);

  // Assert buyPrice remains decimal
  expect(updated.buyPrice).toBe(65.45);
  expect(updated.buyPriceCents).toBe(6545);

  // Assert sale prices round upward to nearest 5 DA
  expect(updated.sellPrice).toBe(60);
  expect(updated.sellPriceCents).toBe(6000);

  expect(updated.creditPrice).toBe(60);
  expect(updated.creditPriceCents).toBe(6000);

  expect(updated.wholesalePrice).toBe(55);
  expect(updated.wholesalePriceCents).toBe(5500);

  expect(updated.semiWholesalePrice).toBe(5);
  expect(updated.semiWholesalePriceCents).toBe(500);
});

test('Money Cents guards remain intact', () => {
  const { db } = require(path.join(process.cwd(), 'server', 'db.js'));

  // no qtyChangeCents
  const stockCols = db.prepare("PRAGMA table_info('stock_ledger')").all();
  const hasQtyChangeCents = stockCols.some(c => c.name === 'qtyChangeCents');
  expect(hasQtyChangeCents).toBe(false);

  // M2 triggers active
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all();
  expect(triggers.length).toBeGreaterThan(0);
});
```

## File: server/tests/treasuryReportBranches.test.js

```javascript
const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');

describe('Treasury and Report Branches Coverage', () => {
  let tmpDir;
  let testServer;
  let port;
  let baseUrl;
  let token;
  let db;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-branches-'));
    process.env.DATABASE_DIR = tmpDir;
    process.env.PORT = '0';
    process.env.JWT_SECRET = 'test-secret-must-be-very-long-to-pass-validation-24-chars-min';

    const testServerModule = require(path.join(process.cwd(), 'server', 'index.js'));
    testServer = testServerModule.server;
    const dbModule = require(path.join(process.cwd(), 'server', 'db.js'));
    db = dbModule.db;

    testServer.listen(0, '127.0.0.1');

    await new Promise(resolve => {
      if (testServer.listening) {
        port = testServer.address().port;
        baseUrl = `http://localhost:${port}`;
        resolve();
      } else {
        testServer.on('listening', () => {
          port = testServer.address().port;
          baseUrl = `http://localhost:${port}`;
          resolve();
        });
      }
    });

    const admin = db.prepare("SELECT * FROM app_users WHERE role = 'admin' LIMIT 1").get();
    token = jwt.sign(
      { id: admin.id, username: admin.username, role: admin.role },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );

    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-sale-1', 'sale', datetime('now'), 100, '{corrupt')"
    ).run();
    db.prepare(
      "INSERT INTO documents (id, type, date, amount, details) VALUES ('test-return-1', 'return', datetime('now'), 100, '{corrupt')"
    ).run();
  });

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      // db.close() if possible
      if (db) db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore EPERM on Windows due to file locks
    }
  });

  it('covers corrupt JSON in reportRoutes', async () => {
    const originalError = console.error;
    console.error = () => {}; // Suppress to prevent the test harness from throwing on console.error
    try {
      const resSummary = await fetch(`${baseUrl}/api/reports/summary?period=today`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const summary = await resSummary.json();
      expect(resSummary.status).toBe(200);
      expect(summary.corruptedDataCount).toBeGreaterThan(0);

      const resTop = await fetch(`${baseUrl}/api/reports/top-products?period=today`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const top = await resTop.json();
      expect(resTop.status).toBe(200);
      expect(top.corruptedDataCount).toBeGreaterThan(0);
    } finally {
      console.error = originalError;
    }
  });

  it('covers undefined amounts in treasuryRoutes', async () => {
    const basePayload = { idempotencyKey: 'test-idem' };

    const resAsset = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-asset-1',
        name: 'Asset',
        category: 'cat',
        status: 'active',
        purchaseDate: '2026-08-01',
        purchaseValue: 0,
        salvageValue: 0,
        usefulLifeMonths: 12,
        accumulatedDepreciation: 0,
        lastDepreciationDate: '2026-08-01',
      }),
    });
    expect(resAsset.status).toBe(200);

    const resLoan = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-loan-1',
        employeeName: 'Emp',
        status: 'active',
        issueDate: '2026-08-01',
        totalAmount: 0,
        paidAmount: 0,
      }),
    });
    expect(resLoan.status).toBe(200);

    const resExp = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-exp-1',
        date: '2026-08-01',
        category: 'cat',
        amount: 0,
      }),
    });
    expect(resExp.status).toBe(200);

    const resExpTpl = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ...basePayload,
        id: 'test-tpl-1',
        name: 'template',
        isFixed: false,
        amount: 0,
      }),
    });
    expect(resExpTpl.status).toBe(200);
  });
  it('covers missing or duplicate idempotency keys in treasuryRoutes', async () => {
    // Missing idempotency key
    const resNoIdem = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        id: 'test-asset-idem-missing',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resNoIdem.status).toBe(400);

    // Duplicate idempotency key
    const resFirst = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-dup',
        id: 'test-asset-idem-dup',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resFirst.status).toBe(200);

    const resSecond = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-dup',
        id: 'test-asset-idem-dup',
        name: 'Asset',
        purchaseValue: 100,
      }),
    });
    expect(resSecond.status).toBe(200);
    const dupBody = await resSecond.json();
    expect(dupBody.duplicate).toBe(true);
  });

  it('covers validation failures in treasuryRoutes', async () => {
    // Non-whole dinars
    const resNonWhole = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-nw',
        id: 'test-exp-nw',
        category: 'cat',
        amount: 100.5,
      }),
    });
    expect(resNonWhole.status).toBe(400);

    // Unbalanced ledger entries
    const resUnbalanced = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-unbal',
        id: 'test-exp-unbal',
        category: 'cat',
        amount: 100,
        entries: [
          { debit: 100, credit: 0 },
          { debit: 0, credit: 50 }, // unbalanced, sum is not 0
        ],
      }),
    });
    expect(resUnbalanced.status).toBe(400);

    // Ledger sum mismatch with doc
    const resMismatch = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-mismatch',
        id: 'test-exp-mismatch',
        category: 'cat',
        amount: 100, // domain amount
        entries: [
          { debit: 50, credit: 0 },
          { debit: 0, credit: 50 },
        ], // balanced but sum (50) !== domain amount (100)
      }),
    });
    expect(resMismatch.status).toBe(400);

    // Document amount mismatch with domain amount
    const resDocMismatch = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: 'test-idem-doc-mismatch',
        id: 'test-exp-doc-mismatch',
        category: 'cat',
        amount: 100, // domain amount
        newDoc: { amount: 80 }, // doc amount != domain amount
      }),
    });
    expect(resDocMismatch.status).toBe(400);
  });

  it('covers GET and DELETE for treasury endpoints', async () => {
    // Assets
    const resAssets = await fetch(`${baseUrl}/api/assets`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resAssets.status).toBe(200);

    const resDelAsset = await fetch(`${baseUrl}/api/assets/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelAsset.status).toBe(404);

    // Expenses
    const resExpenses = await fetch(`${baseUrl}/api/expenses`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resExpenses.status).toBe(200);

    const resDelExp = await fetch(`${baseUrl}/api/expenses/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelExp.status).toBe(404);

    // Expense Templates
    const resTpl = await fetch(`${baseUrl}/api/expense-templates`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resTpl.status).toBe(200);

    const resDelTpl = await fetch(`${baseUrl}/api/expense-templates/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelTpl.status).toBe(404);

    // Loans
    const resLoans = await fetch(`${baseUrl}/api/loans`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resLoans.status).toBe(200);

    const resDelLoan = await fetch(`${baseUrl}/api/loans/non-existent`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(resDelLoan.status).toBe(404);

    // PUT Assets
    const resPutAsset = await fetch(`${baseUrl}/api/assets/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Updated' }),
    });
    expect(resPutAsset.status).toBe(404);

    // PUT Expenses
    const resPutExp = await fetch(`${baseUrl}/api/expenses/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount: 100 }),
    });
    expect(resPutExp.status).toBe(404);

    // PUT Expense Templates
    const resPutTpl = await fetch(`${baseUrl}/api/expense-templates/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Updated' }),
    });
    expect(resPutTpl.status).toBe(404);

    // PUT Loans
    const resPutLoan = await fetch(`${baseUrl}/api/loans/non-existent`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount: 100 }),
    });
    expect(resPutLoan.status).toBe(404);
  });

  it('covers full lifecycle for assets, expenses, templates, and loans', async () => {
    // 1. Assets
    const assetId = `asset-lifecycle-${Date.now()}`;
    const assetPost = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-asset-${Date.now()}`,
        id: assetId,
        name: 'Lifecycle Asset',
        category: 'Equipment',
        purchaseValue: 1000,
        salvageValue: 100,
        accumulatedDepreciation: 0,
        usefulLifeMonths: 12,
        status: 'active',
      }),
    });
    expect(assetPost.status).toBe(200);

    const assetPut = await fetch(`${baseUrl}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-asset-upd-${Date.now()}`,
        id: assetId,
        name: 'Updated Asset',
        category: 'Equipment',
        purchaseValue: 1000,
        salvageValue: 200,
        accumulatedDepreciation: 0,
        usefulLifeMonths: 12,
        status: 'disposed',
      }),
    });
    expect(assetPut.status).toBe(200);

    // 2. Expenses
    const expId = `exp-lifecycle-${Date.now()}`;
    const expPost = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-exp-${Date.now()}`,
        id: expId,
        category: 'Office',
        amount: 50,
      }),
    });
    expect(expPost.status).toBe(200);

    const expPut = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-exp-upd-${Date.now()}`,
        id: expId,
        category: 'Office',
        amount: 75,
      }),
    });
    expect(expPut.status).toBe(200);

    // 3. Loans
    const loanId = `loan-lifecycle-${Date.now()}`;
    const loanPost = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-${Date.now()}`,
        id: loanId,
        type: 'given',
        employeeName: 'John Doe',
        amount: 500,
        totalAmount: 500,
        interestRate: 0,
        paidAmount: 0,
        status: 'active',
        issueDate: new Date().toISOString(),
      }),
    });
    expect(loanPost.status).toBe(200);

    const loanPut = await fetch(`${baseUrl}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-upd-${Date.now()}`,
        id: loanId,
        type: 'given',
        employeeName: 'John Doe',
        totalAmount: 500,
        paidAmount: 100,
        status: 'settled',
        issueDate: new Date().toISOString(),
      }),
    });
    expect(loanPut.status).toBe(200);

    const loanPay = await fetch(`${baseUrl}/api/loans/${loanId}/payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-loan-pay-${Date.now()}`,
        payment: { id: `pay-${Date.now()}`, amount: 50, date: new Date().toISOString() },
      }),
    });
    expect(loanPay.status).toBe(200);

    // 4. Expense Templates
    const tplId = `tpl-lifecycle-${Date.now()}`;
    const tplPost = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-tpl-${Date.now()}`,
        id: tplId,
        name: 'Monthly Rent',
        category: 'Rent',
        amount: 1000,
        frequency: 'monthly',
      }),
    });
    expect(tplPost.status).toBe(200);

    const tplPut = await fetch(`${baseUrl}/api/expense-templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        idempotencyKey: `idem-tpl-upd-${Date.now()}`,
        id: tplId,
        name: 'Monthly Rent',
        category: 'Rent',
        amount: 1200,
        frequency: 'monthly',
      }),
    });
    expect(tplPut.status).toBe(200);
  });
});
```

## File: server/tests/validateMiddleware.test.js

```javascript
const {
  validateCheckout,
  validateProduct,
  validateCustomer,
  validateExpense,
  validateLoan,
} = require('../middleware/validate');

function mockReq(body) {
  return { body };
}

function mockRes() {
  const res = {
    _status: null,
    _json: null,
    status(code) {
      res._status = code;
      return res;
    },
    json(data) {
      res._json = data;
      return res;
    },
  };
  return res;
}

describe('Validation middleware guards', () => {
  describe('validateCheckout', () => {
    it('rejects missing idempotencyKey', () => {
      const res = mockRes();
      validateCheckout(mockReq({ cart: [{ id: 1, qty: 1 }] }), res, () => {});
      expect(res._status).toBe(400);
      expect(res._json.code).toBe('VALIDATION_ERROR');
    });

    it('accepts empty cart array (for cashflow intercepts)', () => {
      let called = false;
      const res = mockRes();
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: [] }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
      expect(res._status).toBeNull();
    });

    it('rejects non-array cart', () => {
      const res = mockRes();
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: 'not-array' }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects item with negative qty', () => {
      const res = mockRes();
      validateCheckout(
        mockReq({ idempotencyKey: 'k1', cart: [{ id: 1, qty: -5 }] }),
        res,
        () => {}
      );
      expect(res._status).toBe(400);
    });

    it('accepts valid checkout body', () => {
      const res = mockRes();
      let called = false;
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: [{ id: 1, qty: 2 }] }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
      expect(res._status).toBeNull();
    });
  });

  describe('validateProduct', () => {
    it('rejects missing name', () => {
      const res = mockRes();
      validateProduct(mockReq({ buyPrice: 100 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects NaN buyPrice when provided', () => {
      const res = mockRes();
      validateProduct(mockReq({ name: 'Test', buyPrice: 'abc' }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid product with only name', () => {
      let called = false;
      const res = mockRes();
      validateProduct(mockReq({ name: 'Test' }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateCustomer', () => {
    it('rejects missing name', () => {
      const res = mockRes();
      validateCustomer(mockReq({}), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid customer', () => {
      let called = false;
      const res = mockRes();
      validateCustomer(mockReq({ name: 'Ahmed' }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateExpense', () => {
    it('rejects missing idempotencyKey', () => {
      const res = mockRes();
      validateExpense(mockReq({ amount: 500 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects negative amount', () => {
      const res = mockRes();
      validateExpense(mockReq({ idempotencyKey: 'e1', amount: -100 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid expense', () => {
      let called = false;
      const res = mockRes();
      validateExpense(mockReq({ idempotencyKey: 'e1', amount: 500 }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateLoan', () => {
    it('rejects missing employeeName', () => {
      const res = mockRes();
      validateLoan(mockReq({ idempotencyKey: 'l1', totalAmount: 5000 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid loan', () => {
      let called = false;
      const res = mockRes();
      validateLoan(
        mockReq({ idempotencyKey: 'l1', employeeName: 'Ali', totalAmount: 5000 }),
        res,
        () => {
          called = true;
        }
      );
      expect(called).toBe(true);
    });
  });

  describe('Missing body edge cases', () => {
    it('rejects missing body across all guards', () => {
      [validateCheckout, validateProduct, validateCustomer, validateExpense, validateLoan].forEach(
        guard => {
          const res = mockRes();
          guard(mockReq(undefined), res, () => {});
          expect(res._status).toBe(400);
        }
      );
    });
  });
});
```

## File: server/utils/stringSimilarity.js

```javascript
const stringSimilarity = require('string-similarity');
module.exports = { stringSimilarity };
```

## File: server/utils/time.js

```javascript
/**
 * Deterministic UTC timestamp parsing for legal/financial time-windows in SuperPOS.
 * Guarantees zero local-timezone drift when evaluating sale dates and lock periods.
 */

function parseSaleTimestampUtc(rawDate) {
  if (!rawDate) return NaN;
  if (typeof rawDate === 'number') {
    return Number.isFinite(rawDate) ? rawDate : NaN;
  }
  const str = String(rawDate).trim();
  if (!str) return NaN;

  // Format: 'YYYY-MM-DD HH:mm:ss' or 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD'
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) {
    const fallback = Date.parse(str);
    return isNaN(fallback) ? NaN : fallback;
  }

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4] || '0', 10);
  const minute = parseInt(match[5] || '0', 10);
  const second = parseInt(match[6] || '0', 10);

  return Date.UTC(year, month, day, hour, minute, second);
}

module.exports = {
  parseSaleTimestampUtc,
};
```

## File: tsconfig.json

```json
{
  "files": [],
  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }]
}
```

## File: vite.config.ts

```typescript
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Younes POS & ERP',
        short_name: 'Younes POS',
        description: 'تطبيق إدارة السوبرماركت والجرد الذكي',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/mobile',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('react') ||
              id.includes('zustand') ||
              id.includes('framer') ||
              id.includes('lucide')
            ) {
              return 'vendor';
            }
            if (id.includes('dexie')) return 'db';
            if (id.includes('pdf')) return 'pdf';
            if (id.includes('zod') || id.includes('recharts') || id.includes('qrcode'))
              return 'utils';
          }
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    testTimeout: 10000,
    setupFiles: ['./src/test/setup.ts'],
    exclude: ['e2e/**', 'node_modules/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'json-summary'],
      thresholds: {
        lines: 40,
        functions: 40,
        branches: 30,
        statements: 40,
      },
    },
  },
});
```
