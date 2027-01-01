const crypto = require('crypto');
const { GoogleGenAI } = require('@google/genai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');

const DAILY_AI_QUOTA_LIMIT = 1500;
const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const DEFAULT_ATTEMPT_TIMEOUT_MS = 18000;
const DEFAULT_TOTAL_BUDGET_MS = 40000;

const AI_TASK_PROFILES = Object.freeze({
  interactive: Object.freeze({ perAttemptTimeoutMs: 18000, totalBudgetMs: 35000 }),
  ocr_single: Object.freeze({ perAttemptTimeoutMs: 30000, totalBudgetMs: 60000 }),
  ocr_multipage: Object.freeze({ perAttemptTimeoutMs: 45000, totalBudgetMs: 80000 }),
  analytics: Object.freeze({ perAttemptTimeoutMs: 25000, totalBudgetMs: 50000 }),
  catalog: Object.freeze({ perAttemptTimeoutMs: 30000, totalBudgetMs: 60000 }),
});

const OFFICIAL_FALLBACK_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.1-flash-lite',
];

const RETIRED_OR_INVALID_MODELS = new Set([
  'gemini-4-argon',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro-vision',
]);

function getAlgiersDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Algiers',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getGeminiApiKey() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey');
    if (row && row.value && row.value.trim().length > 0) {
      return row.value.trim();
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Failed to read geminiApiKey from settings:', err);
    }
  }
  return GEMINI_API_KEY || process.env.GEMINI_API_KEY || '';
}

function createGeminiClient(customApiKey) {
  const key = String(customApiKey || getGeminiApiKey() || '').trim();
  if (!key) {
    const err = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    err.status = 503;
    err.code = 'AI_KEY_MISSING';
    throw err;
  }
  return new GoogleGenAI({ apiKey: key });
}

function getGenAI() {
  return createGeminiClient();
}

const genAI = {
  get interactions() {
    return getGenAI().interactions;
  },
  get models() {
    return getGenAI().models;
  },
};

function isRetiredOrInvalidModel(modelName) {
  const candidate = String(modelName || '')
    .trim()
    .toLowerCase();
  if (!candidate) return true;
  if (RETIRED_OR_INVALID_MODELS.has(candidate)) return true;
  if (candidate.includes('preview') || candidate.includes('latest')) return true;
  if (candidate.startsWith('gemini-1.') || candidate.startsWith('gemini-2.')) return true;
  return false;
}

function resolveActiveGeminiModel(candidate) {
  const raw = String(candidate || '').trim();
  if (!raw) return DEFAULT_GEMINI_MODEL;
  const lower = raw.toLowerCase();
  if (lower === 'gemini-4-argon') {
    return 'gemini-4-carbon';
  }
  if (lower === 'gemini-2.5-flash-lite' || lower === 'gemini-2.0-flash-lite') {
    return 'gemini-3.5-flash-lite';
  }
  if (isRetiredOrInvalidModel(lower)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return raw;
}

function getGeminiModelName() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel');
    if (row?.value && row.value.trim().length > 0) {
      return resolveActiveGeminiModel(row.value.trim());
    }
  } catch {
    /* fallback to default model */
  }
  return DEFAULT_GEMINI_MODEL;
}

function getValidFallbackModels(preferredModel) {
  const rawCandidate =
    preferredModel !== undefined
      ? String(preferredModel || '').trim()
      : getGeminiModelName().trim();

  const modelsList =
    rawCandidate.length > 0 && !isRetiredOrInvalidModel(rawCandidate)
      ? [rawCandidate, ...OFFICIAL_FALLBACK_MODELS]
      : [...OFFICIAL_FALLBACK_MODELS];

  return Array.from(new Set(modelsList));
}

