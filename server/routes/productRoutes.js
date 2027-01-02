const express = require('express');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/asyncHandler');
const { validateProduct } = require('../middleware/validate');
const router = express.Router();
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { idem } = require('../services/idempotencyService');
const { extractIdempotencyKey } = require('../idempotency');
const { io } = require('./ioShim');
const {
  normalizeSalePriceDinars,
  validatePricing,
  toCents,
  fromCents,
  mulCents,
} = require('../money');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { logAudit } = require('../services/auditService');
const { sendInternalError } = require('../utils/sendInternalError');
const {
  computeWeightedAverageCostCents,
  mergeExpiryBatchesWithLocation,
  reconcileBatchesAfterStockChange,
} = require('../services/costingService');
const {
  recordInventoryVarianceDocAndLedger,
  hasTable,
} = require('../services/inventoryAdjustmentLedger');
const {
  upsertDirectProductBatch,
  deleteDirectProductBatch,
} = require('../services/batchStockService');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { deleteEntityAttachments } = require('../services/ocrService');
const { normalizeAllowNegativeStockFlag } = require('../services/negativeStockPolicyService');
const { appendFromActor } = require('../services/auditLog.service');
const AppError = require('../errors/AppError');
const {
  collectProductBarcodes,
  mergeProductMetadata,
  assertBarcodesUniqueAcrossProducts,
  parseMetadataObject,
  isCompositeProductRow,
  isProductDeletedOrArchived,
} = require('../services/barcodeUniquenessService');
const { syncProductExpiryBatchesMirror } = require('../services/fefoService');
const { formatAlgiersDateKey } = require('../utils/time');
const { uploadsDir } = require('../config/paths');
const { persistDataUrlAsWebp } = require('../services/imageService');

function resolveRoleName(user) {
  const raw = user?.role;
  const name = typeof raw === 'string' ? raw : raw?.name;
  return String(name || '')
    .trim()
    .toLowerCase();
}

