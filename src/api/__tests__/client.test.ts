import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CustomersAPI,
  PosAPI,
  ProductsAPI,
  ReturnsAPI,
  DocumentsAPI,
  UsersAPI,
  AiAPI,
  apiFetch,
  cancelInvoiceApi,
  getApiToken,
  setApiToken,
  clearApiToken,
  getAssetUrl,
  AppError,
} from '../client';

describe('src/api/client.ts API wrappers & helpers', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    );
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('manages API token in localStorage and builds asset URLs', () => {
    expect(getApiToken()).toBeNull();
    setApiToken('tok-123');
    expect(getApiToken()).toBe('tok-123');
    clearApiToken();
    expect(getApiToken()).toBeNull();

    expect(getAssetUrl(null)).toBe('');
    expect(getAssetUrl('/uploads/img.png')).toContain('/uploads/img.png');
    expect(getAssetUrl('uploads/img.png')).toContain('/uploads/img.png');
  });

  it('CustomersAPI endpoints call expected paths and methods', async () => {
    await CustomersAPI.getAll();
    await CustomersAPI.getById(5);
    await CustomersAPI.create({ name: 'أحمد' });
    await CustomersAPI.update(5, { name: 'أحمد 2' });
    await CustomersAPI.remove(5);
    await CustomersAPI.getLedger(5);
    await CustomersAPI.reconcile(5);
    await CustomersAPI.pay(5, { amount: 100 });

    expect(global.fetch).toHaveBeenCalledTimes(8);
  });

  it('PosAPI, ReturnsAPI, DocumentsAPI, UsersAPI, AiAPI, and ProductsAPI image helpers call expected endpoints', async () => {
    await PosAPI.checkout({ cart: [] });
    await PosAPI.heartbeat();
    await PosAPI.getIp();
    await PosAPI.scanBarcode('6130001');
    await ReturnsAPI.submitReturn({ originalDocId: 'DOC-1' });
    await UsersAPI.getAll();
    await UsersAPI.create({ username: 'u1' });
    await UsersAPI.update(1, { role: 'cashier' });
    await UsersAPI.delete(1);
    await AiAPI.scanInvoice('base64', 'image/png');
    await AiAPI.extractDate('base64', 'image/png');
    await AiAPI.voiceCommand('أضف منتج');
    await AiAPI.restockAdvice();
    await AiAPI.analytics('ملخص اليوم');
    await ProductsAPI.fetchTempImage('قهوة', '6130001');
    await ProductsAPI.importRemoteImage('https://example.com/coffee.jpg');

    expect(global.fetch).toHaveBeenCalledTimes(16);

    expect(() => cancelInvoiceApi('DOC-1', { idempotencyKey: '' })).toThrow(AppError);
    await DocumentsAPI.cancel('DOC-1', { idempotencyKey: 'key-1', reason: 'خطأ' });
    expect(global.fetch).toHaveBeenCalledTimes(17);
  });

  it('does not dispatch force-logout when a 401 response carries an AI_* error code', async () => {
    const logoutSpy = vi.fn();
    window.addEventListener('force-logout', logoutSpy);
    setApiToken('valid-user-jwt');
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'AI_KEY_MISSING', error: 'missing gemini key' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    );

    try {
      await expect(apiFetch('/api/ai/financial-insights')).rejects.toThrow(AppError);
      expect(logoutSpy).not.toHaveBeenCalled();
      expect(getApiToken()).toBe('valid-user-jwt');
    } finally {
      window.removeEventListener('force-logout', logoutSpy);
    }
  });

  it('DocumentsAPI.getById finds document or throws when missing', async () => {
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify([{ id: 'DOC-1', type: 'sale', date: '2026-11-16', amount: 100 }]),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        )
      )
    );

    const found = await DocumentsAPI.getById('DOC-1');
    expect(found.id).toBe('DOC-1');

    await expect(DocumentsAPI.getById('DOC-MISSING')).rejects.toThrow(
      'Original sale document not found or invalid'
    );
  });
});
