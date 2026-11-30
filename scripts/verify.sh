#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail() { printf 'VERIFY ERROR: %s\n' "$*" >&2; exit 1; }
command -v node >/dev/null 2>&1 || fail "Node.js is required."
command -v npm >/dev/null 2>&1 || fail "npm is required."
node -e 'const major=Number(process.versions.node.split(".")[0]); if (major < 22) process.exit(1)' || fail "Node.js 22 or later is required."

# GitHub Actions checks out pull requests at a synthetic merge ref (detached
# HEAD). Prefer the source branch for PRs and the ref name for push/manual runs.
# Outside CI, use the actual local branch so Termux and developer workflows
# retain the same protection.
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  if [[ "${GITHUB_EVENT_NAME:-}" == "pull_request" ]]; then
    branch="${GITHUB_HEAD_REF:-}"
  else
    branch="${GITHUB_REF_NAME:-}"
  fi
  [[ -n "$branch" ]] || fail "GitHub Actions did not provide a usable branch name."
  ci_mode=1
else
  branch="$(git branch --show-current 2>/dev/null || true)"
  [[ -n "$branch" ]] || fail "Unable to determine the current Git branch."
  ci_mode=0
fi

# CI runs are isolated and read-only with respect to GitHub; local runs must
# never execute the project verifier directly on main.
if [[ "$branch" == "main" && "$ci_mode" -eq 0 ]]; then
  fail "Refusing to run the project verifier on main; use a feature branch."
fi

printf 'Aurelia verification\n'
printf 'Branch: %s\n' "$branch"
printf 'Mode: %s\n' "$([[ "$ci_mode" -eq 1 ]] && printf 'GitHub Actions (read-only)' || printf 'local')"
printf 'Commit: '
git rev-parse HEAD

printf '\nInitial working-tree state (preserved):\n'
git status --short

# Build output is removed only if it did not exist before this script.
had_www=0
[[ -e www ]] && had_www=1
cleanup() {
  if [[ "$had_www" -eq 0 && -d www ]]; then
    rm -rf -- www
  fi
}
trap cleanup EXIT

if [[ ! -d node_modules ]]; then
  printf '\nInstalling dependencies (without changing package manifests/lockfiles)...\n'
  npm install --no-save --no-package-lock --no-audit --no-fund
fi

printf '\n[1/4] Contract and unit tests\n'
npm test

printf '\n[2/4] Web production build\n'
npm run build

printf '\n[3/4] Dependency audit\n'
if [[ -f package-lock.json || -f npm-shrinkwrap.json ]]; then
  npm audit --audit-level=high
else
  printf 'SKIPPED: no committed npm lockfile; CI performs a separate install-tree audit.\n'
fi

printf '\n[4/4] Git whitespace validation\n'
git diff --check
git diff --cached --check

printf '\nVerification commands completed. Review the final Git status; this script does not commit, push, reset or stash changes.\n'
git status --short