function coerceOptionalSalePrice(rawVal) {
  if (rawVal === undefined) return undefined;
  if (rawVal === null || rawVal === '') return 0;
  const normalized = normalizeSalePriceDinars(rawVal);
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function normalizePackTiersMetadata(metaObj) {
  if (!metaObj || typeof metaObj !== 'object' || !Array.isArray(metaObj.packTiers)) {
    return metaObj;
  }
  const normalizedTiers = metaObj.packTiers.map(tier => {
    if (!tier || typeof tier !== 'object') return tier;
    const copy = { ...tier };
    if (copy.unitPrice !== undefined && copy.unitPrice !== null && copy.unitPrice !== '') {
      const cleanUnitPrice = Number(normalizeSalePriceDinars(copy.unitPrice));
      if (Number.isFinite(cleanUnitPrice) && cleanUnitPrice >= 0) {
        copy.unitPrice = cleanUnitPrice;
        copy.unitPriceCents = toCents(cleanUnitPrice);
      }
    } else if (typeof copy.unitPriceCents === 'number' && Number.isFinite(copy.unitPriceCents)) {
      copy.unitPrice = fromCents(copy.unitPriceCents);
    }
    return copy;
  });
  return { ...metaObj, packTiers: normalizedTiers };
}

function validateCompositeComponents(dbInstance, metaObj, selfProductId = null) {
  if (
    !metaObj ||
    (metaObj.isComposite !== true && metaObj.isComposite !== 1 && metaObj.isComposite !== 'true')
  ) {
    return;
  }
  const components = metaObj.components;
  if (components === undefined || components === null) {
    return;
  }
  if (!Array.isArray(components)) {
    throw new AppError(
      'يجب أن تكون مكوّنات المنتج المركّب مصفوفة صالحة',
      400,
      'INVALID_COMPOSITE_COMPONENTS'
    );
  }
  for (const comp of components) {
    const compId = comp?.productId;
    const compQty = Number(comp?.quantity);
    if (
      compId === undefined ||
      compId === null ||
      compId === '' ||
      !Number.isFinite(compQty) ||
      compQty <= 0
    ) {
      throw new AppError(
        'مكوّن المنتج المركّب يجب أن يحتوي على معرّف صالح وكمية موجبة',
        400,
        'INVALID_COMPOSITE_COMPONENTS'
      );
    }
    if (selfProductId !== null && String(compId) === String(selfProductId)) {
      throw new AppError(
        'لا يمكن للمنتج المركّب أن يشير إلى نفسه كمكوّن',
        400,
        'COMPOSITE_SELF_REFERENCE'
      );
    }
    const subProd = dbInstance
      .prepare('SELECT id, name, status, metadata FROM products WHERE id = ?')
      .get(compId);
    if (!subProd || isProductDeletedOrArchived(subProd)) {
      throw new AppError(
        `المكوّن (${compId}) غير موجود أو محذوف/مؤرشف`,
        400,
        'COMPOSITE_COMPONENT_NOT_ACTIVE'
      );
    }
    if (isCompositeProductRow(subProd)) {
      throw new AppError(
        `لا يمكن إدراج منتج مركّب (${subProd.name}) داخل منتج مركّب آخر`,
        400,
        'COMPOSITE_NESTING_NOT_ALLOWED'
      );
    }
  }
}

function enrichProductForDelta(dbInstance, row) {
  if (!row) return row;
  try {
    const batches = dbInstance
      .prepare(
        "SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate, COALESCE(location, 'shop') as location, costCents FROM product_batches WHERE quantityCents > 0 AND productId = ? ORDER BY expiryDate ASC"
      )
      .all(row.id)
      .map(b => ({
        batchNo: b.batchNo,
        qty: b.qtyCents / 100,
        expiryDate: b.expiryDate,
        location: b.location,
        ...(b.costCents > 0 ? { cost: b.costCents / 100 } : {}),
      }));
    const sales = dbInstance
      .prepare(
        "SELECT date, qty FROM product_daily_sales WHERE date >= date('now', '-30 days') AND productId = ?"
      )
      .all(row.id);
    return {
      ...row,
      expiryBatches: JSON.stringify(batches),
      salesHistory: JSON.stringify(sales),
    };
  } catch {
    return row;
  }
}

function syncProductBatches(
  dbInstance,
  productId,
  expiryBatches,
  defaultCost = 0,
  defaultLocation = 'shop'
) {
  if (expiryBatches === undefined || expiryBatches === null) {
    return { added: [], updated: [], removed: [] };
  }
  let list = [];
  if (typeof expiryBatches === 'string') {
    if (expiryBatches.trim()) {
      try {
        list = JSON.parse(expiryBatches);
      } catch {
        const err = new Error('Invalid expiryBatches JSON format');
        err.statusCode = 400;
        throw err;
      }
    }
  } else if (Array.isArray(expiryBatches)) {
    list = expiryBatches;
  } else {
    const err = new Error('expiryBatches must be an array or JSON string');
    err.statusCode = 400;
    throw err;
  }

  if (!Array.isArray(list)) {
    const err = new Error('expiryBatches must decode to an array');
    err.statusCode = 400;
    throw err;
  }

  if (!hasTable(dbInstance, 'product_batches')) {
    return { added: [], updated: [], removed: [] };
  }

  const existingBatches = dbInstance
    .prepare(
      "SELECT id, batchNumber, COALESCE(location, 'shop') as location, quantityCents, expiryDate FROM product_batches WHERE productId = ?"
    )
    .all(productId);

  const existingMap = new Map();
  for (const eb of existingBatches) {
    existingMap.set(`${eb.batchNumber}::${eb.location || 'shop'}`, eb);
  }

  const seenKeys = new Set();
  const added = [];
  const updated = [];
  const removed = [];
  const insertStmt = dbInstance.prepare(`
    INSERT INTO product_batches (id, productId, batchNumber, location, expiryDate, quantityCents, costCents, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = dbInstance.prepare(`
    UPDATE product_batches 
    SET quantityCents = ?, expiryDate = ?, costCents = ?, location = ?
    WHERE id = ?
  `);
  const deleteStmt = dbInstance.prepare(`
    DELETE FROM product_batches WHERE id = ?
  `);

  for (const b of list) {
    if (!b || !b.batchNo || !b.expiryDate) continue;
    const loc =
      b.location === 'warehouse' ? 'warehouse' : b.location === 'shop' ? 'shop' : defaultLocation;
    const key = `${b.batchNo}::${loc}`;
    seenKeys.add(key);
    const rawQty = b.qty === undefined || b.qty === null || b.qty === '' ? 0 : Number(b.qty);
    if (!Number.isFinite(rawQty) || rawQty < 0) {
      const err = new Error(`Invalid batch quantity for ${b.batchNo}`);
      err.statusCode = 400;
      throw err;
    }
    const qtyCents = Math.round(rawQty * 100);
    const costCents = Math.round((typeof b.cost === 'number' ? b.cost : defaultCost) * 100);

    const existing = existingMap.get(key);
    if (existing) {
      updateStmt.run(qtyCents, b.expiryDate, costCents, loc, existing.id);
      if (existing.quantityCents !== qtyCents || existing.expiryDate !== b.expiryDate) {
        updated.push({
          batchNumber: b.batchNo,
          location: loc,
          fromQtyCents: existing.quantityCents,
          toQtyCents: qtyCents,
        });
      }
    } else {
      const batchId = 'BATCH-' + crypto.randomUUID();
      insertStmt.run(
        batchId,
        productId,
        b.batchNo,
        loc,
        b.expiryDate,
        qtyCents,
        costCents,
        new Date().toISOString()
      );
      added.push({ batchNumber: b.batchNo, location: loc, qtyCents });
    }
  }

  for (const eb of existingBatches) {
    const key = `${eb.batchNumber}::${eb.location || 'shop'}`;
    if (!seenKeys.has(key)) {
      deleteStmt.run(eb.id);
      removed.push({
        batchNumber: eb.batchNumber,
        location: eb.location || 'shop',
        qtyCents: eb.quantityCents,
      });
    }
  }

  return { added, updated, removed };
}

// ==========================================
// GET /api/products
// ==========================================
router.get('/products', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : NaN;
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), 5000)
        : paginated
          ? 200
          : null;
    const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : NaN;
    const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
    const lastId = Number(req.query.last_id || req.query.lastId || req.query.cursor) || 0;
    const search = (req.query.search ?? req.query.q ?? '').toString().trim();
    const category = (req.query.category ?? '').toString().trim();

    const clauses = ["(status IS NULL OR status != 'deleted')"];
    const params = [];

    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, '\\$&');
      const like = `%${escapedSearch}%`;
      clauses.push(
        "(barcode = ? OR wholesaleBarcode = ? OR name LIKE ? ESCAPE '\\' OR barcode LIKE ? ESCAPE '\\' OR wholesaleBarcode LIKE ? ESCAPE '\\')"
      );
      params.push(search, search, like, like, like);
    }

    if (category && category !== 'all' && category !== 'الكل') {
      clauses.push('category = ?');
      params.push(category);
    }

    if (lastId > 0) {
      clauses.push('id > ?');
      params.push(lastId);
    }

    let sql = `SELECT * FROM products WHERE ${clauses.join(' AND ')} ORDER BY id ASC`;
    if (limit !== null) {
      const fetchLimit = paginated ? limit + 1 : limit;
      sql += ' LIMIT ?';
      params.push(fetchLimit);
      if (lastId <= 0 && offset > 0) {
        sql += ' OFFSET ?';
        params.push(offset);
      }
    }

    const rawProducts = db.prepare(sql).all(...params);
    const hasMore = paginated && limit !== null && rawProducts.length > limit;
    const products = hasMore ? rawProducts.slice(0, limit) : rawProducts;

    if (products.length > 0) {
      try {
        const batchesByProd = {};
        const salesByProd = {};
        const productIds = products.map(p => p.id);
        const CHUNK_SIZE = 500;

        for (let i = 0; i < productIds.length; i += CHUNK_SIZE) {
          const chunk = productIds.slice(i, i + CHUNK_SIZE);
          const ph = chunk.map(() => '?').join(',');

          const batches = db
            .prepare(
              `SELECT productId, batchNumber as batchNo, quantityCents as qtyCents, expiryDate, COALESCE(location, 'shop') as location, costCents FROM product_batches WHERE quantityCents > 0 AND productId IN (${ph})`
            )
            .all(...chunk);
          for (const b of batches) {
            if (!batchesByProd[b.productId]) batchesByProd[b.productId] = [];
            batchesByProd[b.productId].push({
              batchNo: b.batchNo,
              qty: b.qtyCents / 100,
              expiryDate: b.expiryDate,
              location: b.location,
              ...(b.costCents > 0 ? { cost: b.costCents / 100 } : {}),
            });
          }

          const sales = db
            .prepare(
              `SELECT productId, date, qty FROM product_daily_sales WHERE date >= date('now', '-30 days') AND productId IN (${ph})`
            )
            .all(...chunk);
          for (const s of sales) {
            if (!salesByProd[s.productId]) salesByProd[s.productId] = [];
            salesByProd[s.productId].push({ date: s.date, qty: s.qty });
          }
        }

        for (const p of products) {
          p.expiryBatches = batchesByProd[p.id] ? JSON.stringify(batchesByProd[p.id]) : '[]';
          p.salesHistory = salesByProd[p.id] ? JSON.stringify(salesByProd[p.id]) : '[]';
        }
      } catch {
        /* ignore if tables not fully migrated yet */
      }
    }

    if (!paginated) {
      return res.json(products);
    }

    const last = products[products.length - 1];
    return res.json({
      items: products,
      hasMore,
      nextCursor: last ? { lastId: last.id } : null,
    });
  } catch (err) {
    sendInternalError(res, err, 'GET /products');
  }
});

// ==========================================
// POST /api/products (Admin + Manager for purchase/OCR intake; below-cost forcePrice remains admin-only)
// ==========================================
router.post(
  '/products',
  requireRole('admin', 'manager'),
  lockDateGuard,
  validateProduct,
  async (req, res) => {
    try {
      const p = req.body;

      if (typeof p.imageUrl === 'string' && p.imageUrl.trim().startsWith('data:image/')) {
        p.imageUrl = await persistDataUrlAsWebp(p.imageUrl, uploadsDir, 'prod');
      }

      if (p.sellPrice !== undefined) p.sellPrice = coerceOptionalSalePrice(p.sellPrice);
      if (p.creditPrice !== undefined) p.creditPrice = coerceOptionalSalePrice(p.creditPrice);
      if (p.wholesalePrice !== undefined)
        p.wholesalePrice = coerceOptionalSalePrice(p.wholesalePrice);
      if (p.semiWholesalePrice !== undefined)
        p.semiWholesalePrice = coerceOptionalSalePrice(p.semiWholesalePrice);
      if (p.metadata !== undefined) {
        p.metadata = normalizePackTiersMetadata(parseMetadataObject(p.metadata));
      }

      const reqShop = p.shopStock !== undefined ? Number(p.shopStock) : 0;
      const reqWh = p.warehouseStock !== undefined ? Number(p.warehouseStock) : 0;
      if (!Number.isFinite(reqShop) || reqShop < 0 || !Number.isFinite(reqWh) || reqWh < 0) {
        return res.status(400).json({
          error: 'لا يمكن إنشاء منتج برصيد مخزون سالب',
          code: 'NEGATIVE_STOCK_NOT_ALLOWED',
        });
      }

      const isIncomingComposite = isCompositeProductRow({ metadata: p.metadata });
      if (isIncomingComposite) {
        p.shopStock = 0;
        p.warehouseStock = 0;
        p.expiryBatches = [];
      }
      const opIdemKey = extractIdempotencyKey(req) || p.idempotencyKey;
      if (opIdemKey) {
        p.idempotencyKey = opIdemKey;
        const existIdem = db
          .prepare('SELECT * FROM products WHERE idempotencyKey = ?')
          .get(opIdemKey);
        if (existIdem)
          return res.json({
            success: true,
            duplicate: true,
            product: existIdem,
            idMap: { [p.id]: existIdem.id },
          });
      }

      const priceCheck = validatePricing(p.buyPrice, {
        sellPrice: p.sellPrice,
        creditPrice: p.creditPrice,
        wholesalePrice: p.wholesalePrice,
        semiWholesalePrice: p.semiWholesalePrice,
      });
      if (!priceCheck.valid) {
        if (!p.forcePrice) {
          return res.status(400).json({
            error: 'Sale price must be greater than purchase price',
            field: priceCheck.field,
            salePrice: priceCheck.salePrice,
            buyPrice: priceCheck.buyPrice,
            code: priceCheck.code,
          });
        }
        const actorRoleName = resolveRoleName(req.user);
        if (actorRoleName && actorRoleName !== 'admin' && actorRoleName !== 'owner') {
          return res.status(403).json({
            error: 'البيع بأقل من سعر التكلفة محصور بصلاحية المالك (admin) فقط.',
            code: 'FORCE_PRICE_ADMIN_ONLY',
          });
        }
      }

      let newProduct;
      let newProductId;
      let idMap = {};
      let initDoc = null;
      db.transaction(() => {
        if (isIncomingComposite) {
          validateCompositeComponents(db, parseMetadataObject(p.metadata), null);
        }

        let existingId = null;
        if (p.barcode && p.barcode.trim() !== '') {
          const exist = db
            .prepare(
              "SELECT id FROM products WHERE barcode = ? AND (status IS NULL OR status != 'deleted')"
            )
            .get(p.barcode);
          if (exist) existingId = exist.id;
        }

        assertBarcodesUniqueAcrossProducts(db, {
          excludeProductId: existingId,
          barcodes: collectProductBarcodes({
            barcode: p.barcode,
            wholesaleBarcode: p.wholesaleBarcode,
            metadata: p.metadata,
          }),
        });

        let existingProd = null;
        if (existingId) {
          existingProd = db
            .prepare(
              'SELECT expiryBatches, shopStock, warehouseStock, buyPrice, buyPriceCents, status, minStock FROM products WHERE id = ?'
            )
            .get(existingId);
          const incomingBatches = Array.isArray(p.expiryBatches) ? p.expiryBatches : [];
          const defaultMergeLoc =
            (Number(p.warehouseStock) || 0) > 0 && (Number(p.shopStock) || 0) <= 0
              ? 'warehouse'
              : 'shop';
          const mergedBatches = mergeExpiryBatchesWithLocation(
            existingProd?.expiryBatches,
            incomingBatches,
            defaultMergeLoc
          );

          const existingShop = Number(existingProd?.shopStock) || 0;
          const existingWarehouse = Number(existingProd?.warehouseStock) || 0;
          const existingQty = existingShop + existingWarehouse;
          const existingPositiveQty = Math.max(0, existingShop) + Math.max(0, existingWarehouse);
          const addedShop = Number(p.shopStock) || 0;
          const addedWarehouse = Number(p.warehouseStock) || 0;
          const addedQty = addedShop + addedWarehouse;
          const coveredShop =
            existingShop < 0 ? Math.min(Math.max(0, addedShop), Math.abs(existingShop)) : 0;
          const coveredWarehouse =
            existingWarehouse < 0
              ? Math.min(Math.max(0, addedWarehouse), Math.abs(existingWarehouse))
              : 0;
          const surplusAddedQty = Math.max(0, addedQty - coveredShop - coveredWarehouse);
          const existingBuyCents =
            existingProd?.buyPriceCents ?? toCents(existingProd?.buyPrice || 0);
          const incomingBuyCents =
            p.buyPrice !== undefined && p.buyPrice !== null
              ? toCents(p.buyPrice)
              : existingBuyCents;
          let resolvedMergeBuyCents = incomingBuyCents;
          if (addedQty > 0 && p.buyPrice !== undefined && p.buyPrice !== null) {
            if (existingPositiveQty > 0 && surplusAddedQty > 0) {
              resolvedMergeBuyCents = computeWeightedAverageCostCents({
                existingQty: existingPositiveQty,
                existingCostCents: existingBuyCents,
                addedQty: surplusAddedQty,
                addedCostCents: incomingBuyCents,
              });
            } else if (existingPositiveQty > 0 && surplusAddedQty === 0) {
              resolvedMergeBuyCents = existingBuyCents;
            } else if (surplusAddedQty > 0) {
              resolvedMergeBuyCents = incomingBuyCents;
            } else if (
              (existingShop + addedShop < 0 || existingWarehouse + addedWarehouse < 0) &&
              existingBuyCents > 0
            ) {
              resolvedMergeBuyCents = existingBuyCents;
            } else {
              resolvedMergeBuyCents = incomingBuyCents;
            }
          }
          const resolvedMergeBuyPrice =
            p.buyPrice !== undefined && p.buyPrice !== null
              ? fromCents(resolvedMergeBuyCents)
              : (existingProd?.buyPrice ?? 0);

          const newMergedTotalStock = existingQty + addedQty;
          const resolvedMergeMinStock =
            p.minStock !== undefined && p.minStock !== null
              ? Number(p.minStock)
              : existingProd?.minStock !== undefined && existingProd?.minStock !== null
                ? Number(existingProd.minStock)
                : 10;
          const effectiveMin =
            Number.isFinite(resolvedMergeMinStock) && resolvedMergeMinStock >= 0
              ? resolvedMergeMinStock
              : 10;
          const autoStatus =
            existingProd?.status === 'deleted' || existingProd?.status === 'archived'
              ? existingProd.status
              : newMergedTotalStock <= 0
                ? 'out'
                : effectiveMin > 0 && newMergedTotalStock <= effectiveMin
                  ? 'low'
                  : 'good';

          db.prepare(
            `
          UPDATE products SET 
            wholesaleBarcode = COALESCE(?, wholesaleBarcode), name = COALESCE(?, name), category = COALESCE(?, category),
            unitType = COALESCE(?, unitType), unitsPerPack = COALESCE(?, unitsPerPack),
            buyPrice = COALESCE(?, buyPrice), buyPriceCents = COALESCE(?, buyPriceCents),
            sellPrice = COALESCE(?, sellPrice), sellPriceCents = COALESCE(?, sellPriceCents),
            creditPrice = COALESCE(?, creditPrice), creditPriceCents = COALESCE(?, creditPriceCents),
            wholesalePrice = COALESCE(?, wholesalePrice), wholesalePriceCents = COALESCE(?, wholesalePriceCents),
            semiWholesalePrice = COALESCE(?, semiWholesalePrice), semiWholesalePriceCents = COALESCE(?, semiWholesalePriceCents),
            shopStock = shopStock + ?, warehouseStock = warehouseStock + ?, minStock = COALESCE(?, minStock),
            expiryBatches = ?, status = COALESCE(?, ?), imageUrl = COALESCE(?, imageUrl),
            allowNegativeStock = COALESCE(?, allowNegativeStock), updated_at = datetime('now')
          WHERE id = ?
        `
          ).run(
            p.wholesaleBarcode,
            p.name,
            p.category,
            p.unitType,
            p.unitsPerPack,
            resolvedMergeBuyPrice,
            resolvedMergeBuyCents,
            p.sellPrice,
            p.sellPrice !== undefined ? toCents(p.sellPrice) : null,
            p.creditPrice,
            p.creditPrice !== undefined ? toCents(p.creditPrice) : null,
            p.wholesalePrice,
            p.wholesalePrice !== undefined ? toCents(p.wholesalePrice) : null,
            p.semiWholesalePrice,
            p.semiWholesalePrice !== undefined ? toCents(p.semiWholesalePrice) : null,
            p.shopStock || 0,
            p.warehouseStock || 0,
            p.minStock,
            JSON.stringify(mergedBatches),
            p.status ?? null,
            autoStatus,
            p.imageUrl,
            p.allowNegativeStock !== undefined
              ? normalizeAllowNegativeStockFlag(p.allowNegativeStock)
              : null,
            existingId
          );
          newProductId = existingId;
          if (incomingBatches.length > 0) {
            syncProductBatches(
              db,
              existingId,
              mergedBatches,
              fromCents(incomingBuyCents),
              defaultMergeLoc
            );
          }
          reconcileBatchesAfterStockChange(db, {
            productId: existingId,
            newShopStock: existingShop + addedShop,
            newWarehouseStock: existingWarehouse + addedWarehouse,
          });
          syncProductExpiryBatchesMirror(db, existingId);
        } else {
          const initBuy = Number(p.buyPrice) || 0;
          const initSell = Number(p.sellPrice) || 0;
          const initCredit = Number(p.creditPrice) || 0;
          const initWholesale = Number(p.wholesalePrice) || 0;
          const initSemiWholesale = Number(p.semiWholesalePrice) || 0;
          const initMinStock =
            p.minStock !== undefined &&
            p.minStock !== null &&
            Number.isFinite(Number(p.minStock)) &&
            Number(p.minStock) >= 0
              ? Number(p.minStock)
              : 10;
          const stmt = db.prepare(`
          INSERT INTO products (
            barcode, wholesaleBarcode, name, category, unitType, unitsPerPack,
            buyPrice, buyPriceCents, sellPrice, sellPriceCents, creditPrice, creditPriceCents,
            wholesalePrice, wholesalePriceCents, semiWholesalePrice, semiWholesalePriceCents,
            shopStock, warehouseStock, minStock, expiryBatches, salesHistory, status, imageUrl, metadata, idempotencyKey, allowNegativeStock
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
          const info = stmt.run(
            p.barcode || '',
            p.wholesaleBarcode || '',
            p.name,
            p.category || '',
            p.unitType || 'piece',
            p.unitsPerPack || 1,
            initBuy,
            toCents(initBuy),
            initSell,
            toCents(initSell),
            initCredit,
            toCents(initCredit),
            initWholesale,
            toCents(initWholesale),
            initSemiWholesale,
            toCents(initSemiWholesale),
            p.shopStock || 0,
            p.warehouseStock || 0,
            initMinStock,
            JSON.stringify(p.expiryBatches || []),
            JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]),
            p.status || 'good',
            p.imageUrl || '',
            JSON.stringify(p.metadata || {}),
            p.idempotencyKey || null,
            p.allowNegativeStock !== undefined
              ? normalizeAllowNegativeStockFlag(p.allowNegativeStock)
              : 0
          );
          newProductId = info.lastInsertRowid;
          syncProductBatches(db, newProductId, p.expiryBatches, initBuy);
          if (isIncomingComposite || (p.shopStock || 0) > 0 || (p.warehouseStock || 0) > 0) {
            reconcileBatchesAfterStockChange(db, {
              productId: newProductId,
              newShopStock: p.shopStock || 0,
              newWarehouseStock: p.warehouseStock || 0,
            });
          }
          syncProductExpiryBatchesMirror(db, newProductId);
        }

        const addedShopQty = Number(p.shopStock) || 0;
        const addedWarehouseQty = Number(p.warehouseStock) || 0;
        const totalAddedQty = addedShopQty + addedWarehouseQty;
        const unitCostCents =
          existingId && p.buyPrice === undefined
            ? (existingProd?.buyPriceCents ?? toCents(existingProd?.buyPrice || 0))
            : toCents(p.buyPrice || 0);

        if (totalAddedQty !== 0) {
          initDoc = recordInventoryVarianceDocAndLedger(db, {
            qtyDelta: totalAddedQty,
            unitCostCents,
            docPrefix: 'DOC-INV-INIT',
            voucherType: existingId ? 'Product Barcode Merge Stock' : 'Initial Stock',
            reference: `PRODUCT-${newProductId}`,
            description: existingId
              ? `إضافة رصيد منتج بالباركود: ${p.name || newProductId}`
              : `رصيد افتتاحي للمنتج: ${p.name || newProductId}`,
            metadata: {
              productId: Number(newProductId),
              shopStock: addedShopQty,
              warehouseStock: addedWarehouseQty,
            },
            actorId: req.user?.id ?? null,
          });
        }

        const initVoucherRef = initDoc?.docId || 'Initial Stock';
        if (addedShopQty > 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: newProductId,
            location: 'shop',
            qtyChange: addedShopQty,
            valuationRateCents: unitCostCents,
            voucherType: 'Manual Adjustment',
            voucherRef: initVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }
        if (addedWarehouseQty > 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: newProductId,
            location: 'warehouse',
            qtyChange: addedWarehouseQty,
            valuationRateCents: unitCostCents,
            voucherType: 'Manual Adjustment',
            voucherRef: initVoucherRef,
            createdBy: req.user?.username || 'system',
          });
        }
        newProduct = enrichProductForDelta(
          db,
          db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId)
        );

        if (p.id && typeof p.id === 'string' && p.id.startsWith('tmp_')) {
          idMap[p.id] = newProductId;
        }
        if (p.idempotencyKey) {
          idem.recordOp(p.idempotencyKey, JSON.stringify({ product: newProduct, idMap }));
        }
      })();
      io.emit('products_delta', [newProduct]);
      if (initDoc) {
        try {
          emitDocumentsDelta(io, db, [initDoc.docId]);
          emitLedgerDelta(io, db, initDoc.docId);
        } catch {
          // ignore in minimal DB schemas
        }
      }
      res.json({ success: true, product: newProduct, idMap });
    } catch (error) {
      if (error instanceof AppError) {
        return res.status(error.statusCode).json({
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(error.field ? { field: error.field } : {}),
          ...(error.details ? { details: error.details } : {}),
        });
      }
      if (
        error &&
        (error.statusCode === 404 || error.statusCode === 400 || error.statusCode === 409)
      ) {
        return res.status(error.statusCode).json({
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
        });
      }
      if (isStockLedgerError(error)) {
        return res.status(500).json({
          error: 'فشل تسجيل الرصيد الافتتاحي للمنتج في دفتر المخزون.',
          code: 'LEDGER_WRITE_FAILED',
        });
      }
      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        if (req.body.idempotencyKey) {
          const again = idem.findOp(req.body.idempotencyKey);
          if (again)
            return res.json({
              success: true,
              duplicate: true,
              ...JSON.parse(again.result_payload),
            });
        }
        return res.status(409).json({
          error: 'الباركود مسجل مسبقاً لصنف آخر',
          code: 'BARCODE_CONFLICT',
        });
      }
      sendInternalError(res, error, 'POST /products');
    }
  }
);

