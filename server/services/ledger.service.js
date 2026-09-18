const { randomUUID } = require('crypto');

function postLedgerEntry(db, lines, dateStr) {
  let totalDebit = 0;
  let totalCredit = 0;

  const insertLedger = db.prepare(
    `INSERT INTO ledger (id, date, account, debit, credit, description, documentRef, debitCents, creditCents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const line of lines) {
    totalDebit += line.debitCents;
    totalCredit += line.creditCents;

    insertLedger.run(
      randomUUID(),
      dateStr, // Actually Claude passed now.toISOString().slice(0, 7) for date? No, he passed dateStr
      line.account,
      Math.round(line.debitCents / 100),
      Math.round(line.creditCents / 100),
      line.description,
      line.documentRef,
      line.debitCents,
      line.creditCents
    );
  }

  if (totalDebit !== totalCredit) {
    throw new Error(`Ledger imbalance: debits=${totalDebit}, credits=${totalCredit}`);
  }
}

module.exports = {
  postLedgerEntry,
};
