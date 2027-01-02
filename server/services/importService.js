const crypto = require('crypto');
const dbModule = require('../db');
const { logAudit } = require('./auditService');
const { appendFromActor } = require('./auditLog.service');
const {
  normalizeSalePriceDinars,
  validatePricing,
  toCents,
  fromCents,
  addCents,
  mulCents,
} = require('../money');
const { ceilToDinarCents } = require('../settlementRounding');
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const {
  recordInventoryVarianceDocAndLedger,
  hasTable,
  hasColumn,
  resolveExistingUserId,
} = require('./inventoryAdjustmentLedger');
const { recordCustomerOpeningBalance } = require('./customerOpeningBalanceService');
const { recordSupplierOpeningBalance } = require('./supplierOpeningBalanceService');
const { emitDocumentsDelta, emitLedgerDelta, emitSuppliersDelta } = require('./realtimeDelta');
const { isFractionalUnitType } = require('../checkoutGuards');
const { collectProductBarcodes } = require('./barcodeUniquenessService');

const MAX_IMPORT_ROWS_PER_REQUEST = 1000;
const DELTA_EMIT_LIMIT = 200;

const UNIT_SYNONYMS = {
  piece: 'piece',
  pcs: 'piece',
  unit: 'piece',
  قطعة: 'piece',
  حبة: 'piece',
  وحدة: 'piece',
  carton: 'carton',
  pack: 'carton',
  box: 'carton',
  كرتون: 'carton',
  علبة: 'carton',
  باكي: 'carton',
  كيس: 'carton',
  kilo: 'kilo',
  kg: 'kilo',
  كيلو: 'kilo',
  كغ: 'kilo',
  كلغ: 'kilo',
  weight: 'weight',
  وزن: 'weight',
  ميزان: 'weight',
  g: 'g',
  gram: 'g',
  غرام: 'g',
  غ: 'g',
  liter: 'liter',
  litre: 'liter',
  l: 'liter',
  لتر: 'liter',
  ل: 'liter',
  meter: 'meter',
  m: 'meter',
  متر: 'meter',
};

function parseImportScaleFlag(raw) {
  if (raw === true || raw === 1) return true;
  if (raw === false || raw === 0 || raw === undefined || raw === null) return false;
  const s = String(raw).trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'نعم', 'صحيح', 'ميزان', 'وزن'].includes(s);
}

function normalizeImportedUnitType(rawUnit, scaleFlag) {
  const s = rawUnit !== undefined && rawUnit !== null ? String(rawUnit).trim().toLowerCase() : '';
  if (s) {
    return UNIT_SYNONYMS[s] || s;
  }
  return scaleFlag ? 'kilo' : 'piece';
}

function resolveBatchMetadata({ entityType, importBatchId, idempotencyKey }) {
  const cleanBatchId =
    typeof importBatchId === 'string' && importBatchId.trim()
      ? importBatchId.trim().slice(0, 128)
      : `IMP-${crypto.randomUUID()}`;
  const cleanKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 256)
      : null;

  const hasExplicitBatch = typeof importBatchId === 'string' && importBatchId.trim().length > 0;
  const lookupKey = cleanKey
    ? `${entityType}:${cleanKey}`
    : hasExplicitBatch
      ? `${entityType}:batch:${cleanBatchId}`
      : null;
  const persistKey = lookupKey || `${entityType}:auto:${cleanBatchId}`;

  return { batchId: cleanBatchId, lookupKey, persistKey };
}

function stripControlChars(raw) {
  const input = raw === undefined || raw === null ? '' : String(raw);
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += input[i];
    }
  }
  return out;
}

const PLACEHOLDER_PHONE_RE = /^(?:0{1,4}|[-_./\\]+|بدون|لا\s*يوجد|none|null|n\/a)$/i;

function sanitizeImportedPhone(raw) {
  const cleaned = stripControlChars(raw)
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
  if (!cleaned || PLACEHOLDER_PHONE_RE.test(cleaned)) return '';
  return cleaned;
}

function parseServerLocalizedAmount(raw) {
  if (typeof raw === 'number') {
    return raw > -0.005 && raw < 0.005 ? 0 : raw;
  }
  if (raw === undefined || raw === null || raw === '') return 0;
  const normalized = String(raw)
    .replace(/[\u0660-\u0669]/g, ch => String.fromCharCode(ch.charCodeAt(0) - (0x0660 - 0x0030)))
    .replace(/[\u06f0-\u06f9]/g, ch => String.fromCharCode(ch.charCodeAt(0) - (0x06f0 - 0x0030)))
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, '')
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/دينار\s*جزائري|دينار|د\.?\s*ج/g, '')
    .replace(/(^|[^a-zA-Z])(dzd|da)(?=[^a-zA-Z]|$)/gi, '$1')
    .trim()
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '');
  if (!normalized) return 0;
  const lastComma = normalized.lastIndexOf(',');
  const lastDot = normalized.lastIndexOf('.');
  let num;
  if (lastComma !== -1 && lastDot !== -1) {
    num =
      lastComma > lastDot
        ? Number(normalized.replace(/\./g, '').replace(',', '.'))
        : Number(normalized.replace(/,/g, ''));
  } else if (lastComma !== -1) {
    num = Number(normalized.replace(',', '.'));
  } else {
    num = Number(normalized);
  }
  if (!Number.isFinite(num)) return NaN;
  return num > -0.005 && num < 0.005 ? 0 : num;
}

function isCorruptImportUrlBarcode(code) {
  if (!code || typeof code !== 'string') return false;
  return /https?:\/\//i.test(code) || code.includes('\\000026') || code.includes('\u0016');
}

function parseImportedAdditionalBarcodes(raw, primaryBarcode = '') {
  const cleanPrimary = stripControlChars(primaryBarcode).trim();
  let parts = [];
  if (Array.isArray(raw)) {
    parts = raw;
  } else if (typeof raw === 'string') {
    parts = raw.split(/[,;|\r\n]+/);
  } else if (raw !== undefined && raw !== null && raw !== '') {
    parts = [String(raw)];
  }
  const seen = new Set();
  const result = [];
  for (const item of parts) {
    const cleaned = stripControlChars(item).trim();
    if (
      !cleaned ||
      cleaned === cleanPrimary ||
      seen.has(cleaned) ||
      isCorruptImportUrlBarcode(cleaned)
    ) {
      continue;
    }
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function sanitizeImportMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    return {
      fileName: null,
      fileSha256: null,
      totalRows: null,
      negativeZeroedCount: null,
      mergedMultiBarcodeGroups: null,
      subDinarZeroedCount: null,
      excludedPlaceholderCount: null,
    };
  }
  let fileName = null;
  if (typeof rawMeta.fileName === 'string') {
    const rawBase = rawMeta.fileName.split(/[/\\]/).pop() || '';
    const cleaned = stripControlChars(rawBase).trim().slice(0, 180);
    if (cleaned) fileName = cleaned;
  }
  let fileSha256 = null;
  if (typeof rawMeta.fileSha256 === 'string') {
    const hex = rawMeta.fileSha256.trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(hex)) fileSha256 = hex;
  }
  const parseSafeCount = val => {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    return Number.isInteger(num) && num >= 0 && num <= 1000000 ? num : null;
  };
  return {
    fileName,
    fileSha256,
    totalRows: parseSafeCount(rawMeta.totalRows),
    negativeZeroedCount: parseSafeCount(rawMeta.negativeZeroedCount),
    mergedMultiBarcodeGroups: parseSafeCount(rawMeta.mergedMultiBarcodeGroups),
    subDinarZeroedCount: parseSafeCount(rawMeta.subDinarZeroedCount),
    excludedPlaceholderCount: parseSafeCount(rawMeta.excludedPlaceholderCount),
  };
}

function buildAuditMetaFields(sanitizedMeta) {
  return {
    ...(sanitizedMeta.fileName ? { fileName: sanitizedMeta.fileName } : {}),
    ...(sanitizedMeta.fileSha256 ? { fileSha256: sanitizedMeta.fileSha256 } : {}),
    ...(sanitizedMeta.totalRows !== null ? { totalRows: sanitizedMeta.totalRows } : {}),
    ...(sanitizedMeta.negativeZeroedCount !== null && sanitizedMeta.negativeZeroedCount > 0
      ? { negativeZeroedCount: sanitizedMeta.negativeZeroedCount }
      : {}),
    ...(sanitizedMeta.mergedMultiBarcodeGroups !== null &&
    sanitizedMeta.mergedMultiBarcodeGroups > 0
      ? { mergedMultiBarcodeGroups: sanitizedMeta.mergedMultiBarcodeGroups }
      : {}),
    ...(sanitizedMeta.subDinarZeroedCount !== null && sanitizedMeta.subDinarZeroedCount > 0
      ? { subDinarZeroedCount: sanitizedMeta.subDinarZeroedCount }
      : {}),
    ...(sanitizedMeta.excludedPlaceholderCount !== null &&
    sanitizedMeta.excludedPlaceholderCount > 0
      ? { excludedPlaceholderCount: sanitizedMeta.excludedPlaceholderCount }
      : {}),
  };
}

