# Aurelia repository automation — no OpenAI API dependency

## Validation

The `.github/workflows/aurelia-validation.yml` workflow runs on pushes to the automation branch, pull requests targeting `main`, and manual dispatch. It uses GitHub-hosted runners and Node.js 22 to install project dependencies, run `npm test`, build the web application, and check patch whitespace.

No LLM provider, OpenAI Platform API key, or separately billed API quota is required.

## Removed

The API-dependent Codex PR-review and scheduled-maintenance workflows, their prompts, and their API-specific documentation have been removed. Those jobs required `OPENAI_API_KEY` and stopped when the OpenAI Platform API quota was exhausted. ChatGPT subscription access is not an API quota and is not used by this CI.

## Security boundaries

- CI has read-only repository permissions.
- CI does not push commits, open PRs, merge branches, modify `main`, or publish releases.
- No application secrets are required for Node contract tests and the web build.
- Passing these checks does not qualify Android runtime behavior, native SQLCipher, backup/restore, payment lifecycle, or physical-device operation.

## Engineering workflow

Use connected GitHub, Graphify, Context7, and security-review integrations for repository research, dependency tracing, documentation checks, and review. Implement on isolated feature branches, inspect exact diffs, run relevant tests/builds, and keep release and merge decisions separate from validation.
