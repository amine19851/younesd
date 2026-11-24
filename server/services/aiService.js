const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');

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
  return new GoogleGenerativeAI(key || 'dummy-key');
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

function trackAiUsage() {
  const today = new Date().toISOString().split('T')[0];
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

    let currentCount = 0;
    if (dateRow?.value === today) {
      currentCount = parseInt(countRow?.value || '0', 10);
    } else {
      // New day, reset counter
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageDate',
        today
      );
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        'aiUsageCount',
        '0'
      );
    }

    // Increment
    const newCount = currentCount + 1;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'aiUsageCount',
      newCount.toString()
    );
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Failed to track AI usage:', err);
    }
  }
}

module.exports = { genAI, getGenAI, getGeminiApiKey, getGeminiModelName, trackAiUsage };
