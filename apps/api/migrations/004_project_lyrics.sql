-- 004_project_lyrics.sql
-- Project lyrics: manual text plus optional timed segments (AI transcription later).

CREATE TABLE IF NOT EXISTS project_lyrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  language TEXT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai')),
  segments_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_project_lyrics_updated_at ON project_lyrics;
CREATE TRIGGER trg_project_lyrics_updated_at
BEFORE UPDATE ON project_lyrics
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
