-- 003_upload_state.sql
-- Additive upload state for source audio objects.

ALTER TABLE file_objects
  ADD COLUMN IF NOT EXISTS upload_status TEXT NOT NULL DEFAULT 'uploaded';

DO $$
BEGIN
  ALTER TABLE file_objects
    ADD CONSTRAINT file_objects_upload_status_check
    CHECK (upload_status IN ('pending', 'uploaded'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_file_objects_owner_status
  ON file_objects(owner_user_id, upload_status);
