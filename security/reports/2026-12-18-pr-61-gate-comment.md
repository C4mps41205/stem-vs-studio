## Security gate: PASS

Scope: PR #61 diff only (migration `004_project_lyrics`, `GET`/`PUT /api/projects/:projectId/lyrics`).

Controls verified:
- `requireAuth` applied at router level; both routes require a bearer token.
- Tenant isolation: `findOwnedProject` (`id=$1 AND user_id=$2 AND deleted_at IS NULL`) runs before every read/write; cross-user access returns 404 `project_not_found`.
- SQL fully parameterized; `source` is forced to `manual` and never taken from the client.
- Input validation: UUID path param; Zod body (content <= 50 000, language trimmed 1-35, integer non-negative segment times with `endMs >= startMs`); 1 MB JSON body limit; generic 500 errors.
- Migration `004`: idempotent, FK `ON DELETE CASCADE`, `UNIQUE(project_id)`, `CHECK (source IN ('manual','ai'))`, `updated_at` trigger via the existing `set_updated_at()`.

Findings - no Critical/High/Medium:
- **Low SEC-61-01**: `segments` array length and per-segment text are unbounded; only the 1 MB body limit constrains them (`lyrics.schemas.ts:21`).
- **Info SEC-61-02..05**: no rate limit on the lyrics routes, no audit log for lyrics writes, GET returns stored `segments_json` without server-side re-validation (the Vue client validates), no DB-level length bound on `content`.

Evidence status: static review at PR head. Unverified: migration applied to a live PostgreSQL and the reported test suite (not rerun in this session). Pre-existing, not this PR: the UTF-8 BOM in migrations `001`/`002` breaks `npm run migrate`.

Remediation (non-blocking): cap segments count and per-segment text; optionally add a rate limit and an audit entry for AI overwrites.

This comment is a security gate decision only - it does not approve or merge the PR. The QA gate owns the merge.
