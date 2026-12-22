# Platform auth and account deletion design (Phase 1 proposal)

- Issue: #139
- Status: awaiting approval before implementation

## 1. Refresh-token delivery for app clients

The web keeps its current behavior: refresh token only in the HttpOnly
`SameSite=Lax` cookie, never in a response body.

App webviews are cross-site to the API, and cookies are unreliable there. A
client-controlled header is not sufficient proof of platform. The proposed
flow is a **device authorization grant**:

1. App calls `POST /api/auth/device/start` with no credentials.
   - API returns a high-entropy `deviceCode`, a short human `userCode`,
     `verificationUri` (the web `/activate` page), `expiresIn` and `interval`.
2. User signs in on the normal web app in any browser and enters `userCode` at
   `/activate`.
3. App polls `POST /api/auth/device/token` with `deviceCode`.
   - While pending: `authorization_pending`.
   - After approval: returns `accessToken` and a rotating `refreshToken` in the
     body, plus the user.
4. App stores the refresh token in iOS Keychain / Android Keystore / Windows
   Credential Manager / macOS Keychain through the platform adapter.
5. App refreshes through `POST /api/auth/app/refresh` with the refresh token in
   the body. The response rotates both tokens. Reuse detection revokes the token
   family, matching the existing web refresh behavior.

Security properties:
- No trust in `Origin`, user-agent or a custom header.
- Short-lived, one-time user code; rate-limited polling; 10-minute expiry.
- Device session is revocable from the web account page.
- The refresh token never enters `localStorage` or a URL.

Data: new `device_authorizations` table (`device_code_hash`, `user_code_hash`,
`user_id`, `approved_at`, `expires_at`, `last_polled_at`, `consumed_at`) and
`refresh_tokens` metadata for client type/device name.

Web UI: `/activate` route with a code input and the approved/denied state.

## 2. Account deletion

Recommended behavior: **hard delete with immediate sign-out**, protected by
re-authentication.

User flow:
1. Account page: "Delete account" explains that it is permanent.
2. User types their e-mail and current password; TOTP code is required when 2FA
   is enabled.
3. API revokes all refresh tokens, deletes every object under
   `users/<userId>/` in S3, then deletes the `users` row in one transaction.
4. The web clears its session and returns to the login page.

Data coverage:
- `users` cascades to projects, file objects, jobs, exports, lyrics, chord
  analyses, tracks, timeline versions, 2FA and refresh tokens.
- `audit_logs.user_id` is `NO ACTION`; the service either deletes those rows or
  nulls the user reference before deleting the account.
- S3 objects are deleted by the `users/<userId>/` prefix before the database
  transaction. Failures leave the account intact and retryable.
- No e-mail or password is retained after success.

Alternative if the owner prefers a grace period: add `users.deleted_at` and
`purge_after`, hide the account immediately, keep a 30-day restore window and
run a purge command later. This needs a migration, a scheduled purge and clear
retention copy.

## Approval needed

1. Approve the device-authorization flow and `/activate` page.
2. Approve hard delete, or choose a 30-day retention window.
