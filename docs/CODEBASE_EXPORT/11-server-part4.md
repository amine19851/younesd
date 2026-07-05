

===== FILE: server/routes/posRoutes.js (622 lines) =====
```javascript
const express = require('express');
const router = express.Router();
const { db, recordStockLedgerEntry } = require('../db');
const { requireRole } = require('../middleware/auth');
const { idem } = require('../services/idempotencyService');
const { toCents, fromCents } = require('../money');
const checkoutLogic = require('../checkoutLogic');
const { assertValidQty, evaluateLineStock, InsufficientStockError } = require('../checkoutGuards');
const { asyncHandler } = require('../middleware/asyncHandler');
const socketService = require('../services/socketService');
const { activeClients } = socketService;
const { getLiveTickerData } = require('../services/statsService');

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

// Local copy of broadcastLiveTicker (used by /checkout — same logic as index.js)
function broadcastLiveTicker() {
  const data = JSON.stringify(getLiveTickerData());
  activeClients.forEach(client => {
    if (client.readyState === 1) {
      // OPEN
      client.send(data);
    }
  });
}

// ==========================================
// 📊 مبيعات اليوم (Quick Stats for POS bar)
// ==========================================
router.get('/sales/today', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    // نجمع المدخلات السالبة (مبيعات) من مخزن المحل فقط
    const row = db
      .prepare(
        `
      SELECT
        COALESCE(SUM(ABS(qty_change) * valuation_rate), 0) AS total,
        COUNT(DISTINCT voucher_ref)                         AS count
      FROM stock_ledger
      WHERE location = 'shop'
        AND qty_change < 0
        AND voucher_type = 'Sales Invoice'
        AND date(posting_date) = ?
    `
      )
      .get(today);
    res.json({ total: row?.total || 0, count: row?.count || 0, date: today });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// voice-command moved to aiRoutes.js

// 🚀 نقطة الدفع (ACID Transaction + Delta Sync)
// [NEW ENDPOINT FOR PHASE 5]
router.post('/returns', requireRole('admin', 'manager'), (req, res) => {
  const { originalDocId, items, refundMethod, reason, idempotencyKey } = req.body;
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
  if (!originalDocId) return res.status(400).json({ error: 'originalDocId required' });
  if (!Array.isArray(items) || items.length === 0)
    return res.status(400).json({ error: 'items array required' });

  // 1) Idempotency check (short-circuit)
  const seen = idem.find(idempotencyKey);
  if (seen) return respondDuplicate(seen.document_id);

  function respondDuplicate(docId) {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch (e) {}
    }
    return res.json({ success: true, duplicate: true, document: doc });
  }

  try {
    let resultDoc;
    let updatedProducts = [];

    db.transaction(() => {
      // 2) Validate original document
      const origDoc = db
        .prepare('SELECT * FROM documents WHERE id = ? AND type = ?')
        .get(originalDocId, 'sale');
      if (!origDoc) throw new Error('Original sale document not found or invalid');
      const _parsed = JSON.parse(origDoc.details || '{}');
      const origItems = Array.isArray(_parsed) ? _parsed : _parsed.cart || [];

      let refundAmount = 0;
      let cogsAmount = 0;
      const returnDetails = [];
      const stockUpdates = [];

      // 3) Recompute on server
      items.forEach(reqItem => {
        const { productId, returnQty } = reqItem;
        if (!productId || typeof returnQty !== 'number' || returnQty <= 0) {
          throw new Error('Invalid return item format');
        }

        const saleItem = origItems.find(d => d.id === productId || d.productId === productId);
        if (!saleItem) throw new Error(`Product ${productId} was not in original sale`);
        if (saleItem.cost === undefined) throw new Error('Original sale line missing cost');
        if (returnQty > saleItem.qty)
          throw new Error(`Cannot return more than sold for product ${productId}`);

        const priorReturnDocs = db
          .prepare("SELECT details FROM documents WHERE type = 'return'")
          .all();
        let priorReturnedQty = 0;
        for (const r of priorReturnDocs) {
          try {
            const d = JSON.parse(r.details || '{}');
            if (d.originalDocId === originalDocId && Array.isArray(d.items)) {
              d.items.forEach(it => {
                if (String(it.productId) === String(productId))
                  priorReturnedQty += it.returnQty || 0;
              });
            }
          } catch (e) {}
        }
        if (priorReturnedQty + returnQty > saleItem.qty) {
          throw new Error(`Cumulative return exceeds sold qty for product ${productId}`);
        }

        // Recompute amounts using original prices and costs
        const lineRefund = returnQty * (saleItem.price || 0);
        const lineCogs = returnQty * (saleItem.cost || 0);

        refundAmount += lineRefund;
        cogsAmount += lineCogs;

        returnDetails.push({
          productId,
          name: saleItem.name,
          returnQty,
          refundPrice: saleItem.price || 0,
          cost: saleItem.cost || 0,
          lineRefund,
          lineCogs,
        });

        stockUpdates.push({ productId, returnQty, cost: saleItem.cost || 0 });
      });

      const docId = 'DOC-RET-' + crypto.randomUUID();
      const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

      // 4) Update Stock & Stock Ledger
      const updateStockStmt = db.prepare(
        'UPDATE products SET shopStock = shopStock + ? WHERE id = ?'
      );
      const getProductStmt = db.prepare('SELECT * FROM products WHERE id = ?');

      stockUpdates.forEach(update => {
        updateStockStmt.run(update.returnQty, update.productId);
        recordStockLedgerEntry(
          update.productId,
          'shop',
          update.returnQty,
          update.cost,
          'Sales Return',
          docId
        );
        updatedProducts.push(getProductStmt.get(update.productId));
      });

      // 5) Create Reversing Ledger Entries (All POSITIVE)
      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      const txTime = Date.now();

      // Reverse Sale: SalesRevenue Debit, Cash/AR Credit
      const creditAccount = refundMethod === 'credit' ? 'AccountsReceivable' : 'Cash';
      if (refundAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-SR`,
          nowStr,
          'SalesRevenue',
          refundAmount,
          0,
          'إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-CR`,
          nowStr,
          creditAccount,
          0,
          refundAmount,
          `إرجاع مبيعات (${creditAccount})`,
          docId
        );
      }

      // Reverse COGS: Inventory Debit, COGS Credit
      if (cogsAmount > 0) {
        insertLedger.run(
          `LED-${txTime}-INV`,
          nowStr,
          'Inventory',
          cogsAmount,
          0,
          'تكلفة إرجاع مبيعات',
          docId
        );
        insertLedger.run(
          `LED-${txTime}-COGS`,
          nowStr,
          'COGS',
          0,
          cogsAmount,
          'تكلفة إرجاع مبيعات',
          docId
        );
      }

      // 6) Create Document
      const docDetails = {
        originalDocId,
        reason: reason || 'إرجاع مبيعات',
        items: returnDetails,
      };

      resultDoc = {
        id: docId,
        type: 'return',
        date: nowStr,
        amount: refundAmount,
        status: 'completed',
        details: docDetails,
        metadata: origDoc.metadata ? JSON.parse(origDoc.metadata) : {},
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        resultDoc.id,
        resultDoc.type,
        resultDoc.date,
        resultDoc.amount,
        resultDoc.status,
        JSON.stringify(resultDoc.details),
        JSON.stringify(resultDoc.metadata)
      );

      // 7) Adjust Customer Balances if AR
      if (refundMethod === 'credit') {
        const metadata = origDoc.metadata ? JSON.parse(origDoc.metadata) : {};
        if (metadata.customerId) {
          // If refund is credited, currentDebt decreases OR creditBalance increases
          db.prepare(
            `
            UPDATE customers
            SET creditBalance = creditBalance + MAX(0, ? - currentDebt),
                currentDebt   = MAX(0, currentDebt - ?)
            WHERE id = ?
          `
          ).run(refundAmount, refundAmount, metadata.customerId);
        }
      }

      idem.record(idempotencyKey, docId);
    })();

    // 8) Socket Emission
    if (updatedProducts.length > 0) {
      io.emit('products_delta', updatedProducts);
    }

    return res.json({ success: true, document: resultDoc, products: updatedProducts });
  } catch (error) {
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      const again = idem.find(idempotencyKey);
      if (again) return respondDuplicate(again.document_id);
    }
    const validationMsgs = [
      'Original sale document not found or invalid',
      'Invalid return item format',
      'Original sale line missing cost',
    ];
    if (
      validationMsgs.includes(error.message) ||
      /^Product .* was not in original sale$/.test(error.message) ||
      /^Cannot return more than sold/.test(error.message) ||
      /^Cumulative return exceeds sold/.test(error.message)
    ) {
      return res.status(400).json({ success: false, error: error.message });
    }
    console.error('Return Error:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

router.post(
  '/checkout',
  asyncHandler(async (req, res) => {
    console.log('--- Incoming /api/checkout ---', req.body);
    const {
      cart,
      customerId,
      paymentMethod,
      amountPaid,
      addChangeToCredit,
      idempotencyKey,
      clientTotal,
      blockOversell,
    } = req.body;
    if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey required' });
    const respondDuplicate = documentId => {
      const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
      if (doc && typeof doc.details === 'string') {
        try {
          doc.details = JSON.parse(doc.details);
        } catch (e) {}
      }
      if (doc && typeof doc.metadata === 'string') {
        try {
          doc.metadata = JSON.parse(doc.metadata);
        } catch (e) {}
      }
      return res.json({ success: true, duplicate: true, document: doc });
    };
    const seen = idem.find(idempotencyKey);
    if (seen) return respondDuplicate(seen.document_id);

    try {
      let resultDoc;
      let changedProducts = [];

      // Policy: negative selling ALLOWED by default (goods arrive before invoice).
      const negRow = db
        .prepare("SELECT value FROM settings WHERE key = 'allowNegativeStock'")
        .get();
      const allowNegative = negRow ? negRow.value !== 'false' : true;
      const oversoldItems = [];
      db.transaction(() => {
        let cartTotalCents = 0;
        let totalCOGSCents = 0;
        const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
        const updateStock = db.prepare(
          'UPDATE products SET shopStock = shopStock - ? WHERE id = ?'
        );
        const docId = 'DOC-SAL-' + crypto.randomUUID();
        const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16);

        const realCart = [];

        cart.forEach(item => {
          const prod = getProduct.get(item.id);
          if (!prod) throw new Error(`Product ${item.id} not found`);

          const qty = assertValidQty(item);
          const { before, after, isOversold } = evaluateLineStock(prod, qty);

          // Hard block ONLY if this store explicitly disabled negative selling.
          if (isOversold && !allowNegative) {
            throw new InsufficientStockError({
              productId: prod.id,
              productName: prod.name,
              available: before,
              requested: qty,
            });
          }

          if (isOversold) {
            oversoldItems.push({
              productId: prod.id,
              name: prod.name,
              before,
              requested: qty,
              after,
            });
          }

          const lineSellCents = toCents(prod.sellPrice || 0);
          const lineBuyCents = toCents(prod.buyPrice || 0);

          cartTotalCents += lineSellCents * qty;
          totalCOGSCents += lineBuyCents * qty;

          updateStock.run(qty, item.id); // may go negative on purpose
          const updated = getProduct.get(item.id);
          changedProducts.push(updated);

          realCart.push({
            id: item.id,
            qty,
            price: fromCents(lineSellCents),
            cost: fromCents(lineBuyCents),
            name: prod.name,
          });
          recordStockLedgerEntry(
            item.id,
            'shop',
            -qty,
            fromCents(lineBuyCents),
            'Sales Invoice',
            docId
          );
        });

        let customerDebtCents = 0;
        let customerCreditBalanceCents = 0;
        if (customerId) {
          const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
          if (c) {
            customerDebtCents = toCents(c.currentDebt || 0);
            customerCreditBalanceCents = toCents(c.creditBalance || 0);
          }
        }

        const allowAnonymousUnderpayment = false;
        let amountPaidCents =
          amountPaid !== undefined && amountPaid !== null ? toCents(amountPaid) : cartTotalCents;

        if (!customerId && amountPaidCents < cartTotalCents) {
          if (!allowAnonymousUnderpayment) {
            const err = new Error('UNDERPAID_ANONYMOUS');
            err.shortfall = fromCents(cartTotalCents - amountPaidCents);
            throw err;
          }
        }

        const calcCents = checkoutLogic.calculateCheckout({
          cartTotal: cartTotalCents,
          amountPaid: amountPaidCents,
          hasCustomer: !!customerId,
          paymentMethod,
          creditMarkupPct: 0,
          customerDebt: customerDebtCents,
          customerCreditBalance: customerCreditBalanceCents,
          isReturn: false,
        });

        const effectiveTotal = fromCents(calcCents.effectiveTotal);
        const usedCreditBalance = fromCents(calcCents.usedCreditBalance);
        const surplusToCredit = fromCents(calcCents.surplusToCredit);
        const newDebtFromSale = fromCents(calcCents.newDebtFromSale);
        const totalCOGS = fromCents(totalCOGSCents);

        if (
          customerId &&
          (calcCents.newDebtFromSale > 0 ||
            calcCents.usedCreditBalance > 0 ||
            calcCents.surplusToCredit > 0)
        ) {
          db.prepare(
            `UPDATE customers SET 
          creditBalance = COALESCE(creditBalance,0) - ? + MAX(0, ? - currentDebt),
          currentDebt = MAX(0, currentDebt - ?) + ?,
          lifetimeValue = lifetimeValue + ?
          WHERE id = ?`
          ).run(
            usedCreditBalance,
            surplusToCredit,
            surplusToCredit,
            newDebtFromSale,
            effectiveTotal,
            customerId
          );
        }

        const details = { source: 'Server-Authoritative Checkout', cart: realCart };

        if (clientTotal !== undefined && clientTotal !== null) {
          const diff = Math.abs(clientTotal - effectiveTotal);
          if (diff > 0.01) {
            details.auditNote = `clientTotal (${clientTotal}) vs serverTotal (${effectiveTotal})`;
          }
        }

        if (!customerId && amountPaidCents < cartTotalCents && allowAnonymousUnderpayment) {
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `amountPaid ${fromCents(amountPaidCents)} < serverTotal ${effectiveTotal}, anonymous`;
        }

        if (oversoldItems.length > 0) {
          details.oversoldItems = oversoldItems;
          details.auditNote =
            (details.auditNote ? details.auditNote + '; ' : '') +
            `بيع بالسالب لـ ${oversoldItems.length} منتج (بانتظار فاتورة شراء)`;
        }

        resultDoc = {
          id: docId,
          type: 'sale',
          date: nowStr,
          amount: effectiveTotal,
          status: 'posted',
          details,
        };
        db.prepare(
          'INSERT INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(
          docId,
          'sale',
          nowStr,
          effectiveTotal,
          'posted',
          JSON.stringify(details),
          customerId ? JSON.stringify({ customerId: Number(customerId) }) : '{}'
        );

        const entries = checkoutLogic.buildLedgerEntries({
          now: Date.now(),
          newDocId: docId,
          isDebtSettlement: cartTotalCents === 0 && amountPaidCents > 0,
          advancePayment: fromCents(amountPaidCents),
          paymentMethod,
          addChangeToCredit,
          effectiveTotal,
          newDebtFromSale,
          usedCreditBalance,
          surplusToCredit,
        });

        if (!customerId && amountPaidCents < cartTotalCents && allowAnonymousUnderpayment) {
          entries.push({
            id: `LED-${docId}-SHORTFALL`,
            account: 'Cash Shortfall',
            debit: fromCents(cartTotalCents - amountPaidCents),
            credit: 0,
            description: 'Anonymous underpayment shortfall',
            documentRef: docId,
          });
        }

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e =>
          insertLedger.run(e.id, nowStr, e.account, e.debit, e.credit, e.description, e.documentRef)
        );

        insertLedger.run(
          `LED-${docId}-COGS`,
          nowStr,
          'COGS',
          totalCOGS,
          0,
          'Cost of Goods Sold',
          docId
        );
        insertLedger.run(
          `LED-${docId}-INV`,
          nowStr,
          'Inventory',
          0,
          totalCOGS,
          'Inventory decrease',
          docId
        );

        idem.record(idempotencyKey, docId);
      })();

      io.emit('products_delta', changedProducts);
      broadcastLiveTicker && broadcastLiveTicker();
      io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
      io.emit(
        'ledger_updated',
        db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
      );
      res.json({
        success: true,
        document: resultDoc,
        warnings: oversoldItems.length ? { oversold: oversoldItems } : undefined,
      });
    } catch (error) {
      if (error && error.code === 'INSUFFICIENT_STOCK') {
        return res.status(409).json({
          success: false,
          code: 'INSUFFICIENT_STOCK',
          productId: error.productId,
          productName: error.productName,
          available: error.available,
          requested: error.requested,
          error: `المخزون غير كافٍ للمنتج: ${error.productName} (متوفر ${error.available}, مطلوب ${error.requested})`,
        });
      }

      if (error && error.code === 'INVALID_QTY') {
        return res.status(400).json({
          success: false,
          code: 'INVALID_QTY',
          productId: error.productId,
          error: 'كمية غير صالحة في السلة',
        });
      }

      if (error.message === 'UNDERPAID_ANONYMOUS') {
        return res.status(409).json({ code: 'UNDERPAID_ANONYMOUS', shortfall: error.shortfall });
      }

      if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
        const again = idem.find(idempotencyKey);
        if (again) return respondDuplicate(again.document_id);
      }

      // Bubble up unexpected errors to central middleware
      throw error;
    }
  })
);

