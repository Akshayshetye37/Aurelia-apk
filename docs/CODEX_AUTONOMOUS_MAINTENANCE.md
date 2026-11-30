# Aurelia Codex autonomous maintenance

## What runs

- `.github/workflows/codex-pr-review.yml`: runs a read-only Codex review when a same-repository pull request is opened, synchronized, reopened or marked ready. It posts or updates one review comment. Fork pull requests are deliberately excluded from the Codex job.
- `.github/workflows/codex-autonomous-maintenance.yml`: runs a scheduled repository audit daily at 03:17 UTC and supports manual dispatch. It can propose bounded low-risk fixes only under `src/**` and `tests/**`, runs the Node tests and web build, and opens a separate PR only when verification succeeds.
- The scheduled workflow runs on the default branch. It becomes active on the daily schedule only after the workflow is merged into `main`.

## Required repository configuration

Add a GitHub Actions repository secret named `OPENAI_API_KEY`. The official `openai/codex-action` requires a provider API key. ChatGPT plan access is not automatically an API key, and API usage is billed separately under the OpenAI Platform account.

The scheduled workflow separates the Codex audit job (repository contents read-only) from the PR-publishing job (write permissions). A verified patch and report cross that boundary as an Actions artifact. The GitHub write token is available only in the publishing job, after Codex has finished; checkout does not persist Git credentials.

## Permission boundaries

- PR review runs with read-only filesystem permissions and read-only repository permissions.
- Scheduled maintenance has workspace write permission but a strict changed-file allowlist. Only `src/**` and `tests/**` can be committed by the workflow.
- Authentication, cryptography, SQLCipher, database migration, backup/restore, financial ledger, payment, booking transaction, Android native, production integration and release changes are report-only. They require a dedicated implementation branch, tests and human review.
- No workflow merges its own PR or changes `main` directly.
- Codex Action is pinned to the reviewed v1.14 commit. The workflow does not install or expose every MCP server. Each integration should be invoked only for the task it owns; GitHub Actions handles repository events and Codex handles code analysis.

## MCP routing

MCP servers are tools, not always-running background processes. The event/schedule starts Codex; Codex invokes only the integrations needed for that task. Use GitHub operations for repository/PR lifecycle, Context7 for authoritative library documentation, and a deployment connector only for deployment work. Do not give every agent every connector or overlapping write permissions.

## Current known high-risk backlog

- Issue #12: live browser-storage authority and SQLCipher cutover.
- Issue #24: complete GitHub Actions coverage and least-privilege governance.
- Issues #25–#27: canonical accounting, payment lifecycle atomicity and signed receipts.
- Issues #28–#29: passkey and recovery qualification.
- PR #98 remains a separate draft qualification stack.

These findings are intentionally not auto-modified by the scheduled low-risk agent.
