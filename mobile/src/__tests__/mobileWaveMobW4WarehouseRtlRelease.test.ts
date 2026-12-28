import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const memStorage = new Map<string, string>();
const secureStoreVault = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memStorage.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      memStorage.delete(key);
    }),
    clear: vi.fn(async () => {
      memStorage.clear();
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  isAvailableAsync: vi.fn(async () => true),
  getItemAsync: vi.fn(async (key: string) => secureStoreVault.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, val: string) => {
    secureStoreVault.set(key, val);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreVault.delete(key);
  }),
}));

import { useSettingsStore } from '../store/settingsStore';
import { sendPhoneOcrInvoice } from '../services/syncService';

const repoRoot = path.resolve(__dirname, '../../..');
const mobileRoot = path.resolve(__dirname, '../..');

describe('Wave MOB-W4 — Warehouse Pro, Multi-Page OCR, RTL, Signed APK & v1.4.0 (vc9)', () => {
  beforeEach(() => {
    memStorage.clear();
    secureStoreVault.clear();
    vi.restoreAllMocks();
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-mobw4',
      deviceId: 'dev-mobw4',
      skippedOnboarding: false,
      authError: null,
      epochMismatch: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('1. Bumps mobile version cleanly to 1.4.1 (Android versionCode 10)', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe('1.4.1');
    expect(appJson.expo.android.versionCode).toBe(10);
    expect(pkgJson.version).toBe('1.4.1');
  });

  it('2. mobile-build.yml runs tests + mobile-audit-gate, enforces signed APK with apksigner verify, and never ships unsigned APK', () => {
    const wf = fs.readFileSync(path.join(repoRoot, '.github/workflows/mobile-build.yml'), 'utf8');
    expect(wf).toContain('npm test');
    expect(wf).toContain('node scripts/mobile-audit-gate.mjs');
    expect(wf).toContain('zipalign');
    expect(wf).toContain('apksigner');
    expect(wf).toContain('verify --verbose ../YounesPOS.apk');
    expect(wf).not.toContain('cp app/build/outputs/apk/release/app-release-unsigned.apk ../YounesPOS.apk');
  });

  it('3. sendPhoneOcrInvoice sends multi-page images[] array and parses duplicateInvoiceWarning, itemsSumMismatch & matchType', async () => {
    let sentBody: Record<string, unknown> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            draftId: 505,
            items: {
              meta: {
                supplierName: 'مورد الجملة السريع',
                duplicateInvoiceWarning: 'تنبيه تكرار: توجد فاتورة بنفس الرقم',
                itemsSumMismatch: true,
              },
              products: [
                { productName: 'زيت 5 لتر', qty: 10, buyPrice: 600, matchType: 'exact' },
                { productName: 'صنف جديد', qty: 4, buyPrice: 250, matchType: 'new' },
              ],
            },
          }),
        };
      })
    );

    const res = await sendPhoneOcrInvoice({
      images: [
        { image: 'PAGE_1_BASE64', mimeType: 'image/jpeg' },
        { image: 'PAGE_2_BASE64', mimeType: 'image/jpeg' },
      ],
    });

    expect(Array.isArray(sentBody.images)).toBe(true);
    expect((sentBody.images as unknown[]).length).toBe(2);
    expect(res.ok).toBe(true);
    expect(res.draftId).toBe(505);
    expect(res.duplicateInvoiceWarning).toContain('تكرار');
    expect(res.itemsSumMismatch).toBe(true);
    expect(res.productsPreview?.[0]?.matchType).toBe('exact');
    expect(res.productsPreview?.[1]?.matchType).toBe('new');
  });

  it('4. Persists skippedOnboarding in settingsStore and matches office status by event_id first in review.tsx', () => {
    useSettingsStore.getState().setSkippedOnboarding(true);
    expect(useSettingsStore.getState().skippedOnboarding).toBe(true);

    const reviewSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/review.tsx'), 'utf8');
    expect(reviewSrc).toContain('countStatusByEventId');
    expect(reviewSrc).toContain('selectedSessionFilter');
    expect(reviewSrc).toContain('تنظيف القراءات المتزامنة');
  });

  it('5. Enforces RTL forceRTL + writingDirection, Warehouse multi-item transfer cart, dead-letter UI, and 1600px OCR compression', () => {
    const layoutSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/_layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('I18nManager.forceRTL(true)');

    const textSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/AppText.tsx'), 'utf8');
    expect(textSrc).toContain('writingDirection');

    const ocrSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/ocr.tsx'), 'utf8');
    expect(ocrSrc).toContain('width: 1600');
    expect(ocrSrc).toContain('compress: 0.78');
    expect(ocrSrc).toContain('MAX_OCR_CAPTURE_PAGES');
    expect(ocrSrc).toContain('confirmDiscardQueueDraft');

    const whSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/warehouse.tsx'), 'utf8');
    expect(whSrc).toContain('transferLines');
    expect(whSrc).toContain('deadLetterEvents');
    expect(whSrc).toContain('lockBatchExpiry');
  });
});
