const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');

const DAILY_AI_QUOTA_LIMIT = 1500;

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

function getGenAI() {
  const key = getGeminiApiKey();
  if (!key) {
    const err = new Error('لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.');
    err.status = 401;
    err.code = 'AI_KEY_MISSING';
    throw err;
  }
  return new GoogleGenerativeAI(key);
}

const genAI = {
  getGenerativeModel: (...args) => getGenAI().getGenerativeModel(...args),
};

function getGeminiModelName() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel');
    if (row?.value && row.value.trim().length > 0) {
      return row.value.trim();
    }
  } catch {
    /* fallback to default model */
  }
  return 'gemini-3.8-flash';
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

module.exports = {
  DAILY_AI_QUOTA_LIMIT,
  genAI,
  getGenAI,
  getGeminiApiKey,
  getGeminiModelName,
  getGeminiTemperature,
  getAlgiersDateString,
  getAiUsage,
  checkAiQuota,
  incrementAiUsage,
  enforceAndTrackAiUsage,
  trackAiUsage,
  safeParseAiJson,
};
