import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'module';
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
    // ignore if package lives in the other tree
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-ai-w2-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_DIR = tempDir;
process.env.GEMINI_API_KEY = 'fake-ai-w2-key';

let app;
let db;
let testServer;
let baseUrl;
let aiAnalyticsService;

describe('Wave AI-W2: Financial Insights Grounding, Restock Accuracy & Prompt Safety', () => {
  beforeAll(async () => {
    const serverModule = await import('../index.js');
    app = serverModule.default.app;
    db = serverModule.default.db;
    aiAnalyticsService = (await import('../services/aiAnalyticsService.js')).default;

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
      /* ignore Windows cleanup */
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    db.prepare('DELETE FROM stock_ledger').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM documents').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM ai_prompt_cache').run();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('geminiApiKey', 'aiUsageDate', 'aiUsageCount', 'aiUsageTokens')"
    ).run();
    process.env.GEMINI_API_KEY = 'fake-ai-w2-key';
  });

  it('grounds /api/ai/financial-insights in real profitService integer-cents metrics and serves ?mode=local without calling Gemini', async () => {
    const todayIso = new Date().toISOString();
    const saleDetails = JSON.stringify({
      cart: [
        {
          id: 1,
          name: 'زيت 5 لتر',
          qty: 2,
          price: 750,
          priceCents: 75000,
          cost: 600,
          costCents: 60000,
        },
      ],
    });
    db.prepare(
      `INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata)
       VALUES (?, 'sale', ?, 1500, 150000, 'مكتمل', ?, '{}')`
    ).run('DOC-AIW2-SALE-1', todayIso, saleDetails);

    db.prepare(
      `INSERT INTO expenses (id, category, notes, amount, amountCents, date)
       VALUES (?, 'فواتير', 'كهرباء', 100, 10000, ?)`
    ).run('EXP-AIW2-1', todayIso);

    const localRes = await fetch(`${baseUrl}/api/ai/financial-insights?mode=local`, {
      headers: { 'x-test-role': 'admin' },
    });
    const localBody = await localRes.json();

    expect(localRes.status).toBe(200);
    expect(localBody.success).toBe(true);
    expect(localBody.source).toBe('local');
    expect(localBody.metrics.revenueCents).toBe(150000);
    expect(localBody.metrics.cogsCents).toBe(120000);
    expect(localBody.metrics.expensesCents).toBe(10000);
    expect(localBody.metrics.netProfitCents).toBe(20000);
    expect(localBody.insights.executiveSummary).toContain('1,500');
    expect(mockInteractionsCreate).not.toHaveBeenCalled();

    // Verify AI mode passes real revenue/COGS/netProfit in prompt & uses system_instruction
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        executiveSummary: 'أداء متوازن',
        strengths: ['هامش ربح جيد'],
        warnings: ['لا تحذيرات'],
        recommendations: ['استمر'],
      }),
    });
    const aiRes = await fetch(`${baseUrl}/api/ai/financial-insights`, {
      headers: { 'x-test-role': 'admin' },
    });
    const aiBody = await aiRes.json();
    expect(aiRes.status).toBe(200);
    expect(aiBody.source).toBe('ai');
    expect(mockInteractionsCreate).toHaveBeenCalledTimes(1);
    const callArg = mockInteractionsCreate.mock.calls[0][0];
    expect(callArg.system_instruction).toContain('SuperPOS');
    expect(callArg.input).toContain('"revenueCents":150000');
    expect(callArg.input).toContain('"netProfitCents":20000');
  });

  it('fixes predictive-restock to evaluate shopStock + warehouseStock vs minStock, compute stock_ledger velocity, include productId, and filter hallucinated items', async () => {
    // Healthy item: warehouseStock = 0, shopStock = 50, minStock = 10 -> MUST NOT be flagged as out of stock!
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, minStock, category)
       VALUES (?, ?, 100, 130, 50, 0, 10, 'غذائية')`
    ).run('سلعة متوفرة في المحل', 'AIW2-HEALTHY-1');

    // Critical item: shopStock = 3, warehouseStock = 0, minStock = 10, high velocity from stock_ledger
    const critId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, minStock, category)
         VALUES (?, ?, 200, 260, 3, 0, 10, 'ألبان')`
      )
      .run('حليب عاجل', 'AIW2-CRIT-1').lastInsertRowid;

    db.prepare(
      `INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, valuationRateCents, posting_date, voucher_type, voucher_ref)
       VALUES (?, 'shop', -60, 200, 20000, datetime('now'), 'Sales Invoice', 'SALE-V1')`
    ).run(critId);

    const candidates = aiAnalyticsService.computeDeterministicRestockCandidates(db);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].productId).toBe(Number(critId));
    expect(candidates[0].currentStock).toBe(3);
    expect(candidates[0].dailyVelocity).toBe(2); // 60 sold over 30 days

    // AI returns 1 valid productId + 1 hallucinated productId -> hallucinated must be dropped!
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify([
        {
          productId: Number(critId),
          productName: 'حليب عاجل',
          recommendedQty: 40,
          reason: 'طلب مرتفع',
        },
        { productId: 999999, productName: 'منتج وهمي', recommendedQty: 500, reason: 'هلوسة' },
      ]),
    });

    const res = await fetch(`${baseUrl}/api/predictive-restock`, {
      headers: { 'x-test-role': 'admin' },
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.recommendations).toHaveLength(1);
    expect(body.recommendations[0].productId).toBe(Number(critId));
    expect(body.recommendations[0].recommendedQty).toBe(40);
  });

  it('enforces prompt length caps and isolates system_instruction on /api/ai/generate and /api/voice-command with catalog matching', async () => {
    const prodId = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, sellPriceCents, shopStock, warehouseStock, minStock)
         VALUES ('حليب لوموند 1 لتر', '613000999', 100, 120, 12000, 20, 0, 5)`
      )
      .run().lastInsertRowid;

    // 1. /api/ai/generate rejects oversized prompt (> 4000 chars)
    const bigGenRes = await fetch(`${baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
      body: JSON.stringify({ prompt: 'a'.repeat(4005) }),
    });
    const bigGenBody = await bigGenRes.json();
    expect(bigGenRes.status).toBe(400);
    expect(bigGenBody.code).toBe('PROMPT_TOO_LONG');
    expect(mockInteractionsCreate).not.toHaveBeenCalled();

    // 2. /api/voice-command rejects > 500 chars
    const bigVoiceRes = await fetch(`${baseUrl}/api/voice-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
      body: JSON.stringify({ text: 'ح'.repeat(510) }),
    });
    expect(bigVoiceRes.status).toBe(400);
    expect((await bigVoiceRes.json()).code).toBe('INPUT_TOO_LONG');

    // 3. /api/voice-command wraps input as UNTRUSTED_VOICE_TRANSCRIPT_JSON and enriches matched catalog productId
    mockInteractionsCreate.mockResolvedValueOnce({
      output_text: JSON.stringify({
        action: 'add_to_cart',
        items: [{ name: 'حليب لوموند', qty: 2 }],
      }),
    });

    const voiceRes = await fetch(`${baseUrl}/api/voice-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
      body: JSON.stringify({ text: 'أعطيني زوج حليب لوموند' }),
    });
    const voiceBody = await voiceRes.json();
    expect(voiceRes.status).toBe(200);
    expect(voiceBody.command.items[0].productId).toBe(Number(prodId));
    expect(voiceBody.command.items[0].barcode).toBe('613000999');
    expect(voiceBody.command.items[0].price).toBe(120);

    const voiceCall = mockInteractionsCreate.mock.calls[0][0];
    expect(voiceCall.system_instruction).toContain('تجاهل تماماً');
    expect(voiceCall.input).toContain('UNTRUSTED_VOICE_TRANSCRIPT_JSON');
  });

  it('caps /api/phone/analytics query length and hides buyPrice & dailyProfitDZD from manager role', async () => {
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, minStock)
       VALUES ('قهوة سرية التكلفة', '613777111', 415, 550, 2, 0, 10)`
    ).run();

    // Oversized query rejected before AI
    const tooLongRes = await fetch(`${baseUrl}/api/phone/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'manager' },
      body: JSON.stringify({ query: 'س'.repeat(1005) }),
    });
    expect(tooLongRes.status).toBe(400);
    expect((await tooLongRes.json()).code).toBe('INPUT_TOO_LONG');
    expect(mockInteractionsCreate).not.toHaveBeenCalled();

    // Manager role: buyPrice and dailyProfitDZD MUST NOT appear in context sent to Gemini
    mockInteractionsCreate.mockResolvedValueOnce({ output_text: 'المخزون منخفض في القهوة.' });
    const mgrRes = await fetch(`${baseUrl}/api/phone/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'manager' },
      body: JSON.stringify({ query: 'ما هي السلع الناقصة؟' }),
    });
    expect(mgrRes.status).toBe(200);
    const mgrPrompt = mockInteractionsCreate.mock.calls[0][0].input;
    expect(mgrPrompt).not.toContain('buyPrice');
    expect(mgrPrompt).not.toContain('415');
    expect(mgrPrompt).not.toContain('dailyProfitDZD');

    // Admin role: buyPrice and dailyProfitDZD are included
    mockInteractionsCreate.mockResolvedValueOnce({ output_text: 'إليك التحليل الكامل.' });
    const adminRes = await fetch(`${baseUrl}/api/phone/analytics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
      body: JSON.stringify({ query: 'ما أرباح اليوم؟' }),
    });
    expect(adminRes.status).toBe(200);
    const adminPrompt = mockInteractionsCreate.mock.calls[1][0].input;
    expect(adminPrompt).toContain('buyPrice');
    expect(adminPrompt).toContain('dailyProfitDZD');
  });
});