// ==========================================
// PUT /api/products/:id
// ==========================================
router.put('/products/:id', requireRole('admin'), lockDateGuard, async (req, res) => {
  try {
    const { id } = req.params;
    const p = req.body;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      return res.status(400).json({ error: 'Invalid product payload' });
    }
    if (typeof p.imageUrl === 'string' && p.imageUrl.trim().startsWith('data:image/')) {
      p.imageUrl = await persistDataUrlAsWebp(p.imageUrl, uploadsDir, 'prod');
    }
    if (p.name !== undefined && (typeof p.name !== 'string' || !p.name.trim())) {
      return res.status(400).json({ error: 'Product name must be a non-empty string' });
    }
    if (p.sellPrice !== undefined) p.sellPrice = coerceOptionalSalePrice(p.sellPrice);
    if (p.creditPrice !== undefined) p.creditPrice = coerceOptionalSalePrice(p.creditPrice);
    if (p.wholesalePrice !== undefined)
      p.wholesalePrice = coerceOptionalSalePrice(p.wholesalePrice);
    if (p.semiWholesalePrice !== undefined)
      p.semiWholesalePrice = coerceOptionalSalePrice(p.semiWholesalePrice);

    const current = db.prepare('SELECT buyPrice, sellPrice FROM products WHERE id = ?').get(id);
    const shouldCheckPricing =
      p.buyPrice !== undefined ||
      p.sellPrice !== undefined ||
      p.creditPrice !== undefined ||
      p.wholesalePrice !== undefined ||
      p.semiWholesalePrice !== undefined;

    if (shouldCheckPricing) {
      const checkBuyPrice = p.buyPrice !== undefined ? p.buyPrice : current?.buyPrice;
      const checkSellPrice =
        p.sellPrice !== undefined
          ? p.sellPrice
          : p.buyPrice !== undefined
            ? current?.sellPrice
            : undefined;

      const priceCheck = validatePricing(checkBuyPrice, {
        sellPrice: checkSellPrice,
        creditPrice: p.creditPrice,
        wholesalePrice: p.wholesalePrice,
        semiWholesalePrice: p.semiWholesalePrice,
      });

      if (!priceCheck.valid) {
        if (!p.forcePrice) {
          return res.status(400).json({
            error: 'Sale price must be greater than purchase price',
            field: priceCheck.field,
            salePrice: priceCheck.salePrice,
            buyPrice: priceCheck.buyPrice,
            code: priceCheck.code,
          });
        }
        const actorRoleName = resolveRoleName(req.user);
        if (actorRoleName && actorRoleName !== 'admin' && actorRoleName !== 'owner') {
          return res.status(403).json({
            error: 'البيع بأقل من سعر التكلفة محصور بصلاحية المالك (admin) فقط.',
            code: 'FORCE_PRICE_ADMIN_ONLY',
          });
        }
      }
    }
    let updatedProduct;
    let adjDoc = null;
    db.transaction(() => {
      const oldProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!oldProduct) {
        const err = new Error('Product not found');
        err.statusCode = 404;
        throw err;
      }

      const oldShopStock = Number(oldProduct.shopStock) || 0;
      const oldWarehouseStock = Number(oldProduct.warehouseStock) || 0;
      const effectiveShopStock = p.shopStock !== undefined ? Number(p.shopStock) : oldShopStock;
      const effectiveWarehouseStock =
        p.warehouseStock !== undefined ? Number(p.warehouseStock) : oldWarehouseStock;
      const effectiveBuyPrice =
        p.buyPrice !== undefined ? Number(p.buyPrice) : (oldProduct.buyPrice ?? 0);
      const effectiveSellPrice =
        p.sellPrice !== undefined ? Number(p.sellPrice) : (oldProduct.sellPrice ?? 0);
      const effectiveMinStock =
        p.minStock !== undefined ? Number(p.minStock) : (oldProduct.minStock ?? 5);

      const invalidNegativeShop = effectiveShopStock < 0 && effectiveShopStock !== oldShopStock;
      const invalidNegativeWarehouse =
        effectiveWarehouseStock < 0 && effectiveWarehouseStock !== oldWarehouseStock;

      if (
        !Number.isFinite(effectiveShopStock) ||
        invalidNegativeShop ||
        !Number.isFinite(effectiveWarehouseStock) ||
        invalidNegativeWarehouse ||
        !Number.isFinite(effectiveBuyPrice) ||
        effectiveBuyPrice < 0 ||
        !Number.isFinite(effectiveSellPrice) ||
        effectiveSellPrice <= 0
      ) {
        const err = new Error('Invalid negative stock or invalid product price');
        err.statusCode = 400;
        throw err;
      }

      const effectiveBuyCents =
        p.buyPrice !== undefined
          ? toCents(effectiveBuyPrice)
          : (oldProduct.buyPriceCents ?? toCents(oldProduct.buyPrice || 0));

      const resolvedExpiryBatches =
        p.expiryBatches === undefined
          ? oldProduct.expiryBatches || '[]'
          : typeof p.expiryBatches === 'string'
            ? p.expiryBatches
            : JSON.stringify(p.expiryBatches || []);

      const resolvedSalesHistory =
        p.salesHistory === undefined
          ? oldProduct.salesHistory || '[0,0,0,0,0,0,0]'
          : typeof p.salesHistory === 'string'
            ? p.salesHistory
            : JSON.stringify(p.salesHistory || [0, 0, 0, 0, 0, 0, 0]);

      const mergedMetaObj = normalizePackTiersMetadata(
        mergeProductMetadata(oldProduct.metadata, p.metadata)
      );
      validateCompositeComponents(db, mergedMetaObj, oldProduct.id);
      const isCompositeAfterEdit = isCompositeProductRow({ metadata: mergedMetaObj });
      const finalShopStock = isCompositeAfterEdit ? 0 : effectiveShopStock;
      const finalWarehouseStock = isCompositeAfterEdit ? 0 : effectiveWarehouseStock;

      const nextBarcode = p.barcode !== undefined ? p.barcode : oldProduct.barcode;
      const nextWholesaleBarcode =
        p.wholesaleBarcode !== undefined
          ? p.wholesaleBarcode
          : (oldProduct.wholesaleBarcode ?? null);

      assertBarcodesUniqueAcrossProducts(db, {
        excludeProductId: oldProduct.id,
        barcodes: collectProductBarcodes({
          barcode: nextBarcode,
          wholesaleBarcode: nextWholesaleBarcode,
          metadata: mergedMetaObj,
        }),
      });

      const resolvedMetadata =
        p.metadata === undefined ? oldProduct.metadata || '{}' : JSON.stringify(mergedMetaObj);

      const resolvedMinStock =
        Number.isFinite(effectiveMinStock) && effectiveMinStock >= 0 ? effectiveMinStock : 10;
      const totalStockAfterEdit = finalShopStock + finalWarehouseStock;
      const autoStatus =
        oldProduct.status === 'deleted' || oldProduct.status === 'archived'
          ? oldProduct.status
          : totalStockAfterEdit <= 0
            ? 'out'
            : resolvedMinStock > 0 && totalStockAfterEdit <= resolvedMinStock
              ? 'low'
              : 'good';

      const oldAllowNegativeStock = Number(oldProduct.allowNegativeStock || 0) === 1 ? 1 : 0;
      const effectiveAllowNegativeStock =
        p.allowNegativeStock !== undefined
          ? normalizeAllowNegativeStockFlag(p.allowNegativeStock)
          : oldAllowNegativeStock;

      const finalCreditPrice =
        p.creditPrice !== undefined ? p.creditPrice : (oldProduct.creditPrice ?? 0);
      const finalWholesalePrice =
        p.wholesalePrice !== undefined ? p.wholesalePrice : (oldProduct.wholesalePrice ?? 0);
      const finalSemiWholesalePrice =
        p.semiWholesalePrice !== undefined
          ? p.semiWholesalePrice
          : (oldProduct.semiWholesalePrice ?? 0);

      const stmt = db.prepare(`
        UPDATE products SET
          barcode = ?, wholesaleBarcode = ?, name = ?, category = ?, unitType = ?, unitsPerPack = ?,
          buyPrice = ?, buyPriceCents = ?, sellPrice = ?, sellPriceCents = ?,
          creditPrice = ?, creditPriceCents = ?, wholesalePrice = ?, wholesalePriceCents = ?,
          semiWholesalePrice = ?, semiWholesalePriceCents = ?,
          shopStock = ?, warehouseStock = ?, minStock = ?, expiryBatches = ?, salesHistory = ?, status = ?,
          imageUrl = ?, metadata = ?, allowNegativeStock = ?
        WHERE id = ?
      `);
      stmt.run(
        p.barcode !== undefined ? p.barcode : oldProduct.barcode,
        p.wholesaleBarcode !== undefined
          ? p.wholesaleBarcode
          : (oldProduct.wholesaleBarcode ?? null),
        p.name !== undefined ? p.name : oldProduct.name,
        p.category !== undefined ? p.category : (oldProduct.category ?? 'عام'),
        p.unitType !== undefined ? p.unitType : (oldProduct.unitType ?? 'piece'),
        p.unitsPerPack !== undefined ? p.unitsPerPack : (oldProduct.unitsPerPack ?? 1),
        effectiveBuyPrice,
        effectiveBuyCents,
        effectiveSellPrice,
        toCents(effectiveSellPrice),
        finalCreditPrice,
        toCents(finalCreditPrice || 0),
        finalWholesalePrice,
        toCents(finalWholesalePrice || 0),
        finalSemiWholesalePrice,
        toCents(finalSemiWholesalePrice || 0),
        finalShopStock,
        finalWarehouseStock,
        resolvedMinStock,
        isCompositeAfterEdit ? '[]' : resolvedExpiryBatches,
        resolvedSalesHistory,
        p.status !== undefined ? p.status : autoStatus,
        p.imageUrl !== undefined ? p.imageUrl : (oldProduct.imageUrl ?? null),
        resolvedMetadata,
        effectiveAllowNegativeStock,
        id
      );

      if (effectiveAllowNegativeStock !== oldAllowNegativeStock) {
        logAudit(
          req.user?.username || 'system',
          'UPDATE_PRODUCT_NEGATIVE_STOCK_FLAG',
          'product',
          String(id),
          {
            productName: p.name !== undefined ? p.name : oldProduct.name,
            oldValue: oldAllowNegativeStock,
            newValue: effectiveAllowNegativeStock,
          },
          req.ip
        );
      }

      let batchSyncDelta = null;
      if (isCompositeAfterEdit) {
        syncProductBatches(db, id, [], effectiveBuyPrice);
      } else if (p.expiryBatches !== undefined) {
        batchSyncDelta = syncProductBatches(db, id, p.expiryBatches, effectiveBuyPrice);
        if (
          batchSyncDelta &&
          (batchSyncDelta.added.length > 0 ||
            batchSyncDelta.updated.length > 0 ||
            batchSyncDelta.removed.length > 0)
        ) {
          logAudit(
            req.user?.username || 'system',
            'PRODUCT_BATCHES_SYNCED',
            'product',
            String(id),
            batchSyncDelta,
            req.ip
          );
        }
      }

      if (oldProduct) {
        const shopDiff = finalShopStock - oldShopStock;
        const warehouseDiff = finalWarehouseStock - oldWarehouseStock;
        if (shopDiff !== 0 || warehouseDiff !== 0 || isCompositeAfterEdit) {
          reconcileBatchesAfterStockChange(db, {
            productId: oldProduct.id,
            newShopStock: finalShopStock,
            newWarehouseStock: finalWarehouseStock,
          });
        }
        if (
          p.expiryBatches !== undefined ||
          shopDiff !== 0 ||
          warehouseDiff !== 0 ||
          isCompositeAfterEdit
        ) {
          syncProductExpiryBatchesMirror(db, oldProduct.id);
        }
        const netQtyDiff = shopDiff + warehouseDiff;
        const oldBuyCents =
          typeof oldProduct.buyPriceCents === 'number'
            ? oldProduct.buyPriceCents
            : toCents(oldProduct.buyPrice || 0);
        const oldTotalStock = oldShopStock + oldWarehouseStock;
        const isPureReval = netQtyDiff === 0;
        const oldValCents = isPureReval
          ? mulCents(oldBuyCents, Math.max(0, oldTotalStock))
          : mulCents(oldBuyCents, oldTotalStock);
        const newValCents = isPureReval
          ? mulCents(effectiveBuyCents, Math.max(0, totalStockAfterEdit))
          : mulCents(effectiveBuyCents, totalStockAfterEdit);
        const totalValueDeltaCents = newValCents - oldValCents;

        if (totalValueDeltaCents !== 0) {
          adjDoc = recordInventoryVarianceDocAndLedger(db, {
            rawValueCents: totalValueDeltaCents,
            unitCostCents: effectiveBuyCents,
            docPrefix: isPureReval ? 'DOC-REVAL' : 'DOC-INV-EDIT',
            voucherType: isPureReval ? 'Inventory Revaluation' : 'Manual Product Stock Edit',
            reference: `PRODUCT-${oldProduct.id}`,
            description: isPureReval
              ? `إعادة تقييم مخزون: ${p.name || oldProduct.name || oldProduct.id}`
              : `تعديل رصيد المنتج: ${p.name || oldProduct.name || oldProduct.id}`,
            metadata: {
              productId: oldProduct.id,
              shopDiff,
              warehouseDiff,
              oldBuyCents,
              newBuyCents: effectiveBuyCents,
              totalValueDeltaCents,
            },
            actorId: req.user?.id ?? null,
          });
        }

        const voucherRef = adjDoc?.docId || null;
        if (shopDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'shop',
            qtyChange: shopDiff,
            valuationRateCents: effectiveBuyCents,
            voucherType: 'Manual Adjustment',
            voucherRef,
            createdBy: req.user?.username || 'system',
          });
        }
        if (warehouseDiff !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: oldProduct.id,
            location: 'warehouse',
            qtyChange: warehouseDiff,
            valuationRateCents: effectiveBuyCents,
            voucherType: 'Manual Adjustment',
            voucherRef,
            createdBy: req.user?.username || 'system',
          });
        }

        logAudit(
          req.user?.username || 'system',
          'PRODUCT_UPDATE',
          'product',
          String(oldProduct.id),
          {
            oldBuyPrice: oldProduct.buyPrice,
            newBuyPrice: effectiveBuyPrice,
            oldShopStock,
            newShopStock: finalShopStock,
            oldWarehouseStock,
            newWarehouseStock: finalWarehouseStock,
            totalValueDeltaCents,
          },
          req.ip
        );

        appendFromActor(db, {
          actor: req.user?.username || req.user?.fullName || 'system',
          action: 'PRODUCT_UPDATED',
          entityType: 'product',
          entityId: String(oldProduct.id),
          ip: req.ip || null,
          details: {
            oldBuyPrice: oldProduct.buyPrice,
            newBuyPrice: effectiveBuyPrice,
            oldSellPrice: oldProduct.sellPrice,
            newSellPrice: effectiveSellPrice,
            oldShopStock,
            newShopStock: finalShopStock,
            oldWarehouseStock,
            newWarehouseStock: finalWarehouseStock,
            totalValueDeltaCents,
          },
        });
      }

      updatedProduct = enrichProductForDelta(
        db,
        db.prepare('SELECT * FROM products WHERE id = ?').get(id)
      );
    })();
    io.emit('products_delta', [updatedProduct]);
    if (adjDoc) {
      try {
        emitDocumentsDelta(io, db, [adjDoc.docId]);
        emitLedgerDelta(io, db, adjDoc.docId);
      } catch {
        // ignore in minimal DB schemas
      }
    }
    res.json({ success: true, product: updatedProduct });
  } catch (error) {
    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.field ? { field: error.field } : {}),
        ...(error.details ? { details: error.details } : {}),
      });
    }
    if (
      error &&
      (error.statusCode === 404 || error.statusCode === 400 || error.statusCode === 409)
    ) {
      return res.status(error.statusCode).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }
    if (String(error?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({
        error: 'الباركود مسجل مسبقاً لصنف آخر',
        code: 'BARCODE_CONFLICT',
      });
    }
    if (isStockLedgerError(error)) {
      return res.status(500).json({
        error: 'فشل تعديل رصيد المخزون في دفتر المخزون.',
        code: 'LEDGER_WRITE_FAILED',
      });
    }
    sendInternalError(res, error, 'PUT /products/:id');
  }
});