module.exports = { router, setIo };

```


===== FILE: server/routes/reportRoutes.js (171 lines) =====
```javascript
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

function getRange(req) {
  const today = new Date().toISOString().split('T')[0];
  return { from: String(req.query.from || today), to: String(req.query.to || today) };
}

// Real revenue/COGS/profit from sale line costs, net of returns.
router.get('/reports/summary', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const sales = db
      .prepare("SELECT details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
      .all(from, to);
    let revenue = 0,
      cogs = 0,
      salesCount = 0;
    for (const row of sales) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch {}
      const cart = Array.isArray(d) ? d : d.cart || [];
      if (cart.length) salesCount++;
      for (const it of cart) {
        const qty = Number(it.qty) || 0;
        revenue += qty * (Number(it.price) || 0);
        cogs += qty * (Number(it.cost) || 0);
      }
    }
    const returns = db
      .prepare("SELECT details FROM documents WHERE type='return' AND date(date) BETWEEN ? AND ?")
      .all(from, to);
    let returnsTotal = 0;
    for (const row of returns) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch {}
      for (const it of d.items || []) {
        revenue -= Number(it.lineRefund) || 0;
        cogs -= Number(it.lineCogs) || 0;
        returnsTotal += Number(it.lineRefund) || 0;
      }
    }
    const profit = revenue - cogs;
    res.json({
      from,
      to,
      revenue,
      cogs,
      profit,
      margin: revenue > 0 ? profit / revenue : 0,
      salesCount,
      returnsTotal,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/low-stock', requireRole('admin'), (req, res) => {
  try {
    const rows = db
      .prepare(
        `
      SELECT id, name, barcode, category, shopStock, warehouseStock, minStock, buyPrice, sellPrice,
             (shopStock + warehouseStock) AS totalStock
      FROM products
      WHERE (shopStock + warehouseStock) <= COALESCE(minStock, 10)
      ORDER BY totalStock ASC
    `
      )
      .all();
    res.json({ count: rows.length, items: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/valuation', requireRole('admin'), (req, res) => {
  try {
    const products = db
      .prepare('SELECT category, shopStock, warehouseStock, buyPrice FROM products')
      .all();
    let totalValue = 0,
      totalQty = 0;
    const byCategory = {};
    for (const p of products) {
      const qty = (p.shopStock || 0) + (p.warehouseStock || 0);
      const val = qty * (p.buyPrice || 0);
      totalValue += val;
      totalQty += qty;
      const c = p.category || 'غير مصنف';
      byCategory[c] = byCategory[c] || { qty: 0, value: 0 };
      byCategory[c].qty += qty;
      byCategory[c].value += val;
    }
    res.json({ totalValue, totalQty, categoryCount: Object.keys(byCategory).length, byCategory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/movements', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const rows = db
      .prepare(
        `
      SELECT sl.id, sl.product_id, p.name AS productName, p.barcode,
             sl.location, sl.qty_change, sl.valuation_rate, sl.posting_date,
             sl.voucher_type, sl.voucher_ref, sl.created_by
      FROM stock_ledger sl
      JOIN products p ON p.id = sl.product_id
      WHERE date(sl.posting_date) BETWEEN ? AND ?
      ORDER BY sl.posting_date DESC, sl.id DESC
      LIMIT ?
    `
      )
      .all(from, to, limit);
    let totalIn = 0,
      totalOut = 0;
    for (const r of rows) {
      if (r.qty_change >= 0) totalIn += r.qty_change;
      else totalOut += Math.abs(r.qty_change);
    }
    res.json({ from, to, totalIn, totalOut, count: rows.length, movements: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reports/top-products', requireRole('admin'), (req, res) => {
  try {
    const { from, to } = getRange(req);
    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const sales = db
      .prepare("SELECT details FROM documents WHERE type='sale' AND date(date) BETWEEN ? AND ?")
      .all(from, to);
    const map = {};
    for (const row of sales) {
      let d = {};
      try {
        d = JSON.parse(row.details || '{}');
      } catch {}
      const cart = Array.isArray(d) ? d : d.cart || [];
      for (const it of cart) {
        const key = String(it.id != null ? it.id : it.name);
        map[key] = map[key] || { id: it.id, name: it.name, qty: 0, revenue: 0, profit: 0 };
        const qty = Number(it.qty) || 0;
        map[key].qty += qty;
        map[key].revenue += qty * (Number(it.price) || 0);
        map[key].profit += qty * ((Number(it.price) || 0) - (Number(it.cost) || 0));
      }
    }
    const items = Object.values(map)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, limit);
    res.json({ from, to, items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo: () => {} };

```


===== FILE: server/routes/syncRoutes.js (29 lines) =====
```javascript
const express = require('express');
const { db } = require('../db');
const router = express.Router();

// GET /api/sync/products?since=<ISO or empty>&limit=500
router.get('/sync/products', (req, res) => {
  try {
    const since = (req.query.since || '').toString();
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const serverTime = db.prepare("SELECT datetime('now') AS t").get().t;
    let rows;

    if (since) {
      rows = db
        .prepare('SELECT * FROM products WHERE updated_at > ? ORDER BY updated_at ASC LIMIT ?')
        .all(since, limit);
    } else {
      rows = db.prepare('SELECT * FROM products ORDER BY updated_at ASC LIMIT ?').all(limit);
    }

    res.json({ serverTime, count: rows.length, products: rows });
  } catch (e) {
    console.error('[sync/products]', e);
    res.status(500).json({ error: 'sync failed' });
  }
});

module.exports = router;

```


===== FILE: server/routes/systemRoutes.js (434 lines) =====
```javascript
const express = require('express');
const router = express.Router();
const os = require('os');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

const { createBackup, logError } = require('../services/backupService');
const { genAI } = require('../services/aiService'); // For test-gemini if needed, wait, GoogleGenerativeAI is instantiated directly in settings/test-gemini
const { GoogleGenerativeAI } = require('@google/generative-ai');
const socketService = require('../services/socketService');
const { activeClients } = socketService;

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

const fs = require('fs');
const path = require('path');

// 🚀 فحص التشخيص (Layer 3)
router.get('/diagnostics', requireRole('admin'), (req, res) => {
  try {
    let lastBackupFile = null;
    let backupCount = 0;
    try {
      const backupsDir = path.join(__dirname, '..', 'backups');
      if (fs.existsSync(backupsDir)) {
        const files = fs
          .readdirSync(backupsDir)
          .filter(f => f.startsWith('backup-') && f.endsWith('.sqlite'));
        backupCount = files.length;
        if (files.length > 0) {
          files.sort(
            (a, b) =>
              fs.statSync(path.join(backupsDir, b)).mtimeMs -
              fs.statSync(path.join(backupsDir, a)).mtimeMs
          );
          lastBackupFile = files[0];
        }
      }
    } catch (e) {}

    let unguardedCount = 0;
    try {
      const routesDir = __dirname;
      const files = fs.readdirSync(routesDir).filter(f => f.endsWith('.js'));
      for (const f of files) {
        const text = fs.readFileSync(path.join(routesDir, f), 'utf8');
        const mutating = /router\.(post|put|patch|delete)\s*\(/.test(text);
        const guarded = /requireRole\s*\(/.test(text) || /authMiddleware/.test(text);
        if (mutating && !guarded) unguardedCount++;
      }
    } catch (e) {}

    const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    const integrity = db.pragma('integrity_check', { simple: true });
    const journal_mode = db.pragma('journal_mode', { simple: true });

    res.json({
      db: { integrity, journal_mode, userCount },
      env: {
        JWT_SECRET_set: !!process.env.JWT_SECRET,
        GEMINI_API_KEY_set: !!process.env.GEMINI_API_KEY,
        NODE_ENV: process.env.NODE_ENV || 'undefined',
      },
      security: { unguardedMutatingRoutes: unguardedCount },
      backups: { lastBackupFile, count: backupCount },
      uptimeSeconds: process.uptime(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 🚀 فحص نبضات القلب للتأكد من الاتصال
router.get('/heartbeat', (req, res) => {
  res.json({ success: true, status: 'alive' });
});

// 🚀 جلب الآي بي الفعلي للحاسوب لإنشاء QR صحيح
router.get('/ip', (req, res) => {
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface = interfaces[devName];
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
        return res.json({ ip: alias.address });
      }
    }
  }
  res.json({ ip: 'localhost' });
});

// 🚀 جلب رابط النفق (Tunnel) إن وُجد (لمنع خطأ 404 في الكلاينت)
router.get('/tunnel', (req, res) => {
  res.json({ url: null });
});

// 🚀 مسار جديد لأخذ نسخة احتياطية يدوياً من الواجهة
router.post('/backup', requireRole('admin'), (req, res) => {
  try {
    createBackup(true); // Is manual
    res.json({ success: true, message: 'Backup created successfully in server/backups' });
  } catch (error) {
    logError('ManualBackup', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settings/ai-usage', (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

    let count = 0;
    if (dateRow?.value === today) {
      count = parseInt(countRow?.value || '0', 10);
    }
    res.json({ success: true, count, limit: 1500 });
  } catch (e) {
    res.json({ success: false, count: 0, limit: 1500 });
  }
});

const SECRET_SETTING_KEYS = new Set([
  'gemini_api_key',
  'geminiApiKey',
  'api_key',
  'apiKey',
  'openai_api_key',
]);

// 1. Get all settings
router.get('/settings', (req, res) => {
  try {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const safe = {};
    const secretsStatus = {};
    for (const r of rows) {
      if (SECRET_SETTING_KEYS.has(r.key)) {
        secretsStatus[`${r.key}_set`] = !!(r.value && String(r.value).trim());
      } else {
        safe[r.key] = r.value;
      }
    }
    res.json({ success: true, settings: { ...safe, _secrets: secretsStatus } });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2. Update settings
router.post('/settings', requireRole('admin'), (req, res) => {
  const settingsToUpdate = req.body;
  try {
    const updateStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    db.transaction(() => {
      for (const [key, value] of Object.entries(settingsToUpdate)) {
        if (key === '_secrets') continue; // Don't save the _secrets flag object itself

        // Skip writing empty secrets to prevent accidental wipes
        if (SECRET_SETTING_KEYS.has(key)) {
          const strVal = String(value || '').trim();
          if (!strVal) continue; // If blank, keep whatever is already in DB
        }

        updateStmt.run(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    })();
    res.json({ success: true, message: 'Settings saved successfully' });
  } catch (error) {
    console.error('Error saving settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Test Gemini API Key
router.post('/settings/test-gemini', requireRole('admin'), async (req, res) => {
  const { modelName } = req.body;
  // Load the key strictly from server config/settings
  const apiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ success: false, message: 'API Key is required.' });
  }
  try {
    const testGenAI = new GoogleGenerativeAI(apiKey);
    const fallbackModels = [modelName, 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.0-flash'];

    let result;
    let lastError;
    let successfulModel = '';

    for (const m of fallbackModels) {
      if (!m) continue;
      try {
        const testModel = testGenAI.getGenerativeModel({ model: m });
        result = await testModel.generateContent(
          "Reply with EXACTLY the word 'OK' and nothing else."
        );
        successfulModel = m;
        break;
      } catch (e) {
        lastError = e;
      }
    }

    if (!result) {
      throw lastError || new Error('All Gemini models failed.');
    }

    const text = result.response.text().trim();
    if (text.includes('OK') || text.includes('ok')) {
      res.json({
        success: true,
        message: 'Connection Successful! (Used: ' + successfulModel + ')',
      });
    } else {
      res.json({ success: true, message: 'Connected, but received unexpected response: ' + text });
    }
  } catch (error) {
    console.error('Gemini Test Error:', error);
    res.json({ success: false, message: error.message });
  }
});

router.get('/system/doctor/diagnose', requireRole('admin'), (req, res) => {
  try {
    // 1. Loss: buyPrice > sellPrice
    const lossProducts = db.prepare('SELECT * FROM products WHERE buyPrice > sellPrice').all();

    // 2. Barcode issues: missing or duplicate
    const missingBarcode = db
      .prepare("SELECT * FROM products WHERE barcode IS NULL OR barcode = ''")
      .all();
    const duplicateBarcodesList = db
      .prepare(
        "SELECT barcode FROM products WHERE barcode IS NOT NULL AND barcode != '' GROUP BY barcode HAVING COUNT(barcode) > 1"
      )
      .all();
    const duplicateBarcodes = duplicateBarcodesList.map(b => b.barcode);
    let duplicateProducts = [];
    if (duplicateBarcodes.length > 0) {
      const placeholders = duplicateBarcodes.map(() => '?').join(',');
      duplicateProducts = db
        .prepare(`SELECT * FROM products WHERE barcode IN (${placeholders})`)
        .all(...duplicateBarcodes);
    }
    const barcodeProducts = [...missingBarcode, ...duplicateProducts];

    // 3. Zero price
    const zeroPriceProducts = db.prepare('SELECT * FROM products WHERE sellPrice <= 0').all();

    // 4. Negative stock
    const negativeStockProducts = db
      .prepare('SELECT * FROM products WHERE warehouseStock < 0 OR shopStock < 0')
      .all();

    // 5. Zero cost (Missing cost)
    const zeroCostProducts = db.prepare('SELECT * FROM products WHERE buyPrice <= 0').all();

    // 6. Uncategorized
    const uncategorizedProducts = db
      .prepare(
        "SELECT * FROM products WHERE category IS NULL OR category = '' OR category = 'أخرى'"
      )
      .all();

    // 7. Missing images
    const missingImageProducts = db
      .prepare("SELECT * FROM products WHERE imageUrl IS NULL OR imageUrl = ''")
      .all();

    // 8. Duplicate names
    const duplicateNamesList = db
      .prepare(
        "SELECT name FROM products WHERE name IS NOT NULL AND name != '' GROUP BY name HAVING COUNT(name) > 1"
      )
      .all();
    const duplicateNames = duplicateNamesList.map(n => n.name);
    let duplicateNameProducts = [];
    if (duplicateNames.length > 0) {
      const placeholders = duplicateNames.map(() => '?').join(',');
      duplicateNameProducts = db
        .prepare(`SELECT * FROM products WHERE name IN (${placeholders})`)
        .all(...duplicateNames);
    }

    res.json({
      success: true,
      data: {
        loss: lossProducts,
        barcode: barcodeProducts,
        zeroPrice: zeroPriceProducts,
        negativeStock: negativeStockProducts,
        zeroCost: zeroCostProducts,
        uncategorized: uncategorizedProducts,
        missingImages: missingImageProducts,
        duplicateNames: duplicateNameProducts,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/system/doctor/fix', requireRole('admin'), (req, res) => {
  const { type, productIds, newValue } = req.body; // type: 'negativeStock', 'missingBarcode', 'zeroPrice', 'loss'
  try {
    const updateWarehouseStockStmt = db.prepare(
      'UPDATE products SET warehouseStock = 0 WHERE id = ?'
    );
    const updateShopStockStmt = db.prepare('UPDATE products SET shopStock = 0 WHERE id = ?');
    const updateBarcodeStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');

    db.transaction(() => {
      if (type === 'negativeStock') {
        const stmt1 = db.prepare('UPDATE products SET warehouseStock = 0 WHERE warehouseStock < 0');
        const stmt2 = db.prepare('UPDATE products SET shopStock = 0 WHERE shopStock < 0');
        stmt1.run();
        stmt2.run();
      } else if (type === 'missingBarcode') {
        const missing = db
          .prepare("SELECT id FROM products WHERE barcode IS NULL OR barcode = ''")
          .all();
        for (const prod of missing) {
          const genBarcode = `GEN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          updateBarcodeStmt.run(genBarcode, prod.id);
        }
      } else if (type === 'zeroPrice') {
        // requires manual value from frontend for each, or a flat default
      }
    })();

    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/system/doctor/merge', requireRole('admin'), (req, res) => {
  const { targetProductId, sourceProductIds } = req.body;
  if (
    !targetProductId ||
    !sourceProductIds ||
    !Array.isArray(sourceProductIds) ||
    sourceProductIds.length === 0
  ) {
    return res.status(400).json({ success: false, error: 'معلمات غير صالحة' });
  }
  try {
    db.transaction(() => {
      const placeholders = sourceProductIds.map(() => '?').join(',');
      const sources = db
        .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
        .all(...sourceProductIds);
      let totalShopStock = 0;
      let totalWarehouseStock = 0;
      for (const src of sources) {
        totalShopStock += src.shopStock || 0;
        totalWarehouseStock += src.warehouseStock || 0;
      }
      if (totalShopStock > 0 || totalWarehouseStock > 0) {
        db.prepare(
          `UPDATE products SET shopStock = shopStock + ?, warehouseStock = warehouseStock + ? WHERE id = ?`
        ).run(totalShopStock, totalWarehouseStock, targetProductId);
      }
      db.prepare(`DELETE FROM products WHERE id IN (${placeholders})`).run(...sourceProductIds);
    })();
    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/system/network', (req, res) => {
  try {
    const interfaces = os.networkInterfaces();
    let localIp = '';

    // First pass: look for typical physical interfaces (Wi-Fi, Ethernet)
    for (const name of Object.keys(interfaces)) {
      if (
        name.toLowerCase().includes('vethernet') ||
        name.toLowerCase().includes('virtual') ||
        name.toLowerCase().includes('wsl')
      ) {
        continue; // Skip virtual adapters
      }
      for (const net of interfaces[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          localIp = net.address;
          break;
        }
      }
      if (localIp) break;
    }

    // Fallback if no non-virtual IP found (just take the first one)
    if (!localIp) {
      for (const name of Object.keys(interfaces)) {
        for (const net of interfaces[name]) {
          if (net.family === 'IPv4' && !net.internal) {
            localIp = net.address;
            break;
          }
        }
        if (localIp) break;
      }
    }

    res.json({ ip: localIp || 'localhost' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, setIo };

```


===== FILE: server/seed.js (73 lines) =====
```javascript
const { db } = require('./db');

const numProducts = 6500;
const categories = [
  'Electronics',
  'Clothing',
  'Food',
  'Beverages',
  'Home',
  'Tools',
  'Toys',
  'Books',
  'Automotive',
  'Sports',
];
const units = ['piece', 'box', 'kg', 'liter', 'pack'];

const insertProduct = db.prepare(`
  INSERT INTO products (
    barcode, name, category, unitType, unitsPerPack,
    buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice,
    shopStock, warehouseStock, minStock, status, imageUrl
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertAll = db.transaction(() => {
  for (let i = 1; i <= numProducts; i++) {
    const barcode = `1000${String(i).padStart(8, '0')}`;
    const name = `منتج وهمي ${i}`;
    const category = categories[Math.floor(Math.random() * categories.length)];
    const unitType = units[Math.floor(Math.random() * units.length)];
    const unitsPerPack = Math.floor(Math.random() * 10) + 1;

    const buyPrice = +(Math.random() * 100).toFixed(2);
    const sellPrice = +(buyPrice * 1.5).toFixed(2);
    const creditPrice = +(buyPrice * 1.6).toFixed(2);
    const wholesalePrice = +(buyPrice * 1.2).toFixed(2);
    const semiWholesalePrice = +(buyPrice * 1.3).toFixed(2);

    const shopStock = Math.floor(Math.random() * 100);
    const warehouseStock = Math.floor(Math.random() * 500);
    const minStock = 5;
    const status = 'active';
    const imageUrl = `https://picsum.photos/seed/${i}/200`;

    insertProduct.run(
      barcode,
      name,
      category,
      unitType,
      unitsPerPack,
      buyPrice,
      sellPrice,
      creditPrice,
      wholesalePrice,
      semiWholesalePrice,
      shopStock,
      warehouseStock,
      minStock,
      status,
      imageUrl
    );
  }
});

try {
  insertAll();
  console.log(`Successfully inserted ${numProducts} dummy products into the database.`);
} catch (error) {
  console.error('Error inserting products:', error);
}

```
