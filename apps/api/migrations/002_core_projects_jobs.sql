-- 002_core_projects_jobs.sql
-- Core domain tables (projects, timeline, tracks, cues, jobs, exports, storage)

DO $$ BEGIN
  CREATE TYPE project_status AS ENUM ('draft', 'processing', 'ready', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE timeline_source AS ENUM ('manual', 'auto', 'hybrid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE bpm_mode AS ENUM ('fixed', 'auto_map');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE track_type AS ENUM ('stem', 'click', 'guide');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE stem_kind AS ENUM ('vocals', 'drums', 'bass', 'other', 'piano');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE job_type AS ENUM ('separate', 'analyze_tempo', 'render_export');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE job_status AS ENUM ('queued', 'running', 'succeeded', 'failed', 'canceled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE file_purpose AS ENUM ('source_audio', 'stem', 'click_render', 'guide_render', 'export_zip', 'waveform_peaks');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cue_language AS ENUM ('en', 'pt', 'es', 'fr', 'none');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cue_category AS ENUM ('song_section', 'dynamic_cue', 'click');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS file_objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  object_key TEXT NOT NULL,
  purpose file_purpose NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  checksum_sha256 TEXT NULL,
  duration_ms INTEGER NULL,
  sample_rate INTEGER NULL,
  channels INTEGER NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  UNIQUE (bucket, object_key)
);
CREATE INDEX IF NOT EXISTS idx_file_objects_owner ON file_objects(owner_user_id);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_file_id UUID NULL REFERENCES file_objects(id) ON DELETE SET NULL,
  status project_status NOT NULL DEFAULT 'draft',
  duration_ms INTEGER NULL,
  current_timeline_version_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user_id ON projects(user_id);

CREATE TABLE IF NOT EXISTS timeline_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  source timeline_source NOT NULL DEFAULT 'manual',
  bpm_mode bpm_mode NOT NULL DEFAULT 'fixed',
  bpm NUMERIC(6,2) NULL,
  beat_offset_ms INTEGER NOT NULL DEFAULT 0,
  time_signature_num INTEGER NOT NULL DEFAULT 4,
  time_signature_den INTEGER NOT NULL DEFAULT 4,
  tempo_map_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  click_settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_timeline_versions_project_id ON timeline_versions(project_id);

ALTER TABLE projects
  ADD CONSTRAINT fk_projects_current_timeline_version
  FOREIGN KEY (current_timeline_version_id) REFERENCES timeline_versions(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS timeline_markers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timeline_version_id UUID NOT NULL REFERENCES timeline_versions(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  position_ms INTEGER NOT NULL CHECK (position_ms >= 0),
  bar INTEGER NULL,
  beat INTEGER NULL,
  color TEXT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_timeline_markers_timeline_version_id ON timeline_markers(timeline_version_id);

CREATE TABLE IF NOT EXISTS tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type track_type NOT NULL,
  stem_kind stem_kind NULL,
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  volume_db NUMERIC(6,2) NOT NULL DEFAULT 0,
  pan NUMERIC(4,2) NOT NULL DEFAULT 0,
  is_muted BOOLEAN NOT NULL DEFAULT FALSE,
  is_solo BOOLEAN NOT NULL DEFAULT FALSE,
  source_file_id UUID NULL REFERENCES file_objects(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tracks_project_id ON tracks(project_id);

CREATE TABLE IF NOT EXISTS cue_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  language cue_language NOT NULL,
  category cue_category NOT NULL,
  name TEXT NOT NULL,
  file_object_id UUID NULL REFERENCES file_objects(id) ON DELETE SET NULL,
  duration_ms INTEGER NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS guide_cues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  timeline_version_id UUID NOT NULL REFERENCES timeline_versions(id) ON DELETE CASCADE,
  track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  cue_asset_id UUID NOT NULL REFERENCES cue_assets(id) ON DELETE RESTRICT,
  start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
  gain_db NUMERIC(6,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guide_cues_timeline_version_id ON guide_cues(timeline_version_id);

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  timeline_version_id UUID NULL REFERENCES timeline_versions(id) ON DELETE SET NULL,
  type job_type NOT NULL,
  status job_status NOT NULL DEFAULT 'queued',
  idempotency_key TEXT NOT NULL,
  input_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_code TEXT NULL,
  error_message TEXT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, type, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_jobs_project_id ON jobs(project_id);
CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs(user_id, status);

-- Enforce 1 active job per user (queued or running)
CREATE UNIQUE INDEX IF NOT EXISTS uq_jobs_one_active_per_user
ON jobs(user_id)
WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  timeline_version_id UUID NOT NULL REFERENCES timeline_versions(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  file_object_id UUID NOT NULL REFERENCES file_objects(id) ON DELETE CASCADE,
  format TEXT NOT NULL DEFAULT 'wav48_24_zip',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS idx_exports_project_id ON exports(project_id);

DROP TRIGGER IF EXISTS trg_file_objects_updated_at ON file_objects;
CREATE TRIGGER trg_file_objects_updated_at BEFORE UPDATE ON file_objects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_projects_updated_at ON projects;
CREATE TRIGGER trg_projects_updated_at BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_tracks_updated_at ON tracks;
CREATE TRIGGER trg_tracks_updated_at BEFORE UPDATE ON tracks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_guide_cues_updated_at ON guide_cues;
CREATE TRIGGER trg_guide_cues_updated_at BEFORE UPDATE ON guide_cues FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_jobs_updated_at ON jobs;
CREATE TRIGGER trg_jobs_updated_at BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