// ==========================================
// DELETE /api/products/:id
// ==========================================
router.delete('/products/:id', requireRole('admin'), lockDateGuard, (req, res) => {
  try {
    const { id } = req.params;
    const forceDelete = req.query?.force === 'true' || req.body?.force === true;
    const prod = db
      .prepare(
        'SELECT id, name, barcode, wholesaleBarcode, buyPrice, buyPriceCents, shopStock, warehouseStock, metadata FROM products WHERE id = ?'
      )
      .get(id);
    if (!prod) {
      return res.status(404).json({ success: false, error: 'المنتج غير موجود' });
    }

    // Block deletion if referenced as a component in an active composite bundle
    const activeComposites = db
      .prepare(
        `SELECT id, name, metadata FROM products
         WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
           AND id != ?
           AND metadata IS NOT NULL
           AND metadata LIKE '%isComposite%'`
      )
      .all(prod.id);
    for (const bundle of activeComposites) {
      const bMeta = parseMetadataObject(bundle.metadata);
      if (
        isCompositeProductRow({ metadata: bMeta }) &&
        Array.isArray(bMeta.components) &&
        bMeta.components.some(c => String(c?.productId) === String(prod.id))
      ) {
        return res.status(409).json({
          success: false,
          code: 'COMPONENT_IN_USE_BY_COMPOSITE',
          error: `لا يمكن حذف المنتج "${prod.name}" لأنه مكوّن داخل العرض المركّب "${bundle.name}"`,
        });
      }
    }

    const shopQty = Number(prod.shopStock) || 0;
    const warehouseQty = Number(prod.warehouseStock) || 0;
    if (!forceDelete && (shopQty !== 0 || warehouseQty !== 0)) {
      const hasNegativeStock = shopQty < 0 || warehouseQty < 0;
      return res.status(409).json({
        success: false,
        code: 'PRODUCT_HAS_STOCK',
        error: hasNegativeStock
          ? `لا يمكن حذف المنتج "${prod.name}" لوجود رصيد سالب قيد التسوية (${shopQty + warehouseQty})`
          : `لا يمكن حذف المنتج "${prod.name}" لوجود رصيد متوفر (${shopQty + warehouseQty})`,
      });
    }

    let writeoffDoc = null;
    db.transaction(() => {
      if (forceDelete && (shopQty !== 0 || warehouseQty !== 0)) {
        const unitCostCents = prod.buyPriceCents ?? toCents(prod.buyPrice || 0);
        const netQtyDelta = -(shopQty + warehouseQty);
        writeoffDoc = recordInventoryVarianceDocAndLedger(db, {
          qtyDelta: netQtyDelta,
          unitCostCents,
          docPrefix: 'DOC-INV-DEL',
          voucherType: 'Product Force Delete Writeoff',
          reference: `DEL-PROD-${prod.id}`,
          description: `شطب مخزون عند الحذف القسري للمنتج: ${prod.name}`,
          metadata: {
            productId: prod.id,
            shopQtyBefore: shopQty,
            warehouseQtyBefore: warehouseQty,
          },
          actorId: req.user?.id ?? null,
        });
        const vRef = writeoffDoc?.docId || `DEL-PROD-${prod.id}`;
        if (shopQty !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: 'shop',
            qtyChange: -shopQty,
            valuationRateCents: unitCostCents,
            voucherType: 'Manual Adjustment',
            voucherRef: vRef,
            createdBy: req.user?.username || 'system',
          });
        }
        if (warehouseQty !== 0) {
          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: 'warehouse',
            qtyChange: -warehouseQty,
            valuationRateCents: unitCostCents,
            voucherType: 'Manual Adjustment',
            voucherRef: vRef,
            createdBy: req.user?.username || 'system',
          });
        }
        db.prepare('UPDATE products SET shopStock = 0, warehouseStock = 0 WHERE id = ?').run(
          prod.id
        );
        if (hasTable(db, 'product_batches')) {
          db.prepare('DELETE FROM product_batches WHERE productId = ?').run(prod.id);
        }
      }

      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(id);
        try {
          deleteEntityAttachments('product', id);
        } catch {
          /* ignore attachment cleanup failure if optional table missing */
        }
      } catch (dbErr) {
        if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
          const prevMeta = parseMetadataObject(prod.metadata);
          const nextMeta = {
            ...prevMeta,
            ...(prod.barcode ? { deletedBarcode: prod.barcode } : {}),
            ...(prod.wholesaleBarcode ? { deletedWholesaleBarcode: prod.wholesaleBarcode } : {}),
          };
          db.prepare(
            "UPDATE products SET status = 'deleted', barcode = NULL, wholesaleBarcode = NULL, metadata = ?, updated_at = datetime('now') WHERE id = ?"
          ).run(JSON.stringify(nextMeta), id);
        } else {
          throw dbErr;
        }
      }
    })();

    io.emit('products_deleted', id);
    if (writeoffDoc?.docId) {
      io.emit('stock_ledger_updated', true);
      try {
        emitDocumentsDelta(io, db, [writeoffDoc.docId]);
        emitLedgerDelta(io, db, writeoffDoc.docId);
      } catch {
        // ignore in minimal DB schemas
      }
    }
    res.json({ success: true });
  } catch (error) {
    sendInternalError(res, error, 'DELETE /products/:id');
  }
});

