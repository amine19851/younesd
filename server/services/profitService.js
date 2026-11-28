const { db: defaultDb } = require('../db');
const { readJsonMoneyCents, fromCents, toCents, mulCents, subCents } = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');

const ALGIERS_TZ = 'Africa/Algiers';
const algiersDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ALGIERS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Converts any stored date/timestamp string to a YYYY-MM-DD date in Africa/Algiers timezone.
 * Handles ISO strings ('2026-10-24T23:30:00Z'), space-separated ('2026-10-24 23:30'),
 * plain YYYY-MM-DD, or missing timezone suffix (treating stored timestamp as UTC).
 */
function getAlgiersDate(dateStr) {
  if (!dateStr) return null;
  const str = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  let iso = str;
  if (!iso.includes('T') && iso.includes(' ')) {
    iso = iso.replace(' ', 'T');
  }
  if (!iso.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(iso)) {
    iso += 'Z';
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) {
    return str.substring(0, 10);
  }
  return algiersDateFormatter.format(d);
}

/**
 * Returns today's date formatted as YYYY-MM-DD in Africa/Algiers timezone.
 */
function getTodayAlgiers() {
  return algiersDateFormatter.format(new Date());
}

/**
 * Computes REAL profit, net revenue, COGS, expenses, and margins for a given date range
 * in the shop's local timezone (Africa/Algiers).
 *
 * Real profit formula:
 *   real profit = sum over sale lines (net revenue after line/invoice discount)
 *                 - sum of COGS recorded at sale time (stored cost snapshot per line)
 *                 - returns (revenue refunded and cost restored).
 *
 * Missing cost handling:
 *   If a sale line has no stored cost (null/undefined/non-positive), it is counted in
 *   `linesWithoutCost` counter instead of silently assuming 0 cost.
 *
 * Credit sales:
 *   Profit is recognized at sale time (accrual basis), clearly tracked in `creditSalesCount`
 *   and `creditSalesAmount`.
 *
 * Voided sales:
 *   Cancelled/voided sales (status='cancelled' or isVoided=true) are completely excluded.
 *
 * @param {Object} options
 * @param {string} [options.from] - Start date (YYYY-MM-DD) in Africa/Algiers
 * @param {string} [options.to] - End date (YYYY-MM-DD) in Africa/Algiers
 * @param {Object} [options.db] - Database handle (defaults to server db)
 * @returns {Object} Comprehensive profit, revenue, COGS, expenses and margin summary
 */
