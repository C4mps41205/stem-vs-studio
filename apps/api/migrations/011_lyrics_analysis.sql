ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'transcribe_lyrics';

ALTER TABLE project_lyrics
  ADD COLUMN IF NOT EXISTS source_file_id UUID NULL REFERENCES file_objects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vocals_file_id UUID NULL REFERENCES file_objects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS separation_model TEXT NULL,
  ADD COLUMN IF NOT EXISTS analysis_model TEXT NULL;
