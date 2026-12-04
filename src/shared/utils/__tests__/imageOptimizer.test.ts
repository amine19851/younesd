// ==========================================
// Image Optimizer Tests
// src/shared/utils/__tests__/imageOptimizer.test.ts
// ==========================================

import { describe, it, expect } from 'vitest';
import {
  stripBase64Prefix,
  optimizeOcrImage,
  rotateImage,
  OCR_PRESET_CONFIGS,
  MAX_CLIENT_OCR_BYTES,
} from '../imageOptimizer';

describe('Image Optimizer for OCR (imageOptimizer.ts)', () => {
  it('يستخرج كود Base64 الخام ونوع MIME بدقة عبر stripBase64Prefix', () => {
    const dataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const result = stripBase64Prefix(dataUrl);

    expect(result.mimeType).toBe('image/png');
    expect(result.base64Data).toBe(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    );
  });

  it('يتعامل مع النصوص الفارغة أو غير المزودة ببادئة بأمان', () => {
    const raw = 'rawBase64WithoutPrefix';
    const result = stripBase64Prefix(raw);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.base64Data).toBe('rawBase64WithoutPrefix');

    const empty = stripBase64Prefix('');
    expect(empty.base64Data).toBe('');
  });

  it('يعالج ويحسن سلاسل Data URL ويرجع كائناً منسقاً مع الأبعاد والحجم المحسوب', async () => {
    const sampleImage =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    const optimized = await optimizeOcrImage(sampleImage, {
      maxWidth: 1600,
      maxHeight: 1600,
      quality: 0.85,
    });

    expect(optimized).toBeDefined();
    expect(optimized.dataUrl).toBeDefined();
    expect(optimized.base64Data).toBeDefined();
    expect(optimized.mimeType).toBe('image/jpeg');
    expect(optimized.formattedSize).toBeDefined();
  });

  it('يقوم بتدوير الصورة ويرجع كود Data URL صالح دون انهيار', async () => {
    const sample = 'data:image/jpeg;base64,sampleFakeContent';
    const rotated = await rotateImage(sample, 90);
    expect(rotated).toBeDefined();
  });

  it('يدعم إعدادات الوثائق المسبقة (invoice/receipt/label) ويرفض الملفات الأكبر من 10 ميغابايت', async () => {
    expect(OCR_PRESET_CONFIGS.invoice.maxHeight).toBe(3000);
    expect(OCR_PRESET_CONFIGS.receipt.enhanceContrast).toBe(true);
    expect(OCR_PRESET_CONFIGS.label.maxWidth).toBe(1600);

    const res = await optimizeOcrImage('data:image/jpeg;base64,abc123', { preset: 'receipt' });
    expect(res.mimeType).toBe('image/jpeg');

    const hugeFile = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(hugeFile, 'size', { value: MAX_CLIENT_OCR_BYTES + 1024 });
    await expect(optimizeOcrImage(hugeFile, { preset: 'invoice' })).rejects.toThrow(/10 ميغابايت/);
  });
});
