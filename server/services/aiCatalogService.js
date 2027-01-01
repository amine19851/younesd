// ==========================================
// Centralized AI Catalog Categorization Service
// server/services/aiCatalogService.js
// ==========================================

const { db: defaultDb } = require('../db');
const {
  getGeminiApiKey,
  getGeminiModelName,
  safeParseAiJson,
  runAiWithFallback,
} = require('./aiService');
const { logAudit } = require('./auditService');

const BULK_CATEGORIZE_CHUNK_SIZE = 25;
const ALLOWED_STANDARD_CATEGORIES = [
  'مواد أساسية',
  'ألبان',
  'مشروبات',
  'قهوة وشاي',
  'حلويات',
  'منظفات',
];

let isBulkCategorizing = false;
let cancelBulkCategorizeRequested = false;
let bulkCategorizeProgress = {
  running: false,
  current: 0,
  total: 0,
  categorizedCount: 0,
  failedCount: 0,
  cancelled: false,
  lastProductName: '',
};

function getIsBulkCategorizing() {
  return isBulkCategorizing;
}

function getBulkCategorizeStatus() {
  return {
    ...bulkCategorizeProgress,
    running: isBulkCategorizing,
  };
}

function requestCancelBulkCategorize() {
  if (isBulkCategorizing) {
    cancelBulkCategorizeRequested = true;
    return true;
  }
  return false;
}

function listUncategorizedProducts(targetDb = defaultDb) {
  return targetDb
    .prepare(
      `SELECT id, name
       FROM products
       WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
         AND (
           category IS NULL
           OR TRIM(category) = ''
           OR TRIM(category) IN ('أخرى', 'عام', 'غير مصنف')
         )`
    )
    .all();
}

const ALLOWED_STANDARD_CATEGORY_SET = new Set(ALLOWED_STANDARD_CATEGORIES);

function sanitizeCategoryLabel(raw) {
  const clean = typeof raw === 'string' ? raw.trim().slice(0, 64) : '';
  if (!clean) return '';
  return ALLOWED_STANDARD_CATEGORY_SET.has(clean) ? clean : '';
}

