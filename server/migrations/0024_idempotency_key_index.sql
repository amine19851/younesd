CREATE UNIQUE INDEX idx_documents_idempotency_key ON documents(idempotencyKey) WHERE idempotencyKey IS NOT NULL;