function getGeminiTemperature(defaultTemp = undefined) {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiTemperature');
    if (row?.value !== undefined && row?.value !== null && String(row.value).trim() !== '') {
      const parsed = Number(row.value);
      if (Number.isFinite(parsed)) {
        return Math.min(2, Math.max(0, parsed));
      }
    }
  } catch {
    /* fallback to default temperature */
  }
  return defaultTemp;
}

const LEGACY_POISONED_GEMINI_PROMPT =
  'قم بقراءة هذه الفاتورة واستخراج المنتجات والأسعار في شكل مصفوفة JSON.';

function getGeminiSystemPrompt() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiPrompt');
    if (row?.value && typeof row.value === 'string') {
      const clean = row.value.trim();
      if (clean.length > 0 && clean !== LEGACY_POISONED_GEMINI_PROMPT) {
        return clean.slice(0, 2000);
      }
    }
  } catch {
    /* ignore missing prompt setting */
  }
  return '';
}

function computeAiCacheHash(parts) {
  const hash = crypto.createHash('sha256');
  const list = Array.isArray(parts) ? parts : [parts];
  for (const part of list) {
    if (Buffer.isBuffer(part)) {
      hash.update(part);
    } else if (typeof part === 'string') {
      hash.update(part);
    } else if (part !== undefined && part !== null) {
      hash.update(JSON.stringify(part));
    }
    hash.update('\x1f');
  }
  return hash.digest('hex');
}

function getCachedAiResponse(cacheKey, ttlSeconds = 1800) {
  if (!cacheKey || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return null;
  try {
    const row = db
      .prepare(
        `SELECT response_json, model_used, tokens_used, cached_at_unix
         FROM ai_prompt_cache
         WHERE cache_key = ? AND status = 'نشط'
         LIMIT 1`
      )
      .get(String(cacheKey));
    if (!row || typeof row.response_json !== 'string' || !row.response_json.trim()) {
      return null;
    }
    const nowUnix = Math.floor(Date.now() / 1000);
    const cachedAt = Number(row.cached_at_unix || 0);
    if (nowUnix - cachedAt > ttlSeconds) {
      return null;
    }
    return {
      text: row.response_json,
      usedModel: row.model_used || DEFAULT_GEMINI_MODEL,
      tokensUsed: Number(row.tokens_used || 0),
      cachedAtUnix: cachedAt,
    };
  } catch {
    return null;
  }
}

function setCachedAiResponse({ cacheKey, promptHash, responseText, modelUsed, tokensUsed = 0 }) {
  if (!cacheKey || typeof responseText !== 'string' || !responseText.trim()) return false;
  try {
    const nowUnix = Math.floor(Date.now() / 1000);
    const safeHash = String(promptHash || computeAiCacheHash([cacheKey])).slice(0, 128);
    const safeTokens = Math.max(0, Math.round(Number(tokensUsed) || 0));
    db.prepare(
      `INSERT INTO ai_prompt_cache (cache_key, prompt_hash, response_json, model_used, tokens_used, status, cached_at_unix, created_at)
       VALUES (?, ?, ?, ?, ?, 'نشط', ?, datetime('now'))
       ON CONFLICT(cache_key) DO UPDATE SET
         prompt_hash = excluded.prompt_hash,
         response_json = excluded.response_json,
         model_used = excluded.model_used,
         tokens_used = excluded.tokens_used,
         status = 'نشط',
         cached_at_unix = excluded.cached_at_unix`
    ).run(
      String(cacheKey),
      safeHash,
      responseText,
      String(modelUsed || DEFAULT_GEMINI_MODEL),
      safeTokens,
      nowUnix
    );
    // Prune stale or invalidated cache entries older than 7 days to prevent unbounded table growth
    try {
      db.prepare("DELETE FROM ai_prompt_cache WHERE status = 'ملغى' OR cached_at_unix < ?").run(
        nowUnix - 7 * 86400
      );
    } catch {
      /* non-fatal cache maintenance */
    }
    return true;
  } catch {
    return false;
  }
}

function invalidateAiCache(cacheKeyOrPrefix) {
  if (!cacheKeyOrPrefix) return 0;
  try {
    const key = String(cacheKeyOrPrefix);
    const info = key.endsWith('*')
      ? db
          .prepare("UPDATE ai_prompt_cache SET status = 'ملغى' WHERE cache_key LIKE ?")
          .run(`${key.slice(0, -1)}%`)
      : db.prepare("UPDATE ai_prompt_cache SET status = 'ملغى' WHERE cache_key = ?").run(key);
    return info.changes || 0;
  } catch {
    return 0;
  }
}

function extractInteractionTokens(interaction) {
  const total = Number(interaction?.usage?.total_tokens);
  if (Number.isFinite(total) && total > 0) {
    return Math.round(total);
  }
  const inputTokens = Number(interaction?.usage?.total_input_tokens || 0);
  const outputTokens = Number(interaction?.usage?.total_output_tokens || 0);
  const sum = inputTokens + outputTokens;
  return Number.isFinite(sum) && sum > 0 ? Math.round(sum) : 0;
}

function getAiUsage() {
  const today = getAlgiersDateString();
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');
    const tokensRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageTokens');
    const isToday = dateRow?.value === today;
    const count = isToday ? Math.max(0, parseInt(countRow?.value || '0', 10) || 0) : 0;
    const tokensUsed = isToday ? Math.max(0, parseInt(tokensRow?.value || '0', 10) || 0) : 0;
    return { date: today, count, limit: DAILY_AI_QUOTA_LIMIT, tokensUsed };
  } catch {
    return { date: today, count: 0, limit: DAILY_AI_QUOTA_LIMIT, tokensUsed: 0 };
  }
}

