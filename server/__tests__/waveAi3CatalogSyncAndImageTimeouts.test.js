import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';

const { db } = require('../db');
const aiCatalogService = require('../services/aiCatalogService');
const { processImage } = require('../services/imageService');
const {
  createAiImageRouter,
  getHtml,
  getJson,
  EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
} = require('../routes/aiImageRoutes');

describe('Wave AI-W3: Batched Auto-Categorize, Mobile Delta-Sync updated_at, Audit & Image Timeouts', () => {
  const insertedBarcodes = [];

  beforeEach(() => {
    insertedBarcodes.length = 0;
    db.prepare("DELETE FROM products WHERE barcode LIKE 'AIW3-%'").run();
    db.prepare(
      "DELETE FROM audit_logs WHERE action IN ('AI_BULK_CATEGORIZE_COMPLETED', 'AI_BULK_IMAGE_FETCH_COMPLETED')"
    ).run();
  });

  afterEach(() => {
    db.prepare("DELETE FROM products WHERE barcode LIKE 'AIW3-%'").run();
    db.prepare(
      "DELETE FROM audit_logs WHERE action IN ('AI_BULK_CATEGORIZE_COMPLETED', 'AI_BULK_IMAGE_FETCH_COMPLETED')"
    ).run();
  });

  it('batches 30 uncategorized products into chunks of 25, updates updated_at for Mobile Delta Sync, rejects hallucinated IDs, and logs audit', async () => {
    const pastTimestamp = '2025-01-01 00:00:00';
    const insertStmt = db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category, updated_at)
       VALUES (?, ?, 100, 140, 10, 0, '', ?)`
    );

    const createdIds = [];
    for (let i = 1; i <= 30; i++) {
      const bc = `AIW3-CAT-${String(i).padStart(3, '0')}`;
      insertedBarcodes.push(bc);
      const res = insertStmt.run(`حليب طازج ${i}`, bc, pastTimestamp);
      createdIds.push(Number(res.lastInsertRowid));
    }

    // Create a control product NOT in uncategorized batch to prove hallucinated IDs cannot overwrite it
    const controlId = Number(
      db
        .prepare(
          `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category, updated_at)
           VALUES ('قهوة محمية', 'AIW3-PROTECTED', 200, 260, 5, 0, 'قهوة وشاي', ?)`
        )
        .run(pastTimestamp).lastInsertRowid
    );

    // Pin updated_at back to pastTimestamp AFTER insert triggers complete so we genuinely measure the categorization bump
    db.prepare("UPDATE products SET updated_at = ? WHERE barcode LIKE 'AIW3-%'").run(pastTimestamp);

    const emittedEvents = [];
    const mockIo = { emit: (evt, payload) => emittedEvents.push({ evt, payload }) };

    const mockCreate = vi.fn().mockImplementation(async params => {
      // Parse the JSON array inside params.input to return categorized items + 1 hallucinated control ID
      const jsonMatch = String(params.input).match(/\[[\s\S]*\]/);
      const batch = jsonMatch ? JSON.parse(jsonMatch[0]) : [];
      const result = batch.map(p => ({ id: p.id, category: 'ألبان' }));
      result.push({ id: controlId, category: 'منظفات' }); // hallucinated out-of-chunk ID!
      return { output_text: JSON.stringify(result) };
    });

    const products = db
      .prepare("SELECT id, name FROM products WHERE barcode LIKE 'AIW3-CAT-%' ORDER BY id ASC")
      .all();

    const summary = await aiCatalogService.runBulkAutoCategorize({
      db,
      io: mockIo,
      actor: 'admin',
      ip: '127.0.0.1',
      products,
      delayMs: 0,
      client: { interactions: { create: mockCreate } },
      customApiKey: 'fake-key',
    });

    // 30 items / chunk size 25 => exactly 2 AI requests (not 30!)
    expect(aiCatalogService.BULK_CATEGORIZE_CHUNK_SIZE).toBe(25);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(summary.total).toBe(30);
    expect(summary.categorizedCount).toBe(30);
    expect(summary.failedCount).toBe(0);

    // Every categorized product MUST have updated_at bumped above pastTimestamp so Mobile Delta Sync picks it up
    const deltaSynced = db
      .prepare(
        "SELECT id, category, updated_at FROM products WHERE barcode LIKE 'AIW3-CAT-%' AND updated_at > ?"
      )
      .all(pastTimestamp);
    expect(deltaSynced).toHaveLength(30);
    expect(deltaSynced.every(r => r.category === 'ألبان')).toBe(true);

    // Control product outside chunk MUST remain completely untouched
    const controlRow = db
      .prepare('SELECT category, updated_at FROM products WHERE id = ?')
      .get(controlId);
    expect(controlRow.category).toBe('قهوة وشاي');
    expect(controlRow.updated_at).toBe(pastTimestamp);

    // Emitted products_delta & wrote summary audit log
    expect(emittedEvents.some(e => e.evt === 'products_delta' && e.payload.length === 30)).toBe(
      true
    );
    const auditRow = db
      .prepare(
        "SELECT action, details FROM audit_logs WHERE action = 'AI_BULK_CATEGORIZE_COMPLETED' ORDER BY id DESC LIMIT 1"
      )
      .get();
    expect(auditRow).toBeTruthy();
    expect(auditRow.details).toContain('"categorizedCount":30');
  });

  it('aborts hanging external HTTP requests strictly within timeoutMs in getHtml and getJson', async () => {
    expect(EXTERNAL_IMAGE_HTTP_TIMEOUT_MS).toBe(8000);

    const sockets = new Set();
    const hangingServer = http.createServer((_req, _res) => {
      // Intentionally never respond to simulate a stalled external host
    });
    hangingServer.on('connection', sock => {
      sockets.add(sock);
      sock.on('close', () => sockets.delete(sock));
    });

    await new Promise(resolve => hangingServer.listen(0, '127.0.0.1', resolve));
    const port = hangingServer.address().port;

    try {
      const startHtml = Date.now();
      await expect(getHtml(`http://127.0.0.1:${port}/hang`, 'SuperPOS-Test', 120)).rejects.toThrow(
        /timed out/i
      );
      expect(Date.now() - startHtml).toBeLessThan(1500);

      const startJson = Date.now();
      await expect(getJson(`http://127.0.0.1:${port}/hang`, 'SuperPOS-Test', 120)).rejects.toThrow(
        /timed out/i
      );
      expect(Date.now() - startJson).toBeLessThan(1500);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise(resolve => hangingServer.close(resolve));
    }
  });

  it('releases isBulkFetching lock in finally when external image search fails/times out', async () => {
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, imageUrl)
       VALUES ('سلعة بدون صورة', 'AIW3-IMG-1', 100, 150, 5, 0, '')`
    ).run();

    const emitted = [];
    const failingSearch = vi
      .fn()
      .mockRejectedValue(new Error('External request timed out after 8000ms'));
    const testApp = express();
    testApp.use(express.json());
    testApp.use(
      '/api',
      createAiImageRouter({
        db,
        requireRole: () => (_req, _res, next) => next(),
        io: { emit: (evt, data) => emitted.push({ evt, data }) },
        imageSearchFn: failingSearch,
        bulkDelayMs: 0,
      })
    );

    const srv = await new Promise(resolve => {
      const s = testApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;

    try {
      const firstRes = await fetch(`${baseUrl}/api/products/bulk-auto-fetch-images`, {
        method: 'POST',
      });
      const firstBody = await firstRes.json();
      expect(firstRes.status).toBe(200);
      expect(firstBody.success).toBe(true);

      // Wait briefly for background async IIFE to fail and release isBulkFetching in finally
      await new Promise(r => setTimeout(r, 120));
      expect(failingSearch).toHaveBeenCalled();

      // Second invocation MUST succeed (proving isBulkFetching was NOT stuck at true!)
      const secondRes = await fetch(`${baseUrl}/api/products/bulk-auto-fetch-images`, {
        method: 'POST',
      });
      const secondBody = await secondRes.json();
      expect(secondRes.status).toBe(200);
      expect(secondBody.success).toBe(true);
      await new Promise(r => setTimeout(r, 120));
    } finally {
      await new Promise(resolve => srv.close(resolve));
    }
  });

  it('includes عام and غير مصنف in listUncategorizedProducts alongside empty and أخرى', () => {
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
       VALUES
         ('منتج عام', 'AIW3-UNC-1', 100, 120, 5, 0, 'عام'),
         ('منتج غير مصنف', 'AIW3-UNC-2', 100, 120, 5, 0, 'غير مصنف'),
         ('منتج مصنف سليم', 'AIW3-UNC-3', 100, 120, 5, 0, 'مشروبات')`
    ).run();

    const list = aiCatalogService.listUncategorizedProducts(db);
    const names = list.map(p => p.name);
    expect(names).toContain('منتج عام');
    expect(names).toContain('منتج غير مصنف');
    expect(names).not.toContain('منتج مصنف سليم');
  });

  it('follows HTTP 302 redirects cleanly in getJson and rejects fake-signature temp files via Buffer in processImage', async () => {
    const redirectServer = http.createServer((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { Location: '/final' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, hopped: true }));
    });
    await new Promise(resolve => redirectServer.listen(0, '127.0.0.1', resolve));
    const port = redirectServer.address().port;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-img-sig-'));
    const fakePath = path.join(tmpDir, 'fake.jpg');
    fs.writeFileSync(fakePath, '<html>not an image</html>');

    try {
      const jsonText = await getJson(`http://127.0.0.1:${port}/start`, 'SuperPOS-Test', 2000);
      expect(JSON.parse(jsonText)).toEqual({ ok: true, hopped: true });

      await expect(processImage(fakePath)).rejects.toThrow(/signature/i);
      expect(fs.existsSync(fakePath)).toBe(false);
    } finally {
      await new Promise(resolve => redirectServer.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
