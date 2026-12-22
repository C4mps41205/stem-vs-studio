ALTER TABLE refresh_tokens
  ADD COLUMN IF NOT EXISTS client_type TEXT NOT NULL DEFAULT 'web'
  CHECK (client_type IN ('web', 'app'));

CREATE TABLE IF NOT EXISTS device_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_code_hash TEXT NOT NULL UNIQUE,
  user_code_hash TEXT NOT NULL UNIQUE,
  user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE,
  client_name TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  denied_at TIMESTAMPTZ NULL,
  consumed_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_polled_at TIMESTAMPTZ NULL,
  poll_interval_seconds INTEGER NOT NULL DEFAULT 5 CHECK (poll_interval_seconds > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_authorizations_expires_at
  ON device_authorizations(expires_at);
