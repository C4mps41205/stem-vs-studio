CREATE TABLE IF NOT EXISTS pending_storage_deletions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  object_prefix TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_storage_deletions_open
  ON pending_storage_deletions(created_at)
  WHERE completed_at IS NULL;
