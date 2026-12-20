import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const asyncStore = new Map<string, string>();
const secureStore = new Map<string, string>();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => asyncStore.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      asyncStore.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      asyncStore.delete(k);
    }),
    getAllKeys: vi.fn(async () => Array.from(asyncStore.keys())),
    multiRemove: vi.fn(async (keys: string[]) => {
      keys.forEach(k => asyncStore.delete(k));
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async (k: string) => secureStore.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => {
    secureStore.set(k, v);
  }),
  deleteItemAsync: vi.fn(async (k: string) => {
    secureStore.delete(k);
  }),
}));

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: vi.fn(async () => ({
    execAsync: vi.fn(async () => {}),
    runAsync: vi.fn(async () => ({ changes: 0, lastInsertRowId: 0 })),
    getAllAsync: vi.fn(async () => []),
    getFirstAsync: vi.fn(async () => null),
    withTransactionAsync: vi.fn(async (fn: () => Promise<void>) => fn()),
  })),
}));

import { MAX_OCR_QUEUE_ITEMS, useOcrQueueStore } from '../store/ocrQueueStore';
import { useSettingsStore } from '../store/settingsStore';
import { flushPendingOcrQueue, sendPhoneOcrInvoice } from '../services/syncService';

describe('Wave CW-4 — Offline OCR Queue, Idempotent Flush & v1.3.0 Release Bump', () => {
  beforeEach(() => {
    useOcrQueueStore.getState().clearOcrQueue();
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-cw4-test',
      deviceId: 'dev-cw4-phone',
      authError: null,
    });
    vi.restoreAllMocks();
  });

  it('enqueues offline OCR drafts up to MAX_OCR_QUEUE_ITEMS and rejects overflow cleanly', () => {
    for (let i = 0; i < MAX_OCR_QUEUE_ITEMS; i += 1) {
      const res = useOcrQueueStore.getState().enqueueOcrDraft({
        mode: 'text',
        text: `فاتورة رقم ${i + 1}`,
      });
      expect(res.ok).toBe(true);
      expect(res.item?.idempotencyKey).toBeTruthy();
    }
    expect(useOcrQueueStore.getState().pendingDrafts).toHaveLength(MAX_OCR_QUEUE_ITEMS);

    const overflow = useOcrQueueStore.getState().enqueueOcrDraft({
      mode: 'text',
      text: 'فاتورة زائدة',
    });
    expect(overflow.ok).toBe(false);
    expect(overflow.error).toContain(String(MAX_OCR_QUEUE_ITEMS));
  });

  it('sends x-idempotency-key and extracts productsPreview + draftId on successful OCR', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        draftId: 77,
        items: {
          meta: { supplierName: 'شركة النور للجملة' },
          products: [
            { name: 'حليب كونديا 1ل', quantity: 24, buyPrice: 110 },
            { name: 'سكر سيفيتال 1كغ', qty: 10, unitPrice: 90 },
          ],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await sendPhoneOcrInvoice({
      text: 'حليب 24\nسكر 10',
      idempotencyKey: 'idem-cw4-fixed-key',
    });

    expect(res.ok).toBe(true);
    expect(res.draftId).toBe(77);
    expect(res.supplierName).toBe('شركة النور للجملة');
    expect(res.productCount).toBe(2);
    expect(res.productsPreview).toEqual([
      { name: 'حليب كونديا 1ل', quantity: 24, unitPrice: 110 },
      { name: 'سكر سيفيتال 1كغ', quantity: 10, unitPrice: 90 },
    ]);

    const [, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = reqInit.headers as Record<string, string>;
    expect(headers['x-idempotency-key']).toBe('idem-cw4-fixed-key');
  });

  it('flushes queued OCR drafts sequentially and retains remaining drafts on network outage', async () => {
    useOcrQueueStore.getState().enqueueOcrDraft({
      mode: 'image',
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
      idempotencyKey: 'idem-q-1',
    });
    useOcrQueueStore.getState().enqueueOcrDraft({
      mode: 'text',
      text: 'فاتورة ثانية',
      idempotencyKey: 'idem-q-2',
    });

    let callNum = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/api/phone/ocr')) {
        callNum += 1;
        if (callNum === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              draftId: 88,
              items: { meta: { supplierName: 'مورد 1' }, products: [{ name: 'صنف 1', qty: 2 }] },
            }),
          };
        }
        return {
          ok: false,
          status: 503,
          json: async () => ({ success: false, error: 'خادم OCR مشغول مؤقتاً' }),
        };
      }
      throw new Error('unreachable');
    });
    vi.stubGlobal('fetch', fetchMock);

    const flushRes = await flushPendingOcrQueue();
    expect(flushRes.sentCount).toBe(1);
    expect(flushRes.remainingCount).toBe(1);
    expect(flushRes.lastResult?.draftId).toBe(88);

    const remaining = useOcrQueueStore.getState().pendingDrafts;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].idempotencyKey).toBe('idem-q-2');
    expect(remaining[0].lastError).toBeTruthy();
  });

  it('bumps mobile app version to 1.3.0 and Android versionCode to 5 consistently', () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8'));
    expect(appJson.expo.version).toBe('1.3.0');
    expect(appJson.expo.android.versionCode).toBe(5);
    expect(pkgJson.version).toBe('1.3.0');
  });
});
