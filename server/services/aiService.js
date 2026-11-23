const { GoogleGenerativeAI } = require('@google/generative-ai');
const { GEMINI_API_KEY } = require('../config/env');
const { db } = require('../db');
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

function getGeminiModelName() {
  return (
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
    'gemini-1.5-flash'
  );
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

module.exports = { genAI, getGeminiModelName, trackAiUsage };
