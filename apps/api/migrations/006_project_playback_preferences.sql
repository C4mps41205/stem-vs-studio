-- 006_project_playback_preferences.sql
-- Persist detected key and pitch shift preferences on projects.

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS original_key TEXT NULL,
  ADD COLUMN IF NOT EXISTS pitch_offset INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE projects
    ADD CONSTRAINT projects_pitch_offset_check
    CHECK (pitch_offset BETWEEN -12 AND 12);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
