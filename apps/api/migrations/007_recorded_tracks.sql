-- 007_recorded_tracks.sql
-- User-recorded tracks (overdubs) stored beside the separated stems.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'recorded_track';
ALTER TYPE track_type ADD VALUE IF NOT EXISTS 'recorded';

ALTER TABLE tracks
  ADD COLUMN IF NOT EXISTS start_offset_ms INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE tracks
    ADD CONSTRAINT tracks_start_offset_ms_check
    CHECK (start_offset_ms >= 0);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
