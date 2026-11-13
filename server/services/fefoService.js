function deductBatchFEFO(dbInstance, productId, qtyToDeduct) {
  const qtyStored = Math.round(qtyToDeduct * 100);
  let remaining = qtyStored;

  const batches = dbInstance
    .prepare(
      `
    SELECT id, quantityCents, expiryDate FROM product_batches
    WHERE productId = ? AND quantityCents > 0
    ORDER BY 
      CASE WHEN expiryDate >= date('now', 'localtime') THEN 0 ELSE 1 END ASC,
      expiryDate ASC
  `
    )
    .all(productId);

  for (const batch of batches) {
    if (remaining <= 0) break;
    if (batch.quantityCents >= remaining) {
      dbInstance
        .prepare(`UPDATE product_batches SET quantityCents = quantityCents - ? WHERE id = ?`)
        .run(remaining, batch.id);
      remaining = 0;
    } else {
      remaining -= batch.quantityCents;
      dbInstance.prepare(`UPDATE product_batches SET quantityCents = 0 WHERE id = ?`).run(batch.id);
    }
  }

  try {
    const remainingBatches = dbInstance
      .prepare(
        'SELECT batchNumber as batchNo, quantityCents as qtyCents, expiryDate FROM product_batches WHERE productId = ? AND quantityCents > 0 ORDER BY expiryDate ASC'
      )
      .all(productId)
      .map(b => ({ batchNo: b.batchNo, qty: b.qtyCents / 100, expiryDate: b.expiryDate }));
    dbInstance
      .prepare('UPDATE products SET expiryBatches = ? WHERE id = ?')
      .run(JSON.stringify(remainingBatches), productId);
  } catch {
    /* ignore if schema not ready */
  }
}

module.exports = { deductBatchFEFO };