async function runBulkAutoCategorize({
  db = defaultDb,
  io = null,
  actor = 'system',
  ip = null,
  products,
  delayMs = 1500,
  client,
  customApiKey,
  chunkSize = BULK_CATEGORIZE_CHUNK_SIZE,
} = {}) {
  const productsToCategorize = Array.isArray(products) ? products : listUncategorizedProducts(db);
  const total = productsToCategorize.length;
  if (total === 0) {
    return { total: 0, categorizedCount: 0, failedCount: 0, categorizedIds: [] };
  }

  const effectiveChunkSize = Math.max(
    1,
    Math.min(50, Number(chunkSize) || BULK_CATEGORIZE_CHUNK_SIZE)
  );
  let currentProcessed = 0;
  const categorizedIds = [];
  let failedCount = 0;

  const updateStmt = db.prepare(
    'UPDATE products SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
  );

  const systemInstruction = [
    'أنت مساعد خبير في تصنيف منتجات السوبرماركت الجزائرية (SuperPOS ERP).',
    'صنّف كل منتج في القائمة إلى قسم رئيسي معياري واحد فقط من الأقسام التالية:',
    '- "مواد أساسية" (للسكر، الزيت، السميد، الدقيق، البقوليات، المعكرونة وغيرها)',
    '- "ألبان" (للحليب، الجبن، الياغورت، الزبدة وغيرها)',
    '- "مشروبات" (العصائر، المياه المعدنية، المشروبات الغازية وغيرها)',
    '- "قهوة وشاي" (البن، الشاي، النسكافيه وغيرها)',
    '- "حلويات" (البسكويت، الشوكولاتة، الكيك، السكاكر وغيرها)',
    '- "منظفات" (مساحيق الغسيل، الصابون، الشامبو، ورق التواليت وغيرها)',
    'إذا لم يطابق المنتج بدقة أياً من الأقسام الستة، اختر الأقرب من بينها ("مواد أساسية" أو "حلويات").',
    'أعد مصفوفة JSON فقط تحتوي على المعرفات الموجودة في القائمة المدخلة دون أي معرفات مخترعة.',
  ].join('\n');

  const emitProgress = payload => {
    if (io && typeof io.emit === 'function') {
      io.emit('bulk_categorize_progress', payload);
    }
  };

  for (let i = 0; i < total; i += effectiveChunkSize) {
    if (cancelBulkCategorizeRequested) {
      bulkCategorizeProgress = {
        ...bulkCategorizeProgress,
        current: currentProcessed,
        total,
        categorizedCount: categorizedIds.length,
        failedCount,
        cancelled: true,
      };
      emitProgress({
        current: currentProcessed,
        total,
        productName: '',
        status: 'cancelled',
        cancelled: true,
      });
      break;
    }

    const chunk = productsToCategorize.slice(i, i + effectiveChunkSize);
    const allowedChunkById = new Map(chunk.map(p => [Number(p.id), p]));

    const prompt = `المنتجات المطلوب تصنيفها (JSON):\n${JSON.stringify(
      chunk.map(p => ({ id: Number(p.id), name: String(p.name || '') }))
    )}`;

    try {
      const apiKey = customApiKey || getGeminiApiKey();
      const geminiModelName = getGeminiModelName();

      if (!apiKey && !client) {
        throw new Error('API Key is missing. Please configure it in settings.');
      }

      const aiRes = await runAiWithFallback({
        prompt,
        systemInstruction,
        client,
        customApiKey: apiKey,
        preferredModel: geminiModelName,
        taskProfile: 'catalog',
        trackQuota: !client,
        responseSchema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'number' },
              category: { type: 'string', enum: ALLOWED_STANDARD_CATEGORIES },
            },
            required: ['id', 'category'],
          },
        },
        failureMessage: 'فشل التصنيف الذكي بالذكاء الاصطناعي.',
      });

      const categorizedData = safeParseAiJson(aiRes.text);
      const handledIdsInChunk = new Set();

      if (Array.isArray(categorizedData)) {
        db.transaction(() => {
          for (const item of categorizedData) {
            const numericId = Number(item?.id);
            const targetProd = allowedChunkById.get(numericId);
            const cleanCategory = sanitizeCategoryLabel(item?.category);
            if (!targetProd || !cleanCategory || handledIdsInChunk.has(numericId)) {
              continue;
            }
            updateStmt.run(cleanCategory, numericId);
            categorizedIds.push(numericId);
            handledIdsInChunk.add(numericId);
            currentProcessed++;
            bulkCategorizeProgress = {
              running: isBulkCategorizing,
              current: currentProcessed,
              total,
              categorizedCount: categorizedIds.length,
              failedCount,
              cancelled: false,
              lastProductName: targetProd.name || '',
            };
            emitProgress({
              current: currentProcessed,
              total,
              productId: numericId,
              productName: targetProd.name || '',
              category: cleanCategory,
              status: 'success',
            });
          }
        })();
      }

      for (const prod of chunk) {
        const numericId = Number(prod.id);
        if (!handledIdsInChunk.has(numericId)) {
          failedCount++;
          currentProcessed++;
          emitProgress({
            current: currentProcessed,
            total,
            productId: numericId,
            productName: prod.name || '',
            status: 'failed',
          });
        }
      }
    } catch (chunkError) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Error processing bulk categorize chunk:', chunkError);
      }
      for (const prod of chunk) {
        failedCount++;
        currentProcessed++;
        emitProgress({
          current: currentProcessed,
          total,
          productId: Number(prod.id),
          productName: prod.name || '',
          status: 'failed',
        });
      }
    }

    if (delayMs > 0 && i + effectiveChunkSize < total) {
      await new Promise(r => setTimeout(r, delayMs));
    }
  }

  const uniqueIds = [...new Set(categorizedIds)];

  if (uniqueIds.length > 0) {
    if (io && typeof io.emit === 'function') {
      if (uniqueIds.length <= 200) {
        const placeholders = uniqueIds.map(() => '?').join(', ');
        const changed = db
          .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
          .all(...uniqueIds);
        if (changed.length > 0) {
          io.emit('products_delta', changed);
        }
      } else {
        io.emit('products_updated', { refresh: true });
      }
    }

    try {
      logAudit(
        actor,
        'AI_BULK_CATEGORIZE_COMPLETED',
        'products',
        `bulk:${uniqueIds.length}`,
        {
          total,
          categorizedCount: uniqueIds.length,
          failedCount,
          chunkSize: effectiveChunkSize,
        },
        ip
      );
    } catch {
      /* never fail background worker on audit error */
    }
  }

  return {
    total,
    categorizedCount: uniqueIds.length,
    failedCount,
    categorizedIds: uniqueIds,
  };
}

function startBulkAutoCategorizeBackground(options) {
  if (isBulkCategorizing) {
    return false;
  }
  isBulkCategorizing = true;
  cancelBulkCategorizeRequested = false;
  const totalCount = Array.isArray(options?.products) ? options.products.length : 0;
  bulkCategorizeProgress = {
    running: true,
    current: 0,
    total: totalCount,
    categorizedCount: 0,
    failedCount: 0,
    cancelled: false,
    lastProductName: '',
  };
  (async () => {
    try {
      await runBulkAutoCategorize(options);
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Background bulk categorize error:', err);
      }
    } finally {
      isBulkCategorizing = false;
      cancelBulkCategorizeRequested = false;
      bulkCategorizeProgress = { ...bulkCategorizeProgress, running: false };
    }
  })();
  return true;
}

module.exports = {
  BULK_CATEGORIZE_CHUNK_SIZE,
  ALLOWED_STANDARD_CATEGORIES,
  getIsBulkCategorizing,
  getBulkCategorizeStatus,
  requestCancelBulkCategorize,
  listUncategorizedProducts,
  runBulkAutoCategorize,
  startBulkAutoCategorizeBackground,
};