function resolveQuotaDayRow() {
  const today = getAlgiersDateString();
  const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
  const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');
  const tokensRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageTokens');

  let currentCount = 0;
  let currentTokens = 0;
  if (dateRow?.value === today) {
    currentCount = Math.max(0, parseInt(countRow?.value || '0', 10) || 0);
    currentTokens = Math.max(0, parseInt(tokensRow?.value || '0', 10) || 0);
  } else {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageDate',
      today
    );
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      '0'
    );
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageTokens',
      '0'
    );
  }
  return { today, currentCount, currentTokens };
}

function checkAiQuota(limit = DAILY_AI_QUOTA_LIMIT) {
  const tx = db.transaction(() => {
    const { today, currentCount, currentTokens } = resolveQuotaDayRow();
    if (currentCount >= limit) {
      const err = new Error(
        `تم بلوغ الحد اليومي المجاني لطلبات الذكاء الاصطناعي (${limit}/${limit} طلب). يرجى المحاولة غداً.`
      );
      err.status = 429;
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    return { date: today, count: currentCount, limit, tokensUsed: currentTokens };
  });

  return tx();
}

function incrementAiUsage(limit = DAILY_AI_QUOTA_LIMIT, tokensDelta = 0) {
  const safeTokensDelta = Math.max(0, Math.round(Number(tokensDelta) || 0));
  const tx = db.transaction(() => {
    const { today, currentCount, currentTokens } = resolveQuotaDayRow();
    const newCount = currentCount + 1;
    const newTokens = currentTokens + safeTokensDelta;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      newCount.toString()
    );
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageTokens',
      newTokens.toString()
    );
    return { date: today, count: newCount, limit, tokensUsed: newTokens };
  });

  return tx();
}

function enforceAndTrackAiUsage(limit = DAILY_AI_QUOTA_LIMIT) {
  const tx = db.transaction(() => {
    checkAiQuota(limit);
    return incrementAiUsage(limit);
  });

  return tx();
}

function trackAiUsage() {
  return enforceAndTrackAiUsage();
}

