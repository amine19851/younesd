function safeParseJson(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function formatCustomerForSync(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {
    ...row,
    debt:
      row.currentDebt ??
      (typeof row.currentDebtCents === 'number' ? row.currentDebtCents / 100 : 0),
    blacklist: !!row.blacklist,
  };
  delete out.currentDebt;
  return out;
}

function formatDocumentForSync(row) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    details: safeParseJson(row.details, row.details),
    metadata: safeParseJson(row.metadata, row.metadata),
  };
}

function emitDocumentsDelta(io, docsOrDb, docIds) {
  if (!io) return;
  let rows = Array.isArray(docsOrDb) ? docsOrDb : docsOrDb ? [docsOrDb] : [];
  if (typeof docsOrDb?.prepare === 'function' && Array.isArray(docIds) && docIds.length > 0) {
    const placeholders = docIds.map(() => '?').join(', ');
    rows = docsOrDb.prepare(`SELECT * FROM documents WHERE id IN (${placeholders})`).all(...docIds);
  }
  const formatted = rows.filter(Boolean).map(formatDocumentForSync);
  if (formatted.length > 0) {
    io.emit('documents_delta', { upsert: formatted });
  }
}

function emitLedgerDelta(io, dbOrEntries, docRef) {
  if (!io) return;
  let rows = [];
  if (Array.isArray(dbOrEntries)) {
    rows = dbOrEntries;
  } else if (typeof dbOrEntries?.prepare === 'function' && docRef) {
    rows = dbOrEntries.prepare('SELECT * FROM ledger WHERE documentRef = ?').all(String(docRef));
  }
  if (rows.length > 0) {
    io.emit('ledger_delta', { upsert: rows });
  }
}

function emitCustomersDelta(io, customers) {
  if (!io) return;
  const rows = (Array.isArray(customers) ? customers : [customers])
    .filter(Boolean)
    .map(formatCustomerForSync);
  if (rows.length > 0) {
    io.emit('customers_delta', { upsert: rows });
  }
}

function emitCustomerDeleted(io, id) {
  if (!io || id === undefined || id === null) return;
  io.emit('customers_deleted', { id });
}

function emitSuppliersDelta(io, suppliers) {
  if (!io) return;
  const rows = (Array.isArray(suppliers) ? suppliers : [suppliers]).filter(Boolean);
  if (rows.length > 0) {
    io.emit('suppliers_delta', { upsert: rows });
  }
}

module.exports = {
  formatCustomerForSync,
  formatDocumentForSync,
  emitDocumentsDelta,
  emitLedgerDelta,
  emitCustomersDelta,
  emitCustomerDeleted,
  emitSuppliersDelta,
};
