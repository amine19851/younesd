/**
 * productMergeService — merges duplicate product rows into one.
 *
 * All validation happens before any write, and every write happens inside a
 * single transaction, so a rejected request can never delete a product or
 * lose its stock.
 */

const MAX_SOURCES = 200;

class MergeError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MergeError';
    this.status = status;
  }
}

const badRequest = message => new MergeError(400, message);
const notFound = message => new MergeError(404, message);

/**
 * Accepts a number or a numeric string ("5" -> 5). Anything else is invalid.
 * @param {unknown} raw
 * @returns {number} a positive integer
 */
function normalizeId(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw badRequest(`معرّف منتج غير صالح: ${JSON.stringify(raw)}`);
  }
  return n;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ targetProductId: unknown, sourceProductIds: unknown }} params
 * @returns {{ merged: number, targetProductId: number, sourceProductIds: number[] }}
 */
function mergeProducts(db, { targetProductId, sourceProductIds }) {
  const target = normalizeId(targetProductId);

  if (!Array.isArray(sourceProductIds) || sourceProductIds.length === 0) {
    throw badRequest('قائمة المنتجات المصدر مطلوبة');
  }
  if (sourceProductIds.length > MAX_SOURCES) {
    throw badRequest(`الحد الأقصى ${MAX_SOURCES} منتج مصدر في عملية واحدة`);
  }

  // Dedupe, then drop the target: it must survive, never be a source.
  const sources = [...new Set(sourceProductIds.map(normalizeId))].filter(id => id !== target);
  if (sources.length === 0) {
    throw badRequest('يجب اختيار منتج مصدر واحد على الأقل مختلف عن المنتج الهدف');
  }

  return db.transaction(() => {
    const targetRow = db.prepare('SELECT id FROM products WHERE id = ?').get(target);
    if (!targetRow) {
      throw notFound('المنتج الهدف غير موجود');
    }

    const placeholders = sources.map(() => '?').join(',');
    const found = db
      .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
      .all(...sources);
    if (found.length !== sources.length) {
      const foundIds = new Set(found.map(r => r.id));
      const missing = sources.filter(id => !foundIds.has(id));
      throw notFound(`منتج مصدر غير موجود: ${missing.join(', ')}`);
    }

    let totalShopStock = 0;
    let totalWarehouseStock = 0;
    for (const src of found) {
      totalShopStock += src.shopStock || 0;
      totalWarehouseStock += src.warehouseStock || 0;
    }
    if (totalShopStock > 0 || totalWarehouseStock > 0) {
      db.prepare(
        `UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?`
      ).run(totalShopStock, totalWarehouseStock, target);
    }
    db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...sources);

    return { merged: sources.length, targetProductId: target, sourceProductIds: sources };
  })();
}

module.exports = { mergeProducts, MAX_SOURCES, MergeError };
