class SuppliersDetailRepository {
  constructor(db) {
    this.db = db;
  }

  findById(id) {
    return this.db.prepare(`SELECT * FROM suppliers WHERE id = ?`).get(id);
  }

  listInvoices(supplierId) {
    return this.db
      .prepare(
        `SELECT id, purchaseOrderId, date, status, totalAmountCents, paidAmountCents, dueAmountCents, notes
       FROM supplier_invoices WHERE supplierId = ? ORDER BY date DESC`
      )
      .all(supplierId);
  }

  listPurchaseOrders(supplierId) {
    return this.db
      .prepare(
        `SELECT id, date, status, totalAmountCents, expectedDelivery, notes
       FROM purchase_orders WHERE supplierId = ? ORDER BY date DESC`
      )
      .all(supplierId);
  }

  sumOutstandingDebt(supplierId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(dueAmountCents), 0) as total
         FROM supplier_invoices
         WHERE supplierId = ?
           AND status NOT IN ('paid', 'مدفوعة', 'cancelled', 'ملغاة')
           AND dueAmountCents > 0`
      )
      .get(supplierId);
    return row.total;
  }

  addInvoiceItems(invoiceId, items, idGenerator) {
    const insert = this.db.prepare(`
      INSERT INTO supplier_invoice_items (id, invoiceId, productId, productName, quantity, unitPriceCents, discountCents, lineTotalCents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      const lineTotalCents =
        Math.round(item.quantity * item.unitPriceCents) - (item.discountCents ?? 0);
      insert.run(
        idGenerator(),
        invoiceId,
        item.productId ?? null,
        item.productName,
        item.quantity,
        item.unitPriceCents,
        item.discountCents ?? 0,
        lineTotalCents
      );
    }
  }

  getPriceHistoryRows(supplierId) {
    return this.db
      .prepare(
        `
      SELECT sii.productId, sii.productName, sii.unitPriceCents, si.date
      FROM supplier_invoice_items sii
      JOIN supplier_invoices si ON si.id = sii.invoiceId
      WHERE si.supplierId = ?
      ORDER BY sii.productName ASC, si.date ASC
    `
      )
      .all(supplierId);
  }
}
module.exports = { SuppliersDetailRepository };
