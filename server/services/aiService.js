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

module.exports = { genAI, getGeminiModelName };
