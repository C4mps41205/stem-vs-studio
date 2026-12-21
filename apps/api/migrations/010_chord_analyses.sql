ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'analyze_chords';

CREATE TABLE IF NOT EXISTS chord_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_object_id UUID NOT NULL REFERENCES file_objects(id) ON DELETE CASCADE,
  stem_kind stem_kind NULL,
  track_name TEXT NOT NULL,
  model TEXT NOT NULL,
  chords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (file_object_id, model)
);

CREATE INDEX IF NOT EXISTS idx_chord_analyses_project_id ON chord_analyses(project_id);
CREATE INDEX IF NOT EXISTS idx_chord_analyses_user_id ON chord_analyses(user_id);
