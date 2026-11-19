const express = require('express');
const { requireRole } = require('../middleware/auth');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const url = require('url');
const dns = require('dns');
const net = require('net');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const { db } = require('../db');
const { genAI, getGeminiModelName } = require('../services/aiService');
const { upload } = require('../middleware/upload');
const { processImage } = require('../services/imageService');
const { stringSimilarity } = require('../utils/stringSimilarity');
const { GEMINI_API_KEY } = require('../config/env');
const { uploadsDir } = require('../config/paths');

// io shim so moved handlers keep calling io.emit(...) verbatim
let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

// ==========================================
// AI Usage Tracking (Free Plan: 1500/day)
// ==========================================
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
    return newCount;
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.error('Failed to track AI usage:', e);
    return 0;
  }
}

// --- AUTO FETCH IMAGES SYSTEM FROM THE WEB ---

function getHtml(targetUrl, userAgent) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': userAgent,
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    };
    https
      .get(targetUrl, options, res => {
        let data = '';
        res.on('data', chunk => (data += chunk));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

function getJson(targetUrl, userAgent) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://duckduckgo.com/',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'X-Requested-With': 'XMLHttpRequest',
      },
    };
    https
      .get(targetUrl, options, res => {
        let data = '';
        res.on('data', chunk => (data += chunk));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

async function searchDuckDuckGoImage(query) {
  const enhancedQuery = query + ' product isolated white background';
  const userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36';
  const startUrl = `https://duckduckgo.com/?q=${encodeURIComponent(enhancedQuery)}`;

  const html = await getHtml(startUrl, userAgent);
  const regex = /vqd=['"]?([^'"&]+)['"]?/;
  let match = html.match(regex);
  let vqd;
  if (!match) {
    const regex2 = /vqd\s*[:=]\s*['"]([^'"]+)['"]/;
    let match2 = html.match(regex2);
    if (!match2) {
      throw new Error('Could not extract VQD token from DuckDuckGo');
    }
    vqd = match2[1];
  } else {
    vqd = match[1];
  }

  const searchUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(enhancedQuery)}&vqd=${vqd}&f=,,,&o=json`;
  const jsonText = await getJson(searchUrl, userAgent);
  const json = JSON.parse(jsonText);
  return json.results || [];
}

const MAX_IMAGE_REDIRECTS = 3;
const MAX_IMAGE_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function isPrivateOrReservedIpv4(ip) {
  const ipv4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return true;
  const parts = ipv4Match.slice(1).map(Number);
  if (parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // Link-local / Metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    a >= 224 // Multicast / Reserved
  ) {
    return true;
  }
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.split('%')[0].toLowerCase();
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVersion === 6) {
    if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (clean.startsWith('::ffff:')) {
      const suffix = clean.slice(7);
      if (suffix.includes('.')) {
        return isPrivateOrReservedIpv4(suffix);
      }
      const hexGroups = suffix.split(':');
      if (hexGroups.length === 2) {
        const hi = parseInt(hexGroups[0], 16);
        const lo = parseInt(hexGroups[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(ipv4);
        }
      }
      return true;
    }
    const firstWord = parseInt(clean.split(':')[0] || '0', 16);
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function isSafeExternalUrl(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(fileUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const hostname = (parsed.hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!hostname) return false;
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    return false;
  }
  // Reject non-canonical numeric/hex/octal hostnames (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return false;
  }
  if (/^\d+(\.\d+){1,3}$/.test(hostname)) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false;
    const segments = hostname.split('.');
    if (segments.some(s => s.length > 1 && s.startsWith('0'))) return false;
    return !isPrivateOrReservedIpv4(hostname);
  }
  if (net.isIP(hostname) !== 0) {
    return !isPrivateOrReservedIp(hostname);
  }
  return true;
}

function ssrfSafeLookup(hostname, options, callback) {
  const opts = typeof options === 'object' && options !== null ? { ...options } : {};
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!Array.isArray(addresses) || addresses.length === 0) {
      return callback(new Error('DNS resolution returned no addresses'));
    }
    const unsafe = addresses.find(a => isPrivateOrReservedIp(a.address));
    if (unsafe) {
      return callback(new Error('Resolved IP blocked (SSRF protection)'));
    }
    if (opts.all) {
      return callback(null, addresses);
    }
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

function downloadFile(fileUrl, outputPath, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > MAX_IMAGE_REDIRECTS) {
      return reject(new Error('Too many redirects while downloading image'));
    }
    if (!isSafeExternalUrl(fileUrl)) {
      return reject(new Error('Unsafe or internal image URL blocked (SSRF protection)'));
    }

    const parsedUrl = new URL(fileUrl);
    const requester = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      lookup: ssrfSafeLookup,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36',
        Referer: `${parsedUrl.protocol}//${parsedUrl.host}`,
      },
      timeout: 10000,
    };

    const req = requester
      .get(fileUrl, options, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          const location = res.headers.location;
          res.resume();
          if (!location) {
            return reject(new Error('Redirect response missing Location header'));
          }
          let redirectUrl;
          try {
            redirectUrl = new URL(location, fileUrl).toString();
          } catch {
            return reject(new Error('Invalid redirect Location header'));
          }
          downloadFile(redirectUrl, outputPath, redirectCount + 1)
            .then(resolve)
            .catch(reject);
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Failed to download image. Status code: ${res.statusCode}`));
          return;
        }

        const contentType = res.headers['content-type'] || '';
        if (!contentType.startsWith('image/')) {
          res.resume();
          reject(new Error(`Invalid content-type: ${contentType}`));
          return;
        }

        const contentLength = parseInt(res.headers['content-length'] || '0', 10);
        if (contentLength > MAX_IMAGE_DOWNLOAD_BYTES) {
          req.destroy();
          reject(new Error('Image exceeds maximum allowed download size (5MB)'));
          return;
        }

        const fileStream = fs.createWriteStream(outputPath);
        let downloadedBytes = 0;
        let aborted = false;

        res.on('data', chunk => {
          downloadedBytes += chunk.length;
          if (downloadedBytes > MAX_IMAGE_DOWNLOAD_BYTES && !aborted) {
            aborted = true;
            req.destroy();
            fileStream.destroy();
            fs.unlink(outputPath, () => {});
            reject(new Error('Image stream exceeded maximum allowed download size (5MB)'));
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          if (aborted) return;
          fileStream.close();
          resolve();
        });

        fileStream.on('error', err => {
          if (aborted) return;
          fs.unlink(outputPath, () => {});
          reject(err);
        });
      })
      .on('error', reject);
  });
}

// ==========================================
// Route Handlers
// ==========================================

// 🔒 مسار توليد نصي عام للمساعد الذكي — يستخدم مفتاح الخادم فقط (لا مفتاح في العميل).
router.post('/ai/generate', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });
    if (!GEMINI_API_KEY)
      return res.status(401).json({ success: false, error: 'مفتاح Gemini مفقود في الخادم.' });
    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
    const result = await model.generateContent(prompt);
    res.json({ success: true, text: result.response.text().trim() });
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.error('AI generate error:', e);
    res.status(500).json({ success: false, error: 'فشل مساعد الذكاء الاصطناعي.' });
  }
});

// ==========================================
// 3. الذكاء الاصطناعي (Smart OCR) - تم التعديل
// ==========================================
router.post('/ocr/scan-invoice', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    if (!image) return res.status(400).json({ success: false, error: 'لا توجد صورة.' });

    const geminiApiKey =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
      process.env.GEMINI_API_KEY;
    const geminiModelName = getGeminiModelName();
    if (!geminiApiKey) {
      return res
        .status(401)
        .json({ success: false, error: 'لم يتم تكوين مفتاح API الخاص بـ Gemini في الإعدادات.' });
    }

    const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
    const fallbackModels = [
      geminiModelName,
      'gemini-3.5-flash',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-3-flash-preview',
      'gemini-flash-latest',
    ];

    let result;
    let lastError;
    let usedModel;

    trackAiUsage();
    const prompt = `You are an expert OCR accountant. Extract the invoice details from the image. 
Return a strict JSON object with this exact structure:
{
  "meta": {
    "supplierName": "String or empty",
    "invoiceNumber": "String or empty",
    "date": "YYYY-MM-DD or empty",
    "subtotal": Number or 0,
    "discount": Number or 0,
    "totalTTC": Number or 0
  },
  "products": [
    {
      "productName": "String",
      "qty": Number,
      "buyPrice": Number (unit price of a single item),
      "total": Number (line total = buyPrice * qty)
    }
  ]
}
Return ONLY valid JSON. Nothing else.`;
    const imagePart = { inlineData: { data: image, mimeType: mimeType || 'image/jpeg' } };

    for (const m of fallbackModels) {
      try {
        const model = dynamicGenAI.getGenerativeModel({
          model: m,
          generationConfig: {
            responseMimeType: 'application/json',
          },
        });

        result = await model.generateContent([prompt, imagePart]);
        usedModel = m;
        break;
      } catch (e) {
        lastError = e;
        console.log(`Model ${m} failed. Trying next...`);
      }
    }

    if (!result) {
      if (process.env.NODE_ENV !== 'test')
        console.error('All Gemini models failed. Last error:', lastError);
      return res.status(500).json({
        success: false,
        error: 'فشل الذكاء الاصطناعي في تحليل الفاتورة.',
        details: lastError?.message,
      });
    }

    let responseText = result.response.text();
    let parsedData;
    try {
      parsedData = JSON.parse(responseText);
    } catch {
      return res.json({ success: false, needsManualReview: true, rawText: responseText });
    }

    // ERPNext-Style Intelligent Matcher & Validation Engine
    const getProductExact = db.prepare(
      'SELECT id, name, buyPrice, sellPrice FROM products WHERE name = ? COLLATE NOCASE LIMIT 1'
    );
    const getProductAlias = db.prepare(
      'SELECT p.id, p.name, p.buyPrice, p.sellPrice FROM item_aliases a JOIN products p ON a.internal_product_id = p.id WHERE a.supplier_item_name = ? COLLATE NOCASE LIMIT 1'
    );
    const getProductFuzzy = db.prepare(
      'SELECT id, name, buyPrice, sellPrice FROM products WHERE name LIKE ? LIMIT 1'
    );

    let totalCalculatedItems = 0;

    const enrichedItems = (parsedData.products || []).map(item => {
      try {
        const qty = Number(item.qty) || 0;
        const buyPrice = Number(item.buyPrice) || 0;
        const calculatedTotal = Number((qty * buyPrice).toFixed(2));
        const isMathCorrected = Math.abs(Number(item.total || 0) - calculatedTotal) > 0.001;
        item.total = calculatedTotal;

        totalCalculatedItems += calculatedTotal;

        // 1. Try Exact Alias Match first (100% confidence)
        const aliasMatch = getProductAlias.get(item.productName);
        if (aliasMatch) {
          const priceIncreased = buyPrice > aliasMatch.buyPrice;
          return {
            ...item,
            internalId: aliasMatch.id,
            internalName: aliasMatch.name,
            matchType: 'alias', // 🟢 Green
            isMathCorrected,
            priceIncreased,
            oldPrice: aliasMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : aliasMatch.sellPrice,
            isNew: false,
          };
        }

        // 2. Try Exact Name Match (100% confidence)
        const exactMatch = getProductExact.get(item.productName);
        if (exactMatch) {
          const priceIncreased = buyPrice > exactMatch.buyPrice;
          return {
            ...item,
            internalId: exactMatch.id,
            internalName: exactMatch.name,
            matchType: 'exact', // 🟢 Green
            isMathCorrected,
            priceIncreased,
            oldPrice: exactMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : exactMatch.sellPrice,
            isNew: false,
          };
        }

        // 3. Try Fuzzy Match (Yellow confidence)
        const words = item.productName.split(' ');
        const searchPattern = words.length > 1 ? `%${words[0]} ${words[1]}%` : `%${words[0]}%`;
        const fuzzyMatch = getProductFuzzy.get(searchPattern);

        if (fuzzyMatch) {
          const priceIncreased = buyPrice > fuzzyMatch.buyPrice;
          return {
            ...item,
            internalId: fuzzyMatch.id,
            internalName: fuzzyMatch.name,
            matchType: 'fuzzy', // 🟡 Yellow
            isMathCorrected,
            priceIncreased,
            oldPrice: fuzzyMatch.buyPrice,
            suggestedRetailPrice: priceIncreased
              ? Math.ceil(buyPrice * 1.25)
              : fuzzyMatch.sellPrice,
            isNew: false,
          };
        }
      } catch (e) {
        if (process.env.NODE_ENV !== 'test') console.error('Enrichment error for item:', item, e);
      }

      // 4. No Match (Red confidence)
      return {
        ...item,
        matchType: 'new', // 🔴 Red
        isMathCorrected: item.isMathCorrected || false,
        priceIncreased: false,
        suggestedRetailPrice: Math.ceil((Number(item.buyPrice) || 0) * 1.25),
        isNew: true,
      };
    });

    // Tax Engine & Document Math Validation
    const meta = parsedData.meta || {};
    const metaSubtotal = Number(meta.subtotal) || 0;
    const metaDiscount = Number(meta.discount) || 0;
    const metaTotalTTC = Number(meta.totalTTC) || 0;

    // Check if sum of items matches the subtotal provided by AI
    const itemsSumMismatch = Math.abs(totalCalculatedItems - metaSubtotal) > 1.0;

    // Compute derived total to check if it matches the document's TTC
    const expectedTTC = totalCalculatedItems - metaDiscount; // Simplified tax logic assuming tax is not explicitly provided, adjust as needed based on your real logic
    const totalMismatch = Math.abs(expectedTTC - metaTotalTTC) > 1.0;

    res.json({
      success: true,
      meta: {
        ...meta,
        itemsSumMismatch,
        totalMismatch,
        totalCalculatedItems,
      },
      products: enrichedItems,
      status: 'draft',
      usedModel,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('OCR Error:', error);
    let errorMessage = 'فشل الذكاء الاصطناعي في تحليل الفاتورة.';
    if (
      error.status === 429 ||
      (error.message && error.message.includes('429')) ||
      (error.message && error.message.includes('Rate Limit')) ||
      (error.message && error.message.includes('Quota'))
    ) {
      errorMessage =
        'تم تجاوز الحد المسموح للاستخدام المجاني (Rate Limit). سيتم الانتقال للبديل المحلي.';
      return res.status(429).json({ success: false, error: errorMessage, code: 'RATE_LIMIT' });
    } else if (error.message && error.message.includes('API key not valid')) {
      errorMessage = 'مفتاح API غير صالح. يرجى التحقق من الإعدادات.';
    }
    res.status(500).json({ success: false, error: errorMessage });
  }
});

router.post('/ocr/save-alias', requireRole('admin', 'manager'), (req, res) => {
  const { supplierItemName, internalProductId } = req.body;
  if (!supplierItemName || !internalProductId) {
    return res.status(400).json({ success: false, error: 'Missing parameters' });
  }

  try {
    const insertAlias = db.prepare(
      'INSERT OR IGNORE INTO item_aliases (supplier_item_name, internal_product_id) VALUES (?, ?)'
    );
    insertAlias.run(supplierItemName, internalProductId);
    res.json({ success: true });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('Save Alias Error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Phase 2.3: Predictive Restocking Engine
router.get('/predictive-restock', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const products = db.prepare('SELECT name, warehouseStock, salesHistory FROM products').all();
    const data = products.map(p => ({
      n: p.name,
      s: p.warehouseStock,
      h: JSON.parse(p.salesHistory || '[]').slice(-7), // Last 7 days only
    }));

    const geminiModelName = getGeminiModelName();
    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              productName: { type: 'string' },
              recommendedQty: { type: 'number' },
              reason: { type: 'string' },
            },
            required: ['productName', 'recommendedQty', 'reason'],
          },
        },
      },
    });
    trackAiUsage();
    const prompt = `Analyze this supermarket inventory data. 'n' is name, 's' is current stock, 'h' is an array of daily sales for the last 7 days. Generate a Smart Purchase Order JSON array: [{"productName": "...", "recommendedQty": 100, "reason": "High sales velocity, low stock"}]. Only include items that urgently need restocking. Data: ${JSON.stringify(data)}`;

    const result = await model.generateContent(prompt);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, recommendations: JSON.parse(jsonStr) });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test')
      console.error('AI Restock Error, falling back to deterministic:', err);
    try {
      const allProducts = db
        .prepare('SELECT name, warehouseStock, shopStock, minStock, salesHistory FROM products')
        .all();
      const fallback = allProducts
        .filter(p => p.shopStock + p.warehouseStock <= (p.minStock || 0))
        .map(p => {
          let h = [];
          try {
            h = JSON.parse(p.salesHistory || '[]');
          } catch {
            /* ignore */
          }
          const totalStock = p.shopStock + p.warehouseStock;
          const avgD = h.length > 0 ? h.reduce((a, b) => a + (b.qty || 0), 0) / h.length : 1;
          const recQty = Math.max(10, Math.round(avgD * 15 - totalStock + (p.minStock || 0)));
          return {
            productName: p.name,
            recommendedQty: recQty,
            reason: 'Fallback: Low stock threshold reached',
          };
        });
      res.json({ success: true, recommendations: fallback });
    } catch {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

// Phase 2.4: Anti-Scrap Engine (Expiry Tracking)
router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { image, mimeType } = req.body;
    const geminiModelName = getGeminiModelName();
    const model = genAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });

    trackAiUsage();
    const prompt = `Extract the expiry date (Date d'expiration / EXP) from this product image. Return ONLY a JSON object: {"expiryDate": "YYYY-MM-DD"}. If not found, return {"expiryDate": null}`;
    const imagePart = { inlineData: { data: image, mimeType: mimeType || 'image/jpeg' } };

    const result = await model.generateContent([prompt, imagePart]);
    const jsonStr = result.response
      .text()
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, data: JSON.parse(jsonStr) });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ==========================================
// 🚀 Feature 1: Voice-Activated POS (AI Cashier)
// ==========================================
router.post('/voice-command', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ success: false, error: 'لا يوجد نص.' });

    const model = genAI.getGenerativeModel({
      model: 'gemini-1.5-pro',
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            meta: {
              type: 'object',
              properties: {
                supplierName: { type: 'string' },
                invoiceNumber: { type: 'string' },
                date: { type: 'string' },
                subtotal: { type: 'number' },
                discount: { type: 'number' },
                totalTTC: { type: 'number' },
              },
            },
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  productName: { type: 'string' },
                  qty: { type: 'number' },
                  buyPrice: { type: 'number' },
                  total: { type: 'number' },
                },
              },
            },
          },
        },
      },
    });

    const prompt = `أنت مساعد كاشير ذكي في سوبر ماركت جزائري. قم بتحويل هذا الأمر الصوتي إلى كائن JSON فقط.
    الأوامر الممكنة (action): 'add_to_cart', 'checkout', 'set_customer'.
    الصيغة المطلوبة: 
    {
      "action": "add_to_cart" | "checkout" | "set_customer", 
      "items": [{"name": "اسم المنتج", "qty": 2}],
      "customerName": "اسم الزبون",
      "paymentMethod": "cash" | "credit"
    }
    أمثلة: 
    - "أعطيني زوج حليب لوموند و واحد سكر" -> {"action": "add_to_cart", "items": [{"name": "حليب لوموند", "qty": 2}, {"name": "سكر", "qty": 1}]}
    - "سجلها كريدي على محمد" -> {"action": "set_customer", "customerName": "محمد", "paymentMethod": "credit"}
    - "خلص الفاتورة" -> {"action": "checkout"}
    
    الأمر الصوتي: "${text}"`;

    const result = await model.generateContent(prompt);
    let responseText = result.response.text();
    responseText = responseText
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();

    res.json({ success: true, command: JSON.parse(responseText) });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Voice Command Error:', error);
    res.status(500).json({ success: false, error: 'فشل تحليل الصوت.' });
  }
});

