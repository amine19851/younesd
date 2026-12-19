const { randomUUID } = require('node:crypto');
const { SuppliersDetailRepository } = require('../repositories/suppliersDetail.repository');
const { appendFromActor } = require('./auditLog.service');

function buildPriceHistory(rows) {
  const byProduct = new Map();
  for (const row of rows) {
    const key = row.productId ?? row.productName;
    if (!byProduct.has(key))
      byProduct.set(key, { productId: row.productId, productName: row.productName, points: [] });
    byProduct.get(key).points.push({ date: row.date, unitPriceCents: row.unitPriceCents });
  }
  return Array.from(byProduct.values()).map(entry => {
    const { points } = entry;
    const first = points[0];
    const latest = points[points.length - 1];
    let increased = false;
    for (let i = 1; i < points.length; i += 1) {
      if (points[i].unitPriceCents > points[i - 1].unitPriceCents) increased = true;
    }
    return {
      productId: entry.productId,
      productName: entry.productName,
      points,
      firstPriceCents: first?.unitPriceCents ?? 0,
      latestPriceCents: latest?.unitPriceCents ?? 0,
      increased,
    };
  });
}

function recordInvoiceItems(db, invoiceId, items, actor = null) {
  if (!Array.isArray(items) || items.length === 0) return { ok: false, code: 'EMPTY_ITEMS' };

  const invoice = db
    .prepare('SELECT id, paidAmountCents, status FROM supplier_invoices WHERE id = ?')
    .get(invoiceId);
  if (!invoice) return { ok: false, code: 'INVOICE_NOT_FOUND', error: 'Invoice not found' };
  if (invoice.status === 'cancelled') {
    return { ok: false, code: 'INVOICE_CANCELLED', error: 'Cannot add items to cancelled invoice' };
  }

  for (const item of items) {
    if (
      typeof item.quantity !== 'number' ||
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0
    ) {
      return {
        ok: false,
        code: 'INVALID_QUANTITY',
        error: 'Item quantity must be a positive number',
      };
    }
    if (
      typeof item.unitPriceCents !== 'number' ||
      !Number.isInteger(item.unitPriceCents) ||
      item.unitPriceCents < 0
    ) {
      return {
        ok: false,
        code: 'INVALID_PRICE',
        error: 'Unit price must be a non-negative integer in cents',
      };
    }
    if (
      item.discountCents !== undefined &&
      (typeof item.discountCents !== 'number' || item.discountCents < 0)
    ) {
      return { ok: false, code: 'INVALID_DISCOUNT', error: 'Discount must be non-negative' };
    }
  }

  const repo = new SuppliersDetailRepository(db);

  const run = db.transaction(() => {
    repo.addInvoiceItems(invoiceId, items, randomUUID);
    const sumRow = db
      .prepare(
        `SELECT COALESCE(SUM(lineTotalCents), 0) as total FROM supplier_invoice_items WHERE invoiceId = ?`
      )
      .get(invoiceId);
    const paidCents = invoice.paidAmountCents ?? 0;
    if (sumRow.total < paidCents) {
      const err = new Error('Invoice items total cannot be less than already paid amount');
      err.code = 'TOTAL_BELOW_PAID';
      throw err;
    }
    const dueAmountCents = Math.max(0, sumRow.total - paidCents);
    const nextStatus =
      dueAmountCents === 0 && sumRow.total > 0
        ? 'مدفوعة'
        : paidCents > 0
          ? 'دفع جزئي'
          : 'غير مدفوعة';
    db.prepare(
      `UPDATE supplier_invoices SET totalAmountCents = ?, dueAmountCents = ?, status = ? WHERE id = ?`
    ).run(sumRow.total, dueAmountCents, nextStatus, invoiceId);
    const actorRole = typeof actor?.role === 'string' ? actor.role : actor?.role?.name || null;
    appendFromActor(db, {
      actor: actor?.username || actor?.fullName || 'system',
      actorId: actor?.id ?? actor?.uid ?? null,
      actorRole,
      action: 'SUPPLIER_INVOICE_ITEMS_RECORDED',
      entityType: 'supplier_invoice',
      entityId: String(invoiceId),
      details: { itemCount: items.length, totalAmountCents: sumRow.total, paidCents },
    });
  });
  try {
    run();
  } catch (err) {
    if (err?.code === 'TOTAL_BELOW_PAID') {
      return { ok: false, code: 'TOTAL_BELOW_PAID', error: err.message };
    }
    throw err;
  }
  return { ok: true };
}

function getSupplierDetail(db, supplierId) {
  const repo = new SuppliersDetailRepository(db);
  const supplier = repo.findById(supplierId);
  if (!supplier) return { ok: false, code: 'NOT_FOUND' };

  return {
    ok: true,
    supplier,
    invoices: repo.listInvoices(supplierId),
    purchaseOrders: repo.listPurchaseOrders(supplierId),
    outstandingDebtCents: repo.sumOutstandingDebt(supplierId),
    priceHistoryAvailable: true,
    priceHistory: buildPriceHistory(repo.getPriceHistoryRows(supplierId)),
  };
}

module.exports = { getSupplierDetail, recordInvoiceItems, buildPriceHistory };
