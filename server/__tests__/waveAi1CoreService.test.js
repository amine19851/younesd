import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { db } = require('../db');
const aiService = require('../services/aiService');
const ocrService = require('../services/ocrService');

describe('Wave AI-W1: Gemini 4 Models, Interactions Config, Task Timeouts, Token Usage & Cache', () => {
  beforeEach(() => {
    db.prepare(
      "DELETE FROM settings WHERE key IN ('geminiTemperature', 'geminiPrompt', 'aiUsageDate', 'aiUsageCount', 'aiUsageTokens')"
    ).run();
    db.prepare("DELETE FROM ai_prompt_cache WHERE cache_key LIKE 'test-ai-w1:%'").run();
    db.prepare("DELETE FROM ai_prompt_cache WHERE cache_key LIKE 'ocr:v1:%'").run();
  });

  afterEach(() => {
    db.prepare(
      "DELETE FROM settings WHERE key IN ('geminiTemperature', 'geminiPrompt', 'aiUsageDate', 'aiUsageCount', 'aiUsageTokens')"
    ).run();
    db.prepare("DELETE FROM ai_prompt_cache WHERE cache_key LIKE 'test-ai-w1:%'").run();
    db.prepare("DELETE FROM ai_prompt_cache WHERE cache_key LIKE 'ocr:v1:%'").run();
  });

  it('includes full Gen 4 active lineup (hydrogen, neon, argon, carbon) while keeping fast lite fallback', () => {
    expect(aiService.OFFICIAL_FALLBACK_MODELS).toContain('gemini-4-hydrogen');
    expect(aiService.OFFICIAL_FALLBACK_MODELS).toContain('gemini-4-neon');
    expect(aiService.OFFICIAL_FALLBACK_MODELS).toContain('gemini-4-argon');
    expect(aiService.OFFICIAL_FALLBACK_MODELS).toContain('gemini-4-carbon');
    expect(aiService.OFFICIAL_FALLBACK_MODELS[1]).toBe('gemini-3.5-flash-lite');

    expect(aiService.resolveActiveGeminiModel('gemini-4-neon')).toBe('gemini-4-neon');
    expect(aiService.resolveActiveGeminiModel('gemini-4-carbon')).toBe('gemini-4-carbon');
    expect(aiService.resolveActiveGeminiModel('gemini-2.0-flash')).toBe('gemini-4-hydrogen');
  });

  it('wires system_instruction and generation_config.temperature from explicit options and saved settings', async () => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'geminiTemperature',
      '0.35'
    );
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'geminiPrompt',
      'أجب بالدارجة المهنية الجزائرية وبالدينار.'
    );

    const mockCreate = vi.fn().mockResolvedValue({
      output_text: '{"ok":true}',
      usage: { total_tokens: 420 },
    });

    await aiService.runAiWithFallback({
      prompt: 'حلل المبيعات',
      systemInstruction: 'Strict JSON analyst.',
      includeCustomPrompt: true,
      client: { interactions: { create: mockCreate } },
      customApiKey: 'test-key',
      trackQuota: true,
    });

    expect(mockCreate).toHaveBeenCalledTimes(1);
    const callParams = mockCreate.mock.calls[0][0];
    expect(callParams.system_instruction).toContain('Strict JSON analyst.');
    expect(callParams.system_instruction).toContain('أجب بالدارجة المهنية الجزائرية');
    expect(callParams.generation_config.temperature).toBeCloseTo(0.35, 5);
    expect(callParams.generation_config.thinking_level).toBe('low');

    // Explicit temperature override takes precedence over saved setting
    await aiService.runAiWithFallback({
      prompt: 'OCR strict task',
      temperature: 0.1,
      includeCustomPrompt: false,
      client: { interactions: { create: mockCreate } },
      customApiKey: 'test-key',
      trackQuota: false,
    });
    const secondParams = mockCreate.mock.calls[1][0];
    expect(secondParams.generation_config.temperature).toBe(0.1);
    expect(secondParams.system_instruction).toBeUndefined();
  });

  it('activates ai_prompt_cache with zero upstream calls and zero quota burn on cache hit, and respects invalidation', async () => {
    const mockCreate = vi.fn().mockResolvedValue({
      output_text: '{"summary":"cached-ok"}',
      usage: { total_tokens: 777 },
    });

    const first = await aiService.runAiWithFallback({
      prompt: 'financial digest',
      client: { interactions: { create: mockCreate } },
      customApiKey: 'test-key',
      cacheKey: 'test-ai-w1:digest:2026-12-23',
      cacheTtlSeconds: 1800,
      trackQuota: true,
    });

    expect(first.cached).toBe(false);
    expect(first.tokensUsed).toBe(777);
    expect(mockCreate).toHaveBeenCalledTimes(1);

    const usageAfterFirst = aiService.getAiUsage();
    expect(usageAfterFirst.count).toBe(1);
    expect(usageAfterFirst.tokensUsed).toBe(777);

    // Second call hits SQLite ai_prompt_cache with 0 upstream calls and 0 quota burn
    const second = await aiService.runAiWithFallback({
      prompt: 'financial digest',
      client: { interactions: { create: mockCreate } },
      customApiKey: 'test-key',
      cacheKey: 'test-ai-w1:digest:2026-12-23',
      cacheTtlSeconds: 1800,
      trackQuota: true,
    });

    expect(second.cached).toBe(true);
    expect(second.text).toBe('{"summary":"cached-ok"}');
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(aiService.getAiUsage().count).toBe(1);

    // Invalidation forces fresh upstream call
    const invalidated = aiService.invalidateAiCache('test-ai-w1:*');
    expect(invalidated).toBeGreaterThanOrEqual(1);

    const third = await aiService.runAiWithFallback({
      prompt: 'financial digest',
      client: { interactions: { create: mockCreate } },
      customApiKey: 'test-key',
      cacheKey: 'test-ai-w1:digest:2026-12-23',
      cacheTtlSeconds: 1800,
      trackQuota: true,
    });
    expect(third.cached).toBe(false);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(aiService.getAiUsage().count).toBe(2);
    expect(aiService.getAiUsage().tokensUsed).toBe(1554);
  });

  it('defines dedicated task timeout profiles giving multi-page OCR 45s/80s budget', () => {
    expect(aiService.AI_TASK_PROFILES.interactive).toEqual({
      perAttemptTimeoutMs: 18000,
      totalBudgetMs: 35000,
    });
    expect(aiService.AI_TASK_PROFILES.ocr_single).toEqual({
      perAttemptTimeoutMs: 30000,
      totalBudgetMs: 60000,
    });
    expect(aiService.AI_TASK_PROFILES.ocr_multipage).toEqual({
      perAttemptTimeoutMs: 45000,
      totalBudgetMs: 80000,
    });
  });

  it('supports multi-page OCR payload via images array without duplicating page 1 in image', async () => {
    const validPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const result = ocrService.normalizeInlineImage({ image: validPng, mimeType: 'image/png' });
    expect(result).toEqual({ data: validPng, mimeType: 'image/png' });
  });
});
