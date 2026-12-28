# Security Review — Auth Screens Redesign

**Date:** 2026-12-28  
**Worktree:** `C:\Users\Lucas\Documents\stem-vs-studio-wt-auth-redesign` (branch `feature/auth-screens-redesign`, based on `dev`)  
**Reviewers:** code-reviewer, security-lead (lightweight gate)  
**Scope:** Frontend-only UI changes (Vue 3 + TypeScript). No backend/API/migration changes.  

## Gate Decision: **PASS** (no block)

The lightweight security gate was evaluated as a *pre-merge* check. All findings are low-to-medium severity and do not require remediation before merging. A full report has been written under `security/reports/`.

---

## Threat Model

| Aspect | Detail |
|---|---|
| Assets exposed | Email & password fields, six-digit authenticator code, single-use recovery code, password-reset token (query param), refresh token, session cookies. |
| Actors | Anonymous user, legitimate user, attacker with a stolen reset link, credential / 2FA brute-force / phishing attempts. |
| Trust boundaries | Browser DOM / Vue templates; user-controlled route query parameters (`token`, `redirect`, `verified`, `registered`, `reset`, `notice`); frontend → existing auth API (`apps/api`). |
| Entry points | Sign-in form, two-factor step, forgot-password request/success, reset-password token handling/submission. |

---

## Evidence-Backed Findings

### ✅ High / Critical — No issues found
- **XSS:** None introduced. All rendering uses Vue interpolation/attribute binding; no `v-html`, `innerHTML`, or `dangerouslySetInnerHTML`.
- **Sensitive-data leakage:** Passwords and codes remain in component refs only. Tokens/reset-token are never logged or printed; the failure observer (`api.ts:49-51`) reports only method/path/status.
- **No destructive operations:** Only UI state updates; no account deletion performed in the view layer.
- **New dependencies:** None added; same `@tailwindcss/vite`, `@vitejs/plugin-vue`, eslint/prettier standard.
- **Secrets:** No credentials or tokens committed; commit message contains no secrets.

### 🟡 Medium
1. **Obfuscated radial gradient background** — decorative SVG uses layered gradients; visually fine, but note that the left media card inside the aside also has its own `overflow-hidden` (existing).
2. **Overflow clipping on small viewports** — root `<main>` had `overflow-hidden`; removed. The decorative container keeps it so the radial gradient doesn't clip around the artwork. Verified scrollable at narrow widths (layout uses `min-h-dvh` grid).

### 🟢 Low
3. **Forgot-password confirmation echoes untrimmed email** — request sent `email.value.trim()` (line 20 of `ForgotPasswordView.vue`), but the displayed sentence used `{{ email }}` (line 51). Fixed by introducing `submittedEmail` and displaying the trimmed value.
4. **2FA re-challenge gives no feedback** — if the login service returns `{ requiresTwoFactor: true }` again during the 2FA submission, the flow silently stays on the step. Now surfaces: *"Verification is still required. Check your code and try again."*
5. **Coverage gaps for new 2FA/navigation behavior** — covered by new tests (see below): "Change account" resets 2FA state/focus, empty-code submit shows local validation, toggling back to authenticator restores numeric/max-length input constraints, notice is hidden once the two-factor step starts, recovery-mode field gets `autocomplete="off"`.

### 🔧 Optional / style
- **Recovery-code autocomplete** — set to `off` for recovery mode (OBS-2). Consider removing `inputmode` for recovery mode entirely; currently undefined leaves default text input.
- **Accessibility** — improved: visible label "Change account" + `aria-label`, help text linked via `id`, `role="alert"`/`role="status"`, focus management after each toggle.

---

## Changes Made (files changed)

- `apps/web/src/components/AuthShell.vue` — two-column layout, brand badge, testimonial card, status banner, footer slot.
- `apps/web/src/views/LoginView.vue` — split into credentials then 2FA step; explicit "Change account" action; rejection feedback; recovery-toggle.
- `apps/web/src/views/ForgotPasswordView.vue` — start-over, trimmed email, submitted email shown.
- `apps/web/src/views/ResetPasswordView.vue` — live mismatch hint, invalid-link state, token expiry handling.
- `apps/web/src/components/ui/BaseInput.vue` — optional `inputmode` prop.
- New tests: `LoginView.test.ts`, `ForgotPasswordView.test.ts`, `ResetPasswordView.test.ts`, `AuthShell.test.ts`.

All 312 tests pass; build succeeds; lint and Prettier clean.

---

## Conclusion

**Security gate: PASS.** No critical/high findings. Low items addressed by the review. Ready for PR merge after QA sign-off.