function cleanupUploadedFiles(files) {
  if (!Array.isArray(files)) return;
  for (const file of files) {
    if (file?.path && fs.existsSync(file.path)) {
      try {
        fs.unlinkSync(file.path);
      } catch {
        /* ignore cleanup errors */
      }
    }
  }
}

function handleBulkUploadMiddleware(req, res, next) {
  upload.array('images', 50)(req, res, err => {
    if (!err) return next();
    cleanupUploadedFiles(req.files);
    const statusCode =
      err.statusCode ||
      (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 400 : 400);
    return res.status(statusCode).json({
      success: false,
      code: err.code || 'INVALID_UPLOAD',
      error: err.message || 'فشل رفع الملفات.',
    });
  });
}

router.post(
  '/upload-bulk',
  requireRole('admin', 'manager'),
  handleBulkUploadMiddleware,
  async (req, res) => {
    const processedFiles = new Set();
    try {
      const files = req.files;
      if (!files || files.length === 0) {
        return res.status(400).json({ error: 'No files uploaded' });
      }

      const products = db.prepare('SELECT id, name FROM products').all();
      const productNames = products.map(p => p.name);
      const results = [];
      const matchedProductIds = [];

      for (const file of files) {
        const baseName = path.parse(file.originalname).name;
        const match = stringSimilarity.findBestMatch(baseName, productNames);

        if (match.bestMatch.rating > 0.4) {
          const matchedProduct = products.find(p => p.name === match.bestMatch.target);

          try {
            const finalPath = await processImage(file.path);
            processedFiles.add(finalPath);
            const finalFileName = path.basename(finalPath);
            const imageUrl = `/uploads/${finalFileName}`;

            db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
              imageUrl,
              matchedProduct.id
            );
            matchedProductIds.push(matchedProduct.id);

            results.push({
              file: file.originalname,
              matchedProduct: matchedProduct.name,
              rating: match.bestMatch.rating,
              status: 'success',
              imageUrl: imageUrl,
            });
          } catch (err) {
            if (file?.path && fs.existsSync(file.path)) {
              try {
                fs.unlinkSync(file.path);
              } catch {
                /* ignore cleanup error */
              }
            }
            if (process.env.NODE_ENV !== 'test')
              console.error('Error processing bulk upload image:', err);
            results.push({
              file: file.originalname,
              status: 'failed',
              error: err.message,
            });
          }
        } else {
          if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);

          results.push({
            file: file.originalname,
            status: 'unmatched',
            rating: match.bestMatch.rating,
          });
        }
      }

      if (matchedProductIds.length > 0) {
        const uniqueIds = [...new Set(matchedProductIds)];
        const placeholders = uniqueIds.map(() => '?').join(', ');
        const changedProducts = db
          .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
          .all(...uniqueIds);
        if (changedProducts.length > 0) {
          io.emit('products_delta', changedProducts);
        }
      }

      res.json({ success: true, results });
    } catch (error) {
      cleanupUploadedFiles((req.files || []).filter(f => !processedFiles.has(f.path)));
      if (process.env.NODE_ENV !== 'test') console.error('Bulk Upload Error:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

// 1. Get single temporary image URL from web
router.get('/fetch-temp-image', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) {
      return res.status(400).json({ error: 'Missing query parameter q' });
    }

    const results = await searchDuckDuckGoImage(q);
    if (results.length === 0) {
      return res.status(404).json({ error: 'No images found for this product' });
    }

    const uploadDir = uploadsDir;
    if (!fs.existsSync(uploadDir)) {
      try {
        fs.mkdirSync(uploadDir, { recursive: true });
      } catch (err) {
        console.warn(`[aiRoutes] mkdir error: ${err.message}`);
      }
    }

    let success = false;
    let localImageUrl = '';

    for (let i = 0; i < Math.min(results.length, 5); i++) {
      const imgUrl = results[i].image;
      let ext = path.extname(url.parse(imgUrl).pathname || '');
      if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
        ext = '.jpg';
      }

      const fileName = `temp-${Date.now()}-${Math.floor(Math.random() * 1000)}${ext}`;
      const filePath = path.join(uploadDir, fileName);

      try {
        await downloadFile(imgUrl, filePath);
        const finalPath = await processImage(filePath);
        localImageUrl = `/uploads/${path.basename(finalPath)}`;
        success = true;
        break;
      } catch (err) {
        console.warn(`Failed to download temp image ${i}: ${imgUrl}. Error: ${err.message}`);
      }
    }

    if (!success) {
      return res.status(500).json({ error: 'Failed to download any candidate image' });
    }

    res.json({ success: true, imageUrl: localImageUrl });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Fetch Temp Image Error:', error);
    res.status(500).json({ error: error.message });
  }
});

