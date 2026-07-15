const { requireRole } = require('../middleware/auth');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const url = require('url');
const dns = require('dns');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const { genAI, getGeminiModelName } = require('../services/aiService');
const { upload } = require('../middleware/upload');
const { processImage } = require('../services/imageService');
const { stringSimilarity } = require('../utils/stringSimilarity');
const { GEMINI_API_KEY } = require('../config/env');

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36';

// SSRF: block internal/private IP ranges
const PRIVATE_IP_RE =
  /^(127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|::1|localhost)$/i;
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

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

const { extractRouteBoilerplate } = require('../utils/routeBoilerplate');

module.exports = function createRouter(dbCtx) {
  const { db, router } = extractRouteBoilerplate(dbCtx);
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
      console.error('Failed to track AI usage:', e);
      return 0;
    }
  }

  // --- AUTO FETCH IMAGES SYSTEM FROM THE WEB ---

  function httpGetText(targetUrl, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const options = {
        headers: {
          'User-Agent': CHROME_UA,
          'Accept-Language': 'en-US,en;q=0.9',
          ...extraHeaders,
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
    const startUrl = `https://duckduckgo.com/?q=${encodeURIComponent(enhancedQuery)}`;

    const html = await httpGetText(startUrl, {
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    });
    const regex = /vqd=['\\"]?([^'\\"&]+)['\\"]?/;
    let match = html.match(regex);
    let vqd;
    if (!match) {
      const regex2 = /vqd\s*[:=]\s*['\\"]([^'\\"]+)['\\"]?/;
      let match2 = html.match(regex2);
      if (!match2) {
        throw new Error('Could not extract VQD token from DuckDuckGo');
      }
      vqd = match2[1];
    } else {
      vqd = match[1];
    }

    const searchUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(enhancedQuery)}&vqd=${vqd}&f=,,,&o=json`;
    const jsonText = await httpGetText(searchUrl, {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      Referer: 'https://duckduckgo.com/',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'X-Requested-With': 'XMLHttpRequest',
    });
    const json = JSON.parse(jsonText);
    return json.results || [];
  }

  // SSRF-hardened DNS check: resolve hostname and validate resolved IP
  function assertNotInternal(hostname) {
    return new Promise((resolve, reject) => {
      if (PRIVATE_IP_RE.test(hostname)) {
        return reject(new Error(`SSRF blocked: internal host "${hostname}"`));
      }
      dns.lookup(hostname, (err, address) => {
        if (err) return reject(err);
        if (PRIVATE_IP_RE.test(address)) {
          return reject(
            new Error(`SSRF blocked: "${hostname}" resolved to internal IP ${address}`)
          );
        }
        resolve(address);
      });
    });
  }

  function downloadFile(fileUrl, outputPath, _redirectCount) {
    const redirectCount = _redirectCount || 0;
    if (redirectCount > 3) return Promise.reject(new Error('Too many redirects'));

    return new Promise((resolve, reject) => {
      const parsedUrl = url.parse(fileUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return reject(new Error(`Blocked protocol: ${parsedUrl.protocol}`));
      }

      assertNotInternal(parsedUrl.hostname)
        .then(() => {
          const requester = parsedUrl.protocol === 'https:' ? https : http;
          const options = {
            headers: {
              'User-Agent': CHROME_UA,
              Referer: parsedUrl.protocol + '//' + parsedUrl.host,
            },
            timeout: 10000,
          };

          requester
            .get(fileUrl, options, res => {
              if (res.statusCode === 301 || res.statusCode === 302) {
                let redirectUrl = res.headers.location;
                if (!redirectUrl.startsWith('http')) {
                  redirectUrl = `${parsedUrl.protocol}//${parsedUrl.host}${redirectUrl}`;
                }
                downloadFile(redirectUrl, outputPath, redirectCount + 1)
                  .then(resolve)
                  .catch(reject);
                return;
              }

              if (res.statusCode !== 200) {
                reject(new Error(`Failed to download image. Status code: ${res.statusCode}`));
                return;
              }

              const contentType = res.headers['content-type'] || '';
              if (!contentType.startsWith('image/')) {
                reject(new Error(`Invalid content-type: ${contentType}`));
                return;
              }

              // Enforce max download size
              let bytesReceived = 0;
              const fileStream = fs.createWriteStream(outputPath);
              res.on('data', chunk => {
                bytesReceived += chunk.length;
                if (bytesReceived > MAX_DOWNLOAD_BYTES) {
                  res.destroy();
                  fileStream.destroy();
                  fs.unlink(outputPath, () => {});
                  reject(new Error(`Download exceeds ${MAX_DOWNLOAD_BYTES} bytes limit`));
                }
              });
              res.pipe(fileStream);

              fileStream.on('finish', () => {
                fileStream.close();
                resolve();
              });

              fileStream.on('error', err => {
                fs.unlink(outputPath, () => {});
                reject(err);
              });
            })
            .on('error', reject);
        })
        .catch(reject);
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
      console.error('AI generate error:', e);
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
      const geminiModelName = getGeminiModelName(db);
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
      } catch (parseError) {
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
          const isMathCorrected = item.total !== calculatedTotal;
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
          console.error('Enrichment error for item:', item, e);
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
      console.error('OCR Error:', error);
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
      console.error('Save Alias Error:', err);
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

      const geminiModelName = getGeminiModelName(db);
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
      const prompt = `Analyze this supermarket inventory data. 'n' is name, 's' is current stock, 'h' is an array of daily sales for the last 7 days. Generate a Smart Purchase Order JSON array: [{"productName": "...", "recommendedQty": 100, "reason": "High sales velocity, low stock"}]. Only include items that urgently need restocking. Data: ${JSON.stringify(data)}`;

      const result = await model.generateContent(prompt);
      const jsonStr = result.response
        .text()
        .replace(/```json/g, '')
        .replace(/```/g, '')
        .trim();

      res.json({ success: true, recommendations: JSON.parse(jsonStr) });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  // Phase 2.4: Anti-Scrap Engine (Expiry Tracking)
  router.post('/ocr/extract-date', requireRole('admin', 'manager'), async (req, res) => {
    try {
      const { image, mimeType } = req.body;
      const geminiModelName = getGeminiModelName(db);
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
      console.error('Voice Command Error:', error);
      res.status(500).json({ success: false, error: 'فشل تحليل الصوت.' });
    }
  });

  router.post(
    '/upload-bulk',
    upload.array('images'),
    requireRole('admin', 'manager'),
    async (req, res) => {
      try {
        const files = req.files;
        if (!files || files.length === 0) {
          return res.status(400).json({ error: 'No files uploaded' });
        }

        const products = db.prepare('SELECT id, name FROM products').all();
        const productNames = products.map(p => p.name);
        const results = [];

        for (const file of files) {
          const baseName = path.parse(file.originalname).name;
          const match = stringSimilarity.findBestMatch(baseName, productNames);

          if (match.bestMatch.rating > 0.4) {
            const matchedProduct = products.find(p => p.name === match.bestMatch.target);

            try {
              const finalPath = await processImage(file.path);
              const finalFileName = path.basename(finalPath);
              const imageUrl = `/uploads/${finalFileName}`;

              db.prepare('UPDATE products SET imageUrl = ? WHERE id = ?').run(
                imageUrl,
                matchedProduct.id
              );

              results.push({
                file: file.originalname,
                matchedProduct: matchedProduct.name,
                rating: match.bestMatch.rating,
                status: 'success',
                imageUrl: imageUrl,
              });
            } catch (err) {
              console.error('Error processing bulk upload image:', err);
              results.push({
                file: file.originalname,
                status: 'failed',
                error: err.message,
              });
            }
          } else {
            // fs already imported at module scope
            if (fs.existsSync(file.path)) fs.unlinkSync(file.path);

            results.push({
              file: file.originalname,
              status: 'unmatched',
              rating: match.bestMatch.rating,
            });
          }
        }

        const updatedProducts = db.prepare('SELECT * FROM products').all();
        io.emit('products_updated', updatedProducts);

        res.json({ success: true, results });
      } catch (error) {
        console.error('Bulk Upload Error:', error);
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

      const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }

      let success = false;
      let localImageUrl = '';

      for (let i = 0; i < Math.min(results.length, 5); i++) {
        const imgUrl = results[i].image;
        let ext = path.extname(url.parse(imgUrl).pathname || '');
        if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
          ext = '.jpg';
        }

        const fileName = `temp-${Date.now()}-${require('crypto').randomBytes(4).toString('hex')}${ext}`;
        const filePath = path.join(uploadDir, fileName);
        if (!filePath.startsWith(path.resolve(uploadDir))) throw new Error('Invalid path');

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
      console.error('Fetch Temp Image Error:', error);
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
          return res.json({
            success: true,
            count: 0,
            message: 'All products already have images!',
          });
        }

        isBulkFetching = true;
        res.json({
          success: true,
          total: productsToUpdate.length,
          message: 'Bulk image fetching started in the background.',
        });

        (async () => {
          try {
            const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads');
            if (!fs.existsSync(uploadDir)) {
              fs.mkdirSync(uploadDir, { recursive: true });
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
                    if (!filePath.startsWith(path.resolve(uploadDir)))
                      throw new Error('Invalid path');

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
            console.error('Background bulk fetch error:', err);
          } finally {
            isBulkFetching = false;
          }
        })();
      } catch (error) {
        console.error('Bulk Auto Fetch Image Error:', error);
        if (!res.headersSent) {
          res.status(500).json({ error: error.message });
        }
      }
    }
  );

  // --- BULK AUTO CATEGORIZE WITH AI ---
  let isBulkCategorizing = false;

  router.post(
    '/products/bulk-auto-categorize',
    requireRole('admin', 'manager'),
    async (req, res) => {
      const geminiApiKey =
        db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
        process.env.GEMINI_API_KEY;
      if (!geminiApiKey) {
        return res
          .status(400)
          .json({ success: false, message: 'Gemini API key not configured — set it in Settings' });
      }

      if (isBulkCategorizing) {
        return res.status(400).json({
          success: false,
          message: 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.',
        });
      }

      try {
        const productsToCategorize = db
          .prepare(
            `
      SELECT id, name 
      FROM products 
      WHERE category IS NULL 
         OR category = '' 
         OR category NOT IN ('مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات')
    `
          )
          .all();

        if (productsToCategorize.length === 0) {
          return res.json({
            success: true,
            message: 'جميع المنتجات تمتلك تصنيفاً بالفعل!',
            total: 0,
          });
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
                  db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')
                    ?.value || process.env.GEMINI_API_KEY;
                const geminiModelName =
                  db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiModel')
                    ?.value || 'gemini-flash-latest';

                if (!geminiApiKey) {
                  throw new Error('API Key is missing. Please configure it in settings.');
                }

                const dynamicGenAI = new GoogleGenerativeAI(geminiApiKey);
                const model = dynamicGenAI.getGenerativeModel({ model: geminiModelName });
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

            // Notify complete
            const updatedProducts = db.prepare('SELECT * FROM products').all();
            io.emit('products_updated', updatedProducts);
          } catch (err) {
            console.error('Background bulk categorize error:', err);
          } finally {
            isBulkCategorizing = false;
          }
        })();
      } catch (error) {
        console.error('Bulk Auto Categorize Error:', error);
        if (!res.headersSent) {
          res.status(500).json({ error: error.message });
        }
      }
    }
  );

  return { router, setIo };
};
