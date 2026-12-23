// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-mp5-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = require('node:crypto')
  .createHash('sha256')
  .update('mp5-test-jwt-secret')
  .digest('hex');

import serverModule from '../index.js';
import { db } from '../db.js';
import errorLogger from '../utils/errorLogger.js';

const { app } = serverModule;
const { logServerError, readRecentServerErrors, redactSensitiveData } = errorLogger;

describe('Wave M-P5: Bulk Image Barcode-First Upload & Desktop Diagnostic Blackbox', () => {
  let testServer;
  let baseUrl;
  let validPngBuffer;

  beforeAll(async () => {
    validPngBuffer = await sharp({
      create: {
        width: 16,
        height: 16,
        channels: 3,
        background: { r: 16, g: 185, b: 129 },
      },
    })
      .png()
      .toBuffer();

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        const { port } = testServer.address();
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
      /* ignore cleanup */
    }
  });

  describe('Desktop Error Logger (redaction & rotation)', () => {
    it('redacts secret keys and Bearer/API/JWT tokens from error entries', () => {
      const sanitized = redactSensitiveData({
        password: 'super-secret-password',
        geminiApiKey: 'AIzaSyTestSecretKey1234567890123456',
        nested: {
          authorization: 'Bearer topsecret.token.here',
          note: 'Auth failed with Bearer abc123xyz and key AIzaSyAnotherSecretKey987654321098',
        },
        safeField: 'visible',
      });

      expect(sanitized.password).toBe('[REDACTED]');
      expect(sanitized.geminiApiKey).toBe('[REDACTED]');
      expect(sanitized.nested.authorization).toBe('[REDACTED]');
      expect(sanitized.nested.note).not.toContain('abc123xyz');
      expect(sanitized.nested.note).not.toContain('AIzaSyAnotherSecretKey');
      expect(sanitized.nested.note).toContain('[REDACTED]');
      expect(sanitized.safeField).toBe('visible');
    });

    it('rotates server-errors.jsonl when exceeding maxBytes and reads recent entries', () => {
      const customLogDir = path.join(tempDir, 'isolated-error-log');
      logServerError(
        'TestCtx1',
        new Error('Boom with Bearer secret_token_123'),
        { code: 'ERR_1' },
        { logDir: customLogDir, maxBytes: 150 }
      );
      logServerError(
        'TestCtx2',
        new Error('Second failure after threshold'),
        { code: 'ERR_2' },
        { logDir: customLogDir, maxBytes: 150 }
      );

      const rotatedFile = path.join(customLogDir, 'server-errors.jsonl.1');
      expect(fs.existsSync(rotatedFile)).toBe(true);

      const entries = readRecentServerErrors(10, { logDir: customLogDir });
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries[entries.length - 1].context).toBe('TestCtx2');
      const rotatedText = fs.readFileSync(rotatedFile, 'utf8');
      expect(rotatedText).not.toContain('secret_token_123');
      expect(rotatedText).toContain('Bearer [REDACTED]');
    });
  });

  describe('GET /api/system/logs/export', () => {
    it('rejects cashier role with 403', async () => {
      const res = await fetch(`${baseUrl}/api/system/logs/export`, {
        headers: { 'x-test-role': 'cashier' },
      });
      expect(res.status).toBe(403);
    });

    it('returns sanitized diagnostic bundle for admin', async () => {
      logServerError('MP5ExportProbe', new Error('Probe failure for export'), {
        code: 'PROBE_ERR',
      });
      const res = await fetch(`${baseUrl}/api/system/logs/export?limit=25`, {
        headers: { 'x-test-role': 'admin' },
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.system).toBeDefined();
      expect(typeof body.system.nodeVersion).toBe('string');
      expect(typeof body.system.schemaVersion).toBe('number');
      expect(Array.isArray(body.recentServerErrors)).toBe(true);
      expect(body.recentServerErrors.some(e => e.context === 'MP5ExportProbe')).toBe(true);
      expect(JSON.stringify(body)).not.toContain(process.env.JWT_SECRET);
    });
  });

  describe('POST /api/upload-bulk barcode-first & explicit mappings', () => {
    it('matches by primary barcode, additional barcode, and explicit manual mapping', async () => {
      const barcodeA = `6139901${Date.now().toString().slice(-5)}`;
      const extraBarcodeB = `6139902${Date.now().toString().slice(-5)}`;
      const barcodeC = `6139903${Date.now().toString().slice(-5)}`;

      const infoA = db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock)
           VALUES (?, ?, 100, 10000, 150, 15000, 130, 13000, 1, 10, 0)`
        )
        .run('حليب كانديا اختبار', barcodeA);

      const infoB = db
        .prepare(
          `INSERT INTO products (name, barcode, metadata, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock)
           VALUES (?, ?, ?, 200, 20000, 250, 25000, 220, 22000, 1, 10, 0)`
        )
        .run(
          'قهوة أروما اختبار',
          `6139909${Date.now().toString().slice(-5)}`,
          JSON.stringify({ additionalBarcodes: [extraBarcodeB] })
        );

      const infoC = db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock)
           VALUES (?, ?, 50, 5000, 80, 8000, 70, 7000, 1, 10, 0)`
        )
        .run('ماء سعيدة اختبار', barcodeC);

      const form = new FormData();
      form.append('images', new Blob([validPngBuffer], { type: 'image/png' }), `${barcodeA}.png`);
      form.append(
        'images',
        new Blob([validPngBuffer], { type: 'image/png' }),
        `${extraBarcodeB}.png`
      );
      form.append(
        'images',
        new Blob([validPngBuffer], { type: 'image/png' }),
        'completely_unrelated_photo_99.png'
      );
      form.append('mappings', JSON.stringify({ 2: String(infoC.lastInsertRowid) }));

      const res = await fetch(`${baseUrl}/api/upload-bulk`, {
        method: 'POST',
        headers: { 'x-test-role': 'admin' },
        body: form,
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.results).toHaveLength(3);

      expect(body.results[0].status).toBe('success');
      expect(body.results[0].matchType).toBe('barcode');
      expect(Number(body.results[0].matchedProductId)).toBe(Number(infoA.lastInsertRowid));

      expect(body.results[1].status).toBe('success');
      expect(body.results[1].matchType).toBe('barcode');
      expect(Number(body.results[1].matchedProductId)).toBe(Number(infoB.lastInsertRowid));

      expect(body.results[2].status).toBe('success');
      expect(body.results[2].matchType).toBe('manual');
      expect(Number(body.results[2].matchedProductId)).toBe(Number(infoC.lastInsertRowid));

      const prodA = db
        .prepare('SELECT imageUrl FROM products WHERE id = ?')
        .get(infoA.lastInsertRowid);
      const prodC = db
        .prepare('SELECT imageUrl FROM products WHERE id = ?')
        .get(infoC.lastInsertRowid);
      expect(prodA.imageUrl).toMatch(/^\/uploads\//);
      expect(prodC.imageUrl).toMatch(/^\/uploads\//);
    });
  });
});
