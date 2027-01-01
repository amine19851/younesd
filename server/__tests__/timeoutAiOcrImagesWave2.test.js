import { describe, it, expect, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import express from 'express';

const {
  EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  SMART_BARCODE_ROUTE_BUDGET_MS,
  FETCH_TEMP_IMAGE_ROUTE_BUDGET_MS,
  createAiImageRouter,
  lookupOpenProductFactsByBarcode,
  fetchTextWithTimeout,
} = require('../routes/aiImageRoutes');
const { runInteractionWithTimeout } = require('../services/aiService');

describe('TIMEOUT-AI-W2: Parallel Open*Facts, Cumulative Redirect Deadline, Candidate Cap & Gemini Test Budget', () => {
  it('queries all 3 Open*Facts registries in parallel (< 650ms for 3x220ms mocks) while preserving priority order', async () => {
    const start = Date.now();
    const fetchMock = vi.fn().mockImplementation(async targetUrl => {
      if (targetUrl.includes('openfoodfacts')) {
        await new Promise(r => setTimeout(r, 220));
        return JSON.stringify({
          status: 1,
          product: { product_name_ar: 'حليب صومام', brands: 'Soummam', quantity: '1L' },
        });
      }
      if (targetUrl.includes('openbeautyfacts')) {
        await new Promise(r => setTimeout(r, 220));
        return JSON.stringify({ status: 0 });
      }
      // openproductsfacts resolves faster (40ms) but lower priority than openfoodfacts
      await new Promise(r => setTimeout(r, 40));
      return JSON.stringify({
        status: 1,
        product: { product_name: 'Generic Product Fallback' },
      });
    });

    const result = await lookupOpenProductFactsByBarcode('6130123456789', fetchMock);
    const elapsed = Date.now() - start;

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(elapsed).toBeLessThan(650);
    expect(result.found).toBe(true);
    expect(result.source).toBe('openfoodfacts');
    expect(result.name).toContain('حليب صومام');
  });

  it('enforces a single cumulative deadlineAt across HTTP 302 redirect hops instead of resetting timeoutMs per hop', async () => {
    expect(EXTERNAL_IMAGE_HTTP_TIMEOUT_MS).toBe(8000);
    expect(SMART_BARCODE_ROUTE_BUDGET_MS).toBe(14000);
    expect(FETCH_TEMP_IMAGE_ROUTE_BUDGET_MS).toBe(25000);

    const server = http.createServer((req, res) => {
      const hop = Number((req.url || '').replace('/hop/', '')) || 1;
      setTimeout(() => {
        if (hop <= 3) {
          res.writeHead(302, { Location: `/hop/${hop + 1}` });
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 95);
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      // 3 redirects * 95ms = 285ms > 180ms total budget -> MUST time out cumulatively
      const start = Date.now();
      await expect(fetchTextWithTimeout(`http://127.0.0.1:${port}/hop/1`, {}, 180)).rejects.toThrow(
        /timed out/i
      );
      expect(Date.now() - start).toBeLessThan(600);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('aborts fetchTextWithTimeout immediately when AbortSignal fires', async () => {
    const sockets = new Set();
    const hanging = http.createServer(() => {});
    hanging.on('connection', sock => {
      sockets.add(sock);
      sock.on('close', () => sockets.delete(sock));
    });
    await new Promise(resolve => hanging.listen(0, '127.0.0.1', resolve));
    const port = hanging.address().port;

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);

    try {
      const start = Date.now();
      await expect(
        fetchTextWithTimeout(`http://127.0.0.1:${port}/slow`, {}, 5000, 0, controller.signal)
      ).rejects.toThrow(/aborted/i);
      expect(Date.now() - start).toBeLessThan(1000);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise(resolve => hanging.close(resolve));
    }
  });

  it('caps /api/fetch-temp-image candidate download attempts to at most 3 results', async () => {
    const downloadSpy = vi.fn().mockRejectedValue(new Error('HTTP 403'));
    const searchSpy = vi
      .fn()
      .mockResolvedValue([
        { image: 'https://example.com/1.jpg' },
        { image: 'https://example.com/2.jpg' },
        { image: 'https://example.com/3.jpg' },
        { image: 'https://example.com/4.jpg' },
        { image: 'https://example.com/5.jpg' },
      ]);

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createAiImageRouter({
        db: { prepare: () => ({ all: () => [] }) },
        requireRole: () => (_req, _res, next) => next(),
        io: { emit: vi.fn() },
        imageSearchFn: searchSpy,
        imageDownloadFn: downloadSpy,
        barcodeLookupFn: async () => ({ found: false }),
      })
    );

    const srv = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;

    try {
      const res = await fetch(`${baseUrl}/api/fetch-temp-image?q=coffee`);
      expect(res.status).toBe(500);
      expect(downloadSpy).toHaveBeenCalledTimes(3);
    } finally {
      await new Promise(resolve => srv.close(resolve));
    }
  });

  it('configures /settings/test-gemini with thinkingLevel minimal and timeoutMs 20000 and forwards minimal thinking_level to SDK', async () => {
    const systemRoutesSrc = fs.readFileSync(
      path.resolve(__dirname, '../routes/systemRoutes.js'),
      'utf-8'
    );
    const routeStart = systemRoutesSrc.indexOf("router.post('/settings/test-gemini'");
    expect(routeStart).toBeGreaterThan(-1);
    const routeSlice = systemRoutesSrc.slice(routeStart, routeStart + 1600);
    expect(routeSlice).toContain("thinkingLevel: 'minimal'");
    expect(routeSlice).toContain('timeoutMs: 20000');

    const mockCreate = vi.fn().mockResolvedValue({ output_text: 'OK' });
    const res = await runInteractionWithTimeout({
      client: { interactions: { create: mockCreate } },
      model: 'gemini-helium',
      input: "Reply with EXACTLY the word 'OK' and nothing else.",
      thinkingLevel: 'minimal',
      timeoutMs: 20000,
    });
    expect(res.text).toBe('OK');
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-helium',
        generation_config: expect.objectContaining({ thinking_level: 'minimal' }),
      }),
      expect.any(Object)
    );
  });
});
