const { GoogleGenAI } = require('@google/genai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');

const DAILY_AI_QUOTA_LIMIT = 1500;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_ATTEMPT_TIMEOUT_MS = 18000;
const DEFAULT_TOTAL_BUDGET_MS = 40000;

const OFFICIAL_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-argon',
  'gemini-3.1-flash-lite',
];

const RETIRED_OR_INVALID_MODELS = new Set([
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
    err.status = 401;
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

function getGeminiTemperature(defaultTemp = 0.2) {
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

function getAiUsage() {
  const today = getAlgiersDateString();
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');
    const count =
      dateRow?.value === today ? Math.max(0, parseInt(countRow?.value || '0', 10) || 0) : 0;
    return { date: today, count, limit: DAILY_AI_QUOTA_LIMIT };
  } catch {
    return { date: today, count: 0, limit: DAILY_AI_QUOTA_LIMIT };
  }
}

function resolveQuotaDayRow() {
  const today = getAlgiersDateString();
  const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
  const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

  let currentCount = 0;
  if (dateRow?.value === today) {
    currentCount = Math.max(0, parseInt(countRow?.value || '0', 10) || 0);
  } else {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageDate',
      today
    );
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      '0'
    );
  }
  return { today, currentCount };
}

function checkAiQuota(limit = DAILY_AI_QUOTA_LIMIT) {
  const tx = db.transaction(() => {
    const { today, currentCount } = resolveQuotaDayRow();
    if (currentCount >= limit) {
      const err = new Error(
        `تم بلوغ الحد اليومي المجاني لطلبات الذكاء الاصطناعي (${limit}/${limit} طلب). يرجى المحاولة غداً.`
      );
      err.status = 429;
      err.code = 'AI_QUOTA_EXCEEDED';
      throw err;
    }
    return { date: today, count: currentCount, limit };
  });

  return tx();
}

function incrementAiUsage(limit = DAILY_AI_QUOTA_LIMIT) {
  const tx = db.transaction(() => {
    const { today, currentCount } = resolveQuotaDayRow();
    const newCount = currentCount + 1;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      newCount.toString()
    );
    return { date: today, count: newCount, limit };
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

function safeParseAiJson(rawText) {
  const cleaned = String(rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const err = new Error('تعذر تحليل مخرجات الذكاء الاصطناعي كصيغة JSON صالحة.');
    err.status = 502;
    err.code = 'AI_INVALID_JSON';
    throw err;
  }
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
  if (lower.startsWith('gemini-4-') || lower === 'gemini-3.5-flash-lite') {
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
    const params = {
      model: resolvedModel,
      input,
      store,
      ...(resolvedThinking ? { generation_config: { thinking_level: resolvedThinking } } : {}),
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

    const text = extractInteractionText(interaction);
    return { interaction, text, model: resolvedModel };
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
  mediaParts = [],
  responseSchema,
  customApiKey,
  client,
  preferredModel,
  perAttemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS,
  totalBudgetMs = DEFAULT_TOTAL_BUDGET_MS,
  signal,
  thinkingLevel,
  trackQuota = true,
  failureMessage,
}) {
  const apiKey = String(customApiKey || getGeminiApiKey() || '').trim();
  if (!apiKey && !client) {
    const error = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    error.status = 401;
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

  const minRemainingBudgetMs = Math.min(2000, Math.max(5, Math.floor(perAttemptTimeoutMs / 2)));

  for (const modelName of candidateModels) {
    if (signal?.aborted) {
      const abortErr = new Error('تم إلغاء الطلب من طرف العميل.');
      abortErr.status = 499;
      abortErr.code = 'CLIENT_ABORTED';
      throw abortErr;
    }

    const elapsedMs = Date.now() - startedAt;
    const remainingBudgetMs = totalBudgetMs - elapsedMs;
    if (remainingBudgetMs < minRemainingBudgetMs) {
      const timeoutErr = new Error('انتهت الميزانية الزمنية الإجمالية لطلب الذكاء الاصطناعي.');
      timeoutErr.status = 504;
      timeoutErr.code = 'AI_TIMEOUT';
      lastError = lastError || timeoutErr;
      break;
    }

    const attemptTimeoutMs = Math.min(perAttemptTimeoutMs, remainingBudgetMs);

    try {
      const res = await runInteractionWithTimeout({
        client: aiClient,
        model: modelName,
        input,
        responseSchema,
        timeoutMs: attemptTimeoutMs,
        signal,
        thinkingLevel,
      });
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
      const status =
        lastError.status ||
        lastError.statusCode ||
        (errMsg.toLowerCase().includes('api key') ? 401 : 400);
      const err = new Error(
        status === 401 || status === 403
          ? 'مفتاح Gemini API غير صالح أو لا يملك صلاحية الوصول.'
          : failureMessage || 'بيانات الطلب غير صالحة.'
      );
      err.status = status;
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

  if (trackQuota) {
    incrementAiUsage();
  }

  return {
    interaction: response.interaction,
    text: response.text,
    usedModel,
  };
}

module.exports = {
  DAILY_AI_QUOTA_LIMIT,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_TOTAL_BUDGET_MS,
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
  getAlgiersDateString,
  getAiUsage,
  checkAiQuota,
  incrementAiUsage,
  enforceAndTrackAiUsage,
  trackAiUsage,
  safeParseAiJson,
  extractInteractionText,
  isNonRetriableAiError,
  buildMultimodalInput,
  runInteractionWithTimeout,
  runAiWithFallback,
};