function pushImportError(errors, errorDetails, entry) {
  const rowNum = Number(entry.row) || 0;
  errors.push(`السطر ${rowNum}: ${entry.message}`);
  errorDetails.push({
    row: rowNum,
    code: entry.code || 'ROW_VALIDATION_ERROR',
    message: entry.message,
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.barcode ? { barcode: entry.barcode } : {}),
    ...(entry.phone ? { phone: entry.phone } : {}),
  });
}

function buildDuplicateReplayPayload(snapshotRaw, fallbackBatchId) {
  let parsed = {};
  try {
    parsed = typeof snapshotRaw === 'string' ? JSON.parse(snapshotRaw) : snapshotRaw || {};
  } catch {
    parsed = {};
  }

  return {
    ...parsed,
    success: true,
    duplicate: true,
    imported: 0,
    previousImported: Number(parsed.imported || 0),
    ...(parsed.updated !== undefined
      ? { updated: 0, previousUpdated: Number(parsed.updated || 0) }
      : {}),
    ...(parsed.created !== undefined
      ? { created: 0, previousCreated: Number(parsed.created || 0) }
      : {}),
    ...(parsed.unchanged !== undefined ? { unchanged: Number(parsed.unchanged || 0) } : {}),
    ...(parsed.notFound !== undefined ? { notFound: Number(parsed.notFound || 0) } : {}),
    skipped: Number(parsed.skipped || 0),
    zeroCostCount: Number(parsed.zeroCostCount || 0),
    importBatchId: parsed.importBatchId || fallbackBatchId,
    errors: Array.isArray(parsed.errors) ? parsed.errors : [],
    errorDetails: Array.isArray(parsed.errorDetails) ? parsed.errorDetails : [],
  };
}

function findExistingImportBatch(db, lookupKey) {
  if (!lookupKey) return null;
  return db
    .prepare('SELECT response_snapshot FROM import_batches WHERE idempotency_key = ?')
    .get(lookupKey);
}

