-- 0040_return_document_indexes.sql
-- High-performance expression indexes for return documents and invoice queries

CREATE INDEX IF NOT EXISTS idx_documents_return_orig
ON documents(json_extract(details, '$.originalDocId'))
WHERE type = 'return' AND json_valid(details) = 1;

CREATE INDEX IF NOT EXISTS idx_documents_type_status_date
ON documents(type, status, date);
