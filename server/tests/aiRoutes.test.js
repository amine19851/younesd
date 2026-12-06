import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'module';
import os from 'os';
import fs from 'fs';
import path from 'path';

const { mockInteractionsCreate } = vi.hoisted(() => ({
  mockInteractionsCreate: vi.fn().mockResolvedValue({
    output_text: '{"mocked": true}',
  }),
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

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: vi.fn().mockImplementation(function () {
      return {
        interactions: {
          create: mockInteractionsCreate,
        },
      };
    }),
  };
});

vi.mock('../config/env.js', async importOriginal => {
  const mod = await importOriginal();
  return { ...mod, GEMINI_API_KEY: 'fake-test-key' };
});

// Set Environment Variables
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ai-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.GEMINI_API_KEY = 'fake-gemini-test-key-for-admin-routes';

let app;
const validTinyJpegBase64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]).toString('base64');

describe('AI Routes Hardening, SDK Migration & Auth', () => {
  let testServer;
  let port;
  let baseUrl;

  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;

    await new Promise(resolve => {
      testServer = app.listen(0, '127.0.0.1', () => {
        port = testServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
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
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors on Windows
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockInteractionsCreate.mockResolvedValue({
      output_text: JSON.stringify({
        meta: { supplierName: '', invoiceNumber: '', subtotal: 0, totalTTC: 0 },
        products: [],
      }),
    });
  });

  const endpoints = [
    { method: 'POST', path: '/api/ai/generate', body: { prompt: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-invoice', body: { image: validTinyJpegBase64 } },
    { method: 'GET', path: '/api/predictive-restock' },
    { method: 'POST', path: '/api/ocr/extract-date', body: { image: validTinyJpegBase64 } },
    { method: 'POST', path: '/api/ocr/scan-expense', body: { image: validTinyJpegBase64 } },
    { method: 'POST', path: '/api/ocr/scan-product-label', body: { image: validTinyJpegBase64 } },
    { method: 'POST', path: '/api/ocr/scan-payment-slip', body: { image: validTinyJpegBase64 } },
    {
      method: 'POST',
      path: '/api/ocr/save-supplier-alias',
      body: { rawSupplierName: 'test', internalSupplierId: '1' },
    },
    {
      method: 'POST',
      path: '/api/ocr/attach-document',
      body: { entityType: 'expense', entityId: '1', imageBase64: validTinyJpegBase64 },
    },
    { method: 'GET', path: '/api/ocr/attachments/expense/1' },
    { method: 'DELETE', path: '/api/ocr/attachments/1' },
    { method: 'POST', path: '/api/voice-command', body: { text: 'أعطيني سكر' } },
    { method: 'POST', path: '/api/products/bulk-auto-categorize', body: { products: [] } },
    { method: 'GET', path: '/api/ai/financial-insights' },
  ];

  it.each(endpoints)(
    'rejects unauthorized (cashier) requests to $method $path',
    async ({ method, path: endpointPath, body }) => {
      const res = await fetch(`${baseUrl}${endpointPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      expect(res.status).toBe(403);
    }
  );

  it.each(endpoints)(
    'allows authorized (admin) requests to $method $path',
    async ({ method, path: endpointPath, body }) => {
      const res = await fetch(`${baseUrl}${endpointPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'admin',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    },
    30000
  );
});
