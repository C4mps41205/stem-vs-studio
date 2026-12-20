-- 008_recorded_track_unique_file.sql
-- A recording file can back at most one recorded track (idempotent completion).
-- Kept in its own migration: the 'recorded' enum value from 007 cannot be used
-- in the same transaction that adds it.

CREATE UNIQUE INDEX IF NOT EXISTS uq_tracks_recorded_source_file
  ON tracks(project_id, source_file_id)
  WHERE source_file_id IS NOT NULL AND type = 'recorded';
