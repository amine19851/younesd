// server/errors/stockLedgerErrors.js
// Typed error classes for stock ledger validation and invariants (ADR-STOCK-LEDGER-01)

class InvalidStockLedgerInputError extends Error {
  constructor(field, message) {
    super(message || `Invalid stock ledger input: ${field}`);
    this.name = 'InvalidStockLedgerInputError';
    this.code = 'INVALID_STOCK_LEDGER_INPUT';
    this.field = field;
    this.isLedgerError = true;
  }
}

function isStockLedgerError(err) {
  if (!err) return false;
  if (
    err instanceof InvalidStockLedgerInputError ||
    err.code === 'INVALID_STOCK_LEDGER_INPUT' ||
    err.isLedgerError === true
  ) {
    return true;
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  if (
    msg.includes('stock_ledger') ||
    msg.includes('SIMULATED_LEDGER_FAILURE') ||
    msg.includes('SIMULATED_PURCHASE_LEDGER_FAILURE') ||
    msg.includes('SIMULATED_RETURN_LEDGER_FAILURE') ||
    msg.includes('SIMULATED_ADJUST_LEDGER_FAILURE') ||
    msg.includes('SIMULATED_CANCEL_LEDGER_FAILURE')
  ) {
    return true;
  }
  return false;
}

module.exports = {
  InvalidStockLedgerInputError,
  isStockLedgerError,
};
