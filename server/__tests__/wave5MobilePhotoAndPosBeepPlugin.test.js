import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { app } from '../index.js';
import { db } from '../db.js';
import { uploadsDir } from '../config/paths.js';
import { registerMobileDevice } from '../services/mobileDeviceService.js';
import withAndroidHardening from '../../mobile/plugins/withAndroidHardening.js';

describe('Wave 5 — Mobile Product Photo Upload & Android PosBeep Config Plugin', () => {
  const createdProductIds = [];
  const createdDeviceIds = [];
  const createdUploadFiles = [];

  beforeEach(() => {
    createdProductIds.length = 0;
    createdDeviceIds.length = 0;
    createdUploadFiles.length = 0;
  });

  afterEach(() => {
    for (const id of createdProductIds) {
      try {
        db.prepare('DELETE FROM stock_ledger WHERE productId = ?').run(id);
        db.prepare('DELETE FROM product_batches WHERE productId = ?').run(id);
        db.prepare('DELETE FROM products WHERE id = ?').run(id);
      } catch {
        // ignore cleanup error
      }
    }
    for (const devId of createdDeviceIds) {
      try {
        db.prepare('DELETE FROM mobile_devices WHERE device_id = ?').run(devId);
      } catch {
        // ignore cleanup error
      }
    }
    for (const filePath of createdUploadFiles) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup error
      }
    }
  });

  it('POST /api/mobile/products/:id/photo rejects invalid device tokens and missing products', async () => {
    const reg = registerMobileDevice(db, {
      deviceId: `dev-w5-404-${Date.now()}`,
      deviceName: 'Wave5 Test Phone',
    });
    expect(reg.ok).toBe(true);
    createdDeviceIds.push(reg.device_id);

    const badToken = await request(app)
      .post('/api/mobile/products/999999/photo')
      .set('x-device-id', reg.device_id)
      .set('x-device-token', 'wrong-token-value')
      .send({ imageBase64: 'AAAA' });
    expect(badToken.status).toBe(401);

    const notFound = await request(app)
      .post('/api/mobile/products/99999999/photo')
      .set('x-device-id', reg.device_id)
      .set('x-device-token', reg.token)
      .send({ imageBase64: 'AAAA' });
    expect(notFound.status).toBe(404);
    expect(notFound.body.code).toBe('PRODUCT_NOT_FOUND');
  });

  it('POST /api/mobile/products/:id/photo converts mobile JPEG to deduped WebP on disk and updates products.imageUrl', async () => {
    const reg = registerMobileDevice(db, {
      deviceId: `dev-w5-photo-${Date.now()}`,
      deviceName: 'Wave5 Walk-Aisle Phone',
    });
    expect(reg.ok).toBe(true);
    createdDeviceIds.push(reg.device_id);

    const barcode = `6139955${String(Date.now()).slice(-6)}`;
    const insertRes = db
      .prepare(
        `INSERT INTO products (name, barcode, category, buyPrice, sellPrice, buyPriceCents, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run('منتج اختبار تصوير الهاتف', barcode, 'عام', 100, 150, 10000, 15000, 10, 0, 2);
    const productId = Number(insertRes.lastInsertRowid);
    createdProductIds.push(productId);

    const jpegBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 79, g: 70, b: 229 } },
    })
      .jpeg({ quality: 85 })
      .toBuffer();

    const res = await request(app)
      .post(`/api/mobile/products/${productId}/photo`)
      .set('x-device-id', reg.device_id)
      .set('x-device-token', reg.token)
      .send({
        imageBase64: jpegBuf.toString('base64'),
        mimeType: 'image/jpeg',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.productId).toBe(productId);
    expect(res.body.imageUrl).toMatch(/^\/uploads\/prod-[a-f0-9]{16}\.webp$/);
    expect(typeof res.body.dbEpoch).toBe('string');

    const savedRow = db.prepare('SELECT imageUrl FROM products WHERE id = ?').get(productId);
    expect(savedRow.imageUrl).toBe(res.body.imageUrl);

    const diskFile = path.join(uploadsDir, path.basename(res.body.imageUrl));
    expect(fs.existsSync(diskFile)).toBe(true);
    createdUploadFiles.push(diskFile);
  });

  it('withAndroidHardening generates RN 0.86 BaseReactPackage Kotlin sources and patches MainApplication.kt idempotently', () => {
    const modKt = withAndroidHardening.buildPosBeepModuleKotlin('com.younespos.mobile');
    expect(modKt).toContain('package com.younespos.mobile');
    expect(modKt).toContain('class PosBeepModule');
    expect(modKt).toContain('ToneGenerator(AudioManager.STREAM_MUSIC, 95)');
    expect(modKt).toContain('@ReactMethod');
    expect(modKt).toContain('override fun invalidate()');

    const pkgKt = withAndroidHardening.buildPosBeepPackageKotlin('com.younespos.mobile');
    expect(pkgKt).toContain('class PosBeepPackage : BaseReactPackage()');
    expect(pkgKt).toContain('ReactModuleInfo(');
    expect(pkgKt).toContain('PosBeepModule.NAME');

    // Form A: PackageList(this).packages.apply { ... }
    const formA = `package com.younespos.mobile
class MainApplication : Application() {
  override fun getPackages(): List<ReactPackage> =
    PackageList(this).packages.apply {
      // Packages
    }
}`;
    const patchedA1 = withAndroidHardening.patchMainApplicationForPosBeep(formA);
    expect(patchedA1.changed).toBe(true);
    expect(patchedA1.content).toContain('add(PosBeepPackage())');
    const patchedA2 = withAndroidHardening.patchMainApplicationForPosBeep(patchedA1.content);
    expect(patchedA2.changed).toBe(false);
    expect(patchedA2.content).toBe(patchedA1.content);

    // Form B: plain PackageList(this).packages
    const formB = `package com.younespos.mobile
class MainApplication : Application() {
  override fun getPackages(): List<ReactPackage> = PackageList(this).packages
}`;
    const patchedB = withAndroidHardening.patchMainApplicationForPosBeep(formB);
    expect(patchedB.changed).toBe(true);
    expect(patchedB.content).toContain('PackageList(this).packages.apply {');
    expect(patchedB.content).toContain('add(PosBeepPackage())');
  });
});