// GET /api/products/:id/batches
router.get(
  '/products/:id/batches',
  requireRole('admin', 'manager', 'cashier'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const batches = db
      .prepare(
        `
    SELECT id, batchNumber, expiryDate,
           COALESCE(location, 'shop') as location,
           quantityCents / 100.0 as quantity,
           costCents
    FROM product_batches
    WHERE productId = ? AND quantityCents > 0
    ORDER BY expiryDate ASC
  `
      )
      .all(id);
    res.json({ batches });
  })
);

// POST /api/products/:id/batches
router.post(
  '/products/:id/batches',
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { batchNo, expiryDate, qty, cost, location } = req.body;
    if (!batchNo || !expiryDate) {
      return res.status(400).json({ error: 'batchNo and expiryDate are required' });
    }
    const qtyVal = qty === undefined || qty === null || qty === '' ? 0 : Number(qty);
    if (!Number.isFinite(qtyVal) || qtyVal < 0) {
      return res.status(400).json({ error: 'qty must be a valid non-negative number' });
    }
    const costVal = Number(cost) || 0;

    const { notFound, batches, updatedProduct, varianceDoc } = upsertDirectProductBatch(db, {
      productId: id,
      batchNo,
      expiryDate,
      qtyVal,
      costVal,
      location,
      actor: req.user?.username || 'system',
      actorId: req.user?.id ?? null,
      ip: req.ip,
    });

    if (notFound) {
      return res.status(404).json({ error: 'Product not found' });
    }
    if (updatedProduct) {
      io.emit('products_delta', [updatedProduct]);
    }
    io.emit('stock_ledger_updated', true);
    if (varianceDoc?.docId) {
      emitDocumentsDelta(io, db, [varianceDoc.docId]);
      emitLedgerDelta(io, db, varianceDoc.docId);
    }
    res.json({ success: true, batches, product: updatedProduct });
  })
);

