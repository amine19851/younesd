import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'module';
import crypto from 'crypto';
import os from 'os';
import fs from 'fs';
import path from 'path';

const { mockInteractionsCreate } = vi.hoisted(() => ({
  mockInteractionsCreate: vi.fn(),
}));

for (const basePath of [import.meta.url, path.resolve(process.cwd(), 'server/package.json')]) {
  try {
    const mod = createRequire(basePath)('@google/genai');
    if (mod?.GoogleGenAI?.prototype) {
      Object.defineProperty(mod.GoogleGenAI.prototype, 'interactions', {
        configurable: true,
        get() {
          return { create: mockInteractionsCreate };
        },
      });
    }
  } catch {
    // Package may only live in one node_modules tree depending on cwd
  }
}

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation(function () {
    return {
      interactions: {
        create: mockInteractionsCreate,
      },
    };
  }),
}));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ocr-wave1-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.GEMINI_API_KEY = 'fake-wave1-test-key';

let app;
let db;
let testServer;
let baseUrl;

const validTinyJpegBase64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]).toString('base64');

describe('OCR Wave 1 Security, SDK & Mobile Device Auth Hardening', () => {
  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;
    db = serverModule.default.db;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });
  }, 30000);

  afterAll(async () => {
    await new Promise(resolve => {
      if (testServer) testServer.close(() => resolve());
      else resolve();
    });
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockInteractionsCreate.mockResolvedValue({
      output_text: JSON.stringify({
        meta: {
          supplierName: 'مورد تجريبي',
          invoiceNumber: 'FAC-100',
          subtotal: 1200,
          totalTTC: 1200,
        },
        products: [{ productName: 'الزيت', qty: 2, buyPrice: 600, total: 1200 }],
      }),
    });
  });

  it('sanitizes 5xx errors on /api/ocr/scan-invoice without exposing internal details', async () => {
    mockInteractionsCreate.mockRejectedValue(
      Object.assign(new Error('SQLITE_SECRET_PATH: C:\\hidden\\secret.sqlite'), { status: 500 })
    );

    const res = await fetch(`${baseUrl}/api/ocr/scan-invoice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({ image: validTinyJpegBase64 }),
    });

    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.success).toBe(false);
    expect(body.details).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('SQLITE_SECRET_PATH');
    expect(JSON.stringify(body)).not.toContain('secret.sqlite');
  });

  it('rejects spoofed MIME payloads on /api/ocr/scan-invoice before calling AI', async () => {
    const htmlBase64 = Buffer.from('<svg onload="alert(1)"></svg>', 'utf8').toString('base64');
    const res = await fetch(`${baseUrl}/api/ocr/scan-invoice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({ image: `data:image/jpeg;base64,${htmlBase64}` }),
    });

    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(mockInteractionsCreate).not.toHaveBeenCalled();
  });

  it('supports paired mobile device tokens on POST /api/phone/ocr and rejects forged/cashier access', async () => {
    const rawToken = 'mobile-ocr-secret-token-123';
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    db.prepare(
      `INSERT OR REPLACE INTO mobile_devices (device_id, device_name, auth_token_hash, is_active, created_at)
       VALUES (?, ?, ?, 1, ?)`
    ).run('SCANNER-DEV-01', 'Scanner Phone', tokenHash, Math.floor(Date.now() / 1000));

    const badRes = await fetch(`${baseUrl}/api/phone/ocr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': 'SCANNER-DEV-01',
        'x-device-token': 'wrong-token',
      },
      body: JSON.stringify({ text: 'Facture test' }),
    });
    expect(badRes.status).toBe(401);

    const cashierRes = await fetch(`${baseUrl}/api/phone/ocr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'cashier',
      },
      body: JSON.stringify({ text: 'Facture test' }),
    });
    expect(cashierRes.status).toBe(403);

    const goodRes = await fetch(`${baseUrl}/api/phone/ocr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': 'SCANNER-DEV-01',
        'x-device-token': rawToken,
      },
      body: JSON.stringify({ text: 'Facture FAC-100: الزيت 2 x 600 = 1200' }),
    });
    const goodBody = await goodRes.json();
    expect(goodRes.status).toBe(200);
    expect(goodBody.success).toBe(true);
    expect(goodBody.items?.usedModel).toBeDefined();
    expect(goodBody.items?.products).toHaveLength(1);

    // Also supports base64 image upload from mobile OCR camera tab
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        meta: { supplierName: 'شركة النجاح', totalTTC: 1200 },
        products: [{ name: 'الزيت', quantity: 2, buyPrice: 600, totalCost: 1200 }],
      }),
    });
    const imgRes = await fetch(`${baseUrl}/api/phone/ocr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': 'SCANNER-DEV-01',
        'x-device-token': rawToken,
      },
      body: JSON.stringify({
        imageBase64:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        mimeType: 'image/png',
      }),
    });
    const imgBody = await imgRes.json();
    expect(imgRes.status).toBe(200);
    expect(imgBody.success).toBe(true);
    expect(imgBody.items?.products).toHaveLength(1);
  });

  it('tests Gemini connection via @google/genai interactions API in POST /api/settings/test-gemini', async () => {
    mockInteractionsCreate.mockResolvedValueOnce({ output_text: 'OK' });

    const res = await fetch(`${baseUrl}/api/settings/test-gemini`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-role': 'admin',
      },
      body: JSON.stringify({ modelName: 'gemini-4-hydrogen', apiKey: 'AIzaSyFakeTestKey' }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.message).toContain('gemini-4-hydrogen');
  });
});