let isBulkFetching = false;

// 2. Bulk fetch images for all products without an image
router.post(
  '/products/bulk-auto-fetch-images',
  requireRole('admin', 'manager'),
  async (req, res) => {
    try {
      if (isBulkFetching) {
        return res.json({
          success: false,
          count: 0,
          message: 'Bulk fetching is already running in the background.',
        });
      }

      const productsToUpdate = db
        .prepare("SELECT * FROM products WHERE imageUrl IS NULL OR imageUrl = ''")
        .all();

      if (productsToUpdate.length === 0) {
        return res.json({ success: true, count: 0, message: 'All products already have images!' });
      }

      isBulkFetching = true;
      res.json({
        success: true,
        total: productsToUpdate.length,
        message: 'Bulk image fetching started in the background.',
      });

      (async () => {
        try {
          const uploadDir = uploadsDir;
          if (!fs.existsSync(uploadDir)) {
            try {
              fs.mkdirSync(uploadDir, { recursive: true });
            } catch (err) {
              console.warn(`[aiRoutes] mkdir error: ${err.message}`);
            }
          }

          let current = 0;
          const total = productsToUpdate.length;

          for (const prod of productsToUpdate) {
            current++;
            let status = 'failed';
            let localImageUrl = '';

            try {
              await new Promise(r => setTimeout(r, 1500)); // avoid DDG rate limits

              const results = await searchDuckDuckGoImage(prod.name);
              if (results.length > 0) {
                let success = false;
                for (let i = 0; i < Math.min(results.length, 5); i++) {
                  const imgUrl = results[i].image;
                  let ext = path.extname(url.parse(imgUrl).pathname || '');
                  if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
                    ext = '.jpg';
                  }
                  const fileName = `product-${prod.id}-${Date.now()}${ext}`;
                  const filePath = path.join(uploadDir, fileName);

                  try {
                    await downloadFile(imgUrl, filePath);
                    const finalPath = await processImage(filePath);
                    localImageUrl = `/uploads/${path.basename(finalPath)}`;
                    success = true;
                    break;
                  } catch (err) {
                    console.warn(
                      `Bulk download warning for image ${i}: ${imgUrl}. Error: ${err.message}`
                    );
                  }
                }

                if (success) {
                  db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
                    localImageUrl,
                    prod.id
                  );
                  status = 'success';
                }
              }
            } catch (err) {
              if (process.env.NODE_ENV !== 'test')
                console.error(`Error auto-fetching for product ${prod.name}:`, err.message);
            }

            io.emit('bulk_image_progress', {
              current,
              total,
              productId: prod.id,
              productName: prod.name,
              status,
              imageUrl: localImageUrl,
            });
          }
        } catch (err) {
          if (process.env.NODE_ENV !== 'test') console.error('Background bulk fetch error:', err);
        } finally {
          isBulkFetching = false;
        }
      })();
    } catch (error) {
      if (process.env.NODE_ENV !== 'test') console.error('Bulk Auto Fetch Image Error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      }
    }
  }
);