function saveImportBatchRecord(
  db,
  {
    entityType,
    batchId,
    idempotencyKey,
    importedCount,
    skippedCount,
    zeroCostCount = 0,
    adjustmentDocId = null,
    responseBody,
    actorId = null,
  }
) {
  db.prepare(
    `INSERT INTO import_batches (
      id, entity_type, batch_id, idempotency_key,
      imported_count, skipped_count, zero_cost_count,
      adjustment_doc_id, response_snapshot, actor_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entityType,
    batchId,
    idempotencyKey,
    importedCount,
    skippedCount,
    zeroCostCount,
    adjustmentDocId,
    JSON.stringify(responseBody),
    actorId
  );
}

function executeProductsImport(
  db,
  {
    products,
    roundTo5,
    importBatchId = null,
    idempotencyKey = null,
    importMeta = null,
    actor = 'system',
    actorId = null,
    ip = null,
    recordStockLedgerEntry = dbModule.recordStockLedgerEntry,
  }
) {
  const shouldRoundTo5 = roundTo5 !== false;
  if (!Array.isArray(products) || products.length === 0) {
    return { status: 400, body: { error: 'مصفوفة المنتجات فارغة أو غير صالحة' } };
  }
  if (products.length > MAX_IMPORT_ROWS_PER_REQUEST) {
    return {
      status: 400,
      body: {
        error: `تجاوز الحد الأقصى المسموح به للدفعة (${MAX_IMPORT_ROWS_PER_REQUEST} صف في الطلب)`,
        code: 'IMPORT_ROW_LIMIT_EXCEEDED',
        maxRows: MAX_IMPORT_ROWS_PER_REQUEST,
        receivedRows: products.length,
      },
    };
  }

  const { batchId, lookupKey, persistKey } = resolveBatchMetadata({
    entityType: 'products',
    importBatchId,
    idempotencyKey,
  });
  const sanitizedMeta = sanitizeImportMeta(importMeta);

  const hasImportBatches = hasTable(db, 'import_batches');
  const hasProductBatchCol = hasColumn(db, 'products', 'import_batch_id');
  const hasProductUpdatedAt = hasColumn(db, 'products', 'updated_at');
  const hasProductUnitTypeCol = hasColumn(db, 'products', 'unitType');
  const hasProductMetadataCol = hasColumn(db, 'products', 'metadata');
  const verifiedActorId = resolveExistingUserId(db, actorId);

  if (lookupKey && hasImportBatches) {
    const existing = findExistingImportBatch(db, lookupKey);
    if (existing) {
      return {
        status: 200,
        replay: true,
        body: buildDuplicateReplayPayload(existing.response_snapshot, batchId),
      };
    }
  }

  try {
    const outcome = db.transaction(prods => {
      if (lookupKey && hasImportBatches) {
        const insideExisting = findExistingImportBatch(db, lookupKey);
        if (insideExisting) {
          return {
            replay: true,
            body: buildDuplicateReplayPayload(insideExisting.response_snapshot, batchId),
          };
        }
      }

      let imported = 0;
      let skipped = 0;
      const errors = [];
      const errorDetails = [];
      const createdProducts = [];
      const seenBarcodes = new Set();
      // Preload existing store barcodes once (parity with findProductByBarcode: barcode, wholesaleBarcode, additionalBarcodes, packTiers)
      const existingStoreBarcodes = new Set();
      try {
        const existingRows = db
          .prepare(
            `SELECT barcode, wholesaleBarcode${hasProductMetadataCol ? ', metadata' : ''}
             FROM products
             WHERE status IS NULL OR status != 'deleted'`
          )
          .all();
        for (const r of existingRows) {
          if (r.barcode) existingStoreBarcodes.add(String(r.barcode).trim());
          if (r.wholesaleBarcode) existingStoreBarcodes.add(String(r.wholesaleBarcode).trim());
          if (
            r.metadata &&
            typeof r.metadata === 'string' &&
            (r.metadata.includes('additionalBarcodes') || r.metadata.includes('packTiers'))
          ) {
            try {
              const meta = JSON.parse(r.metadata);
              if (Array.isArray(meta?.additionalBarcodes)) {
                for (const extra of meta.additionalBarcodes) {
                  if (typeof extra === 'string' && extra.trim()) {
                    existingStoreBarcodes.add(extra.trim());
                  }
                }
              }
              if (Array.isArray(meta?.packTiers)) {
                for (const tier of meta.packTiers) {
                  if (tier && typeof tier.barcode === 'string' && tier.barcode.trim()) {
                    existingStoreBarcodes.add(tier.barcode.trim());
                  }
                }
              }
            } catch {
              /* ignore malformed metadata JSON */
            }
          }
        }
      } catch {
        /* fallback handled below if needed */
      }
      let totalImportValueCents = 0;
      let adjustmentDocId = null;
      let zeroCostCount = 0;
      let additionalBarcodeCount = 0;

      const extraCols = [
        ...(hasProductUnitTypeCol ? ['unitType'] : []),
        ...(hasProductBatchCol ? ['import_batch_id'] : []),
        ...(hasProductMetadataCol ? ['metadata'] : []),
        ...(hasProductUpdatedAt ? ['updated_at'] : []),
      ];
      const insertSql = `
        INSERT INTO products (
          barcode, name, category,
          buyPrice, sellPrice, buyPriceCents, sellPriceCents,
          shopStock, warehouseStock, minStock, status, idempotencyKey${
            extraCols.length > 0 ? `, ${extraCols.join(', ')}` : ''
          }
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${hasProductUnitTypeCol ? ', ?' : ''}${
          hasProductBatchCol ? ', ?' : ''
        }${hasProductMetadataCol ? ', ?' : ''}${hasProductUpdatedAt ? ", datetime('now')" : ''})
      `;
      const insertStmt = db.prepare(insertSql);

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i] || {};
        const rowNum = p.row || i + 1;
        const cleanName = stripControlChars(p.name).trim();
        const rawBarcode = stripControlChars(p.barcode).trim();
        if (isCorruptImportUrlBarcode(rawBarcode)) {
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'INVALID_URL_BARCODE',
            message: 'الباركود عبارة عن رابط URL تالف وتم تجاهله لحماية قاعدة البيانات',
            name: cleanName,
            barcode: rawBarcode,
          });
          continue;
        }
        const barcode = rawBarcode;
        const additionalBarcodes = parseImportedAdditionalBarcodes(p.additionalBarcodes, barcode);
        try {
          const category = stripControlChars(p.category || 'عام').trim() || 'عام';
          if (
            !cleanName ||
            !barcode ||
            p.price === undefined ||
            p.price === null ||
            p.price === ''
          ) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'MISSING_REQUIRED_FIELDS',
              message: 'بيانات مفقودة',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const allRowBarcodes = [barcode, ...additionalBarcodes];
          const duplicateInFileBarcode = allRowBarcodes.find(code => seenBarcodes.has(code));
          if (duplicateInFileBarcode) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'DUPLICATE_BARCODE_IN_FILE',
              message: `الباركود ${duplicateInFileBarcode} موجود مسبقاً`,
              name: cleanName,
              barcode: duplicateInFileBarcode,
            });
            continue;
          }

          const duplicateInStoreBarcode = allRowBarcodes.find(code =>
            existingStoreBarcodes.has(code)
          );
          if (duplicateInStoreBarcode) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'DUPLICATE_BARCODE_IN_STORE',
              message: `الباركود ${duplicateInStoreBarcode} موجود مسبقاً`,
              name: cleanName,
              barcode: duplicateInStoreBarcode,
            });
            continue;
          }

          const rawPrice = Number(p.price);
          if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_PRICE',
              message: 'سعر البيع يجب أن يكون أكبر من 0',
              name: cleanName,
              barcode,
            });
            continue;
          }
          const sellPrice = shouldRoundTo5 ? normalizeSalePriceDinars(rawPrice) : rawPrice;
          const buyPrice =
            p.cost !== undefined && p.cost !== '' && p.cost !== null ? Number(p.cost) : 0;
          if (!Number.isFinite(buyPrice) || buyPrice < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_COST',
              message: 'سعر التكلفة غير صالح',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const shopStock =
            p.stock !== undefined && p.stock !== '' && p.stock !== null ? Number(p.stock) : 0;
          const warehouseStock =
            p.warehouseStock !== undefined && p.warehouseStock !== '' && p.warehouseStock !== null
              ? Number(p.warehouseStock)
              : 0;
          if (
            !Number.isFinite(shopStock) ||
            shopStock < 0 ||
            !Number.isFinite(warehouseStock) ||
            warehouseStock < 0
          ) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'NEGATIVE_STOCK',
              message: 'كمية المخزون لا يمكن أن تكون سالبة',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const scaleFlag = parseImportScaleFlag(p.isScale);
          const resolvedUnitType = normalizeImportedUnitType(p.unitType, scaleFlag);
          const allowsFraction = scaleFlag || isFractionalUnitType(resolvedUnitType);
          if (
            !allowsFraction &&
            (!Number.isInteger(shopStock) || !Number.isInteger(warehouseStock))
          ) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'FRACTIONAL_UNIT_STOCK',
              message: 'كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const hasExplicitMinStock =
            p.minStock !== undefined && p.minStock !== null && p.minStock !== '';
          const minStock = hasExplicitMinStock ? Number(p.minStock) : 10;
          if (!Number.isFinite(minStock) || minStock < 0 || !Number.isInteger(minStock)) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_MIN_STOCK',
              message: 'حد التنبيه الأدنى غير صالح',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const sellPriceCents = toCents(sellPrice);
          const buyPriceCents = toCents(buyPrice);
          const rowIdemKey = crypto.randomUUID();

          const priceCheck = validatePricing(buyPrice, { sellPrice });
          if (!priceCheck.valid) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'PRICE_BELOW_COST',
              message: 'سعر البيع أقل من سعر التكلفة',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const totalQty = shopStock + warehouseStock;
          const initialStatus = totalQty <= 0 ? 'out' : totalQty <= minStock ? 'low' : 'good';

          const productMetadataJson = JSON.stringify(
            additionalBarcodes.length > 0 ? { additionalBarcodes } : {}
          );
          const params = [
            barcode,
            cleanName,
            category,
            buyPrice,
            sellPrice,
            buyPriceCents,
            sellPriceCents,
            shopStock,
            warehouseStock,
            minStock,
            initialStatus,
            rowIdemKey,
            ...(hasProductUnitTypeCol ? [resolvedUnitType] : []),
            ...(hasProductBatchCol ? [batchId] : []),
            ...(hasProductMetadataCol ? [productMetadataJson] : []),
          ];

          const info = insertStmt.run(...params);
          const newId = info.lastInsertRowid;
          seenBarcodes.add(barcode);
          for (const altCode of additionalBarcodes) {
            seenBarcodes.add(altCode);
          }
          additionalBarcodeCount += additionalBarcodes.length;

          if (shopStock > 0) {
            recordStockLedgerEntry(db, {
              productId: newId,
              location: 'shop',
              qtyChange: shopStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: actor || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, shopStock)
            );
          }
          if (warehouseStock > 0) {
            recordStockLedgerEntry(db, {
              productId: newId,
              location: 'warehouse',
              qtyChange: warehouseStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: actor || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, warehouseStock)
            );
          }
          if ((shopStock > 0 || warehouseStock > 0) && buyPriceCents <= 0) {
            zeroCostCount++;
          }

          createdProducts.push({
            id: newId,
            name: cleanName,
            barcode,
            ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
          });
          imported++;
        } catch (err) {
          if (isStockLedgerError(err)) throw err;
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'ROW_IMPORT_ERROR',
            message: err.message,
            name: cleanName,
            barcode,
          });
        }
      }

      if (totalImportValueCents > 0) {
        const docRes = recordInventoryVarianceDocAndLedger(db, {
          rawValueCents: totalImportValueCents,
          docPrefix: 'DOC-INV-CSV',
          voucherType: 'CSV Import',
          reference: 'CSV_IMPORT',
          description: 'استيراد أرصدة افتتاحية للمنتجات',
          metadata: {
            importedCount: imported,
            zeroCostCount,
            voucherRef: 'CSV_IMPORT',
            importBatchId: batchId,
          },
          actorId: verifiedActorId,
        });
        adjustmentDocId = docRes?.docId || null;
      }

      logAudit(
        actor,
        'IMPORT_PRODUCTS',
        'products',
        null,
        {
          imported,
          skipped,
          zeroCostCount,
          importBatchId: batchId,
          ...(additionalBarcodeCount > 0 ? { additionalBarcodeCount } : {}),
          ...buildAuditMetaFields(sanitizedMeta),
        },
        ip
      );

      appendFromActor(db, {
        actor,
        action: 'IMPORT_PRODUCTS',
        entityType: 'import_batch',
        entityId: batchId,
        ip,
        details: {
          imported,
          skipped,
          zeroCostCount,
          adjustmentDocId,
          ...(additionalBarcodeCount > 0 ? { additionalBarcodeCount } : {}),
          ...buildAuditMetaFields(sanitizedMeta),
        },
      });

      const responseBody = {
        success: true,
        importBatchId: batchId,
        imported,
        skipped,
        errors,
        errorDetails,
        createdProducts,
        adjustmentDocId,
        zeroCostCount,
      };

      if (hasImportBatches) {
        saveImportBatchRecord(db, {
          entityType: 'products',
          batchId,
          idempotencyKey: persistKey,
          importedCount: imported,
          skippedCount: skipped,
          zeroCostCount,
          adjustmentDocId,
          responseBody,
          actorId: verifiedActorId,
        });
      }

      return {
        replay: false,
        body: responseBody,
        createdProducts,
        adjustmentDocId,
      };
    })(products);

    return { status: 200, ...outcome };
  } catch (err) {
    if (lookupKey && hasImportBatches && String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const concurrent = findExistingImportBatch(db, lookupKey);
      if (concurrent) {
        return {
          status: 200,
          replay: true,
          body: buildDuplicateReplayPayload(concurrent.response_snapshot, batchId),
        };
      }
    }
    throw err;
  }
}

function emitProductsImportRealtime(io, db, outcome) {
  if (!io || outcome.replay || !outcome.body) return;
  const { imported, createdProducts, adjustmentDocId } = outcome.body;
  if (imported > 0) {
    if (
      Array.isArray(createdProducts) &&
      createdProducts.length > 0 &&
      createdProducts.length <= DELTA_EMIT_LIMIT
    ) {
      const ids = createdProducts.map(p => p.id).filter(Boolean);
      if (ids.length > 0) {
        const placeholders = ids.map(() => '?').join(', ');
        const rows = db.prepare(`SELECT * FROM products WHERE id IN (${placeholders})`).all(...ids);
        if (rows.length > 0) {
          io.emit('products_delta', rows);
        } else {
          io.emit('products_updated', { refresh: true });
        }
      } else {
        io.emit('products_updated', { refresh: true });
      }
    } else {
      io.emit('products_updated', { refresh: true });
    }
    io.emit('stock_ledger_updated', true);
  }
  if (adjustmentDocId) {
    emitDocumentsDelta(io, db, [adjustmentDocId]);
    emitLedgerDelta(io, db, adjustmentDocId);
  }
}

function executeCustomersImport(
  db,
  {
    customers,
    importBatchId = null,
    idempotencyKey = null,
    importMeta = null,
    actor = 'system',
    actorId = null,
    ip = null,
  }
) {
  if (!Array.isArray(customers) || customers.length === 0) {
    return { status: 400, body: { error: 'مصفوفة الزبائن فارغة أو غير صالحة' } };
  }
  if (customers.length > MAX_IMPORT_ROWS_PER_REQUEST) {
    return {
      status: 400,
      body: {
        error: `تجاوز الحد الأقصى المسموح به للدفعة (${MAX_IMPORT_ROWS_PER_REQUEST} صف في الطلب)`,
        code: 'IMPORT_ROW_LIMIT_EXCEEDED',
        maxRows: MAX_IMPORT_ROWS_PER_REQUEST,
        receivedRows: customers.length,
      },
    };
  }

  const { batchId, lookupKey, persistKey } = resolveBatchMetadata({
    entityType: 'customers',
    importBatchId,
    idempotencyKey,
  });
  const sanitizedMeta = sanitizeImportMeta(importMeta);

  const hasImportBatches = hasTable(db, 'import_batches');
  const hasCustomerBatchCol = hasColumn(db, 'customers', 'import_batch_id');
  const verifiedActorId = resolveExistingUserId(db, actorId);
  const openingSchemaInfo = {
    hasDocuments: hasTable(db, 'documents'),
    hasLedger: hasTable(db, 'ledger'),
    hasCashierUserId: hasColumn(db, 'documents', 'cashier_user_id'),
    hasAmountCents: hasColumn(db, 'documents', 'amountCents'),
    resolvedActorId: verifiedActorId,
  };

  if (lookupKey && hasImportBatches) {
    const existing = findExistingImportBatch(db, lookupKey);
    if (existing) {
      return {
        status: 200,
        replay: true,
        body: buildDuplicateReplayPayload(existing.response_snapshot, batchId),
      };
    }
  }

  try {
    const outcome = db.transaction(custs => {
      if (lookupKey && hasImportBatches) {
        const insideExisting = findExistingImportBatch(db, lookupKey);
        if (insideExisting) {
          return {
            replay: true,
            body: buildDuplicateReplayPayload(insideExisting.response_snapshot, batchId),
          };
        }
      }

      let imported = 0;
      let skipped = 0;
      const errors = [];
      const errorDetails = [];
      const openingDocIds = [];
      const seenPhones = new Set();

      const insertSql = `
        INSERT INTO customers (
          name, phone, address, creditLimit, creditLimitCents, currentDebt, currentDebtCents${
            hasCustomerBatchCol ? ', import_batch_id' : ''
          }
        ) VALUES (?, ?, ?, ?, ?, ?, ?${hasCustomerBatchCol ? ', ?' : ''})
      `;
      const insertStmt = db.prepare(insertSql);
      const findPhoneStmt = db.prepare(
        "SELECT id FROM customers WHERE phone = ? AND (status IS NULL OR status != 'archived')"
      );

      for (let i = 0; i < custs.length; i++) {
        const c = custs[i] || {};
        const rowNum = c.row || i + 1;
        const cleanName = stripControlChars(c.name).trim();
        const phone = sanitizeImportedPhone(c.phone || c.barcode || '');
        const cleanAddress = stripControlChars(c.address || '').trim();
        try {
          if (!cleanName) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'MISSING_NAME',
              message: 'الاسم مفقود',
              phone,
            });
            continue;
          }

          if (phone) {
            if (seenPhones.has(phone)) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'DUPLICATE_PHONE_IN_FILE',
                message: `الهاتف ${phone} موجود مسبقاً`,
                name: cleanName,
                phone,
              });
              continue;
            }
            if (findPhoneStmt.get(phone)) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'DUPLICATE_PHONE_IN_STORE',
                message: `الهاتف ${phone} موجود مسبقاً`,
                name: cleanName,
                phone,
              });
              continue;
            }
          }

          const hasExplicitLimit =
            c.creditLimit !== undefined && c.creditLimit !== null && c.creditLimit !== '';
          const creditLimit = hasExplicitLimit ? parseServerLocalizedAmount(c.creditLimit) : 10000;
          const rawDebt = parseServerLocalizedAmount(c.debt ?? c.balance ?? 0);
          if (!Number.isFinite(creditLimit) || creditLimit < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_CREDIT_LIMIT',
              message: 'سقف الائتمان غير صالح',
              name: cleanName,
              phone,
            });
            continue;
          }
          if (!Number.isFinite(rawDebt) || rawDebt < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'NEGATIVE_DEBT',
              message: 'مبلغ الدين لا يمكن أن يكون سالباً',
              name: cleanName,
              phone,
            });
            continue;
          }

          const creditLimitCents = toCents(creditLimit);
          const rawDebtCents = toCents(rawDebt);
          const wholeDebtCents = rawDebtCents > 0 ? ceilToDinarCents(rawDebtCents) : 0;
          const currentDebt = fromCents(wholeDebtCents);

          const params = [
            cleanName,
            phone,
            cleanAddress,
            creditLimit,
            creditLimitCents,
            currentDebt,
            wholeDebtCents,
            ...(hasCustomerBatchCol ? [batchId] : []),
          ];
          const info = insertStmt.run(...params);
          if (phone) {
            seenPhones.add(phone);
          }

          if (wholeDebtCents > 0) {
            const openingDoc = recordCustomerOpeningBalance(db, {
              customerId: info.lastInsertRowid,
              customerName: cleanName,
              openingDebtCents: wholeDebtCents,
              actorId: verifiedActorId,
              source: 'Customer CSV Opening Balance',
              importBatchId: batchId,
              schemaInfo: openingSchemaInfo,
            });
            if (openingDoc?.docId) {
              openingDocIds.push(openingDoc.docId);
            }
          }

          imported++;
        } catch (err) {
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'ROW_IMPORT_ERROR',
            message: err.message,
            name: cleanName,
            phone,
          });
        }
      }

      logAudit(
        actor,
        'IMPORT_CUSTOMERS',
        'customers',
        null,
        {
          imported,
          skipped,
          importBatchId: batchId,
          ...buildAuditMetaFields(sanitizedMeta),
        },
        ip
      );

      appendFromActor(db, {
        actor,
        action: 'IMPORT_CUSTOMERS',
        entityType: 'import_batch',
        entityId: batchId,
        ip,
        details: {
          imported,
          skipped,
          ...buildAuditMetaFields(sanitizedMeta),
        },
      });

      const responseBody = {
        success: true,
        importBatchId: batchId,
        imported,
        skipped,
        errors,
        errorDetails,
      };

      if (hasImportBatches) {
        saveImportBatchRecord(db, {
          entityType: 'customers',
          batchId,
          idempotencyKey: persistKey,
          importedCount: imported,
          skippedCount: skipped,
          zeroCostCount: 0,
          adjustmentDocId: null,
          responseBody,
          actorId: verifiedActorId,
        });
      }

      return {
        replay: false,
        body: responseBody,
        openingDocIds,
      };
    })(customers);

    return { status: 200, ...outcome };
  } catch (err) {
    if (lookupKey && hasImportBatches && String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const concurrent = findExistingImportBatch(db, lookupKey);
      if (concurrent) {
        return {
          status: 200,
          replay: true,
          body: buildDuplicateReplayPayload(concurrent.response_snapshot, batchId),
        };
      }
    }
    throw err;
  }
}

function emitCustomersImportRealtime(io, db, outcome) {
  if (!io || outcome.replay || !outcome.body) return;
  const openingDocIds = outcome.openingDocIds || [];
  if (openingDocIds.length > 0) {
    if (openingDocIds.length <= DELTA_EMIT_LIMIT) {
      emitDocumentsDelta(io, db, openingDocIds);
      const placeholders = openingDocIds.map(() => '?').join(', ');
      const ledgerRows = db
        .prepare(`SELECT * FROM ledger WHERE documentRef IN (${placeholders})`)
        .all(...openingDocIds);
      emitLedgerDelta(io, ledgerRows);
    } else {
      io.emit('documents_updated', { refresh: true });
      io.emit('ledger_updated', { refresh: true });
    }
  }
  if (outcome.body.imported > 0) {
    io.emit('customers_updated', { refresh: true });
  }
}

function executeSuppliersImport(
  db,
  {
    suppliers,
    importBatchId = null,
    idempotencyKey = null,
    importMeta = null,
    actor = 'system',
    actorId = null,
    ip = null,
  }
) {
  if (!Array.isArray(suppliers) || suppliers.length === 0) {
    return { status: 400, body: { error: 'مصفوفة الموردين فارغة أو غير صالحة' } };
  }
  if (suppliers.length > MAX_IMPORT_ROWS_PER_REQUEST) {
    return {
      status: 400,
      body: {
        error: `تجاوز الحد الأقصى المسموح به للدفعة (${MAX_IMPORT_ROWS_PER_REQUEST} صف في الطلب)`,
        code: 'IMPORT_ROW_LIMIT_EXCEEDED',
        maxRows: MAX_IMPORT_ROWS_PER_REQUEST,
        receivedRows: suppliers.length,
      },
    };
  }

  const { batchId, lookupKey, persistKey } = resolveBatchMetadata({
    entityType: 'suppliers',
    importBatchId,
    idempotencyKey,
  });
  const sanitizedMeta = sanitizeImportMeta(importMeta);

  const hasImportBatches = hasTable(db, 'import_batches');
  const hasSupplierBatchCol = hasColumn(db, 'suppliers', 'import_batch_id');
  const hasSupplierCategoryCol = hasColumn(db, 'suppliers', 'category');
  const hasSupplierCreditLimitCol = hasColumn(db, 'suppliers', 'creditLimitCents');
  const hasSupplierPaymentTermsCol = hasColumn(db, 'suppliers', 'paymentTerms');
  const hasSupplierNotesCol = hasColumn(db, 'suppliers', 'internalNotes');
  const hasSupplierIsArchivedCol = hasColumn(db, 'suppliers', 'isArchived');
  const verifiedActorId = resolveExistingUserId(db, actorId);
  const openingSchemaInfo = {
    hasDocuments: hasTable(db, 'documents'),
    hasLedger: hasTable(db, 'ledger'),
    hasCashierUserId: hasColumn(db, 'documents', 'cashier_user_id'),
    hasAmountCents: hasColumn(db, 'documents', 'amountCents'),
    resolvedActorId: verifiedActorId,
  };

  if (lookupKey && hasImportBatches) {
    const existing = findExistingImportBatch(db, lookupKey);
    if (existing) {
      return {
        status: 200,
        replay: true,
        body: buildDuplicateReplayPayload(existing.response_snapshot, batchId),
      };
    }
  }

  const normalizeNameKey = name => name.replace(/\s+/g, ' ').trim().normalize('NFC').toLowerCase();

  try {
    const outcome = db.transaction(supList => {
      if (lookupKey && hasImportBatches) {
        const insideExisting = findExistingImportBatch(db, lookupKey);
        if (insideExisting) {
          return {
            replay: true,
            body: buildDuplicateReplayPayload(insideExisting.response_snapshot, batchId),
          };
        }
      }

      let imported = 0;
      let skipped = 0;
      const errors = [];
      const errorDetails = [];
      const openingDocIds = [];
      const createdSupplierIds = [];
      const seenPhones = new Set();
      const seenNames = new Set();

      const activeFilterSql = hasSupplierIsArchivedCol
        ? "COALESCE(isArchived, 0) = 0 AND (status IS NULL OR status != 'archived')"
        : "(status IS NULL OR status != 'archived')";

      const existingRows = db
        .prepare(`SELECT name, phone FROM suppliers WHERE ${activeFilterSql}`)
        .all();
      const existingNameSet = new Set(
        existingRows.map(r => normalizeNameKey(stripControlChars(r.name || ''))).filter(Boolean)
      );
      const existingPhoneSet = new Set(
        existingRows.map(r => sanitizeImportedPhone(r.phone || '')).filter(Boolean)
      );

      const cols = [
        'id',
        'name',
        'company',
        'phone',
        'address',
        'status',
        'balanceCents',
        ...(hasSupplierCategoryCol ? ['category'] : []),
        ...(hasSupplierCreditLimitCol ? ['creditLimitCents'] : []),
        ...(hasSupplierPaymentTermsCol ? ['paymentTerms'] : []),
        ...(hasSupplierNotesCol ? ['internalNotes'] : []),
        ...(hasSupplierIsArchivedCol ? ['isArchived'] : []),
        ...(hasSupplierBatchCol ? ['import_batch_id'] : []),
      ];
      const placeholders = cols.map(() => '?').join(', ');
      const insertStmt = db.prepare(
        `INSERT INTO suppliers (${cols.join(', ')}) VALUES (${placeholders})`
      );

      for (let i = 0; i < supList.length; i++) {
        const s = supList[i] || {};
        const rowNum = s.row || i + 1;
        const cleanName = stripControlChars(s.name).trim();
        const phone = sanitizeImportedPhone(s.phone || s.barcode || '');
        const cleanCompany = stripControlChars(s.company || '').trim();
        const cleanAddress = stripControlChars(s.address || '').trim();
        const cleanCategory =
          stripControlChars(s.category || 'مواد غذائية عامة').trim() || 'مواد غذائية عامة';
        const cleanNotes = stripControlChars(s.notes || s.internalNotes || '').trim();

        try {
          if (!cleanName) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'MISSING_NAME',
              message: 'اسم المورد مفقود',
              phone,
            });
            continue;
          }

          const nameKey = normalizeNameKey(cleanName);
          if (seenNames.has(nameKey)) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'DUPLICATE_SUPPLIER_NAME_IN_FILE',
              message: `اسم المورد "${cleanName}" مكرر داخل نفس الملف`,
              name: cleanName,
              phone,
            });
            continue;
          }
          if (existingNameSet.has(nameKey)) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'DUPLICATE_SUPPLIER_NAME_IN_STORE',
              message: `المورد "${cleanName}" مسجل مسبقاً في المتجر`,
              name: cleanName,
              phone,
            });
            continue;
          }

          if (phone) {
            if (seenPhones.has(phone)) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'DUPLICATE_PHONE_IN_FILE',
                message: `الهاتف ${phone} مكرر داخل نفس الملف`,
                name: cleanName,
                phone,
              });
              continue;
            }
            if (existingPhoneSet.has(phone)) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'DUPLICATE_PHONE_IN_STORE',
                message: `الهاتف ${phone} مسجل مسبقاً لدى مورد حالي`,
                name: cleanName,
                phone,
              });
              continue;
            }
          }

          const hasExplicitLimit =
            s.creditLimit !== undefined && s.creditLimit !== null && s.creditLimit !== '';
          const creditLimit = hasExplicitLimit ? parseServerLocalizedAmount(s.creditLimit) : 500000;
          const rawDebt = parseServerLocalizedAmount(s.debt ?? s.balance ?? 0);

          if (!Number.isFinite(creditLimit) || creditLimit < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_CREDIT_LIMIT',
              message: 'سقف الائتمان غير صالح',
              name: cleanName,
              phone,
            });
            continue;
          }
          if (!Number.isFinite(rawDebt) || rawDebt < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'NEGATIVE_DEBT',
              message: 'الرصيد السالب غير مقبول — يجب أن يكون الدين 0 أو موجباً',
              name: cleanName,
              phone,
            });
            continue;
          }

          const creditLimitCents = ceilToDinarCents(toCents(creditLimit));
          const rawDebtCents = toCents(rawDebt);
          const wholeDebtCents = rawDebtCents > 0 ? ceilToDinarCents(rawDebtCents) : 0;
          const supplierId = crypto.randomUUID();

          const params = [
            supplierId,
            cleanName,
            cleanCompany,
            phone,
            cleanAddress,
            'active',
            wholeDebtCents,
            ...(hasSupplierCategoryCol ? [cleanCategory] : []),
            ...(hasSupplierCreditLimitCol ? [creditLimitCents] : []),
            ...(hasSupplierPaymentTermsCol ? ['دفع نقدي'] : []),
            ...(hasSupplierNotesCol ? [cleanNotes] : []),
            ...(hasSupplierIsArchivedCol ? [0] : []),
            ...(hasSupplierBatchCol ? [batchId] : []),
          ];

          insertStmt.run(...params);
          seenNames.add(nameKey);
          existingNameSet.add(nameKey);
          if (phone) {
            seenPhones.add(phone);
            existingPhoneSet.add(phone);
          }
          createdSupplierIds.push(supplierId);

          if (wholeDebtCents > 0) {
            const openingDoc = recordSupplierOpeningBalance(db, {
              supplierId,
              supplierName: cleanName,
              openingDebtCents: wholeDebtCents,
              actorId: verifiedActorId,
              source: 'Supplier Bulk Import Opening Balance',
              importBatchId: batchId,
              schemaInfo: openingSchemaInfo,
            });
            if (openingDoc?.docId) {
              openingDocIds.push(openingDoc.docId);
            }
          }

          imported++;
        } catch (err) {
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'ROW_IMPORT_ERROR',
            message: err.message,
            name: cleanName,
            phone,
          });
        }
      }

      logAudit(
        actor,
        'IMPORT_SUPPLIERS',
        'suppliers',
        null,
        {
          imported,
          skipped,
          importBatchId: batchId,
          ...buildAuditMetaFields(sanitizedMeta),
        },
        ip
      );

      appendFromActor(db, {
        actor,
        action: 'IMPORT_SUPPLIERS',
        entityType: 'import_batch',
        entityId: batchId,
        ip,
        details: {
          imported,
          skipped,
          ...buildAuditMetaFields(sanitizedMeta),
        },
      });

      const responseBody = {
        success: true,
        importBatchId: batchId,
        imported,
        skipped,
        errors,
        errorDetails,
      };

      if (hasImportBatches) {
        saveImportBatchRecord(db, {
          entityType: 'suppliers',
          batchId,
          idempotencyKey: persistKey,
          importedCount: imported,
          skippedCount: skipped,
          zeroCostCount: 0,
          adjustmentDocId: null,
          responseBody,
          actorId: verifiedActorId,
        });
      }

      return {
        replay: false,
        body: responseBody,
        openingDocIds,
        createdSupplierIds,
      };
    })(suppliers);

    return { status: 200, ...outcome };
  } catch (err) {
    if (lookupKey && hasImportBatches && String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const concurrent = findExistingImportBatch(db, lookupKey);
      if (concurrent) {
        return {
          status: 200,
          replay: true,
          body: buildDuplicateReplayPayload(concurrent.response_snapshot, batchId),
        };
      }
    }
    throw err;
  }
}

function emitSuppliersImportRealtime(io, db, outcome) {
  if (!io || outcome.replay || !outcome.body) return;
  const openingDocIds = outcome.openingDocIds || [];
  if (openingDocIds.length > 0) {
    if (openingDocIds.length <= DELTA_EMIT_LIMIT) {
      emitDocumentsDelta(io, db, openingDocIds);
      const placeholders = openingDocIds.map(() => '?').join(', ');
      const ledgerRows = db
        .prepare(`SELECT * FROM ledger WHERE documentRef IN (${placeholders})`)
        .all(...openingDocIds);
      emitLedgerDelta(io, ledgerRows);
    } else {
      io.emit('documents_updated', { refresh: true });
      io.emit('ledger_updated', { refresh: true });
    }
  }
  const createdIds = outcome.createdSupplierIds || [];
  if (outcome.body.imported > 0) {
    if (createdIds.length > 0 && createdIds.length <= DELTA_EMIT_LIMIT) {
      const placeholders = createdIds.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT * FROM suppliers WHERE id IN (${placeholders})`)
        .all(...createdIds);
      if (rows.length > 0) {
        emitSuppliersDelta(io, rows);
        return;
      }
    }
    const allSuppliers = db
      .prepare('SELECT * FROM suppliers WHERE COALESCE(isArchived, 0) = 0 ORDER BY updated_at DESC')
      .all();
    io.emit('suppliers_updated', { suppliers: allSuppliers });
  }
}