function extractBalancedJsonCandidate(text) {
  const str = String(text || '');
  const firstObj = str.indexOf('{');
  const firstArr = str.indexOf('[');
  let start = -1;
  if (firstObj >= 0 && firstArr >= 0) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start < 0) return '';

  const openChar = str[start];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return str.slice(start, i + 1);
      }
    }
  }
  return '';
}

function safeParseAiJson(rawText) {
  const cleaned = String(rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  if (!cleaned) {
    const err = new Error('تعذر تحليل مخرجات الذكاء الاصطناعي كصيغة JSON صالحة.');
    err.status = 502;
    err.code = 'AI_INVALID_JSON';
    throw err;
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const extracted = extractBalancedJsonCandidate(cleaned);
    if (extracted) {
      try {
        return JSON.parse(extracted);
      } catch {
        /* fall through to structured error */
      }
    }
    const err = new Error('تعذر تحليل مخرجات الذكاء الاصطناعي كصيغة JSON صالحة.');
    err.status = 502;
    err.code = 'AI_INVALID_JSON';
    throw err;
  }
}

function validateParsedAiSchema(parsed, responseSchema) {
  if (!responseSchema || typeof responseSchema !== 'object') return true;
  if (responseSchema.type === 'array') {
    if (!Array.isArray(parsed)) {
      const err = new Error('مخرجات الذكاء الاصطناعي لا تطابق مخطط المصفوفة المتوقع.');
      err.status = 502;
      err.code = 'AI_INVALID_JSON';
      throw err;
    }
    return true;
  }
  if (responseSchema.type === 'object') {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('مخرجات الذكاء الاصطناعي لا تطابق مخطط الكائن المتوقع.');
      err.status = 502;
      err.code = 'AI_INVALID_JSON';
      throw err;
    }
    const requiredKeys = Array.isArray(responseSchema.required) ? responseSchema.required : [];
    for (const key of requiredKeys) {
      if (parsed[key] === undefined) {
        const err = new Error(`مخرجات الذكاء الاصطناعي ناقصة للحقل المطلوب (${key}).`);
        err.status = 502;
        err.code = 'AI_INVALID_JSON';
        throw err;
      }
    }
  }
  return true;
}

function extractInteractionText(interaction) {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const texts = [];
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i];
      if (step?.type === 'user_input') break;
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const stepTexts = step.content
          .filter(c => c?.type === 'text' && typeof c.text === 'string')
          .map(c => c.text);
        if (stepTexts.length > 0) {
          texts.unshift(...stepTexts);
        }
      }
    }
    const joined = texts.join('').trim();
    if (joined) return joined;
  }
  if (interaction?.response && typeof interaction.response.text === 'function') {
    return String(interaction.response.text() || '').trim();
  }
  return '';
}

function getDefaultThinkingLevelForModel(modelName) {
  const lower = String(modelName || '').toLowerCase();
  if (lower === 'gemini-3.5-flash-lite' || lower === 'gemini-3.1-flash-lite') {
    return 'minimal';
  }
  if (lower === 'gemini-4-carbon') {
    return 'medium';
  }
  if (lower === 'gemini-helium' || lower.startsWith('gemini-4-')) {
    return 'low';
  }
  return undefined;
}

function isNonRetriableAiError(err) {
  if (!err) return false;
  if (err.code === 'CLIENT_ABORTED' || err.name === 'APIUserAbortError') {
    return true;
  }
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || '').toLowerCase();
  if (status === 401 || status === 403) return true;
  if (
    msg.includes('api key not valid') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission denied')
  ) {
    return true;
  }
  if (
    status === 400 &&
    !msg.includes('model') &&
    !msg.includes('not found') &&
    !msg.includes('not supported')
  ) {
    return true;
  }
  return false;
}

