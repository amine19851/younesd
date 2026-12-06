const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { app, db } = require('../index');

describe('Bundle 6 Hardening & Tooling Regressions', () => {
  afterEach(() => {
    delete process.env.ENABLE_LEGACY_PASSWORD_LOGIN;
    db.prepare('DELETE FROM audit_logs WHERE action = ?').run('PRODUCT_BATCHES_SYNCED');
  });

  describe('AUTH-04: /uploads static asset restrictions', () => {
    it('blocks /uploads/attachments and non-image extensions with 403 while permitting safe image extensions', async () => {
      const blockedPaths = [
        '/uploads/attachments/invoice.pdf',
        '/uploads/database.sqlite',
        '/uploads/.env',
        '/uploads/payload.html',
        '/uploads/script.js',
        '/uploads/notes.txt',
        '/uploads/',
      ];

      for (const p of blockedPaths) {
        const res = await request(app).get(p);
        expect(res.status, `${p} must be forbidden`).toBe(403);
      }

      const missingImageRes = await request(app).get('/uploads/does-not-exist-bundle6.png');
      expect(missingImageRes.status).toBe(404);
      expect(missingImageRes.headers['x-content-type-options']).toBe('nosniff');
    });
  });

  describe('AUTH-02: Legacy /api/auth/login disabled by default in production', () => {
    it('returns 410 LEGACY_LOGIN_DISABLED in production unless explicitly enabled', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const blocked = await request(app)
          .post('/api/auth/login')
          .send({ username: 'admin', password: 'any-password' });
        expect(blocked.status).toBe(410);
        expect(blocked.body.code).toBe('LEGACY_LOGIN_DISABLED');

        process.env.ENABLE_LEGACY_PASSWORD_LOGIN = 'true';
        const optedIn = await request(app).post('/api/auth/login').send({ username: 'admin' });
        expect(optedIn.status).toBe(400);
      } finally {
        process.env.NODE_ENV = prevEnv;
        delete process.env.ENABLE_LEGACY_PASSWORD_LOGIN;
      }
    });
  });

  describe('STOCK-04: PUT /api/products/:id batch sync validation and audit trail', () => {
    it('rejects malformed batch JSON, negative batch quantities, and empty names while logging batch deltas', async () => {
      const barcode = `B6-BATCH-${Date.now()}`;
      const createRes = await request(app).post('/api/products').set('x-test-role', 'admin').send({
        name: 'Bundle 6 Batch Item',
        barcode,
        buyPrice: 100,
        sellPrice: 200,
        shopStock: 5,
        warehouseStock: 0,
      });
      expect(createRes.status).toBe(200);
      const productId = createRes.body.product.id;

      try {
        const badJsonRes = await request(app)
          .put(`/api/products/${productId}`)
          .set('x-test-role', 'admin')
          .send({ expiryBatches: '{not-valid-json' });
        expect(badJsonRes.status).toBe(400);

        const negQtyRes = await request(app)
          .put(`/api/products/${productId}`)
          .set('x-test-role', 'admin')
          .send({
            expiryBatches: [{ batchNo: 'LOT-NEG', expiryDate: '2028-01-01', qty: -3 }],
          });
        expect(negQtyRes.status).toBe(400);

        const emptyNameRes = await request(app)
          .put(`/api/products/${productId}`)
          .set('x-test-role', 'admin')
          .send({ name: '   ' });
        expect(emptyNameRes.status).toBe(400);

        const addBatchRes = await request(app)
          .put(`/api/products/${productId}`)
          .set('x-test-role', 'admin')
          .send({
            expiryBatches: [{ batchNo: 'LOT-B6-1', expiryDate: '2028-05-01', qty: 4 }],
          });
        expect(addBatchRes.status).toBe(200);

        const removeBatchRes = await request(app)
          .put(`/api/products/${productId}`)
          .set('x-test-role', 'admin')
          .send({ expiryBatches: [] });
        expect(removeBatchRes.status).toBe(200);

        const auditRows = db
          .prepare(
            "SELECT action, details FROM audit_logs WHERE action = 'PRODUCT_BATCHES_SYNCED' AND entity_id = ? ORDER BY id ASC"
          )
          .all(String(productId));
        expect(auditRows.length).toBeGreaterThanOrEqual(2);
        const lastDetails = JSON.parse(auditRows.at(-1).details);
        expect(lastDetails.removed).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ batchNumber: 'LOT-B6-1', qtyCents: 400 }),
          ])
        );
      } finally {
        db.prepare('DELETE FROM stock_ledger WHERE product_id = ?').run(productId);
        db.prepare('DELETE FROM product_batches WHERE productId = ?').run(productId);
        db.prepare('DELETE FROM products WHERE id = ?').run(productId);
      }
    });
  });

  describe('VAL-02: Zod validation on /api/returns and /api/returns/quick', () => {
    it('rejects malformed return payloads at boundary with 400 VALIDATION_ERROR', async () => {
      const badReturnType = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: '',
          idempotencyKey: 'b6-ret-1',
          items: [{ productId: 1, returnQty: 1 }],
        });
      expect(badReturnType.status).toBe(400);
      expect(badReturnType.body.code).toBe('VALIDATION_ERROR');

      const badItemQtyType = await request(app)
        .post('/api/returns')
        .set('x-test-role', 'admin')
        .send({
          originalDocId: 'DOC-1',
          idempotencyKey: 'b6-ret-2',
          items: [{ productId: 1, returnQty: 'bad' }],
        });
      expect(badItemQtyType.status).toBe(400);
      expect(badItemQtyType.body.code).toBe('VALIDATION_ERROR');

      const badQuickCart = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .send({
          idempotencyKey: 'b6-qret-1',
          cart: [],
          globalDiscount: -10,
        });
      expect(badQuickCart.status).toBe(400);
      expect(badQuickCart.body.code).toBe('VALIDATION_ERROR');

      const badQuickDiscount = await request(app)
        .post('/api/returns/quick')
        .set('x-test-role', 'cashier')
        .send({
          idempotencyKey: 'b6-qret-2',
          cart: [{ id: 1, qty: 1 }],
          globalDiscount: -5,
        });
      expect(badQuickDiscount.status).toBe(400);
      expect(badQuickDiscount.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Supply chain & tooling readiness', () => {
    it('pins dompurify >= 3.4.18 via root overrides and lockfile', () => {
      const assertPatchedDompurify = ver => {
        expect(typeof ver).toBe('string');
        expect(ver).not.toBe('3.4.17');
        const [maj = 0, min = 0, patch = 0] = ver.split('.').map(Number);
        expect(maj > 3 || (maj === 3 && (min > 4 || (min === 4 && patch >= 18)))).toBe(true);
      };

      const rootDir = path.join(__dirname, '..', '..');
      const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
      expect(pkg.overrides.dompurify).toBe('^3.4.18');

      // In server-only CI jobs root node_modules is not installed; always verify root package-lock.json
      const lock = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));
      const lockedVersion = lock.packages?.['node_modules/dompurify']?.version;
      assertPatchedDompurify(lockedVersion);

      const nodeModulesPkgPath = path.join(rootDir, 'node_modules', 'dompurify', 'package.json');
      if (fs.existsSync(nodeModulesPkgPath)) {
        const resolvedPkg = JSON.parse(fs.readFileSync(nodeModulesPkgPath, 'utf8'));
        assertPatchedDompurify(resolvedPkg.version);
      }
    });

    it('pre-merge-checklist secret scanner ignores URL template placeholders and flags literal secrets', async () => {
      const checklistUrl =
        'file:///' +
        path.join(__dirname, '..', '..', 'scripts', 'pre-merge-checklist.mjs').replace(/\\/g, '/');
      const { findSecretMatchesInDiff } = await import(checklistUrl);
      const benignDiff = '+    ? `${baseDisplayUrl}&pairToken=${encodeURIComponent(pairToken)}`';
      expect(findSecretMatchesInDiff(benignDiff)).toEqual([]);

      const realSecretDiff = "+const jwt_secret = 'super_hardcoded_secret_value_999';";
      expect(findSecretMatchesInDiff(realSecretDiff).length).toBe(1);
    });
  });
});