const ALLOWED_PRICE_UPDATE_MODES = new Set(['update_prices_only', 'upsert_prices_and_new']);

function resolveOptionalTierPrice(rawVal, shouldRoundTo5) {
  if (rawVal === undefined || rawVal === null || rawVal === '') {
    return { provided: false, valid: true, value: null, cents: null };
  }
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num < 0) {
    return { provided: true, valid: false, value: null, cents: null };
  }
  const normalized = num > 0 && shouldRoundTo5 ? normalizeSalePriceDinars(num) : num;
  return { provided: true, valid: true, value: normalized, cents: toCents(normalized) };
}

function executeProductsPriceUpdate(
  db,
  {
    products,
    mode = 'update_prices_only',
    roundTo5,
    updateBuyPrice = false,
    importBatchId = null,
    idempotencyKey = null,
    importMeta = null,
    actor = 'system',
    actorId = null,
    ip = null,
    recordStockLedgerEntry = dbModule.recordStockLedgerEntry,
  }
) {
  if (!ALLOWED_PRICE_UPDATE_MODES.has(mode)) {
    return {
      status: 400,
      body: {
        error: `وضع تحديث الأسعار غير صالح: ${String(mode)}`,
        code: 'INVALID_IMPORT_MODE',
      },
    };
  }
  const shouldRoundTo5 = roundTo5 !== false;
  const shouldUpdateBuyPrice = Boolean(updateBuyPrice);

  if (!Array.isArray(products) || products.length === 0) {
    return { status: 400, body: { error: 'مصفوفة المنتجات فارغة أو غير صالحة' } };
  }
  if (products.length > MAX_IMPORT_ROWS_PER_REQUEST) {
    return {
      status: 400,
      body: {
        error: `تجاوز الحد الأقصى المسموح به للدفعة (${MAX_IMPORT_ROWS_PER_REQUEST} صف في الطلب)`,
        code: 'IMPORT_ROW_LIMIT_EXCEEDED',
        maxRows: MAX_IMPORT_ROWS_PER_REQUEST,
        receivedRows: products.length,
      },
    };
  }

  const { batchId, lookupKey, persistKey } = resolveBatchMetadata({
    entityType: 'products_price_update',
    importBatchId,
    idempotencyKey,
  });
  const sanitizedMeta = sanitizeImportMeta(importMeta);

  const hasImportBatches = hasTable(db, 'import_batches');
  const hasProductBatchCol = hasColumn(db, 'products', 'import_batch_id');
  const hasProductUpdatedAt = hasColumn(db, 'products', 'updated_at');
  const hasProductUnitTypeCol = hasColumn(db, 'products', 'unitType');
  const hasProductMetadataCol = hasColumn(db, 'products', 'metadata');
  const hasWholesaleCol = hasColumn(db, 'products', 'wholesalePrice');
  const hasSemiWholesaleCol = hasColumn(db, 'products', 'semiWholesalePrice');
  const hasCreditCol = hasColumn(db, 'products', 'creditPrice');
  const verifiedActorId = resolveExistingUserId(db, actorId);

  if (lookupKey && hasImportBatches) {
    const existing = findExistingImportBatch(db, lookupKey);
    if (existing) {
      return {
        status: 200,
        replay: true,
        body: buildDuplicateReplayPayload(existing.response_snapshot, batchId),
      };
    }
  }

  try {
    const outcome = db.transaction(prods => {
      if (lookupKey && hasImportBatches) {
        const insideExisting = findExistingImportBatch(db, lookupKey);
        if (insideExisting) {
          return {
            replay: true,
            body: buildDuplicateReplayPayload(insideExisting.response_snapshot, batchId),
          };
        }
      }

      // Preload all active (non-deleted) products & build comprehensive barcode -> product index
      const selectCols = [
        'id',
        'name',
        'barcode',
        'wholesaleBarcode',
        'buyPrice',
        'sellPrice',
        'buyPriceCents',
        'sellPriceCents',
        ...(hasWholesaleCol ? ['wholesalePrice', 'wholesalePriceCents'] : []),
        ...(hasSemiWholesaleCol ? ['semiWholesalePrice', 'semiWholesalePriceCents'] : []),
        ...(hasCreditCol ? ['creditPrice', 'creditPriceCents'] : []),
        ...(hasProductMetadataCol ? ['metadata'] : []),
      ];
      const existingRows = db
        .prepare(
          `SELECT ${selectCols.join(', ')} FROM products WHERE status IS NULL OR status != 'deleted'`
        )
        .all();

      const barcodeToProduct = new Map();
      const allKnownBarcodes = new Set();
      for (const row of existingRows) {
        const owned = collectProductBarcodes({
          barcode: row.barcode,
          wholesaleBarcode: row.wholesaleBarcode,
          metadata: row.metadata,
        });
        for (const entry of owned) {
          const code = entry.barcode;
          allKnownBarcodes.add(code);
          const prev = barcodeToProduct.get(code);
          if (!prev) {
            barcodeToProduct.set(code, row);
          } else if (prev !== 'AMBIGUOUS' && Number(prev.id) !== Number(row.id)) {
            barcodeToProduct.set(code, 'AMBIGUOUS');
          }
        }
      }

      const updateSets = [
        'sellPrice = ?',
        'sellPriceCents = ?',
        'buyPrice = ?',
        'buyPriceCents = ?',
      ];
      if (hasWholesaleCol) updateSets.push('wholesalePrice = ?', 'wholesalePriceCents = ?');
      if (hasSemiWholesaleCol) {
        updateSets.push('semiWholesalePrice = ?', 'semiWholesalePriceCents = ?');
      }
      if (hasCreditCol) updateSets.push('creditPrice = ?', 'creditPriceCents = ?');
      if (hasProductUpdatedAt) updateSets.push("updated_at = datetime('now')");
      const updateStmt = db.prepare(`UPDATE products SET ${updateSets.join(', ')} WHERE id = ?`);

      const insertExtraCols = [
        ...(hasProductUnitTypeCol ? ['unitType'] : []),
        ...(hasProductBatchCol ? ['import_batch_id'] : []),
        ...(hasProductMetadataCol ? ['metadata'] : []),
        ...(hasWholesaleCol ? ['wholesalePrice', 'wholesalePriceCents'] : []),
        ...(hasSemiWholesaleCol ? ['semiWholesalePrice', 'semiWholesalePriceCents'] : []),
        ...(hasCreditCol ? ['creditPrice', 'creditPriceCents'] : []),
        ...(hasProductUpdatedAt ? ['updated_at'] : []),
      ];
      const insertValuePlaceholders = [
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        '?',
        ...(hasProductUnitTypeCol ? ['?'] : []),
        ...(hasProductBatchCol ? ['?'] : []),
        ...(hasProductMetadataCol ? ['?'] : []),
        ...(hasWholesaleCol ? ['?', '?'] : []),
        ...(hasSemiWholesaleCol ? ['?', '?'] : []),
        ...(hasCreditCol ? ['?', '?'] : []),
        ...(hasProductUpdatedAt ? ["datetime('now')"] : []),
      ];
      const insertStmt = db.prepare(
        `INSERT INTO products (
          barcode, name, category,
          buyPrice, sellPrice, buyPriceCents, sellPriceCents,
          shopStock, warehouseStock, minStock, status, idempotencyKey${
            insertExtraCols.length > 0 ? `, ${insertExtraCols.join(', ')}` : ''
          }
        ) VALUES (${insertValuePlaceholders.join(', ')})`
      );

      let updated = 0;
      let created = 0;
      let unchanged = 0;
      let notFound = 0;
      let skipped = 0;
      let zeroCostCount = 0;
      let totalImportValueCents = 0;
      let adjustmentDocId = null;
      const errors = [];
      const errorDetails = [];
      const updatedProductIds = [];
      const createdProducts = [];
      const sampleChanges = [];
      const seenTargetProductIds = new Set();
      const seenNewBarcodes = new Set();

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i] || {};
        const rowNum = p.row || i + 1;
        const cleanName = stripControlChars(p.name).trim();
        const rawBarcode = stripControlChars(p.barcode).trim();
        if (isCorruptImportUrlBarcode(rawBarcode)) {
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'INVALID_URL_BARCODE',
            message: 'الباركود عبارة عن رابط URL تالف وتم تجاهله',
            name: cleanName,
            barcode: rawBarcode,
          });
          continue;
        }
        const barcode = rawBarcode;
        const additionalBarcodes = parseImportedAdditionalBarcodes(p.additionalBarcodes, barcode);
        try {
          if (!barcode || p.price === undefined || p.price === null || p.price === '') {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'MISSING_REQUIRED_FIELDS',
              message: 'بيانات مفقودة (الباركود أو سعر البيع)',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const rawPrice = Number(p.price);
          if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_PRICE',
              message: 'سعر البيع يجب أن يكون أكبر من 0',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const allRowBarcodes = [barcode, ...additionalBarcodes];
          const matchedIds = new Set();
          let hasAmbiguous = false;
          let matchedProduct = null;
          for (const code of allRowBarcodes) {
            const hit = barcodeToProduct.get(code);
            if (hit === 'AMBIGUOUS') {
              hasAmbiguous = true;
              break;
            }
            if (hit) {
              matchedIds.add(Number(hit.id));
              matchedProduct = hit;
            }
          }

          if (hasAmbiguous || matchedIds.size > 1) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'AMBIGUOUS_BARCODE_MATCH',
              message: `الباركود ${barcode} يطابق أكثر من منتج في المخزون`,
              name: cleanName,
              barcode,
            });
            continue;
          }

          if (matchedProduct) {
            const prodId = Number(matchedProduct.id);
            if (seenTargetProductIds.has(prodId)) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'CONFLICTING_DUPLICATE_PRODUCT_IN_FILE',
                message: `تكرار تحديث نفس المنتج (${matchedProduct.name}) داخل نفس الدفعة`,
                name: matchedProduct.name,
                barcode,
              });
              continue;
            }

            const nextSellPrice = shouldRoundTo5 ? normalizeSalePriceDinars(rawPrice) : rawPrice;
            const nextSellCents = toCents(nextSellPrice);

            const oldBuyCents =
              matchedProduct.buyPriceCents != null
                ? Number(matchedProduct.buyPriceCents)
                : toCents(Number(matchedProduct.buyPrice) || 0);
            const oldSellCents =
              matchedProduct.sellPriceCents != null
                ? Number(matchedProduct.sellPriceCents)
                : toCents(Number(matchedProduct.sellPrice) || 0);

            let nextBuyCents = oldBuyCents;
            let nextBuyPrice = fromCents(oldBuyCents);
            if (shouldUpdateBuyPrice && p.cost !== undefined && p.cost !== null && p.cost !== '') {
              const rawCost = Number(p.cost);
              if (!Number.isFinite(rawCost) || rawCost < 0) {
                skipped++;
                pushImportError(errors, errorDetails, {
                  row: rowNum,
                  code: 'INVALID_COST',
                  message: 'سعر التكلفة غير صالح',
                  name: matchedProduct.name,
                  barcode,
                });
                continue;
              }
              nextBuyPrice = rawCost;
              nextBuyCents = toCents(rawCost);
            }

            const wTier = resolveOptionalTierPrice(p.wholesalePrice, shouldRoundTo5);
            const swTier = resolveOptionalTierPrice(p.semiWholesalePrice, shouldRoundTo5);
            const cTier = resolveOptionalTierPrice(p.creditPrice, shouldRoundTo5);
            if (!wTier.valid || !swTier.valid || !cTier.valid) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'INVALID_PRICE',
                message: 'أحد أسعار الجملة أو الآجل غير صالح',
                name: matchedProduct.name,
                barcode,
              });
              continue;
            }

            const oldWholesaleCents =
              matchedProduct.wholesalePriceCents != null
                ? Number(matchedProduct.wholesalePriceCents)
                : toCents(Number(matchedProduct.wholesalePrice) || 0);
            const oldSemiWholesaleCents =
              matchedProduct.semiWholesalePriceCents != null
                ? Number(matchedProduct.semiWholesalePriceCents)
                : toCents(Number(matchedProduct.semiWholesalePrice) || 0);
            const oldCreditCents =
              matchedProduct.creditPriceCents != null
                ? Number(matchedProduct.creditPriceCents)
                : toCents(Number(matchedProduct.creditPrice) || 0);

            const nextWholesaleCents = wTier.provided ? wTier.cents : oldWholesaleCents;
            const nextWholesalePrice = wTier.provided ? wTier.value : fromCents(oldWholesaleCents);
            const nextSemiWholesaleCents = swTier.provided ? swTier.cents : oldSemiWholesaleCents;
            const nextSemiWholesalePrice = swTier.provided
              ? swTier.value
              : fromCents(oldSemiWholesaleCents);
            const nextCreditCents = cTier.provided ? cTier.cents : oldCreditCents;
            const nextCreditPrice = cTier.provided ? cTier.value : fromCents(oldCreditCents);

            const priceCheck = validatePricing(fromCents(nextBuyCents), {
              sellPrice: nextSellPrice,
              ...(nextWholesaleCents > 0 ? { wholesalePrice: nextWholesalePrice } : {}),
              ...(nextSemiWholesaleCents > 0 ? { semiWholesalePrice: nextSemiWholesalePrice } : {}),
              ...(nextCreditCents > 0 ? { creditPrice: nextCreditPrice } : {}),
            });
            if (!priceCheck.valid) {
              skipped++;
              pushImportError(errors, errorDetails, {
                row: rowNum,
                code: 'PRICE_BELOW_COST',
                message: 'سعر البيع أقل من سعر التكلفة',
                name: matchedProduct.name,
                barcode,
              });
              continue;
            }

            seenTargetProductIds.add(prodId);

            const sellChanged = nextSellCents !== oldSellCents;
            const buyChanged = nextBuyCents !== oldBuyCents;
            const wholesaleChanged = hasWholesaleCol && nextWholesaleCents !== oldWholesaleCents;
            const semiChanged =
              hasSemiWholesaleCol && nextSemiWholesaleCents !== oldSemiWholesaleCents;
            const creditChanged = hasCreditCol && nextCreditCents !== oldCreditCents;

            if (
              !sellChanged &&
              !buyChanged &&
              !wholesaleChanged &&
              !semiChanged &&
              !creditChanged
            ) {
              unchanged++;
              continue;
            }

            const updateParams = [
              nextSellPrice,
              nextSellCents,
              nextBuyPrice,
              nextBuyCents,
              ...(hasWholesaleCol ? [nextWholesalePrice, nextWholesaleCents] : []),
              ...(hasSemiWholesaleCol ? [nextSemiWholesalePrice, nextSemiWholesaleCents] : []),
              ...(hasCreditCol ? [nextCreditPrice, nextCreditCents] : []),
              prodId,
            ];
            updateStmt.run(...updateParams);
            updated++;
            updatedProductIds.push(prodId);

            if (sampleChanges.length < 50) {
              sampleChanges.push({
                id: prodId,
                barcode: matchedProduct.barcode,
                oldSellCents,
                newSellCents: nextSellCents,
                ...(buyChanged ? { oldBuyCents, newBuyCents: nextBuyCents } : {}),
              });
            }
            continue;
          }

          // No existing product matched
          if (mode === 'update_prices_only') {
            notFound++;
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'BARCODE_NOT_FOUND',
              message: `الباركود ${barcode} غير موجود في المخزون`,
              name: cleanName,
              barcode,
            });
            continue;
          }

          // mode === 'upsert_prices_and_new': insert as a brand-new product
          if (!cleanName) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'MISSING_REQUIRED_FIELDS',
              message: 'اسم المنتج مفقود لصنف جديد',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const dupNewCode = allRowBarcodes.find(
            code => seenNewBarcodes.has(code) || allKnownBarcodes.has(code)
          );
          if (dupNewCode) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'DUPLICATE_BARCODE_IN_FILE',
              message: `الباركود ${dupNewCode} موجود مسبقاً`,
              name: cleanName,
              barcode: dupNewCode,
            });
            continue;
          }

          const category = stripControlChars(p.category || 'عام').trim() || 'عام';
          const sellPrice = shouldRoundTo5 ? normalizeSalePriceDinars(rawPrice) : rawPrice;
          const buyPrice =
            p.cost !== undefined && p.cost !== '' && p.cost !== null ? Number(p.cost) : 0;
          if (!Number.isFinite(buyPrice) || buyPrice < 0) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_COST',
              message: 'سعر التكلفة غير صالح',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const shopStock =
            p.stock !== undefined && p.stock !== '' && p.stock !== null ? Number(p.stock) : 0;
          const warehouseStock =
            p.warehouseStock !== undefined && p.warehouseStock !== '' && p.warehouseStock !== null
              ? Number(p.warehouseStock)
              : 0;
          if (
            !Number.isFinite(shopStock) ||
            shopStock < 0 ||
            !Number.isFinite(warehouseStock) ||
            warehouseStock < 0
          ) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'NEGATIVE_STOCK',
              message: 'كمية المخزون لا يمكن أن تكون سالبة',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const scaleFlag = parseImportScaleFlag(p.isScale);
          const resolvedUnitType = normalizeImportedUnitType(p.unitType, scaleFlag);
          const allowsFraction = scaleFlag || isFractionalUnitType(resolvedUnitType);
          if (
            !allowsFraction &&
            (!Number.isInteger(shopStock) || !Number.isInteger(warehouseStock))
          ) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'FRACTIONAL_UNIT_STOCK',
              message: 'كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const hasExplicitMinStock =
            p.minStock !== undefined && p.minStock !== null && p.minStock !== '';
          const minStock = hasExplicitMinStock ? Number(p.minStock) : 10;
          if (!Number.isFinite(minStock) || minStock < 0 || !Number.isInteger(minStock)) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_MIN_STOCK',
              message: 'حد التنبيه الأدنى غير صالح',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const wTier = resolveOptionalTierPrice(p.wholesalePrice, shouldRoundTo5);
          const swTier = resolveOptionalTierPrice(p.semiWholesalePrice, shouldRoundTo5);
          const cTier = resolveOptionalTierPrice(p.creditPrice, shouldRoundTo5);
          if (!wTier.valid || !swTier.valid || !cTier.valid) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'INVALID_PRICE',
              message: 'أحد أسعار الجملة أو الآجل غير صالح',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const priceCheck = validatePricing(buyPrice, {
            sellPrice,
            ...(wTier.provided && wTier.cents > 0 ? { wholesalePrice: wTier.value } : {}),
            ...(swTier.provided && swTier.cents > 0 ? { semiWholesalePrice: swTier.value } : {}),
            ...(cTier.provided && cTier.cents > 0 ? { creditPrice: cTier.value } : {}),
          });
          if (!priceCheck.valid) {
            skipped++;
            pushImportError(errors, errorDetails, {
              row: rowNum,
              code: 'PRICE_BELOW_COST',
              message: 'سعر البيع أقل من سعر التكلفة',
              name: cleanName,
              barcode,
            });
            continue;
          }

          const buyPriceCents = toCents(buyPrice);
          const sellPriceCents = toCents(sellPrice);
          const totalQty = shopStock + warehouseStock;
          const initialStatus = totalQty <= 0 ? 'out' : totalQty <= minStock ? 'low' : 'good';
          const productMetadataJson = JSON.stringify(
            additionalBarcodes.length > 0 ? { additionalBarcodes } : {}
          );

          const insertParams = [
            barcode,
            cleanName,
            category,
            buyPrice,
            sellPrice,
            buyPriceCents,
            sellPriceCents,
            shopStock,
            warehouseStock,
            minStock,
            initialStatus,
            crypto.randomUUID(),
            ...(hasProductUnitTypeCol ? [resolvedUnitType] : []),
            ...(hasProductBatchCol ? [batchId] : []),
            ...(hasProductMetadataCol ? [productMetadataJson] : []),
            ...(hasWholesaleCol
              ? [wTier.provided ? wTier.value : 0, wTier.provided ? wTier.cents : 0]
              : []),
            ...(hasSemiWholesaleCol
              ? [swTier.provided ? swTier.value : 0, swTier.provided ? swTier.cents : 0]
              : []),
            ...(hasCreditCol
              ? [cTier.provided ? cTier.value : 0, cTier.provided ? cTier.cents : 0]
              : []),
          ];

          const info = insertStmt.run(...insertParams);
          const newId = info.lastInsertRowid;
          for (const code of allRowBarcodes) {
            seenNewBarcodes.add(code);
          }

          if (shopStock > 0) {
            recordStockLedgerEntry(db, {
              productId: newId,
              location: 'shop',
              qtyChange: shopStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: actor || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, shopStock)
            );
          }
          if (warehouseStock > 0) {
            recordStockLedgerEntry(db, {
              productId: newId,
              location: 'warehouse',
              qtyChange: warehouseStock,
              valuationRateCents: buyPriceCents,
              voucherType: 'Manual Adjustment',
              voucherRef: 'CSV_IMPORT',
              createdBy: actor || 'system',
            });
            totalImportValueCents = addCents(
              totalImportValueCents,
              mulCents(buyPriceCents, warehouseStock)
            );
          }
          if ((shopStock > 0 || warehouseStock > 0) && buyPriceCents <= 0) {
            zeroCostCount++;
          }

          createdProducts.push({
            id: newId,
            name: cleanName,
            barcode,
            ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
          });
          created++;
        } catch (err) {
          if (isStockLedgerError(err)) throw err;
          skipped++;
          pushImportError(errors, errorDetails, {
            row: rowNum,
            code: 'ROW_IMPORT_ERROR',
            message: err.message,
            name: cleanName,
            barcode,
          });
        }
      }

      if (created > 0 && totalImportValueCents > 0) {
        const docRes = recordInventoryVarianceDocAndLedger(db, {
          rawValueCents: totalImportValueCents,
          docPrefix: 'DOC-INV-CSV',
          voucherType: 'CSV Import',
          reference: 'CSV_IMPORT',
          description: 'استيراد أرصدة افتتاحية للمنتجات الجديدة (تحديث أسعار)',
          metadata: {
            importedCount: created,
            zeroCostCount,
            voucherRef: 'CSV_IMPORT',
            importBatchId: batchId,
          },
          actorId: verifiedActorId,
        });
        adjustmentDocId = docRes?.docId || null;
      }

      const auditDetails = {
        mode,
        updateBuyPrice: shouldUpdateBuyPrice,
        updated,
        created,
        unchanged,
        notFound,
        skipped,
        zeroCostCount,
        importBatchId: batchId,
        ...(adjustmentDocId ? { adjustmentDocId } : {}),
        ...(sampleChanges.length > 0 ? { sampleChanges } : {}),
        ...buildAuditMetaFields(sanitizedMeta),
      };

      logAudit(actor, 'BULK_UPDATE_PRODUCT_PRICES', 'products', null, auditDetails, ip);

      appendFromActor(db, {
        actor,
        action: 'BULK_UPDATE_PRODUCT_PRICES',
        entityType: 'import_batch',
        entityId: batchId,
        ip,
        details: auditDetails,
      });

      const responseBody = {
        success: true,
        importBatchId: batchId,
        mode,
        updated,
        created,
        imported: updated + created,
        unchanged,
        notFound,
        skipped,
        zeroCostCount,
        errors,
        errorDetails,
        updatedProductIds,
        createdProducts,
        adjustmentDocId,
      };

      if (hasImportBatches) {
        saveImportBatchRecord(db, {
          entityType: 'products',
          batchId,
          idempotencyKey: persistKey,
          importedCount: updated + created,
          skippedCount: skipped + unchanged,
          zeroCostCount,
          adjustmentDocId,
          responseBody,
          actorId: verifiedActorId,
        });
      }

      return {
        replay: false,
        body: responseBody,
        updatedProductIds,
        createdProducts,
        adjustmentDocId,
      };
    })(products);

    return { status: 200, ...outcome };
  } catch (err) {
    if (lookupKey && hasImportBatches && String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const concurrent = findExistingImportBatch(db, lookupKey);
      if (concurrent) {
        return {
          status: 200,
          replay: true,
          body: buildDuplicateReplayPayload(concurrent.response_snapshot, batchId),
        };
      }
    }
    throw err;
  }
}