function calculateProfit({ from, to, db: targetDb = defaultDb } = {}) {
  const today = getTodayAlgiers();
  let fromDate = from ? getAlgiersDate(from) || from : today;
  let toDate = to ? getAlgiersDate(to) || to : today;

  if (fromDate > toDate) {
    const tmp = fromDate;
    fromDate = toDate;
    toDate = tmp;
  }

  // To allow SQLite index on `date`, query candidate window: 1 day before fromDate up to 2 days after toDate (exclusive)
  const prevDate = new Date(`${fromDate}T00:00:00Z`);
  prevDate.setUTCDate(prevDate.getUTCDate() - 1);
  const candidateFrom = prevDate.toISOString().split('T')[0];
  const nextDate = new Date(`${toDate}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 2);
  const candidateTo = nextDate.toISOString().split('T')[0];

  let totalSaleRevenueCents = 0;
  let totalSaleCogsCents = 0;
  let salesCount = 0;
  let linesWithoutCostCount = 0;
  let creditSalesCount = 0;
  let creditSalesAmountCents = 0;
  let corruptedDataCount = 0;

  // 1. Sale documents
  const salesRows = targetDb
    .prepare(
      `SELECT id, type, date, amount, amountCents, status, details, metadata 
       FROM documents 
       WHERE type = 'sale' 
         AND (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
         AND (json_extract(metadata, '$.isVoided') IS NULL OR json_extract(metadata, '$.isVoided') != 1)
         AND date >= ? AND date < ?`
    )
    .all(candidateFrom, candidateTo);

  for (const row of salesRows) {
    const algiersDate = getAlgiersDate(row.date);
    if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
      continue;
    }

    let details = {};
    try {
      details = JSON.parse(row.details || '{}');
    } catch {
      corruptedDataCount++;
      continue;
    }

    const cart = Array.isArray(details) ? details : details.cart || [];
    if (cart.length === 0) continue;

    salesCount++;

    // Track credit (debt) sales accurately (supports pure credit, split, and partial payments)
    let creditAmountCents = 0;
    if (details.newDebtCents != null && Number.isFinite(Number(details.newDebtCents))) {
      creditAmountCents = Math.max(0, Math.round(Number(details.newDebtCents)));
    } else if (
      details.newDebtFromSale != null &&
      Number.isFinite(Number(details.newDebtFromSale))
    ) {
      creditAmountCents = Math.max(0, toCents(Number(details.newDebtFromSale)));
    } else if (details.effectiveTotalCents != null && details.amountPaidCents != null) {
      const usedCreditCents = Number(details.usedCreditBalanceCents || 0);
      creditAmountCents = Math.max(
        0,
        Number(details.effectiveTotalCents) - Number(details.amountPaidCents) - usedCreditCents
      );
    } else if (details.paymentMethod === 'split') {
      try {
        const arRow = targetDb
          .prepare(
            "SELECT COALESCE(debitCents, CAST(ROUND(COALESCE(debit, 0) * 100) AS INTEGER)) AS arCents FROM ledger WHERE documentRef = ? AND LOWER(account) = 'accountsreceivable' AND (debitCents > 0 OR debit > 0) LIMIT 1"
          )
          .get(row.id);
        creditAmountCents = arRow ? Math.max(0, Number(arRow.arCents || 0)) : 0;
      } catch {
        creditAmountCents = 0;
      }
    } else if (details.paymentMethod === 'credit' || details.paymentMethod === 'debt') {
      creditAmountCents =
        row.amountCents || details.effectiveTotalCents || toCents(row.amount || 0);
    }
    if (
      creditAmountCents > 0 ||
      details.paymentMethod === 'credit' ||
      details.paymentMethod === 'debt'
    ) {
      creditSalesCount++;
      creditSalesAmountCents += creditAmountCents;
    }

    // Check if lines already carry authoritative effectiveLineTotalCents (post-M2/M4 checkout)
    const hasEffectiveTotals = cart.every(
      item => item.effectiveLineTotalCents != null && Number.isInteger(item.effectiveLineTotalCents)
    );

    let lineRevenuesCents = [];
    if (hasEffectiveTotals) {
      lineRevenuesCents = cart.map(item => item.effectiveLineTotalCents);
    } else {
      // Calculate subtotals and allocate discounts proportionally across lines
      const subtotals = cart.map(item => {
        const qty = Number(item.qty) || 0;
        const priceCents = readJsonMoneyCents(item, 'priceCents', 'price');
        return mulCents(priceCents, qty);
      });

      const docDiscountCents =
        details.discountCents != null
          ? details.discountCents
          : details.globalDiscountCents != null
            ? details.globalDiscountCents
            : details.globalDiscount != null
              ? toCents(details.globalDiscount)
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

    // Process line COGS and missing-cost detection
    for (let i = 0; i < cart.length; i++) {
      const item = cart[i];
      const qty = Number(item.qty) || 0;
      if (qty <= 0) continue;

      const lineRevenue = lineRevenuesCents[i] || 0;
      totalSaleRevenueCents += lineRevenue;

      // Has a stored cost at sale time?
      const hasStoredCost =
        (item.costCents != null && Number.isFinite(item.costCents) && item.costCents > 0) ||
        (item.cost != null && Number.isFinite(Number(item.cost)) && Number(item.cost) > 0);

      if (hasStoredCost) {
        const unitCostCents = readJsonMoneyCents(item, 'costCents', 'cost');
        totalSaleCogsCents += mulCents(unitCostCents, qty);
      } else {
        // Missing cost: track in separate counter, DO NOT silently guess from catalog
        linesWithoutCostCount++;
        // line COGS treated as 0
      }
    }

    // Add accrual-based credit markup fee recorded on sale details so net profit matches Ledger
    // and exclude collected TVA tax from net profit revenue
    if (!Array.isArray(details) && details) {
      const markupCents =
        readJsonMoneyCents(details, 'markupAmountCents', 'markupAmount') ||
        readJsonMoneyCents(details, 'creditMarkupCents', 'creditMarkup');
      if (markupCents > 0) {
        totalSaleRevenueCents += markupCents;
      }
      const taxCents = readJsonMoneyCents(details, 'taxAmountCents', 'taxAmount');
      if (taxCents > 0) {
        totalSaleRevenueCents = Math.max(0, totalSaleRevenueCents - taxCents);
      }
    }
  }

  // 2. Return documents (customer sale refunds and COGS restorations; exclude supplier purchase returns)
  const returnsRows = targetDb
    .prepare(
      `SELECT id, type, date, amount, amountCents, status, details, metadata 
       FROM documents 
       WHERE type = 'return' 
         AND (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
         AND (json_extract(metadata, '$.isVoided') IS NULL OR json_extract(metadata, '$.isVoided') != 1)
         AND (json_extract(metadata, '$.supplierId') IS NULL)
         AND date >= ? AND date < ?`
    )
    .all(candidateFrom, candidateTo);

  let totalReturnRefundCents = 0;
  let totalReturnRestoredCogsCents = 0;
  let returnsCount = 0;

  for (const row of returnsRows) {
    const algiersDate = getAlgiersDate(row.date);
    if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
      continue;
    }

    let details = {};
    try {
      details = JSON.parse(row.details || '{}');
    } catch {
      corruptedDataCount++;
      continue;
    }

    if (details && (details.source === 'Supplier Return' || details.supplierId)) {
      continue;
    }

    const items = Array.isArray(details?.items)
      ? details.items
      : Array.isArray(details?.cart)
        ? details.cart
        : [];
    let rowRefundCents = 0;
    let rowCogsCents = 0;

    for (const it of items) {
      const rawRefund =
        readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund') ||
        readJsonMoneyCents(it, 'effectiveLineTotalCents', 'effectiveLineTotal');
      const qty = Math.abs(Number(it.returnQty ?? it.qty ?? 1));
      const lineRefund =
        rawRefund !== 0
          ? Math.abs(rawRefund)
          : mulCents(Math.abs(readJsonMoneyCents(it, 'priceCents', 'price')), qty);
      const rawCogs = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
      const lineCogs =
        rawCogs !== 0
          ? Math.abs(rawCogs)
          : mulCents(Math.abs(readJsonMoneyCents(it, 'costCents', 'cost')), qty);
      rowRefundCents += lineRefund;
      rowCogsCents += lineCogs;
    }

    if (items.length === 0) {
      rowRefundCents = Math.abs(
        row.amountCents != null && row.amountCents !== 0
          ? row.amountCents
          : toCents(row.amount || 0)
      );
    }

    const retTaxCents = readJsonMoneyCents(details, 'taxAmountCents', 'taxAmount');
    if (retTaxCents > 0) {
      rowRefundCents = Math.max(0, rowRefundCents - Math.abs(retTaxCents));
    }

    totalReturnRefundCents += rowRefundCents;
    totalReturnRestoredCogsCents += rowCogsCents;
    returnsCount++;
  }

  // 3. Operating expenses in the period
  let totalExpensesCents = 0;
  try {
    const expenseRows = targetDb
      .prepare(
        `SELECT id, amount, amountCents, date 
         FROM expenses 
         WHERE date >= ? AND date < ?`
      )
      .all(candidateFrom, candidateTo);

    for (const row of expenseRows) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      totalExpensesCents += Math.abs(
        row.amountCents != null && row.amountCents !== 0
          ? row.amountCents
          : toCents(row.amount || 0)
      );
    }
  } catch {
    // ignore if table not present in test db
  }

  // 3b. Operating depreciation, scrap/shrinkage & quick POS cashflow expenses recorded in ledger
  let ledgerOperatingExpensesCents = 0;
  try {
    const ledgerExpRows = targetDb
      .prepare(
        `SELECT l.date, l.debit, l.credit, l.debitCents, l.creditCents
         FROM ledger l
         LEFT JOIN documents d ON d.id = l.documentRef
         WHERE (
             LOWER(l.account) IN ('depreciation_expense', 'scrap_expense')
             OR (LOWER(l.account) = 'expense' AND d.type = 'cashflow')
           )
           AND (d.id IS NULL OR ((d.status IS NULL OR (d.status != 'cancelled' AND d.status != 'ملغاة')) AND (json_extract(d.metadata, '$.isVoided') IS NULL OR json_extract(d.metadata, '$.isVoided') != 1)))
           AND l.date >= ? AND l.date < ?`
      )
      .all(candidateFrom, candidateTo);

    for (const lRow of ledgerExpRows) {
      const algiersDate = getAlgiersDate(lRow.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      const dCents =
        lRow.debitCents != null && lRow.debitCents !== 0
          ? lRow.debitCents
          : toCents(lRow.debit || 0);
      const cCents =
        lRow.creditCents != null && lRow.creditCents !== 0
          ? lRow.creditCents
          : toCents(lRow.credit || 0);
      ledgerOperatingExpensesCents += dCents - cCents;
    }
  } catch {
    // ignore if ledger table not present in test db
  }
  totalExpensesCents += ledgerOperatingExpensesCents;

  // 4. Purchases in the period (for cash flow reference)
  let totalPurchasesCents = 0;
  try {
    // 4a. Supplier invoices
    const purchaseRows = targetDb
      .prepare(
        `SELECT totalAmountCents, date, status 
         FROM supplier_invoices 
         WHERE (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
           AND date >= ? AND date < ?`
      )
      .all(candidateFrom, candidateTo);

    for (const row of purchaseRows) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      totalPurchasesCents += row.totalAmountCents || 0;
    }
  } catch {
    // ignore if table not present in test db
  }

  let hasSupplierInvoicesTable = false;
  try {
    hasSupplierInvoicesTable = !!targetDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'supplier_invoices'")
      .get();
  } catch {
    hasSupplierInvoicesTable = false;
  }

  try {
    // 4b. Direct POS purchases recorded in documents (exclude POs already tracked in supplier_invoices)
    const docPurchaseRows = targetDb
      .prepare(
        `SELECT id, type, date, amount, amountCents, status, metadata 
         FROM documents 
         WHERE type = 'purchase' 
           AND (status IS NULL OR (status != 'cancelled' AND status != 'ملغاة'))
           AND (json_extract(metadata, '$.isVoided') IS NULL OR json_extract(metadata, '$.isVoided') != 1)
           AND (json_extract(metadata, '$.supplierInvoiceId') IS NULL)
           ${
             hasSupplierInvoicesTable
               ? `AND (
                    json_extract(metadata, '$.poId') IS NULL
                    OR NOT EXISTS (
                      SELECT 1 FROM supplier_invoices si
                      WHERE si.purchaseOrderId = CAST(json_extract(metadata, '$.poId') AS TEXT)
                         OR json_extract(si.notes, '$.poId') = CAST(json_extract(metadata, '$.poId') AS TEXT)
                    )
                  )`
               : ''
           }
           AND date >= ? AND date < ?`
      )
      .all(candidateFrom, candidateTo);

    for (const row of docPurchaseRows) {
      const algiersDate = getAlgiersDate(row.date);
      if (!algiersDate || algiersDate < fromDate || algiersDate > toDate) {
        continue;
      }
      totalPurchasesCents +=
        row.amountCents != null && row.amountCents > 0 ? row.amountCents : toCents(row.amount || 0);
    }
  } catch {
    // ignore if table not present in test db
  }

  // 5. Final profit and margin derivations
  const netRevenueCents = totalSaleRevenueCents - totalReturnRefundCents;
  const netCogsCents = totalSaleCogsCents - totalReturnRestoredCogsCents;
  const grossProfitCents = netRevenueCents - netCogsCents;
  const netProfitCents = grossProfitCents - totalExpensesCents;

  const revenue = fromCents(netRevenueCents);
  const cogs = fromCents(netCogsCents);
  const grossProfit = fromCents(grossProfitCents);
  const profit = grossProfit; // backwards compatibility with existing consumers
  const expenses = fromCents(totalExpensesCents);
  const netProfit = fromCents(netProfitCents);
  const returnsTotal = fromCents(totalReturnRefundCents);
  const totalPurchases = fromCents(totalPurchasesCents);
  const cashFlow = fromCents(netRevenueCents - totalPurchasesCents - totalExpensesCents);

  const margin = netRevenueCents > 0 ? grossProfitCents / netRevenueCents : 0;
  const marginPercent =
    netRevenueCents > 0 ? Number(((grossProfitCents / netRevenueCents) * 100).toFixed(2)) : 0;

  return {
    from: fromDate,
    to: toDate,
    revenue,
    revenueCents: netRevenueCents,
    cogs,
    cogsCents: netCogsCents,
    grossProfit,
    grossProfitCents,
    profit,
    profitCents: grossProfitCents,
    expenses,
    expensesCents: totalExpensesCents,
    netProfit,
    netProfitCents,
    margin,
    marginPercent,
    salesCount,
    returnsCount,
    returnsTotal,
    returnsTotalCents: totalReturnRefundCents,
    totalPurchases,
    totalPurchasesCents,
    cashFlow,
    linesWithoutCost: linesWithoutCostCount,
    hasMissingCost: linesWithoutCostCount > 0,
    creditSalesCount,
    creditSalesAmount: fromCents(creditSalesAmountCents),
    creditSalesAmountCents,
    corruptedDataCount,
  };
}

module.exports = {
  calculateProfit,
  getAlgiersDate,
  getTodayAlgiers,
};