function buildMultimodalInput(prompt, mediaParts = []) {
  if (!Array.isArray(mediaParts) || mediaParts.length === 0) {
    return String(prompt || '');
  }
  const blocks = [{ type: 'text', text: String(prompt || '') }];
  for (const media of mediaParts) {
    if (!media || !media.data) continue;
    const mime = String(media.mimeType || 'image/jpeg').toLowerCase();
    if (mime === 'application/pdf') {
      blocks.push({
        type: 'document',
        data: media.data,
        mime_type: 'application/pdf',
      });
    } else {
      blocks.push({
        type: 'image',
        data: media.data,
        mime_type: mime,
        ...(media.resolution ? { resolution: media.resolution } : {}),
      });
    }
  }
  return blocks;
}

async function runInteractionWithTimeout({
  client,
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  input,
  systemInstruction,
  includeCustomPrompt = false,
  temperature,
  responseSchema,
  timeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS,
  signal,
  thinkingLevel,
  store = false,
}) {
  if (signal?.aborted) {
    const abortErr = new Error('تم إلغاء الطلب من طرف العميل.');
    abortErr.status = 499;
    abortErr.code = 'CLIENT_ABORTED';
    throw abortErr;
  }

  const aiClient = client || createGeminiClient(apiKey);
  const resolvedModel = resolveActiveGeminiModel(model);
  const resolvedThinking =
    thinkingLevel !== undefined ? thinkingLevel : getDefaultThinkingLevelForModel(resolvedModel);
  const resolvedTemperature =
    temperature !== undefined && Number.isFinite(Number(temperature))
      ? Math.min(2, Math.max(0, Number(temperature)))
      : getGeminiTemperature(undefined);

  const customSystemPrompt = includeCustomPrompt ? getGeminiSystemPrompt() : '';
  const combinedSystemInstruction = [
    typeof systemInstruction === 'string' ? systemInstruction.trim() : '',
    customSystemPrompt,
  ]
    .filter(Boolean)
    .join('\n\n');

  const attemptController = new AbortController();
  const onExternalAbort = () => {
    const abortErr = new Error('تم إلغاء الطلب من طرف العميل.');
    abortErr.status = 499;
    abortErr.code = 'CLIENT_ABORTED';
    attemptController.abort(abortErr);
  };

  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    const timeoutErr = new Error(
      `انتهت مهلة الاتصال بالنموذج (${resolvedModel}) بعد ${timeoutMs}ms.`
    );
    timeoutErr.name = 'RequestTimeoutError';
    timeoutErr.status = 504;
    timeoutErr.code = 'AI_TIMEOUT';
    attemptController.abort(timeoutErr);
  }, timeoutMs);

  try {
    const generationConfig = {
      ...(resolvedThinking ? { thinking_level: resolvedThinking } : {}),
      ...(resolvedTemperature !== undefined ? { temperature: resolvedTemperature } : {}),
    };
    const params = {
      model: resolvedModel,
      input,
      store,
      ...(combinedSystemInstruction ? { system_instruction: combinedSystemInstruction } : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generation_config: generationConfig } : {}),
      ...(responseSchema
        ? {
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: responseSchema,
            },
          }
        : {}),
    };

    const interaction = await aiClient.interactions.create(params, {
      timeout_ms: timeoutMs,
      retries: { strategy: 'none' },
      signal: attemptController.signal,
    });

    const interactionStatus = String(interaction?.status || '').toLowerCase();
    if (
      interactionStatus &&
      ['incomplete', 'failed', 'cancelled', 'requires_continuation'].includes(interactionStatus)
    ) {
      const incompleteErr = new Error(
        `أعاد النموذج (${resolvedModel}) استجابة غير مكتملة (${interactionStatus}).`
      );
      incompleteErr.status = 502;
      incompleteErr.code = 'AI_INCOMPLETE_RESPONSE';
      throw incompleteErr;
    }

    const text = extractInteractionText(interaction);
    if (responseSchema && !text) {
      const emptyErr = new Error(`أعاد النموذج (${resolvedModel}) مخرجات فارغة.`);
      emptyErr.status = 502;
      emptyErr.code = 'AI_INCOMPLETE_RESPONSE';
      throw emptyErr;
    }
    const tokensUsed = extractInteractionTokens(interaction);
    return { interaction, text, model: resolvedModel, tokensUsed };
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('تم إلغاء الطلب من طرف العميل.');
      abortErr.status = 499;
      abortErr.code = 'CLIENT_ABORTED';
      throw abortErr;
    }
    if (
      didTimeout ||
      err?.name === 'RequestTimeoutError' ||
      err?.name === 'APIConnectionTimeoutError'
    ) {
      const timeoutErr = new Error(
        `انتهت مهلة الاتصال بالنموذج (${resolvedModel}) بعد ${timeoutMs}ms.`
      );
      timeoutErr.name = 'RequestTimeoutError';
      timeoutErr.status = 504;
      timeoutErr.code = 'AI_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function runAiWithFallback({
  prompt,
  systemInstruction,
  includeCustomPrompt = false,
  temperature,
  mediaParts = [],
  responseSchema,
  customApiKey,
  client,
  preferredModel,
  taskProfile,
  perAttemptTimeoutMs,
  totalBudgetMs,
  signal,
  thinkingLevel,
  trackQuota = true,
  cacheKey,
  cacheTtlSeconds = 1800,
  cacheBypass = false,
  failureMessage,
}) {
  const profile = (taskProfile && AI_TASK_PROFILES[taskProfile]) || null;
  const resolvedPerAttemptMs =
    perAttemptTimeoutMs ?? profile?.perAttemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const resolvedTotalBudgetMs = totalBudgetMs ?? profile?.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;

  if (cacheKey && !cacheBypass) {
    const hit = getCachedAiResponse(cacheKey, cacheTtlSeconds);
    if (hit) {
      let cacheValid = true;
      if (responseSchema) {
        try {
          const parsedHit = safeParseAiJson(hit.text);
          validateParsedAiSchema(parsedHit, responseSchema);
        } catch {
          cacheValid = false;
          invalidateAiCache(cacheKey);
        }
      }
      if (cacheValid) {
        return {
          interaction: null,
          text: hit.text,
          usedModel: hit.usedModel,
          tokensUsed: hit.tokensUsed,
          cached: true,
        };
      }
    }
  }

  const apiKey = String(customApiKey || getGeminiApiKey() || '').trim();
  if (!apiKey && !client) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 503;
    error.code = 'AI_KEY_MISSING';
    throw error;
  }

  if (trackQuota) {
    checkAiQuota();
  }

  const aiClient = client || createGeminiClient(apiKey);
  const candidateModels = getValidFallbackModels(preferredModel);
  const input = buildMultimodalInput(prompt, mediaParts);
  const startedAt = Date.now();

  let response;
  let lastError;
  let usedModel;

  const minRemainingBudgetMs = Math.min(2000, Math.max(5, Math.floor(resolvedPerAttemptMs / 2)));

  for (const modelName of candidateModels) {
    if (signal?.aborted) {
      const abortErr = new Error('تم إلغاء الطلب من طرف العميل.');
      abortErr.status = 499;
      abortErr.code = 'CLIENT_ABORTED';
      throw abortErr;
    }

    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = resolvedTotalBudgetMs - elapsedMs;
    if (remainingBudgetMs < minRemainingBudgetMs) {
      const timeoutErr = new Error('انتهت الميزانية الزمنية الإجمالية لطلب الذكاء الاصطناعي.');
      timeoutErr.status = 504;
      timeoutErr.code = 'AI_TIMEOUT';
      lastError = lastError || timeoutErr;
      break;
    }

    const attemptTimeoutMs = Math.min(resolvedPerAttemptMs, remainingBudgetMs);

    try {
      const res = await runInteractionWithTimeout({
        client: aiClient,
        model: modelName,
        input,
        systemInstruction,
        includeCustomPrompt,
        temperature,
        responseSchema,
        timeoutMs: attemptTimeoutMs,
        signal,
        thinkingLevel,
      });
      if (responseSchema) {
        const parsed = safeParseAiJson(res.text);
        validateParsedAiSchema(parsed, responseSchema);
      }
      response = res;
      usedModel = res.model || modelName;
      break;
    } catch (err) {
      lastError = err;
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`AI model ${modelName} failed:`, err?.message || err);
      }
      if (isNonRetriableAiError(err)) {
        break;
      }
    }
  }

  if (!response) {
    if (lastError?.code === 'CLIENT_ABORTED') {
      throw lastError;
    }
    if (lastError && isNonRetriableAiError(lastError)) {
      const errMsg = String(lastError.message || '');
      const rawStatus = Number(lastError.status || lastError.statusCode || 0);
      const isUpstreamKeyErr =
        rawStatus === 401 ||
        rawStatus === 403 ||
        errMsg.toLowerCase().includes('api key') ||
        errMsg.toLowerCase().includes('api_key_invalid') ||
        errMsg.toLowerCase().includes('permission denied');
      const err = new Error(
        isUpstreamKeyErr
          ? 'مفتاح Gemini API غير صالح أو لا يملك صلاحية الوصول.'
          : failureMessage || 'بيانات الطلب غير صالحة.'
      );
      err.status = isUpstreamKeyErr ? 502 : rawStatus || 400;
      if (isUpstreamKeyErr) {
        err.code = 'AI_AUTH_ERROR';
      }
      throw err;
    }
    if (lastError?.status === 504 || lastError?.code === 'AI_TIMEOUT') {
      const err = new Error('انتهت مهلة معالجة الطلب عبر الذكاء الاصطناعي. يرجى المحاولة مجدداً.');
      err.status = 504;
      err.code = 'AI_TIMEOUT';
      throw err;
    }
    const err = new Error(
      failureMessage || 'فشل الذكاء الاصطناعي في معالجة الطلب عبر جميع النماذج المتاحة.'
    );
    err.status = Number(lastError?.status || lastError?.statusCode || 502);
    if (lastError?.code) err.code = lastError.code;
    throw err;
  }

  const tokensUsed = response.tokensUsed || 0;

  if (trackQuota) {
    incrementAiUsage(DAILY_AI_QUOTA_LIMIT, tokensUsed);
  }

  if (cacheKey && response.text && response.text.trim()) {
    const promptHash = computeAiCacheHash([
      usedModel,
      systemInstruction || '',
      prompt || '',
      mediaParts.length,
    ]);
    setCachedAiResponse({
      cacheKey,
      promptHash,
      responseText: response.text,
      modelUsed: usedModel,
      tokensUsed,
    });
  }

  return {
    interaction: response.interaction,
    text: response.text,
    usedModel,
    tokensUsed,
    cached: false,
  };
}

module.exports = {
  DAILY_AI_QUOTA_LIMIT,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_TOTAL_BUDGET_MS,
  AI_TASK_PROFILES,
  OFFICIAL_FALLBACK_MODELS,
  RETIRED_OR_INVALID_MODELS,
  genAI,
  getGenAI,
  createGeminiClient,
  getGeminiApiKey,
  resolveActiveGeminiModel,
  isRetiredOrInvalidModel,
  getValidFallbackModels,
  getGeminiModelName,
  getGeminiTemperature,
  getGeminiSystemPrompt,
  computeAiCacheHash,
  getCachedAiResponse,
  setCachedAiResponse,
  invalidateAiCache,
  extractInteractionTokens,
  getAlgiersDateString,
  getAiUsage,
  checkAiQuota,
  incrementAiUsage,
  enforceAndTrackAiUsage,
  trackAiUsage,
  safeParseAiJson,
  validateParsedAiSchema,
  extractInteractionText,
  isNonRetriableAiError,
  buildMultimodalInput,
  runInteractionWithTimeout,
  runAiWithFallback,
};