// --- BULK AUTO CATEGORIZE WITH AI ---
let isBulkCategorizing = false;

router.post('/products/bulk-auto-categorize', requireRole('admin', 'manager'), async (req, res) => {
  const geminiApiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    return res
      .status(400)
      .json({ success: false, message: 'Gemini API key not configured — set it in Settings' });
  }

  if (isBulkCategorizing) {
    return res
      .status(400)
      .json({ success: false, message: 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.' });
  }

  try {
    const productsToCategorize = db
      .prepare(
        `
      SELECT id, name 
      FROM products 
      WHERE category IS NULL 
         OR category = '' 
         OR category = 'أخرى'
    `
      )
      .all();

    if (productsToCategorize.length === 0) {
      return res.json({ success: true, message: 'جميع المنتجات تمتلك تصنيفاً بالفعل!', total: 0 });
    }

    // Acknowledge the request immediately
    res.json({
      success: true,
      message: 'بدأت عملية التصنيف الذكي في الخلفية.',
      total: productsToCategorize.length,
    });

    isBulkCategorizing = true;

    // Process in background
    (async () => {
      try {
        const CHUNK_SIZE = 40;
        let currentProcessed = 0;
        const total = productsToCategorize.length;
        const categorizedIds = [];

        for (let i = 0; i < total; i += CHUNK_SIZE) {
          const chunk = productsToCategorize.slice(i, i + CHUNK_SIZE);

          const prompt = `أنت مساعد خبير في تصنيف منتجات السوبرماركت (ERP System).
لديك قائمة بالمنتجات التالية. يرجى تصنيف كل منتج إلى قسم رئيسي معياري وقصير من بين الخيارات التالية فقط:
- "مواد أساسية" (للسكر، الزيت، السميد، الدقيق، البقوليات وغيرها)
- "ألبان" (للحليب، الجبن، الياغورت، الزبدة وغيرها)
- "مشروبات" (العصائر، المياه المعدنية، المشروبات الغازية وغيرها)
- "قهوة وشاي" (البن، الشاي، النسكافيه وغيرها)
- "حلويات" (البسكويت، الشوكولاتة، الكيك وغيرها)
- "منظفات" (مساحيق الغسيل، الصابون، الشامبو، ورق التواليت وغيرها)
إذا لم يطابق المنتج أي من هذه الأقسام الستة بدقة، صنفه كـ "مواد أساسية" أو "حلويات" حسب طبيعته الغذائية الأكثر قرباً.

المنتجات:
${JSON.stringify(chunk)}

يجب أن يكون الرد عبارة عن مصفوفة JSON فقط بالشكل التالي:
[{"id": 1, "category": "ألبان"}, {"id": 2, "category": "مشروبات"}]
مهم جداً: لا تكتب أي نص آخر خارج الـ JSON.`;

          try {
            // 🛠️ Fetch Gemini settings from DB
            const geminiApiKey =
              db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
              process.env.GEMINI_API_KEY;
            const geminiModelName =
              db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
              'gemini-flash-latest';

            if (!geminiApiKey) {
              throw new Error('API Key is missing. Please configure it in settings.');
            }

            const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
            const model = dynamicGenAI.getGenerativeModel({
              model: geminiModelName,
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'number' },
                      category: { type: 'string' },
                    },
                    required: ['id', 'category'],
                  },
                },
              },
            });
            const result = await model.generateContent(prompt);
            let responseText = result.response.text().trim();

            // Clean up markdown code blocks if any
            if (responseText.startsWith('```json')) {
              responseText = responseText
                .replace(/^```json/, '')
                .replace(/```$/, '')
                .trim();
            } else if (responseText.startsWith('```')) {
              responseText = responseText.replace(/^```/, '').replace(/```$/, '').trim();
            }

            const categorizedData = JSON.parse(responseText);

            const updateStmt = db.prepare('UPDATE products SET category = ? WHERE id = ?');

            db.transaction(() => {
              for (const item of categorizedData) {
                if (item.category && item.id) {
                  updateStmt.run(item.category, item.id);
                  categorizedIds.push(item.id);
                  currentProcessed++;
                  io.emit('bulk_categorize_progress', {
                    current: currentProcessed,
                    total: total,
                    productId: item.id,
                    productName: chunk.find(p => p.id === item.id)?.name || '',
                    category: item.category,
                    status: 'success',
                  });
                }
              }
            })();
          } catch (chunkError) {
            if (process.env.NODE_ENV !== 'test')
              console.error('Error processing chunk:', chunkError);
            // Notify failure for this chunk
            for (const prod of chunk) {
              currentProcessed++;
              io.emit('bulk_categorize_progress', {
                current: currentProcessed,
                total: total,
                productId: prod.id,
                productName: prod.name,
                status: 'failed',
              });
            }
          }

          // Wait 2 seconds between chunks to avoid rate limiting
          await new Promise(r => setTimeout(r, 2000));
        }

        // Notify complete via compact delta (never full table dump)
        if (categorizedIds.length > 0) {
          const uniqueIds = [...new Set(categorizedIds)];
          if (uniqueIds.length <= 200) {
            const placeholders = uniqueIds.map(() => '?').join(', ');
            const changed = db
              .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
              .all(...uniqueIds);
            if (changed.length > 0) io.emit('products_delta', changed);
          } else {
            io.emit('products_updated', { refresh: true });
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV !== 'test')
          console.error('Background bulk categorize error:', err);
      } finally {
        isBulkCategorizing = false;
      }
    })();
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Bulk Auto Categorize Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  }
});

