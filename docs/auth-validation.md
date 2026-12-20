# Auth Validation Checklist (QA handoff)

## Static
- [x] `apps/api` `npm run typecheck` passes.
- [x] Auth endpoints defined: register, verify-email, login, refresh, logout, forgot/reset password, me.
- [x] TOTP setup, confirm and disable endpoints defined.
- [x] TOTP secrets encrypted with AES-256-GCM before storage.
- [x] Ten single-use recovery codes generated on TOTP confirmation and stored as hashes.
- [x] Argon2id used for password hashing.
- [x] Tokens and verification/reset tokens stored as hashes.
- [x] Rate limits applied to auth endpoints.
- [x] Refresh token rotation + family revocation on reuse attempt.
- [x] SMTP fallback does not print token-bearing content.
- [x] Unit tests cover auth schemas and crypto helpers.

## Pending Runtime / Integration
- [x] Apply migrations to a real Postgres instance (`npm run migrate`) - covered by the integration suite against a disposable database (all migration files, 001-004 and 006-008, applied through `runMigrations`).
- [ ] Run API with configured env and exercise endpoints via curl/Postman.
- [ ] SMTP real send (or dev mail sink) validation.
- [ ] End-to-end TOTP enrollment with a real authenticator app (automated TOTP enrollment/login/recovery/disable is covered by the integration suite).
- [x] Supertest integration coverage for auth flows - route tests in `auth.routes.test.ts` plus real-Postgres integration in `auth.integration.test.ts` (register, verify, login, refresh rotation and reuse detection, logout, forgot/reset, TOTP and recovery codes).

## Running the integration suite
The API environment must be available (copy `apps/api/.env.example` to `.env`).
`TEST_DATABASE_URL` must point to a maintenance connection (for example
`postgresql://svs:change_me_dev@localhost:5432/postgres`). The suite creates a
throwaway `svs_it_*` database, applies migrations, runs the flows and drops the
database. It never touches the development database and is skipped when the
variable is absent.
