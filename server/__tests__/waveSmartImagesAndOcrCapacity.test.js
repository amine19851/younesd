import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import sharp from 'sharp';

const { db } = require('../db');
const { uploadsDir } = require('../config/paths');
const {
  persistDataUrlAsWebp,
  migrateInlineBase64ProductImages,
} = require('../services/imageService');
const { createAiImageRouter, lookupOpenProductFactsByBarcode } = require('../routes/aiImageRoutes');
const { router: productRoutes } = require('../routes/productRoutes');
const {
  extractNormalizedCapacities,
  hasCapacityMismatch,
  extractPackUnitsFromText,
  computeCandidateSimilarityScore,
  enrichItemsAndValidateMath,
} = require('../services/ocrService');

async function makeTestPngBuffer(r = 30, g = 144, b = 255) {
  return sharp({
    create: {
      width: 32,
      height: 32,
      channels: 3,
      background: { r, g, b },
    },
  })
    .png()
    .toBuffer();
}

describe('Wave 4: Smart Product Images (WebP/Barcode) & OCR Capacity/Pack Guards', () => {
  let tmpDir;
  const createdUploadFiles = [];

  function cleanupTestProducts() {
    const rows = db
      .prepare("SELECT id FROM products WHERE barcode LIKE 'W4TEST-%' OR barcode LIKE '613999000%'")
      .all();
    for (const r of rows) {
      for (const tbl of [
        'stock_ledger_entries',
        'stock_ledger',
        'product_batches',
        'product_barcodes',
      ]) {
        try {
          db.prepare(`DELETE FROM ${tbl} WHERE productId = ?`).run(r.id);
        } catch {
          /* ignore */
        }
      }
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(r.id);
      } catch {
        db.prepare(
          "UPDATE products SET status = 'deleted', barcode = 'DEL-' || id WHERE id = ?"
        ).run(r.id);
      }
    }
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-w4-img-'));
    cleanupTestProducts();
  });

  afterEach(() => {
    cleanupTestProducts();
    for (const fp of createdUploadFiles.splice(0)) {
      try {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        /* ignore cleanup */
      }
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore cleanup */
    }
  });

  it('persists data URLs as deduplicated 400x400 WebP files and rejects fake signatures', async () => {
    const pngBuf = await makeTestPngBuffer(79, 70, 229);
    const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;

    const firstUrl = await persistDataUrlAsWebp(dataUrl, tmpDir, 'prod');
    const secondUrl = await persistDataUrlAsWebp(dataUrl, tmpDir, 'prod');

    expect(firstUrl).toMatch(/^\/uploads\/prod-[a-f0-9]{16}\.webp$/);
    expect(secondUrl).toBe(firstUrl);

    const diskPath = path.join(tmpDir, path.basename(firstUrl));
    expect(fs.existsSync(diskPath)).toBe(true);
    const meta = await sharp(diskPath).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(400);
    expect(meta.height).toBe(400);

    // Reject spoofed signature (plain text pretending to be PNG)
    const fakeDataUrl = `data:image/png;base64,${Buffer.from('not-a-real-png').toString('base64')}`;
    await expect(persistDataUrlAsWebp(fakeDataUrl, tmpDir, 'prod')).rejects.toThrow(/signature/i);
  });

  it('converts inline base64 imageUrl to /uploads/*.webp on POST & PUT /api/products and migrates legacy rows', async () => {
    const pngBuf = await makeTestPngBuffer(16, 185, 129);
    const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => {
      req.user = { id: 1, username: 'admin', role: 'admin' };
      next();
    });
    app.use('/api', productRoutes);

    const srv = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;

    try {
      const createRes = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({
          name: 'منتج اختبار WebP',
          barcode: 'W4TEST-001',
          buyPrice: 100,
          sellPrice: 150,
          shopStock: 0,
          warehouseStock: 0,
          category: 'عام',
          imageUrl: dataUrl,
        }),
      });
      const createBody = await createRes.json();
      expect(createRes.status).toBe(200);
      expect(createBody.success).toBe(true);
      expect(createBody.product.imageUrl).toMatch(/^\/uploads\/prod-[a-f0-9]{16}\.webp$/);
      expect(createBody.product.imageUrl.startsWith('data:')).toBe(false);
      createdUploadFiles.push(path.join(uploadsDir, path.basename(createBody.product.imageUrl)));

      // PUT with a different color base64 image also converts to WebP
      const pngBuf2 = await makeTestPngBuffer(220, 38, 38);
      const dataUrl2 = `data:image/png;base64,${pngBuf2.toString('base64')}`;
      const putRes = await fetch(`${baseUrl}/api/products/${createBody.product.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ imageUrl: dataUrl2 }),
      });
      const putBody = await putRes.json();
      expect(putRes.status).toBe(200);
      expect(putBody.product.imageUrl).toMatch(/^\/uploads\/prod-[a-f0-9]{16}\.webp$/);
      expect(putBody.product.imageUrl).not.toBe(createBody.product.imageUrl);
      createdUploadFiles.push(path.join(uploadsDir, path.basename(putBody.product.imageUrl)));

      // Legacy migration helper cleans up existing inline rows
      db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
        dataUrl,
        createBody.product.id
      );
      const mig = await migrateInlineBase64ProductImages(db, tmpDir);
      expect(mig.migratedCount).toBeGreaterThanOrEqual(1);
      const migratedRow = db
        .prepare('SELECT imageUrl FROM products WHERE id = ?')
        .get(createBody.product.id);
      expect(migratedRow.imageUrl).toMatch(/^\/uploads\/prod-[a-f0-9]{16}\.webp$/);
    } finally {
      await new Promise(resolve => srv.close(resolve));
    }
  });

  it('performs barcode-first OpenProductFacts lookup and returns both imageUrl and url from /fetch-temp-image', async () => {
    const pngBuf = await makeTestPngBuffer(99, 102, 241);

    // Direct lookup helper unit test with mocked fetchTextFn
    const mockFetchText = vi.fn().mockResolvedValue(
      JSON.stringify({
        status: 1,
        product: {
          product_name_fr: 'Lait Candia',
          brands: 'Candia',
          quantity: '1L',
          categories_tags: ['en:dairies'],
          image_front_url: 'https://images.openfoodfacts.org/images/products/613/candia.jpg',
        },
      })
    );
    const directLookup = await lookupOpenProductFactsByBarcode('6130001001234', mockFetchText);
    expect(directLookup.found).toBe(true);
    expect(directLookup.name).toBe('Lait Candia 1L');
    expect(directLookup.categoryHint).toBe('ألبان وأجبان');

    // Non-EAN codes return found: false immediately without network calls
    mockFetchText.mockClear();
    expect((await lookupOpenProductFactsByBarcode('ABC-123', mockFetchText)).found).toBe(false);
    expect(mockFetchText).not.toHaveBeenCalled();

    // Router endpoints: /products/smart-lookup-barcode + /fetch-temp-image + /bulk-auto-fetch-images/status
    const mockBarcodeLookup = vi.fn().mockResolvedValue({
      found: true,
      source: 'openfoodfacts',
      name: 'حليب كانديا 1 لتر',
      brand: 'Candia',
      quantityLabel: '1L',
      categoryHint: 'ألبان وأجبان',
      imageUrl: 'https://images.openfoodfacts.org/fake.png',
    });
    const mockDownload = vi.fn().mockImplementation(async (_remoteUrl, destPath) => {
      fs.writeFileSync(destPath, pngBuf);
    });
    const mockSearch = vi.fn().mockResolvedValue([]);

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createAiImageRouter({
        db,
        requireRole: () => (_req, _res, next) => next(),
        io: { emit: vi.fn() },
        barcodeLookupFn: mockBarcodeLookup,
        imageDownloadFn: mockDownload,
        imageSearchFn: mockSearch,
        bulkDelayMs: 0,
      })
    );

    const srv = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;

    try {
      const lookupRes = await fetch(
        `${baseUrl}/api/products/smart-lookup-barcode?barcode=6139990001234`
      );
      const lookupBody = await lookupRes.json();
      expect(lookupRes.status).toBe(200);
      expect(lookupBody.found).toBe(true);
      expect(lookupBody.name).toBe('حليب كانديا 1 لتر');
      expect(lookupBody.imageUrl).toMatch(/^\/uploads\/bc-6139990001234-.*\.webp$/);
      createdUploadFiles.push(path.join(uploadsDir, path.basename(lookupBody.imageUrl)));

      const fetchRes = await fetch(
        `${baseUrl}/api/fetch-temp-image?q=${encodeURIComponent('حليب كانديا')}&barcode=6139990001234`
      );
      const fetchBody = await fetchRes.json();
      expect(fetchRes.status).toBe(200);
      expect(fetchBody.success).toBe(true);
      expect(fetchBody.imageUrl).toBe(fetchBody.url);
      expect(fetchBody.source).toBe('openfoodfacts');
      expect(mockSearch).not.toHaveBeenCalled();
      createdUploadFiles.push(path.join(uploadsDir, path.basename(fetchBody.imageUrl)));

      const statusRes = await fetch(`${baseUrl}/api/products/bulk-auto-fetch-images/status`);
      const statusBody = await statusRes.json();
      expect(statusRes.status).toBe(200);
      expect(statusBody.running).toBe(false);

      // Exercise bulk-auto-fetch barcode-first + cancel endpoint
      db.prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, imageUrl)
         VALUES ('منتج باركود للجلب', '6139990005555', 100, 150, 0, 0, '')`
      ).run();
      const bulkRes = await fetch(`${baseUrl}/api/products/bulk-auto-fetch-images`, {
        method: 'POST',
      });
      expect(bulkRes.status).toBe(200);
      await new Promise(r => setTimeout(r, 150));
      const updated = db
        .prepare("SELECT imageUrl FROM products WHERE barcode = '6139990005555'")
        .get();
      expect(updated.imageUrl).toMatch(/^\/uploads\/product-.*\.webp$/);
      createdUploadFiles.push(path.join(uploadsDir, path.basename(updated.imageUrl)));

      const cancelRes = await fetch(`${baseUrl}/api/products/bulk-auto-fetch-images/cancel`, {
        method: 'POST',
      });
      expect(cancelRes.status).toBe(200);
    } finally {
      await new Promise(resolve => srv.close(resolve));
    }
  });

  it('guards OCR matching against capacity/weight mismatches (1L != 2L) and extracts carton packUnits', () => {
    const caps1L = extractNormalizedCapacities('كوكاكولا 1 لتر');
    const caps1000ml = extractNormalizedCapacities('Coca Cola 1000ml');
    const caps2L = extractNormalizedCapacities('كوكاكولا 2 لتر');

    expect(caps1L.vol.has(1000)).toBe(true);
    expect(caps1000ml.vol.has(1000)).toBe(true);
    expect(caps2L.vol.has(2000)).toBe(true);
    expect(hasCapacityMismatch('كوكاكولا 2 لتر', 'كوكاكولا 1 لتر')).toBe(true);
    expect(hasCapacityMismatch('كوكاكولا 1000 مل', 'كوكاكولا 1 لتر')).toBe(false);
    expect(hasCapacityMismatch('قهوة 250 غ', 'قهوة 500 غ')).toBe(true);

    // Score MUST reject 2L vs 1L but allow 1000ml vs 1L
    expect(computeCandidateSimilarityScore('كوكاكولا 2 لتر', 'كوكاكولا 1 لتر')).toBe(0);
    expect(computeCandidateSimilarityScore('كوكاكولا 1000 مل', 'كوكاكولا 1 لتر')).toBeGreaterThan(
      0.45
    );

    // Pack units extraction
    expect(extractPackUnitsFromText('كرتونة 24 × 250 مل عصير')).toBe(24);
    expect(extractPackUnitsFromText('Fardeau x6 eau Ifri 1.5L')).toBe(6);
    expect(extractPackUnitsFromText('Bte 12 yaourt soummam')).toBe(12);
    expect(extractPackUnitsFromText('حليب كانديا 1 لتر')).toBeNull();

    // End-to-end enrichment against DB product "كوكاكولا 1 لتر": 2L MUST stay 'new' (not wrongly matched!)
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
       VALUES ('كوكاكولا 1 لتر', '6139990009001', 100, 140, 20, 0, 'مشروبات')`
    ).run();

    const enriched = enrichItemsAndValidateMath([
      { productName: 'كوكاكولا 2 لتر كرتونة 6', qty: 5, buyPrice: 1100, total: 5500 },
    ]);
    expect(enriched.products[0].matchType).toBe('new');
    expect(enriched.products[0].isNew).toBe(true);
    expect(enriched.products[0].detectedPackUnits).toBe(6);
  });
});
