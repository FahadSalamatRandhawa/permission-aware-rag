-- Content store. Identity (users and their groups) is NOT stored here: it comes
-- from an AccessProvider at request time, the way a real deployment would get
-- it from an identity provider. The database only knows who each row is for.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id             text PRIMARY KEY,
  title          text NOT NULL,
  department     text NOT NULL,
  source_path    text NOT NULL,
  content_sha256 text NOT NULL,
  -- Access list. Empty arrays mean nobody can read the document (deny by default).
  allowed_groups text[] NOT NULL DEFAULT '{}',
  allowed_users  text[] NOT NULL DEFAULT '{}',
  ingested_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chunks (
  id             text PRIMARY KEY,               -- "<document_id>#<ordinal>"
  document_id    text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ordinal        integer NOT NULL,
  content        text NOT NULL,
  embedding      vector(1536) NOT NULL,
  -- Copied from the parent document at ingest time, so the retrieval query can
  -- filter on the same row it ranks. Never NULL: NULL would make `&&` and
  -- `= ANY` return NULL, which is easy to mistake for "no restriction".
  allowed_groups text[] NOT NULL DEFAULT '{}',
  allowed_users  text[] NOT NULL DEFAULT '{}',
  UNIQUE (document_id, ordinal)
);

CREATE INDEX chunks_allowed_groups_idx ON chunks USING gin (allowed_groups);
CREATE INDEX chunks_allowed_users_idx  ON chunks USING gin (allowed_users);
CREATE INDEX chunks_embedding_idx      ON chunks USING hnsw (embedding vector_cosine_ops);
