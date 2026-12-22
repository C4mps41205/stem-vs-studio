# Data Model

> Source of truth: `apps/api/migrations`. All identifiers are `uuid`. Timestamps are `timestamptz` (`created_at`, `updated_at`).
> Soft delete uses `deleted_at` where applicable. Tenant isolation: every domain row carries `user_id` or derives from `project.user_id`.

## Auth / Security

- **users**: `id`, `email` (unique, citext), `password_hash` (Argon2id), `email_verified_at`, `is_active`, timestamps.
- **email_verification_tokens**: `id`, `user_id` (FK), `token_hash` (unique), `expires_at`, `used_at`.
- **password_reset_tokens**: `id`, `user_id` (FK), `token_hash` (unique), `expires_at`, `used_at`.
- **refresh_tokens**: `id`, `user_id` (FK), `token_family_id`, `token_hash` (unique), `expires_at`, `revoked_at`, `user_agent`, `ip_hash`, `client_type` (`web|app`).
- **device_authorizations**: `id`, `device_code_hash` (unique), `user_code_hash` (unique), `user_id` (nullable FK), `client_name`, `approved_at`, `denied_at`, `consumed_at`, `expires_at`, `last_polled_at`, `poll_interval_seconds`, timestamps. Short-lived device-code grants for app clients.
- **user_two_factor_methods**: `id`, `user_id` (FK), `type` (`totp`), `secret_encrypted`, `is_enabled`, `confirmed_at`.
- **two_factor_recovery_codes**: `id`, `user_id` (FK), `code_hash`, `used_at`.
- **audit_logs**: `id`, `user_id` (nullable FK), `action`, `entity_type`, `entity_id`, `metadata_json`, `ip_hash`, `created_at`.

## Storage

- **file_objects**: `id`, `owner_user_id` (FK), `bucket`, `object_key`, `purpose` (`source_audio|stem|click_render|guide_render|export_zip|waveform_peaks|recorded_track`), `mime_type`, `size_bytes`, `checksum_sha256`, `duration_ms`, `sample_rate`, `channels`, `upload_status` (`pending|uploaded`), `deleted_at`. Waveform peak artifacts use the `waveform_peaks` purpose and are stored beside their source/stem audio object with the versioned suffix `.waveform-v1.json`; access is derived from the owned audio file.

## Project / Editor

- **projects**: `id`, `user_id` (FK), `name`, `source_file_id` (FK file_objects), `status` (`draft|processing|ready|failed`), `duration_ms`, `current_timeline_version_id` (FK), `original_key` (nullable, max 8 chars), `pitch_offset` (integer, default `0`, range -12..12), timestamps, `deleted_at`.
- **timeline_versions**: `id`, `project_id` (FK), `version_number`, `source` (`manual|auto|hybrid`), `bpm_mode` (`fixed|auto_map`), `bpm`, `beat_offset_ms`, `time_signature_num`, `time_signature_den`, `tempo_map_json`, `click_settings_json`, `created_by_user_id` (FK), `created_at`.
- **timeline_markers**: `id`, `timeline_version_id` (FK), `project_id` (FK), `label`, `position_ms`, `bar`, `beat`, `color`, `sort_order`.
- **tracks**: `id`, `project_id` (FK), `type` (`stem|click|guide|recorded`), `stem_kind` (`vocals|drums|bass|guitar|piano|other|null`), `name`, `display_order`, `volume_db`, `pan`, `is_muted`, `is_solo`, `source_file_id` (FK, nullable), `start_offset_ms` (playhead position for recorded tracks), timestamps.
- **project_lyrics**: `id`, `project_id` (FK, unique), `content`, `language` (nullable), `source` (`manual|ai`), `segments_json` (nullable), timestamps.
- **cue_assets**: `id`, `slug` (unique), `language` (`en|pt|es|fr|none`), `category` (`song_section|dynamic_cue|click`), `name`, `file_object_id`, `duration_ms`, `is_active`.
- **guide_cues**: `id`, `project_id` (FK), `timeline_version_id` (FK), `track_id` (FK), `cue_asset_id` (FK), `start_ms`, `gain_db`, timestamps.

## Jobs / Exports

- **jobs**: `id`, `user_id` (FK), `project_id` (FK), `timeline_version_id` (nullable FK), `type` (`separate|analyze_tempo|render_export`), `status` (`queued|running|succeeded|failed|canceled`), `idempotency_key` (unique per user and type), `input_json`, `output_json`, `error_code`, `error_message`, `attempts`, `started_at`, `finished_at`, timestamps.
- **exports**: `id`, `project_id` (FK), `timeline_version_id` (FK), `job_id` (FK), `file_object_id` (FK), `format` (`wav48_24_zip`), `expires_at`, `created_at`. Exports expire 7 days after creation; signed download URLs are short-lived and return `410` after expiration.

## Key Constraints

- `users.email` unique (citext).
- Tokens stored as hashes only (never plaintext).
- 1 active job per user: unique partial index on `jobs(user_id)` where `status in ('queued','running')`.
- Ownership enforced at service layer on every read/write; S3 keys namespaced by `user_id/project_id/`.
- `timeline_versions` are immutable snapshots; edits create a new version.

## Migrations

The migration numbering is not contiguous; there is no `005` file.

- `001_auth.sql`: users, verification/reset tokens, refresh tokens, 2FA methods and recovery codes, audit logs.
- `002_core_projects_jobs.sql`: file objects, projects, timeline versions/markers, tracks, cue assets, guide cues, jobs, exports.
- `003_upload_state.sql`: `file_objects.upload_status` (`pending|uploaded`) plus owner/status index.
- `004_project_lyrics.sql`: project lyrics persistence.
- `006_project_playback_preferences.sql`: `projects.original_key` and `projects.pitch_offset` (range -12..12).
- `007_recorded_tracks.sql`: `recorded_track` file purpose, `recorded` track type, `tracks.start_offset_ms`.
- `008_recorded_track_unique_file.sql`: one recorded track per source file (partial unique index).
- `009_demucs_guitar_stem.sql`: adds `guitar` to the `stem_kind` enum.
- `012_app_auth.sql`: `refresh_tokens.client_type` and `device_authorizations` for app clients.
