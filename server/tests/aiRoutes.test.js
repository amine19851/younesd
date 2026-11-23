import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'module';
import os from 'os';
import fs from 'fs';
import path from 'path';

const { mockModel } = vi.hoisted(() => ({
  mockModel: {
    generateContent: vi.fn().mockResolvedValue({
      response: {
        text: () => '{"mocked": true}',
      },
    }),
  },
}));

for (const basePath of [import.meta.url, path.resolve(process.cwd(), 'server/package.json')]) {
  try {
    const mod = createRequire(basePath)('@google/generative-ai');
    if (mod?.GoogleGenerativeAI?.prototype) {
      mod.GoogleGenerativeAI.prototype.getGenerativeModel = vi.fn(() => mockModel);
    }
  } catch {
    // Package may only live in one node_modules tree depending on cwd
  }
}

// 1. Mock aiService BEFORE importing server
vi.mock('@google/generative-ai', () => {
  return {
    GoogleGenerativeAI: vi.fn().mockImplementation(function () {
      return {
        getGenerativeModel: vi.fn(() => mockModel),
      };
    }),
  };
});

vi.mock('../services/aiService.js', () => ({
  getGeminiModelName: vi.fn(() => 'gemini-1.5-flash'),
  genAI: {
    getGenerativeModel: vi.fn(() => mockModel),
  },
}));

vi.mock('../config/env.js', async importOriginal => {
  const mod = await importOriginal();
  return { ...mod, GEMINI_API_KEY: 'fake-test-key' };
});

// 2. Set Environment Variables
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ai-test-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.GEMINI_API_KEY = 'fake-gemini-test-key-for-admin-routes';

// 3. Import server and db dynamically
let app;

describe('AI Routes Hardening & Auth', () => {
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
  });

  const endpoints = [
    { method: 'POST', path: '/api/ai/generate', body: { prompt: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-invoice', body: { image: 'test' } }, // fixed body to image
    { method: 'GET', path: '/api/predictive-restock' },
    { method: 'POST', path: '/api/ocr/extract-date', body: { text: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-expense', body: { image: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-product-label', body: { image: 'test' } },
    { method: 'POST', path: '/api/ocr/scan-payment-slip', body: { image: 'test' } },
    {
      method: 'POST',
      path: '/api/ocr/save-supplier-alias',
      body: { rawSupplierName: 'test', internalSupplierId: '1' },
    },
    {
      method: 'POST',
      path: '/api/ocr/attach-document',
      body: { entityType: 'expense', entityId: '1', imageBase64: 'test' },
    },
    { method: 'GET', path: '/api/ocr/attachments/expense/1' },
    { method: 'DELETE', path: '/api/ocr/attachments/1' },
    { method: 'POST', path: '/api/voice-command', body: { audioBase64: 'test' } },
    { method: 'POST', path: '/api/products/bulk-auto-categorize', body: { products: [] } },
    { method: 'GET', path: '/api/ai/financial-insights' },
  ];

  it.each(endpoints)(
    'rejects unauthorized (cashier) requests to $method $path',
    async ({ method, path, body }) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'cashier', // Vitest test role injection
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      expect(res.status).toBe(403);
    }
  );

  it.each(endpoints)(
    'allows authorized (admin) requests to $method $path',
    async ({ method, path, body }) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-test-role': 'admin',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      // As long as it's not 401 or 403, auth worked
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    },
    30000
  );
});