function emitProductsPriceUpdateRealtime(io, db, outcome) {
  if (!io || outcome.replay || !outcome.body) return;
  const updatedIds = Array.isArray(outcome.body.updatedProductIds)
    ? outcome.body.updatedProductIds
    : [];
  const createdIds = Array.isArray(outcome.body.createdProducts)
    ? outcome.body.createdProducts.map(p => p.id)
    : [];
  const changedIds = Array.from(new Set([...updatedIds, ...createdIds].filter(Boolean)));

  if (changedIds.length > 0) {
    if (changedIds.length <= DELTA_EMIT_LIMIT) {
      const placeholders = changedIds.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...changedIds);
      if (rows.length > 0) {
        io.emit('products_delta', rows);
      } else {
        io.emit('products_updated', { refresh: true });
      }
    } else {
      io.emit('products_updated', { refresh: true });
    }
  }
  if ((outcome.body.created || 0) > 0) {
    io.emit('stock_ledger_updated', true);
  }
  if (outcome.body.adjustmentDocId) {
    emitDocumentsDelta(io, db, [outcome.body.adjustmentDocId]);
    emitLedgerDelta(io, db, outcome.body.adjustmentDocId);
  }
}

module.exports = {
  MAX_IMPORT_ROWS_PER_REQUEST,
  executeProductsImport,
  emitProductsImportRealtime,
  executeProductsPriceUpdate,
  emitProductsPriceUpdateRealtime,
  executeCustomersImport,
  emitCustomersImportRealtime,
  executeSuppliersImport,
  emitSuppliersImportRealtime,
};
