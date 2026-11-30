# Aurelia repository automation — no OpenAI API dependency

## What runs

- `.github/workflows/codex-automation-validation.yml` is the repository's deterministic GitHub Actions validation workflow. It runs on pushes to this branch, pull requests targeting `main`, and manual dispatch.
- Validation uses GitHub-hosted runners, Node.js 22, the repository's declared dependencies, `npm test`, `npm run build`, and `git diff --check`.
- No LLM, OpenAI Platform API, provider key, or separately billed API quota is required.

## Removed

The API-dependent Codex PR-review and scheduled-maintenance workflows and their prompt files have been removed. They required `OPENAI_API_KEY` and could not run when the OpenAI Platform API quota was exhausted. ChatGPT subscription access is not an API quota and is not used by this repository CI.

## Security boundaries

- CI uses read-only repository permissions and does not push commits, open PRs, merge branches, alter `main`, or publish releases.
- Fork PRs receive only the permissions declared by GitHub Actions and repository policy.
- No application secrets are required for the Node contract tests and web build.
- High-risk PMS changes still require focused regression tests, native compilation, security review, and device qualification. Passing this workflow is not a production-readiness claim.

## Engineering workflow

Use the connected GitHub, Graphify, Context7 and security-review integrations directly for repository research, dependency tracing, documentation checks and review. Run changes on an isolated feature branch, inspect the exact diff, execute the relevant tests and build, and keep release and merge decisions separate from validation.
