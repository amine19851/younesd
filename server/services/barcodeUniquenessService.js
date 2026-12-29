const AppError = require('../errors/AppError');

/**
 * Safely parses product metadata JSON into a plain key-value object.
 */
function parseMetadataObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...raw };
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Returns true if the product is a virtual/composite bundle SKU that must not hold/receive stock directly.
 */
function isCompositeProductRow(product) {
  if (!product) return false;
  const meta = parseMetadataObject(product.metadata);
  return meta.isComposite === true || meta.isComposite === 1 || meta.isComposite === 'true';
}

/**
 * Returns true if the product has been soft-deleted or archived.
 */
function isProductDeletedOrArchived(product) {
  return Boolean(product && (product.status === 'deleted' || product.status === 'archived'));
}

/**
 * Collects all non-empty barcodes owned by a product across primary, wholesale, additional, and packTiers fields.
 */
function collectProductBarcodes({ barcode, wholesaleBarcode, metadata }) {
  const meta = parseMetadataObject(metadata);
  const entries = [];
  const pushEntry = (rawVal, field) => {
    const clean =
      typeof rawVal === 'string' || typeof rawVal === 'number' ? String(rawVal).trim() : '';
    if (clean) {
      entries.push({ barcode: clean, field });
    }
  };

  pushEntry(barcode, 'barcode');
  pushEntry(wholesaleBarcode, 'wholesaleBarcode');

  if (Array.isArray(meta.additionalBarcodes)) {
    for (const alt of meta.additionalBarcodes) {
      pushEntry(alt, 'additionalBarcodes');
    }
  }

  if (Array.isArray(meta.packTiers)) {
    for (const tier of meta.packTiers) {
      if (tier && typeof tier === 'object') {
        pushEntry(tier.barcode, 'packTiers');
      }
    }
  }

  return entries;
}

/**
 * Merges incoming metadata onto existing metadata atomically so unrelated keys (e.g., packTiers, origin, custom fields)
 * are preserved unless explicitly overwritten or set to null/undefined.
 */
function mergeProductMetadata(existingRaw, incomingRaw) {
  const base = parseMetadataObject(existingRaw);
  if (incomingRaw === undefined) {
    return base;
  }
  const patch = parseMetadataObject(incomingRaw);
  const merged = { ...base };
  for (const [key, val] of Object.entries(patch)) {
    if (val === null) {
      delete merged[key];
    } else {
      merged[key] = val;
    }
  }
  if (Array.isArray(merged.additionalBarcodes)) {
    const deduped = [];
    const seen = new Set();
    for (const entry of merged.additionalBarcodes) {
      const clean =
        typeof entry === 'string' || typeof entry === 'number' ? String(entry).trim() : '';
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        deduped.push(clean);
      }
    }
    merged.additionalBarcodes = deduped;
  }
  return merged;
}

/**
 * Asserts that none of the supplied barcodes belong to another non-deleted product across
 * `barcode`, `wholesaleBarcode`, `metadata.additionalBarcodes`, or `metadata.packTiers`,
 * and that the same barcode is not duplicated across different fields of the same product.
 */
function assertBarcodesUniqueAcrossProducts(
  dbInstance,
  { excludeProductId = null, barcodes = [], checkWithinProduct = true } = {}
) {
  const normalized = [];
  const seenCandidates = new Map();
  for (const item of barcodes) {
    const rawBc = typeof item === 'string' ? item : item?.barcode;
    const field = typeof item === 'object' && item?.field ? item.field : 'barcode';
    const clean =
      typeof rawBc === 'string' || typeof rawBc === 'number' ? String(rawBc).trim() : '';
    if (!clean) continue;
    const existingField = seenCandidates.get(clean);
    if (existingField) {
      if (checkWithinProduct && (existingField !== field || field === 'packTiers')) {
        throw new AppError(
          `لا يمكن تكرار نفس الباركود "${clean}" في أكثر من حقل لنفس المنتج`,
          409,
          'DUPLICATE_BARCODE_WITHIN_PRODUCT',
          field,
          { barcode: clean, existingField, conflictingField: field }
        );
      }
      continue;
    }
    seenCandidates.set(clean, field);
    normalized.push({ barcode: clean, field });
  }

  if (normalized.length === 0) return;

  const excluded =
    excludeProductId !== null && excludeProductId !== undefined && excludeProductId !== ''
      ? Number(excludeProductId)
      : -1;

  const directStmt = dbInstance.prepare(
    `SELECT id, name, barcode, wholesaleBarcode
     FROM products
     WHERE (status IS NULL OR status != 'deleted')
       AND id != ?
       AND (barcode = ? OR wholesaleBarcode = ?)
     LIMIT 1`
  );
  const metaLikeStmt = dbInstance.prepare(
    `SELECT id, name, metadata
     FROM products
     WHERE (status IS NULL OR status != 'deleted')
       AND id != ?
       AND metadata IS NOT NULL
       AND metadata LIKE ? ESCAPE '\\'
     LIMIT 50`
  );

  for (const candidate of normalized) {
    const directHit = directStmt.get(excluded, candidate.barcode, candidate.barcode);
    if (directHit) {
      const matchedField =
        String(directHit.barcode || '').trim() === candidate.barcode
          ? 'barcode'
          : 'wholesaleBarcode';
      throw new AppError(
        `الباركود "${candidate.barcode}" مسجل مسبقاً لصنف آخر (${directHit.name})`,
        409,
        'BARCODE_CONFLICT',
        candidate.field,
        {
          barcode: candidate.barcode,
          conflictingProductId: directHit.id,
          conflictingProductName: directHit.name,
          conflictingField: matchedField,
        }
      );
    }

    const escaped = candidate.barcode
      .replace(/\\/g, '\\\\')
      .replace(/%/g, '\\%')
      .replace(/_/g, '\\_');
    const metaCandidates = metaLikeStmt.all(excluded, `%${escaped}%`);
    for (const row of metaCandidates) {
      const rowMeta = parseMetadataObject(row.metadata);
      const inAdditional =
        Array.isArray(rowMeta.additionalBarcodes) &&
        rowMeta.additionalBarcodes.some(
          b =>
            (typeof b === 'string' || typeof b === 'number') &&
            String(b).trim() === candidate.barcode
        );
      const inPackTiers =
        Array.isArray(rowMeta.packTiers) &&
        rowMeta.packTiers.some(
          t =>
            t &&
            (typeof t.barcode === 'string' || typeof t.barcode === 'number') &&
            String(t.barcode).trim() === candidate.barcode
        );
      if (inAdditional || inPackTiers) {
        throw new AppError(
          `الباركود "${candidate.barcode}" مسجل مسبقاً كباركود بديل أو عبوة لصنف آخر (${row.name})`,
          409,
          'BARCODE_CONFLICT',
          candidate.field,
          {
            barcode: candidate.barcode,
            conflictingProductId: row.id,
            conflictingProductName: row.name,
            conflictingField: inAdditional ? 'additionalBarcodes' : 'packTiers',
          }
        );
      }
    }
  }
}

module.exports = {
  parseMetadataObject,
  isCompositeProductRow,
  isProductDeletedOrArchived,
  collectProductBarcodes,
  mergeProductMetadata,
  assertBarcodesUniqueAcrossProducts,
};
