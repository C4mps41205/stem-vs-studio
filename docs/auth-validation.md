# Auth Validation Checklist (QA handoff)

## Static
- [x] `apps/api` `npm run typecheck` passes.
- [x] Auth endpoints defined: register, verify-email, login, refresh, logout, forgot/reset password, me.
- [x] Argon2id used for password hashing.
- [x] Tokens and verification/reset tokens stored as hashes.
- [x] Rate limits applied to auth endpoints.
- [x] Refresh token rotation + family revocation on reuse attempt.
- [x] SMTP fallback does not print token-bearing content.

## Pending Runtime / Integration
- [ ] Apply migrations to a real Postgres instance (`npm run migrate`).
- [ ] Run API with configured env and exercise endpoints via curl/Postman.
- [ ] SMTP real send (or dev mail sink) validation.
- [ ] TOTP enrollment endpoint + encrypted secret at rest (currently only verification path exists).
- [ ] Automated tests (supertest) for auth flows.
