/**
 * Shared financial-write helpers for treasury routes.
 * Extracted to eliminate copy-pasted insertDocument/insertLedger/emit blocks.
 */

function insertDocument(db, newDoc) {
  if (!newDoc) return;
  db.prepare(
    'INSERT OR IGNORE INTO documents (id, type, date, amount, status, details, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    newDoc.id,
    newDoc.type,
    newDoc.date,
    newDoc.amount,
    newDoc.status,
    typeof newDoc.reference === 'string' ? newDoc.reference : newDoc.reference || '',
    '{}'
  );
}

function insertLedgerEntries(db, entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO ledger (id, date, account, debit, credit, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const e of entries) {
    stmt.run(e.id, e.date, e.account, e.debit, e.credit, e.description || '', e.documentRef || '');
  }
}

function hasDocOrEntries(newDoc, entries) {
  return !!newDoc || (Array.isArray(entries) && entries.length > 0);
}

function emitTreasuryUpdates(io, db, { emitType, data, newDoc, entries }) {
  if (!io) return;
  if (emitType && data !== undefined) {
    io.emit('treasury_delta', { type: emitType, data });
  }
  if (hasDocOrEntries(newDoc, entries)) {
    io.emit('documents_updated', db.prepare('SELECT * FROM documents').all());
    io.emit(
      'ledger_updated',
      db.prepare('SELECT * FROM ledger ORDER BY date DESC LIMIT 200').all()
    );
  }
}

module.exports = { insertDocument, insertLedgerEntries, emitTreasuryUpdates, hasDocOrEntries };
