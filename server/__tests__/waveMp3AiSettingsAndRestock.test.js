import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { db } = require('../db');
const aiService = require('../services/aiService');
const aiCatalogService = require('../services/aiCatalogService');

describe('M-P3 AI Prompt Hygiene, Cache Pruning & Category Enum Guard', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM settings WHERE key = ?').run('geminiPrompt');
    db.prepare('DELETE FROM ai_prompt_cache WHERE cache_key LIKE ?').run('mp3-test:%');
  });

  it('ignores the legacy poisoned invoice-JSON default prompt inside getGeminiSystemPrompt', () => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'geminiPrompt',
      'قم بقراءة هذه الفاتورة واستخراج المنتجات والأسعار في شكل مصفوفة JSON.'
    );
    expect(aiService.getGeminiSystemPrompt()).toBe('');

    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'geminiPrompt',
      'ركز على هوامش ربح المشروبات'
    );
    expect(aiService.getGeminiSystemPrompt()).toBe('ركز على هوامش ربح المشروبات');
  });

  it('prunes stale (>7d) and invalidated ai_prompt_cache entries on write', () => {
    const oldUnix = Math.floor(Date.now() / 1000) - 10 * 86400;
    db.prepare(
      `INSERT OR REPLACE INTO ai_prompt_cache (cache_key, prompt_hash, response_json, model_used, tokens_used, status, cached_at_unix)
       VALUES (?, 'h1', '{"ok":1}', 'gemini-4-hydrogen', 10, 'نشط', ?)`
    ).run('mp3-test:stale', oldUnix);

    aiService.setCachedAiResponse({
      cacheKey: 'mp3-test:fresh',
      responseText: '{"ok":2}',
      modelUsed: 'gemini-4-hydrogen',
      tokensUsed: 15,
    });

    const staleRow = db
      .prepare('SELECT cache_key FROM ai_prompt_cache WHERE cache_key = ?')
      .get('mp3-test:stale');
    const freshRow = db
      .prepare('SELECT cache_key FROM ai_prompt_cache WHERE cache_key = ?')
      .get('mp3-test:fresh');

    expect(staleRow).toBeUndefined();
    expect(freshRow?.cache_key).toBe('mp3-test:fresh');
  });

  it('rejects hallucinated non-standard categories in aiCatalogService', async () => {
    const inserted = db
      .prepare(
        `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock, category)
         VALUES ('منتج اختبار M-P3', 'MP3-CAT-ENUM-1', 100, 150, 5, 0, '')`
      )
      .run();
    const prodId = Number(inserted.lastInsertRowid);
    try {
      const mockClient = {
        interactions: {
          create: async () => ({
            output_text: JSON.stringify([{ id: prodId, category: 'قسم_وهمي_غير_معتمد' }]),
          }),
        },
      };
      const res = await aiCatalogService.runBulkAutoCategorize({
        db,
        products: [{ id: prodId, name: 'منتج اختبار M-P3' }],
        delayMs: 0,
        client: mockClient,
        customApiKey: 'fake-key',
      });
      expect(res.categorizedCount).toBe(0);
      expect(res.failedCount).toBe(1);
    } finally {
      db.prepare('DELETE FROM products WHERE id = ?').run(prodId);
    }
  });
});
