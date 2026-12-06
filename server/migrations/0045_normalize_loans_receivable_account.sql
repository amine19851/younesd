-- Wave Audit Phase 2: Normalize historical loan receivable account names to match UI and types
UPDATE ledger
SET account = 'loans_receivable'
WHERE account = 'LoansReceivable';
