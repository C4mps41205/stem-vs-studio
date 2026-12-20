## Security gate: PASS

Scope: PR #62 diff only (stacked on #61): `transcribe_lyrics` worker job, migration `005`, `POST /api/projects/:projectId/lyrics/transcribe`, faster-whisper processor endpoint, LyricsPanel UI.

Controls verified:
- **Storage key validation**: the processor requires both source and vocals keys to start with `users/{userId}/` (IDs validated as UUIDs); the worker re-validates job/project/user/source/vocals against the DB under `FOR UPDATE` before dispatch; the API derives both keys from DB lookups, never from client input.
- **Processor token**: `hmac.compare_digest` bearer check, startup fails without a token, and the service is not published to the host (internal Docker network only).
- **Worker state transitions**: `queued|running` -> `running` with attempt increment, terminal statuses rejected, already-succeeded acknowledged without reprocessing, lyrics + job success committed in one transaction guarded by `status='running'`, failure cannot overwrite success, and transcription failures no longer mark the project failed.
- **File handling**: object-key basename only (no traversal), per-job temp dir, empty-download rejection, processing deadline, strict output validation and caps (10k segments / 50k text / 2k per segment) before any DB write.
- **Frontend**: no `v-html`/`innerHTML` in app source; API responses runtime-validated; polling bounded (120 s) and abortable on close/unmount/project change; access token kept in memory and sent via the `Authorization` header, never in a URL.

Findings - no Critical/High/Medium:
- **Low SEC-62-01 (unverified)**: `ctranslate2` is unpinned and CVE-2026-102566 (model-loader heap overflow, fixed in 4.8.1) affects older versions. A fresh build should resolve a patched 4.x, but nothing guarantees it. Exploitation requires a malicious model file, hence Low for this deployment despite the upstream 8.5 CVSS v4 score.
- **Low SEC-62-02**: the Whisper model is downloaded at runtime from Hugging Face without a pinned revision/hash.
- **Info**: unpinned Python transitive dependencies; one shared `WhisperModel` across threaded HTTP requests (concurrency safety not verified); AI transcription overwrites manual lyrics (documented in the PR).

Evidence status: static review at PR head; faster-whisper 1.1.1 itself has no known direct advisories (Snyk/PyPI/GitHub). Unverified: the built image's resolved `ctranslate2` version (no Docker build), real Whisper inference, migration `005` on a live PostgreSQL, and browser end-to-end behavior.

Remediation (non-blocking): pin `ctranslate2>=4.8.1`; pin the model revision and verify a hash (or pre-seed the model volume).

This comment is a security gate decision only - it does not approve or merge the PR. The QA gate owns the merge.
