const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');
const {
  readMoneyCents,
  fromCents,
  toCents,
  subCents,
  readJsonMoneyCents,
  mulCents,
} = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');
const { calculateProfit, getTodayAlgiers, getAlgiersDate } = require('../services/profitService');
const { allocateTaxDeductionByLines } = require('../services/taxService');
const { sendInternalError } = require('../utils/sendInternalError');

function getRange(req) {
  const today = getTodayAlgiers();
  return { from: String(req.query.from || today), to: String(req.query.to || today) };
}

// Real revenue/COGS/profit from sale line costs, net of returns.
router.get('/reports/summary', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const summary = calculateProfit({ from, to, db });
    res.json(summary);
  } catch (err) {
    if (err.status && err.status < 500) {
      return res
        .status(err.status)
        .json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    return sendInternalError(res, err, 'GET /reports/summary');
  }
});

router.get('/reports/low-stock', requireRole('admin', 'manager'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice,
             (COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) AS totalStock
      FROM products
      WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
        AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isComposite') END, 0) NOT IN (1, 'true')
        AND (minStock IS NULL OR minStock != 0)
        AND (COALESCE(shopStock, 0) + COALESCE(warehouseStock, 0)) <= CASE
        WHEN minStock IS NOT NULL AND minStock > 0 THEN minStock
        ELSE 10
      END
      ORDER BY totalStock ASC
    `
      )
      .all();
    res.json({ count: rows.length, items: rows });
  } catch (err) {
    sendInternalError(res, err, 'reportRoutes');
  }
});

router.get('/reports/valuation', requireRole('admin', 'manager'), (req, res) => {
  try {
    const products = db
      .prepare(
        "SELECT category, shopStock, warehouseStock, buyPrice, buyPriceCents FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived')) AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isComposite') END, 0) NOT IN (1, 'true')"
      )
      .all();
    let totalValueCents = 0,
      totalQty = 0;
    const byCategoryCents = {};
    for (const p of products) {
      const rawQty = (p.shopStock || 0) + (p.warehouseStock || 0);
      // IAS 2: inventory asset valuation reflects physical stock on hand
      const qty = Math.max(0, rawQty);
      const unitBuyPriceCents = readMoneyCents(p, 'buyPriceCents', 'buyPrice');
      const valCents = mulCents(unitBuyPriceCents, qty);
      totalValueCents += valCents;
      totalQty += qty;
      const c = p.category || 'غير مصنف';
      byCategoryCents[c] = byCategoryCents[c] || { qty: 0, valueCents: 0 };
      byCategoryCents[c].qty += qty;
      byCategoryCents[c].valueCents += valCents;
    }
    const byCategory = {};
    for (const [c, v] of Object.entries(byCategoryCents)) {
      byCategory[c] = { qty: v.qty, value: fromCents(v.valueCents) };
    }
    res.json({
      totalValue: fromCents(totalValueCents),
      totalQty,
      categoryCount: Object.keys(byCategory).length,
      byCategory,
    });
  } catch (err) {
    sendInternalError(res, err, 'reportRoutes');
  }
});

router.get('/reports/movements', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    let fromDate = from ? getAlgiersDate(from) || from : getTodayAlgiers();
    let toDate = to ? getAlgiersDate(to) || to : getTodayAlgiers();
    if (fromDate > toDate) {
      const tmp = fromDate;
      fromDate = toDate;
      toDate = tmp;
    }
    const prevDate = new Date(`${fromDate}T00:00:00Z`);
    const nextDate = new Date(`${toDate}T00:00:00Z`);
    if (Number.isNaN(prevDate.getTime()) || Number.isNaN(nextDate.getTime())) {
      return res.status(400).json({ error: 'صيغة تاريخ التقرير غير صالحة' });
    }
    prevDate.setUTCDate(prevDate.getUTCDate() - 1);
    nextDate.setUTCDate(nextDate.getUTCDate() + 2);
    const candidateFrom = prevDate.toISOString().split('T')[0];
    const candidateTo = nextDate.toISOString().split('T')[0];

    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    let candidateRows;
    try {
      candidateRows = db
        .prepare(
          `
        SELECT sl.id, sl.product_id, p.name AS productName, p.barcode,
               sl.location, sl.qty_change, sl.valuation_rate, sl.valuationRateCents, sl.posting_date,
               sl.voucher_type, sl.voucher_ref, sl.created_by
        FROM stock_ledger sl
        JOIN products p ON p.id = sl.product_id
        WHERE sl.posting_date >= ? AND sl.posting_date < ?
        ORDER BY sl.posting_date DESC, sl.id DESC
      `
        )
        .all(candidateFrom, candidateTo);
    } catch {
      candidateRows = db
        .prepare(
          `
        SELECT sl.id, sl.product_id, p.name AS productName, p.barcode,
               sl.location, sl.qty_change, sl.valuation_rate, sl.posting_date,
               sl.voucher_type, sl.voucher_ref, sl.created_by
        FROM stock_ledger sl
        JOIN products p ON p.id = sl.product_id
        WHERE sl.posting_date >= ? AND sl.posting_date < ?
        ORDER BY sl.posting_date DESC, sl.id DESC
      `
        )
        .all(candidateFrom, candidateTo);
    }

    const filteredRows = candidateRows
      .filter(r => {
        const d = getAlgiersDate(r.posting_date);
        return Boolean(d && d >= fromDate && d <= toDate);
      })
      .map(r => ({
        ...r,
        valuation_rate:
          r.valuationRateCents != null
            ? fromCents(Number(r.valuationRateCents))
            : Number(r.valuation_rate || 0),
      }));

    const rows = filteredRows.slice(0, limit);
    let totalIn = 0;
    let totalOut = 0;
    const aggMap = new Map();
    for (const r of filteredRows) {
      const qtyChange = Number(r.qty_change || 0);
      if (qtyChange >= 0) totalIn += qtyChange;
      else totalOut += Math.abs(qtyChange);

      const key = String(r.product_id);
      const entry = aggMap.get(key) || {
        product_id: r.product_id,
        productName: r.productName,
        qty_change: 0,
        total_movement: 0,
      };
      entry.qty_change += qtyChange;
      entry.total_movement += Math.abs(qtyChange);
      aggMap.set(key, entry);
    }

    const aggregatedProducts = Array.from(aggMap.values())
      .sort((a, b) => b.total_movement - a.total_movement)
      .slice(0, 10);

    res.json({
      from: fromDate,
      to: toDate,
      totalIn,
      totalOut,
      count: rows.length,
      movements: rows,
      aggregatedProducts,
    });
  } catch (err) {
    sendInternalError(res, err, 'reportRoutes');
  }
});

router.get('/reports/top-products', requireRole('admin', 'manager'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    let fromDate = from ? getAlgiersDate(from) || from : getTodayAlgiers();
    let toDate = to ? getAlgiersDate(to) || to : getTodayAlgiers();

    // Preserve baseline contract: if range is reversed or invalid, return empty list without throwing 500
    if (fromDate > toDate) {
      return res.json({ from, to, items: [], corruptedDataCount: 0 });
    }

    const prevDate = new Date(`${fromDate}T00:00:00Z`);
    const nextDate = new Date(`${toDate}T00:00:00Z`);
    if (isNaN(prevDate.getTime()) || isNaN(nextDate.getTime())) {
      return res.json({ from, to, items: [], corruptedDataCount: 0 });
    }

    prevDate.setUTCDate(prevDate.getUTCDate() - 1);
    const candidateFrom = prevDate.toISOString().split('T')[0];
    nextDate.setUTCDate(nextDate.getUTCDate() + 2);
    const candidateTo = nextDate.toISOString().split('T')[0];

    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const sortBy = String(req.query.sortBy || req.query.sort || 'profit');
    const sales = db
      .prepare(
        `SELECT id, date, details, metadata 
         FROM documents 
         WHERE type = 'sale' 
           AND (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
           AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isVoided') END, 0) != 1
           AND date >= ? AND date < ?`
      )
      .all(candidateFrom, candidateTo);
    const map = {};
    let corruptedDataCount = 0;
    for (const row of sales) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in sale document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
        continue;
      }
      const cart = Array.isArray(d) ? d : d.cart || [];
      if (cart.length === 0) continue;

      const hasEffectiveTotals = cart.every(
        item =>
          item.effectiveLineTotalCents != null && Number.isInteger(item.effectiveLineTotalCents)
      );

      let lineRevenuesCents = [];
      if (hasEffectiveTotals) {
        lineRevenuesCents = cart.map(item => item.effectiveLineTotalCents);
      } else {
        const subtotals = cart.map(item => {
          const qty = Number(item.qty) || 0;
          const priceCents = readJsonMoneyCents(item, 'priceCents', 'price');
          return mulCents(priceCents, qty);
        });

        const docDiscountCents =
          d.discountCents != null
            ? d.discountCents
            : d.globalDiscountCents != null
              ? d.globalDiscountCents
              : d.globalDiscount != null
                ? toCents(d.globalDiscount)
                : 0;

        let allocatedDiscounts = [];
        if (docDiscountCents > 0) {
          try {
            allocatedDiscounts = allocateDiscountCents(subtotals, docDiscountCents);
          } catch {
            allocatedDiscounts = new Array(cart.length).fill(0);
          }
        } else {
          allocatedDiscounts = new Array(cart.length).fill(0);
        }

        lineRevenuesCents = cart.map((item, idx) => {
          const lineGross = subtotals[idx];
          if (item.discountAllocCents != null && Number.isInteger(item.discountAllocCents)) {
            return subCents(lineGross, item.discountAllocCents);
          }
          if (item.discountCents != null && Number.isInteger(item.discountCents)) {
            return subCents(lineGross, item.discountCents);
          }
          if (item.discount != null && Number.isFinite(Number(item.discount))) {
            return subCents(lineGross, toCents(Number(item.discount)));
          }
          return subCents(lineGross, allocatedDiscounts[idx] || 0);
        });
      }

      const saleTaxCents = readJsonMoneyCents(d, 'taxAmountCents', 'taxAmount');
      const saleTaxDeductions = allocateTaxDeductionByLines(lineRevenuesCents, cart, saleTaxCents);

      for (let i = 0; i < cart.length; i++) {
        const it = cart[i];
        const qty = Number(it.qty) || 0;
        if (qty <= 0) continue;
        const key = String(it.id != null ? it.id : it.name);
        map[key] = map[key] || {
          id: it.id,
          name: it.name,
          qty: 0,
          revenueCents: 0,
          profitCents: 0,
        };
        map[key].qty += qty;
        const revenueCents = Math.max(0, (lineRevenuesCents[i] || 0) - (saleTaxDeductions[i] || 0));
        const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
        const cogsCents = mulCents(lineCostCents, qty);
        map[key].revenueCents += revenueCents;
        map[key].profitCents += revenueCents - cogsCents;
      }
    }

    // Deduct customer sale returns within the selected date window (exclude supplier returns)
    const returns = db
      .prepare(
        `SELECT id, date, details, metadata 
         FROM documents 
         WHERE type = 'return' 
           AND (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
           AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isVoided') END, 0) != 1
           AND (CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.supplierId') END) IS NULL
           AND date >= ? AND date < ?`
      )
      .all(candidateFrom, candidateTo);

    for (const row of returns) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch (err) {
        console.error(
          `[REPORT] JSON parse error in return document ${row.id || 'unknown'}:`,
          err.message
        );
        corruptedDataCount++;
        continue;
      }
      if (d && !Array.isArray(d) && (d.source === 'Supplier Return' || d.supplierId)) {
        continue;
      }
      const items = Array.isArray(d) ? d : d.items || [];
      const itemLineRefunds = items.map(it => {
        const qty = Math.abs(Number(it.returnQty ?? it.qty) || 0);
        const hasExplicitRefund =
          (it.lineRefundCents !== undefined && it.lineRefundCents !== null) ||
          (it.lineRefund !== undefined && it.lineRefund !== null);
        return hasExplicitRefund
          ? Math.abs(readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund'))
          : mulCents(Math.abs(readJsonMoneyCents(it, 'priceCents', 'price')), qty);
      });
      const retTaxCents = readJsonMoneyCents(d, 'taxAmountCents', 'taxAmount');
      const retTaxDeductions = allocateTaxDeductionByLines(itemLineRefunds, items, retTaxCents);

      items.forEach((it, idx) => {
        const key = String(it.productId != null ? it.productId : it.id != null ? it.id : it.name);
        if (!map[key]) {
          map[key] = {
            id: it.productId != null ? it.productId : it.id,
            name: it.name || it.productName || '—',
            qty: 0,
            revenueCents: 0,
            profitCents: 0,
          };
        }
        const qty = Math.abs(Number(it.returnQty ?? it.qty) || 0);
        const lineRefundCents = Math.max(
          0,
          (itemLineRefunds[idx] || 0) - (retTaxDeductions[idx] || 0)
        );
        const hasExplicitCogs =
          (it.lineCogsCents !== undefined && it.lineCogsCents !== null) ||
          (it.lineCogs !== undefined && it.lineCogs !== null);
        const lineCogsCents = hasExplicitCogs
          ? Math.abs(readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs'))
          : mulCents(Math.abs(readJsonMoneyCents(it, 'costCents', 'cost')), qty);

        map[key].qty -= qty;
        map[key].revenueCents -= lineRefundCents;
        map[key].profitCents -= lineRefundCents - lineCogsCents;
      });
    }

    const items = Object.values(map)
      .filter(item => item.qty > 0)
      .map(item => ({
        ...item,
        revenue: fromCents(item.revenueCents),
        profit: fromCents(item.profitCents),
      }));

    // Sort toggle (quantity / revenue / profit) applied BEFORE truncating to top N (default = profit)
    if (sortBy === 'revenue') {
      items.sort((a, b) => b.revenueCents - a.revenueCents);
    } else if (sortBy === 'qty') {
      items.sort((a, b) => b.qty - a.qty);
    } else {
      // default: profit
      items.sort((a, b) => b.profitCents - a.profitCents);
    }

    const topItems = items.slice(0, limit);

    // Remove the cents fields from the API response to preserve shape
    topItems.forEach(i => {
      delete i.revenueCents;
      delete i.profitCents;
    });
    res.json({ from, to, items: topItems, corruptedDataCount });
  } catch (err) {
    sendInternalError(res, err, 'reportRoutes');
  }
});

module.exports = { router, setIo: () => {} };
