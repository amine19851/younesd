const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db } = require('../index');
const { sendInternalError } = require('../utils/sendInternalError');

describe('Bundle 5 Hardening & Hygiene Regressions', () => {
  describe('VAL-01: HTTP 500 responses do not leak raw internal error.message details', () => {
    it('sendInternalError emits generic 500 JSON payload and supports optional flags', () => {
      const captured = {};
      const mockRes = {
        status(code) {
          captured.status = code;
          return this;
        },
        json(body) {
          captured.body = body;
          return this;
        },
      };

      sendInternalError(
        mockRes,
        new Error('SQLITE_ERROR: no such column: secret_pin_hash'),
        'Unit Test',
        { includeSuccessFalse: true, includeMessage: true }
      );

      expect(captured.status).toBe(500);
      expect(captured.body).toEqual({
        success: false,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
        code: 'INTERNAL_ERROR',
      });
    });

    it('sanitizes unexpected DB errors across hardened GET endpoints without leaking details', async () => {
      const sentinel = 'SECRET_SQLITE_COLUMN_users_pin_hash_LEAK';
      const checks = [
        { endpoint: '/api/products', sqlMatch: /FROM products/i },
        { endpoint: '/api/customers', sqlMatch: /customers/i },
        { endpoint: '/api/documents', sqlMatch: /documents/i },
        { endpoint: '/api/suppliers', sqlMatch: /FROM suppliers/i },
        { endpoint: '/api/reports/low-stock', sqlMatch: /FROM products/i },
        { endpoint: '/api/reports/valuation', sqlMatch: /FROM products/i },
        { endpoint: '/api/inventory/valuation', sqlMatch: /FROM products/i },
        { endpoint: '/api/inventory/ledger', sqlMatch: /FROM stock_ledger/i },
        { endpoint: '/api/promotions', sqlMatch: /FROM promotions/i },
        { endpoint: '/api/purchase-orders', sqlMatch: /purchase_orders/i },
        { endpoint: '/api/settings', sqlMatch: /FROM settings/i },
        {
          endpoint: '/api/diagnostics',
          pragmaMatch: /integrity_check/i,
        },
      ];

      const origPrepare = db.prepare;
      const origPragma = db.pragma;
      try {
        for (const { endpoint, sqlMatch, pragmaMatch } of checks) {
          db.prepare = function patchedPrepare(sql, ...rest) {
            if (sqlMatch && typeof sql === 'string' && sqlMatch.test(sql)) {
              throw new Error(sentinel);
            }
            return origPrepare.apply(this, [sql, ...rest]);
          };
          db.pragma = function patchedPragma(pragmaSql, ...rest) {
            if (pragmaMatch && typeof pragmaSql === 'string' && pragmaMatch.test(pragmaSql)) {
              throw new Error(sentinel);
            }
            return origPragma.apply(this, [pragmaSql, ...rest]);
          };

          const res = await request(app).get(endpoint).set('x-test-role', 'admin');
          expect(res.status, `${endpoint} should return HTTP 500`).toBe(500);
          expect(res.body.error, `${endpoint} should return generic error`).toBe(
            'Internal Server Error'
          );
          expect(res.body.code, `${endpoint} should return INTERNAL_ERROR code`).toBe(
            'INTERNAL_ERROR'
          );
          const serialized = JSON.stringify(res.body);
          expect(serialized, `${endpoint} leaked internal error details`).not.toContain(sentinel);
          expect(serialized, `${endpoint} should not expose stack traces`).not.toContain('at ');
        }
      } finally {
        db.prepare = origPrepare;
        db.pragma = origPragma;
      }
    });

    it('static check: server/routes/*.js never pass raw err.message or error.message inside status(500).json', () => {
      const routesDir = path.join(__dirname, '..', 'routes');
      const routeFiles = fs.readdirSync(routesDir).filter(f => f.endsWith('.js'));
      const leaks = [];

      for (const file of routeFiles) {
        const content = fs.readFileSync(path.join(routesDir, file), 'utf8');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const chunk = lines.slice(i, i + 4).join(' ');
          if (/res\s*\.\s*status\(\s*500\s*\)\s*\.\s*json\(/.test(lines[i])) {
            if (/(err|error)\??\.message/.test(chunk)) {
              leaks.push(`${file}:${i + 1}`);
            }
          }
        }
      }

      expect(leaks).toEqual([]);
    });
  });

  describe('DOC-01, DOC-02, QUAL-02: Project hygiene and accurate documentation metadata', () => {
    it('DOC-01: PROJECT_REFERENCE/STATE.json matches actual migration files and local remediation state', () => {
      const rootDir = path.join(__dirname, '..', '..');
      const statePath = path.join(rootDir, 'PROJECT_REFERENCE', 'STATE.json');
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));

      const migrationsOnDisk = fs
        .readdirSync(path.join(rootDir, 'server', 'migrations'))
        .filter(f => f.endsWith('.sql'))
        .sort();

      expect(state.schema.migratedSchemaFilesCount).toBe(migrationsOnDisk.length);
      expect(state.schema.migrationFiles.length).toBe(migrationsOnDisk.length);
      expect(state.schema.latestMigrationFile).toBe(`server/migrations/${migrationsOnDisk.at(-1)}`);
      for (const relPath of state.schema.migrationFiles) {
        expect(fs.existsSync(path.join(rootDir, relPath)), `missing ${relPath}`).toBe(true);
      }

      expect(state.localRemediationState).toBeDefined();
      expect(state.localRemediationState.auditBaselineSha).toBe(
        'ffe3d83603b7da91542bec4d45d0ba018a865fe0'
      );
      expect(state.remote.localMainSha).toBe('50ba5eaa7c4fac8622136967a39a740830225d26');
    });

    it('DOC-02: server/money.js does not retain obsolete comment claiming posRoutes/inventoryRoutes lack whole-dinar checks', () => {
      const moneySrc = fs.readFileSync(path.join(__dirname, '..', 'money.js'), 'utf8');
      expect(moneySrc).not.toContain('Still NOT wired up: posRoutes.js and inventoryRoutes.js');
    });

    it('QUAL-02: knip.json does not keep unused ignoreBinaries hints for security tools', () => {
      const knipConfig = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', '..', 'knip.json'), 'utf8')
      );
      expect(knipConfig.ignoreBinaries).toBeUndefined();
    });
  });
});
