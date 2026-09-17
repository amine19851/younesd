ALTER TABLE documents ADD COLUMN idempotencyKey TEXT;
CREATE UNIQUE INDEX idx_documents_idem ON documents(idempotencyKey) WHERE idempotencyKey IS NOT NULL;
