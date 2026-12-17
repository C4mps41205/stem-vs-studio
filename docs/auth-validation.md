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
- [ ] Apply migrations to a real Postgres instance (`npm run migrate`).
- [ ] Run API with configured env and exercise endpoints via curl/Postman.
- [ ] SMTP real send (or dev mail sink) validation.
- [ ] End-to-end TOTP enrollment with a real authenticator app.
- [ ] Supertest integration coverage for auth flows.
