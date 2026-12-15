// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-f05-f06-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.JWT_SECRET = require('node:crypto')
  .createHash('sha256')
  .update('max-ci-jwt-fixture')
  .digest('hex');
import serverModule from '../index.js';
import pathsModule from '../config/paths.js';
import { db } from '../db.js';
import { isTestEnvironment } from '../lib/isTestEnvironment.js';

const { app } = serverModule;
const { uploadsDir, backupsDir, logsDir } = pathsModule;

describe('F-05 Upload Security & F-06 Test/E2E Isolation', () => {
  let testServer;
  let baseUrl;

  beforeAll(async () => {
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
      /* ignore cleanup errors */
    }
  });

  describe('F-05: /api/upload-bulk RBAC order, MIME/size checks & temp cleanup', () => {
    it('rejects cashier role with 403 BEFORE writing any uploaded file to uploadsDir', async () => {
      const beforeFiles = new Set(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);

      const form = new FormData();
      form.append(
        'images',
        new Blob(['fake-image-bytes'], { type: 'image/png' }),
        'Sample Product.png'
      );

      const res = await fetch(`${baseUrl}/api/upload-bulk`, {
        method: 'POST',
        headers: { 'x-test-role': 'cashier' },
        body: form,
      });

      expect(res.status).toBe(403);
      const afterFiles = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
      const newlyAdded = afterFiles.filter(f => !beforeFiles.has(f));
      expect(newlyAdded).toEqual([]);
    });

    it('rejects non-image MIME types with 400 and leaves no uploaded files', async () => {
      const beforeFiles = new Set(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);

      const form = new FormData();
      form.append(
        'images',
        new Blob(['console.log("pwned")'], { type: 'application/javascript' }),
        'payload.js'
      );

      const res = await fetch(`${baseUrl}/api/upload-bulk`, {
        method: 'POST',
        headers: { 'x-test-role': 'admin' },
        body: form,
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.code).toBe('INVALID_FILE_TYPE');

      const afterFiles = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
      const newlyAdded = afterFiles.filter(f => !beforeFiles.has(f));
      expect(newlyAdded).toEqual([]);
    });

    it('cleans up temporary uploaded file when image processing fails on matched product', async () => {
      const uniqueName = `CorruptTestProd-${Date.now()}`;
      db.prepare(
        `INSERT INTO products (name, barcode, buyPrice, buyPriceCents, sellPrice, sellPriceCents, wholesalePrice, wholesalePriceCents, minStock, shopStock, warehouseStock)
         VALUES (?, ?, 10, 1000, 15, 1500, 12, 1200, 1, 5, 0)`
      ).run(uniqueName, `999${Date.now()}`);

      const beforeFiles = new Set(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []);

      const form = new FormData();
      // Real PNG signature (passes magic-byte sniffing) but truncated body: sharp fails.
      const truncatedPng = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
      ]);
      form.append('images', new Blob([truncatedPng], { type: 'image/png' }), `${uniqueName}.png`);

      const res = await fetch(`${baseUrl}/api/upload-bulk`, {
        method: 'POST',
        headers: { 'x-test-role': 'admin' },
        body: form,
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.results).toHaveLength(1);
      expect(body.results[0].status).toBe('failed');

      const afterFiles = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
      const newlyAdded = afterFiles.filter(f => !beforeFiles.has(f));
      expect(newlyAdded).toEqual([]);
    });
  });

  describe('F-06: E2E & test isolation from server/.env and backup scheduler', () => {
    it('treats E2E_TEST=1 without NODE_ENV=test as an isolated test environment', () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevE2e = process.env.E2E_TEST;
      try {
        delete process.env.NODE_ENV;
        process.env.E2E_TEST = '1';
        expect(isTestEnvironment()).toBe(true);
      } finally {
        if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
        else delete process.env.NODE_ENV;
        if (prevE2e !== undefined) process.env.E2E_TEST = prevE2e;
        else delete process.env.E2E_TEST;
      }
    });

    it('keeps test uploads/backups/logs inside os.tmpdir() and clears BACKUP_COPY_DIR', () => {
      const tmpRoot = path.resolve(os.tmpdir()).toLowerCase();
      expect(path.resolve(uploadsDir).toLowerCase().startsWith(tmpRoot)).toBe(true);
      expect(path.resolve(backupsDir).toLowerCase().startsWith(tmpRoot)).toBe(true);
      expect(path.resolve(logsDir).toLowerCase().startsWith(tmpRoot)).toBe(true);
      expect(process.env.BACKUP_COPY_DIR).toBeUndefined();
    });

    it('playwright.config.ts explicitly clears BACKUP_COPY_DIR and GEMINI_API_KEY', () => {
      const pwConfig = fs.readFileSync(
        path.resolve(__dirname, '../../playwright.config.ts'),
        'utf8'
      );
      expect(pwConfig).toContain("BACKUP_COPY_DIR: ''");
      expect(pwConfig).toContain("GEMINI_API_KEY: ''");
    });
  });
});