// DELETE /api/products/:id/batches/:batchNo
router.delete(
  '/products/:id/batches/:batchNo',
  requireRole('admin', 'manager'),
  lockDateGuard,
  asyncHandler(async (req, res) => {
    const { id, batchNo } = req.params;
    const targetLocation = req.query?.location;

    const { notFound, batches, updatedProduct, varianceDoc } = deleteDirectProductBatch(db, {
      productId: id,
      batchNo,
      targetLocation,
      actor: req.user?.username || 'system',
      actorId: req.user?.id ?? null,
      ip: req.ip,
    });

    if (notFound) {
      return res.status(404).json({ error: 'Product not found' });
    }
    if (updatedProduct) {
      io.emit('products_delta', [updatedProduct]);
    }
    io.emit('stock_ledger_updated', true);
    if (varianceDoc?.docId) {
      emitDocumentsDelta(io, db, [varianceDoc.docId]);
      emitLedgerDelta(io, db, varianceDoc.docId);
    }
    res.json({ success: true, batches, product: updatedProduct });
  })
);

// GET /api/batches/expiring
router.get(
  '/batches/expiring',
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const rawDays = req.query.days;
    const parsedDays =
      rawDays !== undefined && rawDays !== null && String(rawDays).trim() !== ''
        ? parseInt(String(rawDays), 10)
        : 30;
    const days = Number.isFinite(parsedDays) ? Math.max(0, Math.min(365, parsedDays)) : 30;
    const rawLocation = String(req.query.location || 'all')
      .trim()
      .toLowerCase();
    const locationFilter =
      rawLocation === 'shop' || rawLocation === 'warehouse' ? rawLocation : 'all';

    const todayAlgiers = formatAlgiersDateKey();
    const cutoffDateObj = new Date(`${todayAlgiers}T12:00:00Z`);
    cutoffDateObj.setUTCDate(cutoffDateObj.getUTCDate() + days);
    const cutoff = cutoffDateObj.toISOString().slice(0, 10);

    const locationClause = locationFilter === 'all' ? '' : "AND COALESCE(pb.location, 'shop') = ?";
    const params = locationFilter === 'all' ? [cutoff] : [cutoff, locationFilter];

    const batches = db
      .prepare(
        `
    SELECT pb.*, COALESCE(pb.location, 'shop') AS location,
           p.name as productName, p.barcode, p.unitType, p.sellPriceCents
    FROM product_batches pb
    JOIN products p ON p.id = pb.productId
    WHERE pb.expiryDate <= ?
      AND pb.quantityCents > 0
      ${locationClause}
      AND (p.status IS NULL OR (p.status != 'deleted' AND p.status != 'archived'))
      AND (p.metadata IS NULL OR COALESCE(json_extract(p.metadata, '$.isComposite'), 0) NOT IN (1, 'true'))
    ORDER BY pb.expiryDate ASC
  `
      )
      .all(...params);
    res.json({ batches, cutoffDate: cutoff, daysAhead: days, location: locationFilter });
  })
);