function summarizeRecentStockActivity(ledgerRows) {
  const salesRefs = new Set();
  const returnsRefs = new Set();
  let unrefSalesCount = 0;
  let unrefReturnsCount = 0;

  for (const l of ledgerRows || []) {
    const vt = String(l?.voucher_type || '');
    if (vt === 'Sales Invoice' || vt === 'Sales Invoice - Composite Component') {
      if (l.voucher_ref) salesRefs.add(String(l.voucher_ref));
      else unrefSalesCount++;
    } else if (vt === 'Sales Return' || vt === 'Sales Return - Composite Component') {
      if (l.voucher_ref) returnsRefs.add(String(l.voucher_ref));
      else unrefReturnsCount++;
    }
  }

  return {
    salesCount: salesRefs.size + unrefSalesCount,
    returnsCount: returnsRefs.size + unrefReturnsCount,
  };
}

// --- AI FINANCIAL INSIGHTS ---
router.get('/ai/financial-insights', requireRole('admin', 'manager'), async (req, res) => {
  try {
    const geminiApiKey =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
      process.env.GEMINI_API_KEY;
    if (!geminiApiKey) {
      return res.status(400).json({ success: false, message: 'Gemini API key not configured' });
    }

    const { GoogleGenerativeAI } = require('@google/generative-ai');
    const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
    const geminiModelName =
      db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')?.value ||
      'gemini-flash-latest';

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyStr = thirtyDaysAgo.toISOString().substring(0, 10);

    const ledger = db
      .prepare('SELECT voucher_type, voucher_ref FROM stock_ledger WHERE posting_date >= ?')
      .all(thirtyStr);
    const { salesCount, returnsCount } = summarizeRecentStockActivity(ledger);

    const topStock = db
      .prepare('SELECT name, shopStock FROM products ORDER BY shopStock DESC LIMIT 5')
      .all();
    const lowStock = db
      .prepare(
        'SELECT name, shopStock, minStock FROM products WHERE shopStock <= minStock AND minStock > 0 LIMIT 5'
      )
      .all();

    const customersDebt =
      db
        .prepare('SELECT SUM(currentDebtCents) as d FROM customers WHERE currentDebtCents > 0')
        .get()?.d || 0;
    const suppliersCredit =
      db.prepare('SELECT SUM(balanceCents) as c FROM suppliers WHERE balanceCents < 0').get()?.c ||
      0;

    const dataPayload = {
      period: 'Last 30 Days',
      transactions: { salesCount, returnsCount },
      topStockedItems: topStock,
      lowStockItems: lowStock,
      financials: {
        customersDebtDZD: customersDebt / 100,
        suppliersCreditDZD: Math.abs(suppliersCredit / 100),
      },
    };

    const model = dynamicGenAI.getGenerativeModel({
      model: geminiModelName,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            executiveSummary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            warnings: { type: 'array', items: { type: 'string' } },
            recommendations: { type: 'array', items: { type: 'string' } },
          },
          required: ['executiveSummary', 'strengths', 'warnings', 'recommendations'],
        },
      },
    });

    // Track AI usage (assuming trackAiUsage is defined at top of aiRoutes, but to be safe we skip or check if it exists)
    try {
      if (typeof trackAiUsage === 'function') trackAiUsage();
    } catch {
      /* ignore */
    }

    const prompt = `أنت خبير مالي لمحل تجاري (SuperPOS ERP).
    حلل البيانات التالية لآخر 30 يوم وأعطني تقرير JSON يحتوي على:
    1. executiveSummary (ملخص تنفيذي)
    2. strengths (نقاط قوة)
    3. warnings (تحذيرات)
    4. recommendations (توصيات)
    
    البيانات: ${JSON.stringify(dataPayload)}`;

    const result = await model.generateContent(prompt);
    let jsonStr = result.response.text().trim();
    if (jsonStr.startsWith('```json'))
      jsonStr = jsonStr
        .replace(/^```json/, '')
        .replace(/```$/, '')
        .trim();
    if (jsonStr.startsWith('```')) jsonStr = jsonStr.replace(/^```/, '').replace(/```$/, '').trim();

    const insights = JSON.parse(jsonStr);

    res.json({ success: true, insights });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Financial Insights Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = {
  router,
  setIo,
  isSafeExternalUrl,
  downloadFile,
  ssrfSafeLookup,
  summarizeRecentStockActivity,
};
