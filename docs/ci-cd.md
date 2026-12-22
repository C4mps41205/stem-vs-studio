# CI/CD

| Workflow | What it does |
| --- | --- |
| `ci.yml` | Lint, format, type check, tests with coverage, builds |
| `security.yml` | Secrets, SAST, dependency audits, workflow audit; CodeQL and dependency review on public repositories |
| `images.yml` | Dockerfile lint, image build, vulnerability scan, SBOM, publish to GHCR |

All run on pull requests and pushes to `dev` and `main`. A push to `dev` publishes images tagged `dev`; a push to `main` publishes `latest`. Both also get a `sha-<commit>` tag.

## One-time setup on GitHub

1. Create the `dev` branch from `main`.
2. Settings > Rules > Rulesets: for `main` and `dev`, require a pull request and the status checks `ci-ok`, `security-ok`, `audio-worker` and `audio-processor`; block force pushes. On private repositories this may require a paid plan.
3. Public repositories: enable secret scanning with push protection, and keep CodeQL default setup disabled (the workflow already runs it).
4. Enable Dependabot alerts and security updates.

## Not covered yet

- Deployment: there is no target server.
- The API and web app have no Dockerfile, so no images are published for them.
- Python and audio processor image findings are reported but do not block.
