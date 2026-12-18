-- 005_transcribe_lyrics_job.sql
-- Adds the AI lyrics transcription job type.

ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'transcribe_lyrics';
