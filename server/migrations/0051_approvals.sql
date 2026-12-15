-- 0051_approvals.sql
-- P1-6: no self-approval on money reversals.
-- A cashier must not be the one who approves the reversal of money they created:
-- cancelling a sale invoice, or refunding it through a return, needs an approver who
-- is not the creator — unless the actor's role is manager/admin (the chosen
-- "manager exempt" rule).
--
-- Additive only: one nullable column on `documents` and one on `invoice_cancellations`,
-- plus indexes. No existing column, row or index is changed, and NULL keeps the meaning
-- "this document was reversed before the approval policy existed".
--
-- Both money documents live in `documents`: the cancelled sale (`type = 'sale'`) and the
-- refund itself (`type = 'return'`, linked through details.originalDocId), so one column
-- covers both reversal paths. The user who *requested* a reversal is already recorded by
-- natural columns (`documents.cancelledBy`, `invoice_cancellations.cancelledBy`, and
-- `documents.cashier_user_id` on the return row), so no extra requester column is added.
--
-- SQLite has no "ADD COLUMN IF NOT EXISTS"; this file is guarded the way the repo guards
-- additive schema today — server/migrate.js applies each file exactly once (tracked in
-- _migrations by name + sha256) inside one transaction, and every reader checks the
-- column with hasColumn(...) before using it, so an un-migrated database still works.
-- No PRAGMA user_version: migrations are tracked by _migrations in server/migrate.js.

ALTER TABLE documents ADD COLUMN approver_id INTEGER REFERENCES users(id);

ALTER TABLE invoice_cancellations ADD COLUMN approver_id INTEGER REFERENCES users(id);

CREATE INDEX IF NOT EXISTS idx_documents_approver_id ON documents(approver_id);

CREATE INDEX IF NOT EXISTS idx_invoice_cancellations_approver_id
  ON invoice_cancellations(approver_id);