// POST /api/products/bulk-update-fields
router.post(
  '/products/bulk-update-fields',
  requireRole('admin', 'manager'),
  lockDateGuard,
  (req, res) => {
    try {
      const rawIds = req.body?.productIds;
      const updates = req.body?.updates;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: 'يجب تحديد منتج واحد على الأقل للتحديث الجماعي' });
      }
      if (rawIds.length > 5000) {
        return res
          .status(400)
          .json({ success: false, error: 'الحد الأقصى 5000 منتج في العملية الواحدة' });
      }
      if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
        return res.status(400).json({ success: false, error: 'حقول التحديث مطلوبة' });
      }

      const ids = [
        ...new Set(rawIds.map(v => Number(v)).filter(n => Number.isInteger(n) && n > 0)),
      ];
      if (ids.length === 0) {
        return res.status(400).json({ success: false, error: 'معرّفات المنتجات غير صالحة' });
      }

      const hasCategory = updates.category !== undefined && updates.category !== null;
      const hasMinStock = updates.minStock !== undefined && updates.minStock !== null;
      if (!hasCategory && !hasMinStock) {
        return res.status(400).json({
          success: false,
          error: 'يرجى اختيار حقل واحد على الأقل (التصنيف أو حد النواقص)',
        });
      }

      let cleanCategory = null;
      if (hasCategory) {
        cleanCategory = String(updates.category).trim().slice(0, 80);
        if (!cleanCategory) {
          return res
            .status(400)
            .json({ success: false, error: 'اسم التصنيف لا يمكن أن يكون فارغاً' });
        }
      }

      let cleanMinStock = null;
      if (hasMinStock) {
        const parsed = Number(updates.minStock);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
          return res
            .status(400)
            .json({ success: false, error: 'حد النواقص يجب أن يكون رقماً >= 0' });
        }
        cleanMinStock = Math.round(parsed * 1000) / 1000;
      }

      let updatedCount = 0;
      const actor = req.user?.username || req.user?.fullName || 'system';

      db.transaction(() => {
        const selectStmt = db.prepare(
          'SELECT id, shopStock, warehouseStock, status FROM products WHERE id = ?'
        );
        const updateBothStmt = db.prepare(
          "UPDATE products SET category = ?, minStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
        );
        const updateCatStmt = db.prepare(
          "UPDATE products SET category = ?, updated_at = datetime('now') WHERE id = ?"
        );
        const updateMinStmt = db.prepare(
          "UPDATE products SET minStock = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
        );

        for (const pid of ids) {
          const row = selectStmt.get(pid);
          if (!row || row.status === 'deleted' || row.status === 'archived') continue;
          const total = (Number(row.shopStock) || 0) + (Number(row.warehouseStock) || 0);
          const nextStatus = hasMinStock
            ? total <= 0
              ? 'out'
              : cleanMinStock > 0 && total <= cleanMinStock
                ? 'low'
                : 'good'
            : row.status;

          if (hasCategory && hasMinStock) {
            updateBothStmt.run(cleanCategory, cleanMinStock, nextStatus, pid);
          } else if (hasCategory) {
            updateCatStmt.run(cleanCategory, pid);
          } else {
            updateMinStmt.run(cleanMinStock, nextStatus, pid);
          }
          updatedCount += 1;
        }

        appendFromActor(db, {
          actor,
          action: 'PRODUCT_BULK_UPDATE_FIELDS',
          entityType: 'inventory',
          entityId: `bulk_${updatedCount}`,
          ip: req.ip || null,
          details: {
            requestedCount: ids.length,
            updatedCount,
            ...(hasCategory ? { category: cleanCategory } : {}),
            ...(hasMinStock ? { minStock: cleanMinStock } : {}),
          },
        });
      })();

      try {
        logAudit(
          actor,
          'PRODUCT_BULK_UPDATE_FIELDS',
          'inventory',
          `bulk_${updatedCount}`,
          {
            updatedCount,
            ...(hasCategory ? { category: cleanCategory } : {}),
            ...(hasMinStock ? { minStock: cleanMinStock } : {}),
          },
          req.ip
        );
      } catch {
        /* ignore audit error */
      }

      if (updatedCount > 0) {
        io.emit('products_updated', { refresh: true });
      }
      res.json({ success: true, updatedCount });
    } catch (error) {
      sendInternalError(res, error, 'POST /products/bulk-update-fields', {
        includeSuccessFalse: true,
      });
    }
  }
);

module.exports = { router };
