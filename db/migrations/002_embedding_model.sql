-- Which embedding model produced a document's chunks. Ingestion re-embeds a
-- document when its content, the chunker or this model changes.
ALTER TABLE documents ADD COLUMN embedding_model text;
