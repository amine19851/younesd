const { toCents } = require('../money');

/**
 * Resolves historical composite product components for sales returns and prior-return validation.
 * Priority:
 *   1. Component snapshot saved inside origDoc details.items[].components at sale time.
 *   2. Legacy fallback: stock_ledger rows ('Sales Invoice - Composite Component') for origDocId
 *      when only one distinct composite parent product exists on the invoice.
 *   3. Fallback to current product metadata.components (pre-snapshot single/legacy sales).
 */
function parseMetadataObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeComponentsFromSnapshots(saleLines) {
  let totalParentQty = 0;
  const byCompId = new Map();
  let foundSnapshot = false;

  for (const line of saleLines) {
    const lineQty = Number(line?.qty || 1);
    totalParentQty += lineQty;
    if (Array.isArray(line?.components) && line.components.length > 0) {
      foundSnapshot = true;
      for (const comp of line.components) {
        const compId = comp?.productId;
        const unitQty = Number(comp?.quantity);
        if (!compId || !Number.isFinite(unitQty) || unitQty <= 0) continue;
        const key = String(compId);
        const existing = byCompId.get(key) || {
          productId: compId,
          totalConsumed: 0,
          costCents: comp.costCents ?? null,
        };
        existing.totalConsumed += unitQty * lineQty;
        if (existing.costCents == null && comp.costCents != null) {
          existing.costCents = comp.costCents;
        }
        byCompId.set(key, existing);
      }
    }
  }

  if (!foundSnapshot || totalParentQty <= 0 || byCompId.size === 0) {
    return null;
  }

  return Array.from(byCompId.values()).map(entry => ({
    productId: entry.productId,
    quantity: entry.totalConsumed / totalParentQty,
    ...(entry.costCents != null ? { costCents: entry.costCents } : {}),
  }));
}

function resolveSaleCompositeComponents(
  db,
  { origDocId, origItems = [], saleLines = [], productRow }
) {
  const snapshotComponents = normalizeComponentsFromSnapshots(saleLines);
  if (snapshotComponents) {
    return { isComposite: true, components: snapshotComponents };
  }

  const prodMeta = parseMetadataObject(productRow?.metadata);
  const totalParentQty = saleLines.reduce((sum, l) => sum + Number(l?.qty || 1), 0);

  // Legacy invoice without details.items[].components snapshot: check stock_ledger component deductions
  if (origDocId && totalParentQty > 0 && db) {
    const distinctSaleProdKeys = new Set(
      origItems
        .map(it => (it?.id !== undefined ? String(it.id) : String(it?.productId ?? '')))
        .filter(Boolean)
    );
    const compLedgerRows = db
      .prepare(
        `SELECT product_id, qty_change, valuationRateCents, valuation_rate
         FROM stock_ledger
         WHERE voucher_ref = ? AND voucher_type = 'Sales Invoice - Composite Component'`
      )
      .all(origDocId);

    if (compLedgerRows.length > 0 && distinctSaleProdKeys.size === 1) {
      const grouped = new Map();
      for (const row of compLedgerRows) {
        const consumed = Math.abs(Number(row.qty_change || 0));
        if (consumed <= 0) continue;
        const key = String(row.product_id);
        const existing = grouped.get(key) || {
          productId: row.product_id,
          totalConsumed: 0,
          costCents: null,
        };
        existing.totalConsumed += consumed;
        if (existing.costCents == null) {
          existing.costCents =
            row.valuationRateCents != null
              ? Number(row.valuationRateCents)
              : row.valuation_rate != null
                ? toCents(row.valuation_rate)
                : null;
        }
        grouped.set(key, existing);
      }

      if (grouped.size > 0) {
        return {
          isComposite: true,
          components: Array.from(grouped.values()).map(g => ({
            productId: g.productId,
            quantity: g.totalConsumed / totalParentQty,
            ...(g.costCents != null ? { costCents: g.costCents } : {}),
          })),
        };
      }
    }
  }

  if (prodMeta.isComposite === true && Array.isArray(prodMeta.components)) {
    return { isComposite: true, components: prodMeta.components };
  }

  return { isComposite: false, components: [] };
}

function buildExpectedReturnStockByProduct(
  db,
  { origDocId, origItems, returnItems, getProductStmt }
) {
  const expectedByProd = new Map();
  for (const it of returnItems || []) {
    const prodId = it?.productId;
    const returnQty = Number(it?.returnQty || 0);
    if (!prodId || !Number.isFinite(returnQty) || returnQty <= 0) continue;

    const prodKey = String(prodId);
    const saleLines = (origItems || []).filter(
      d => String(d.id) === prodKey || String(d.productId) === prodKey
    );
    const productRow = getProductStmt.get(prodId);
    const resolved = resolveSaleCompositeComponents(db, {
      origDocId,
      origItems,
      saleLines,
      productRow,
    });

    if (resolved.isComposite && resolved.components.length > 0) {
      for (const comp of resolved.components) {
        const ck = String(comp.productId);
        const addQty = Number(comp.quantity || 0) * returnQty;
        if (addQty > 0) {
          expectedByProd.set(ck, (expectedByProd.get(ck) || 0) + addQty);
        }
      }
    } else {
      expectedByProd.set(prodKey, (expectedByProd.get(prodKey) || 0) + returnQty);
    }
  }
  return expectedByProd;
}

module.exports = {
  parseMetadataObject,
  resolveSaleCompositeComponents,
  buildExpectedReturnStockByProduct,
};
