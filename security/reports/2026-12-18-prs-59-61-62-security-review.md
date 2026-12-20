# Security Review - PRs #59, #61, #62

- Date: 2026-12-18
- Reviewer: Security Lead
- Repository: C4mps41205/stem-vs-studio
- Environment analyzed: static review of each PR diff (`gh pr diff`) plus targeted reads of the PR head trees (`git show origin/<branch>:<path>`). No deployed environment was touched; no browser, database, Docker build or test suite was run in this session.
- Related prior report: `security/reports/2026-12-18-pr-59-pitch-shift-security.md` (full #59 review, gate PASS). This report re-verifies its dependency facts and adds the #61/#62 reviews.
- Gate decisions: **#59 PASS**, **#61 PASS**, **#62 PASS**

## 1. Scope

| PR | Title | Base <- Head | Size | Surface |
|----|-------|--------------|------|---------|
| #59 | `feat(web): add key detection and real pitch shifting` | `main` <- `feature/issue-53-pitch-shift` | 9 files, +948/-10 | Vue client, new npm dependency |
| #61 | `feat(api): add project lyrics persistence and endpoints` | `main` <- `feature/issue-52-lyrics-api` | 9 files, +501/-1 | Node API, PostgreSQL migration, authz |
| #62 | `feat(lyrics): AI transcription pipeline and workspace lyrics panel` | `feature/issue-52-lyrics-api` <- `feature/issue-52-lyrics-ai-panel` (stacked) | 31 files, +2400/-88 | API + worker + Python processor + Vue client |

Out of security scope, no gate needed: PRs #57 (shell aside links), #58 (transport song-name label) and #60 (navigation transitions) are UI-only with no auth, data, upload, dependency or infrastructure surface.

## 2. Threat model summary (STRIDE)

### #59 - pitch shifting and key detection (client only)
- Assets: user audio and signed media URLs, browser session, UI integrity, AudioWorklet render scope, dependency-tree integrity.
- Actors: authenticated project owner, malformed audio content, compromised npm package/registry account, browser decoder (vendor-controlled). Another tenant is not reachable from this client path (signed URLs, `credentials: "omit"`).
- Trust boundaries: API/storage -> client; npm -> lockfile -> bundle; bundled worklet asset -> `AudioWorkletGlobalScope` (no DOM/network by spec); audio `ArrayBuffer` -> `decodeAudioData`.
- STRIDE: Spoofing - no new identity surface (key label is a fixed table + integer offset). Tampering - lockfile integrity pins the packages; DSP works on local copies. Repudiation - n/a, no persisted state. Information disclosure - audio never leaves the browser; no telemetry in the shipped packages. DoS - full-file decode before the 90 s cap (SEC-59-01), dispose race (SEC-59-03). Elevation - worklet runs in a separate scope; shipped processor inspected, no dynamic code or I/O.

### #61 - lyrics persistence API
- Assets: lyrics content (user-authored text, potentially personal), project metadata, tenant boundary, database integrity.
- Actors: anonymous, authenticated owner, another tenant, malicious request body, compromised DB client.
- Trust boundaries: HTTP client -> Express/Zod -> service -> PostgreSQL.
- STRIDE: Spoofing - bearer-token auth via `requireAuth` (router-level). Tampering - parameterized SQL, validated body, `source` forced to `manual`. Repudiation - no audit log for lyrics writes (Info). Information disclosure - cross-user access returns 404 via `findOwnedProject`; no internal errors leaked (`handleRouteError` returns generic 500). DoS - unbounded `segments` count inside the 1 MB JSON body limit (Low). Elevation - ownership checked on every read/write; no client-controlled `source`.

### #62 - ASR pipeline and lyrics panel
- Assets: source audio and stems (S3 objects), S3 credentials and the shared processor token, job state, `project_lyrics` integrity, tenant boundary, client session.
- Actors: authenticated owner, malformed audio, compromised internal processor output, compromised Python/npm dependency, another tenant.
- Trust boundaries: browser -> API (bearer token); API -> Redis/BullMQ; worker -> processor HTTP (shared token, Docker network only); processor -> S3; processor output -> worker validation -> PostgreSQL; API responses -> Vue DOM.
- STRIDE: Spoofing - processor bearer token compared with `hmac.compare_digest`; worker re-validates payload identity against the DB. Tampering - transactional job transitions with `FOR UPDATE`, strict output validation, parameterized SQL. Repudiation - job rows keep attempts/output summaries; lyrics edits are not audit-logged (Info). Information disclosure - storage keys are scoped to the owner's prefix; processor is not published to the host; keys appear in job `input_json` returned only to the owner. DoS - output caps (10k segments / 50k text / 2k per segment), timeout, 1 active job per user, 64 KB request cap. Elevation - no user-controlled storage keys reach S3; the model is loaded from a trusted cache directory.

## 3. Specialists involved

No subagents were delegated (time-boxed directly by the Security Lead, as instructed). Disciplines covered inline: dependency/supply chain (#59, #62), web client (#59, #62), AppSec (#61, #62), auth (#61, #62), data security (#61, #62), infra/secrets (all three diffs). Dynamic verification was not performed (see coverage checklists): no browser AudioWorklet run, no live PostgreSQL migration, no Docker image build, no test suite rerun. What is lost: runtime confirmation only; the controls below were verified statically and against the PR authors' reported test results (not independently reproduced in this session).

## 4. Findings table

| ID | PR | Title | Severity | CVSS | CWE | CVE/GHSA | Location | Status |
|----|----|-------|----------|------|-----|----------|----------|--------|
| SEC-59-01 | 59 | Full-file decode before 90 s analysis cap | Low | 2.8 (v3.1) | CWE-400/770 | - | `apps/web/src/services/key-detection.ts:242-249` | Open (non-blocking) |
| SEC-59-02 | 59 | MPL-2.0 notices stripped from bundle | Low | N/A | N/A | - | build output of `pitch-shift.ts:1` | Open (non-blocking) |
| SEC-59-03 | 59 | Dispose race in async worklet loader | Info | N/A | CWE-362/404 | - | `apps/web/src/services/pitch-shift.ts:84-104,200-208` | Open |
| SEC-59-04 | 59 | Caret range on new dependency | Info | N/A | CWE-1357 | - | `apps/web/package.json:25` | Open |
| SEC-59-05 | 59 | No CSP in web app | Info | N/A | CWE-693 | - | `apps/web` config | Open |
| SEC-59-06 | 59 | `createMediaElementSource` failure swallowed | Info | N/A | CWE-391 | - | `pitch-shift.ts:156-163` | Open |
| SEC-61-01 | 61 | `segments` element count unbounded (1 MB body only) | Low | Not scored | CWE-770 | - | `apps/api/src/modules/projects/lyrics.schemas.ts:21` | Open |
| SEC-61-02 | 61 | No rate limit on lyrics GET/PUT | Info | N/A | CWE-799 | - | `projects.routes.ts:52-66` | Open |
| SEC-61-03 | 61 | Lyrics changes are not audit-logged | Info | N/A | CWE-778 | - | `lyrics.service.ts` | Open |
| SEC-61-04 | 61 | GET returns stored `segments_json` without runtime validation | Info | N/A | CWE-20 | - | `lyrics.service.ts:31-43` | Open |
| SEC-61-05 | 61 | No DB-level length bound on `content` | Info | N/A | CWE-770 | - | `004_project_lyrics.sql:7` | Open |
| SEC-62-01 | 62 | `ctranslate2` unpinned; CVE-2026-102566 affects <4.8.1 | Low | 8.5 (v4, upstream) | CWE-787 | CVE-2026-102566 | `workers/audio-processor/requirements.txt` | Unverified |
| SEC-62-02 | 62 | Whisper model downloaded at runtime without pinned revision/hash | Low | N/A | CWE-1357 | - | `transcription.py:22-31` | Open |
| SEC-62-03 | 62 | Python transitive dependencies unpinned (no lockfile/hashes) | Info | N/A | CWE-1357 | - | `workers/audio-processor/requirements.txt` | Open |
| SEC-62-04 | 62 | Shared model instance across threaded HTTP requests - concurrency safety not verified | Info | N/A | CWE-362 | - | `transcription.py:10-31`, `server.py` | Unverified |
| SEC-62-05 | 62 | AI transcription overwrites manual lyrics (`source='ai'` upsert) | Info | N/A | N/A | - | `db.ts:markTranscriptionJobSucceeded` | Accepted (documented in PR) |

No Critical, High or Medium findings in any of the three PRs.

## 5. Detailed findings

### #59 - carried over from the prior review (re-verified)

The full write-ups are in `security/reports/2026-12-18-pr-59-pitch-shift-security.md`. Independent re-verification in this session:

- **Dependency identity/license:** all four packages (`audio-worklet`, `core`, `interpolation-strategy-lanczos`, `worklet-base`) are 2.1.1 and MPL-2.0 in `node_modules`; `npm view @soundtouchjs/audio-worklet@2.1.1` reports `license: MPL-2.0`, not deprecated, repository `cutterbl/SoundTouchJS`, and a `dist.integrity` identical to the lockfile entry `sha512-itxSW62...D0Q==`.
- **Advisories:** `npm audit --omit=dev` in `apps/web` -> 0 vulnerabilities across 77 production dependencies. The prior report's 7 moderate findings are dev-toolchain only.
- **SEC-59-01 (Low):** `decodeAudioData` materializes the whole file before the 90 s cap. Remediation: size-gate the blob before decoding.
- **SEC-59-02 (Low, license):** MPL-2.0 requires notice/source availability; the minified bundle strips headers and no third-party notices file exists. Remediation: add `THIRD-PARTY-NOTICES.md` with the MPL-2.0 text and package list.
- **SEC-59-03..06 (Info):** dispose race, caret range, no CSP, swallowed `createMediaElementSource` error - all hardening items, no gate impact.

### SEC-61-01 - `segments` element count unbounded

- Severity: Low; Confidence: High; CWE-770
- Location: `apps/api/src/modules/projects/lyrics.schemas.ts:21` (`segments: z.array(lyricsSegmentSchema).optional()`)
- Description: neither the per-segment `text` length nor the array length is capped; the only bound is the global 1 MB JSON body limit (`app.ts:21`). A user can store many small segments up to that limit, and every GET re-serializes them. `content` is capped at 50 000 chars but `segments` is not.
- Impact: Self-scoped storage/response amplification; no cross-user effect. DB row size stays under ~1 MB per project due to the body limit.
- Reproduction: authenticated `PUT /api/projects/:id/lyrics` with `segments` of thousands of `{startMs, text}` entries.
- Remediation: cap `segments` (e.g. `.max(2000)`), cap `text` per segment, and mirror the cap in the worker's `MAX_TRANSCRIPT_SEGMENTS` (already 10 000 there - align the two).

### SEC-61-02/03/04/05 - Info hardening items

- No rate limiting on the lyrics endpoints (consistent with the other project endpoints; writes are bounded by 1 MB and ownership).
- Lyrics changes are not written to `audit_logs`, although lyrics may contain personal text; consider auditing AI overwrite of manual content.
- `mapLyrics` trusts `segments_json` shape (`lyrics.service.ts:31-43`). The Vue client validates it (`lyrics.ts:parseLyricsDocument`), so malformed data degrades to a client error, not XSS. Server-side re-validation on read would be defense in depth.
- `content` has no DB-level length constraint; only the API layer enforces 50 000. The AI worker's output is validated to 50 000 chars before insert, so no current bypass exists.

### SEC-62-01 - `ctranslate2` unpinned; CVE-2026-102566 affects < 4.8.1

- Severity: Low (deployment-assessed); Confidence: Medium - **Unverified**
- Upstream: CVE-2026-102566, heap-based buffer overflow in the CTranslate2 binary model loader (`model.bin`) before 4.8.1; CVSS v4.0 8.5 (`AV:L/AC:L/AT:N/PR:N/UI:P/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N`), CWE-787. Reported by the VulnCheck advisory and fixed in CTranslate2 4.8.1.
- Location: `workers/audio-processor/requirements.txt` (only `faster-whisper==1.1.1` is pinned; its metadata requires `ctranslate2<5,>=4.0`)
- Description: the image resolves `ctranslate2` at build time. A fresh build today resolves the latest 4.x (patched), but no pin guarantees it; a cached layer or a constrained resolver could keep a vulnerable version. Exploitation additionally requires a malicious model file - the model is downloaded by the app from Hugging Face (`Systran/whisper-*`), so this is a supply-chain precondition, not a user-reachable path. That is why the deployment severity is assessed Low despite the upstream High score.
- Why unverified: no Docker build was run in this session, so the resolved `ctranslate2` version of the image is unknown.
- Remediation: pin `ctranslate2>=4.8.1` (or exactly) in `requirements.txt` and rebuild.

### SEC-62-02 - Whisper model downloaded at runtime without pinned revision/hash

- Severity: Low; Confidence: High; CWE-1357
- Location: `workers/audio-processor/src/transcription.py:22-31` (`WhisperModel(model_size, ..., download_root=model_dir)`)
- Description: the first transcription downloads the model from Hugging Face over HTTPS into the `whisper_models` volume with no pinned revision or checksum. A compromised upstream model repository (or cache volume) becomes executable data for the CTranslate2 loader (see SEC-62-01). The model is weights/tokenizer data, not Python code, which limits but does not eliminate the risk.
- Remediation: pin a model revision and verify a hash after download; or bake a reviewed model into the image / pre-seed the volume. Restrict the volume to the processor container (already the case).

### SEC-62-03/04/05 - Info items

- Python dependencies have no lockfile or hashes (pre-existing pattern shared with Spleeter/TensorFlow); `pip install` resolves unpinned transitive packages at build time.
- `_MODEL_CACHE` hands the same `WhisperModel` to every thread of the `ThreadingHTTPServer`. CTranslate2 inference is generally multi-threaded, but concurrent `transcribe()` calls on one instance were not verified. With worker concurrency 1 this is unlikely to occur; mark Unverified and consider a per-request lock if concurrency is raised.
- AI transcription intentionally overwrites the project's existing lyrics (`ON CONFLICT ... source='ai'`), including manual text. The PR documents this. It is a data-integrity/product decision, not a vulnerability; consider a UI confirmation or preserving the previous content.

## 6. Controls verified (positive observations)

### #59
- No XSS sinks in the diff; key label built from a fixed table and a clamped integer.
- Audio is analyzed locally; fetch uses `credentials: "omit"`; object URLs are revoked on replacement/staleness/unmount.
- Worklet asset is a same-origin Vite `?url` asset, not a blob or remote URL; the metronome never routes through it.

### #61
- `requireAuth` is applied at router level (`projectsRouter.use(requireAuth)`), so both new routes require a bearer token; tests cover 401/404/400.
- Tenant isolation: `findOwnedProject` filters `id=$1 AND user_id=$2 AND deleted_at IS NULL`; cross-user access yields 404 `project_not_found` before any lyrics query (verified in service and route tests).
- SQL: fully parameterized; `$4::jsonb` receives `JSON.stringify` output; `source` is a literal `'manual'`, never client input.
- Input validation: UUID path param; Zod body (content <= 50 000, language trimmed 1-35, segments with integer non-negative times and `endMs >= startMs`); malformed body -> 400 `validation_error`; 1 MB JSON limit.
- Migration `004`: idempotent (`IF NOT EXISTS`), FK `ON DELETE CASCADE`, `UNIQUE(project_id)` (index), `CHECK (source IN ('manual','ai'))`, `set_updated_at` trigger (function exists since 001). `gen_random_uuid()` is already used by 001.
- Error handling: `handleRouteError` returns generic 500 without leaking internals; unique violations map to 409.

### #62
- Storage-key validation: the processor validates all IDs as UUIDs and requires both `sourceObjectKey` and `vocalsObjectKey` to start with `users/{userId}/` (`process_job.py:parse_transcription_payload`). The worker is the primary control: `markTranscriptionJobRunning` re-checks in one transaction (`FOR UPDATE OF j,p`) that job/project/user match, the source file is owned and `uploaded`, and the vocals key equals the newest owned, uploaded vocals stem from the DB. The API builds the payload from DB lookups (`getSourceObjectKey`, `getVocalsObjectKey`), never from client input.
- Processor token: `/v1/jobs/transcribe` uses the same handler-level check as `/separate` - `hmac.compare_digest(authorization, f"Bearer {token}")`, startup fails if the token is empty; the service is not published to the host (no `ports` in docker-compose) and is only on the internal Docker network.
- Worker state transitions: `queued|running` -> `running` with attempt increment; terminal statuses rejected; already-`succeeded` jobs are acknowledged without reprocessing; success writes lyrics and job status in one transaction guarded by `status='running'`; failure uses `status IN ('queued','running')` so it cannot overwrite a success; transcription failures no longer mark the project `failed` (`updateProjectStatus: false`).
- File handling: temp directory per job; only the basename of the object key is used for the local path (no traversal); empty download rejected; processing timeout enforced; whisper output iteration checks a monotonic deadline.
- Output validation: response `jobId` must match, segment count <= 10 000, text <= 50 000, per-segment text <= 2 000 and trimmed, monotonic non-negative integer times, language <= 35 chars - all before any DB write.
- Frontend: no `v-html`/`innerHTML` in app source (segments, language, error text rendered by interpolation); responses runtime-validated before use; polling is bounded (120 s), abortable on close/unmount/project change, and the access token stays in memory and is sent via the `Authorization` header, never in a URL; `jobId` is `encodeURIComponent`-ed in the polling path.
- Migration `005`: `ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'transcribe_lyrics'` inside the runner's per-migration transaction. PostgreSQL 12+ permits this in a transaction as long as the new value is not used in the same transaction (`002` only defines the enum; runtime code uses the value later).

## 7. Coverage checklist

| Area | #59 | #61 | #62 |
|---|---|---|---|
| Diff completeness (`gh pr view --json files`, `gh pr diff`) | Yes | Yes | Yes |
| Dependency identity/version/license/integrity/advisories | Yes (npm) | n/a | Partial - faster-whisper checked (Snyk/PyPI/GitHub advisories), transitive resolution unverified (SEC-62-01/03) |
| Authn/authz and tenant isolation | n/a | Yes | Yes |
| SQL/injection and input validation | n/a | Yes | Yes |
| Migration safety | n/a | Yes (static) | Yes (static) |
| Storage key / file handling | n/a | n/a | Yes |
| Secrets exposure | Yes (none) | Yes (none) | Yes (none; only non-secret whisper config added) |
| XSS / client sinks | Yes | n/a | Yes |
| Tests / build rerun | Not in this session (prior report ran them) | Not in this session | Not in this session |
| Dynamic runtime verification | No (no browser) | No (no live DB) | No (no Docker/model/DB/browser) |

## 8. Tools and versions

- Node.js v22.17.0, npm 10.9.2, gh 2.108.0, git 2.45.1 (Windows), PowerShell 5.1 on Windows.
- Static inspection: `gh pr diff`, `git show <branch>:<path>`, `git grep`, repository read/grep.
- Advisory sources: npm advisory database (`npm audit`), `npm view` registry metadata, PyPI JSON metadata, Snyk/VulnCheck/GitHub advisory search for faster-whisper and CTranslate2.

## 9. Remediation plan

| Priority | PR | Finding | Action | Owner |
|----------|----|---------|--------|-------|
| P2 | 62 | SEC-62-01 | Pin `ctranslate2>=4.8.1` in `requirements.txt` and rebuild | Backend/DevOps |
| P2 | 62 | SEC-62-02 | Pin the Whisper model revision and verify a hash, or pre-seed the volume | Backend/DevOps |
| P3 | 61 | SEC-61-01 | Cap segments count and per-segment text; align with worker caps | Backend developer |
| P3 | 59 | SEC-59-01 | Size-gate or cancel key detection before decoding | Frontend developer |
| P3 | 59 | SEC-59-02 | Add THIRD-PARTY-NOTICES with the MPL-2.0 text | Tech lead / Documentation |
| P4 | 61 | SEC-61-02..05 | Rate limit, audit log, server-side read validation, DB length check | Backend developer |
| P4 | 62 | SEC-62-03..05 | Lockfile for Python deps, model lock if concurrency raised, confirm overwrite UX | Backend developer |
| P4 | 59 | SEC-59-03..06 | Dispose generation guard, exact pin, CSP allowance, surface worklet errors | Frontend / DevOps |

## 10. Gate decisions

- **#59: PASS.** No Critical/High/Medium. Dependency verified (2.1.1, MPL-2.0, integrity match, 0 production advisories). Two Low (client memory cap, MPL notice compliance) and four Info items remain non-blocking.
- **#61: PASS.** No Critical/High/Medium. One Low (unbounded segments within the 1 MB body) and four Info. Authorization, tenant isolation, SQL, validation and migration were all verified statically.
- **#62: PASS.** No Critical/High/Medium. Two Low (unpinned `ctranslate2` with CVE-2026-102566 - resolved version unverified; unpinned HF model download) and three Info. Storage-key validation, processor token, worker state transitions, file handling and frontend XSS/polling were all verified statically.

A security gate decision is not an approval or a merge: the QA gate owns the merge.

## 11. Pending / unverified items

- #62: resolved `ctranslate2` version in a built image (no Docker build run) - if it is < 4.8.1, raise SEC-62-01 to Medium.
- #62: real Whisper inference and migration `005` against a live PostgreSQL (no model/speech sample, no disposable DB) - the PR author reports both static/unit validation only.
- #62: concurrency safety of one shared `WhisperModel` across HTTP threads.
- #59: real-browser AudioWorklet run (no browser in this session); test suite/build were run only in the prior review.
- #61/#62: test suites were not rerun in this session; the PR-reported results were not independently reproduced.
- Pre-existing, not caused by these PRs: migrations `001`/`002` contain a UTF-8 BOM that breaks `npm run migrate` on PostgreSQL; no CSP is defined for the web app.
